import AVFoundation
import Observation
import UIKit

/// The listening half of the Voice switch: talk, and what you said becomes a message.
///
/// Switched on by hand, the conversation is open at once and stays open across replies: no wake
/// word. It closes after the server's timeout with nobody speaking, and from then the wake word
/// opens it again (PLAN-open-work section 17, V4). Before V4 every command needed the wake word,
/// which is a walkie-talkie and not a conversation.
///
/// **Foreground only.** The phone detects speech by level, cuts an utterance at about a second
/// of silence, and uploads it to `/api/voice/listen`, where the server decides whether it was
/// the wake word and transcribes it. Doing the detection here keeps silence off the network.
/// While active the screen is kept awake, because iOS suspends a recording app the moment it
/// locks unless it holds a background audio mode, and that is a larger commitment than this.
@MainActor
@Observable
final class HandsFree: VoiceListener {
    typealias Phase = VoicePhase

    private(set) var phase: Phase = .off
    private(set) var heard = ""
    private(set) var note: String?
    /// Called with each recognised command. The owner sends it and later calls `resume()`.
    var onCommand: ((String) -> Void)?
    /// When the recorder decided the last utterance had ended, before it was uploaded and transcribed.
    private var capturedAt = Date()
    /// The same, for the utterance that became the last command: where the time to the first sound starts.
    private var stoppedAt: Date?

    private var loop: Task<Void, Never>?
    private var status: APIClient.VoiceStatus?
    /// A start is waiting on the server or the permission prompt. Off and on again in that
    /// moment must not start a second loop.
    private var starting = false
    /// The last take had sound in it but too little to be speech: a click, not a silence.
    private var tooShort = false

    var wakeWord: String { status?.defaults.wakeWord ?? "" }

    private static let speechThreshold: Float = -38   // dB; above this is "someone talking"
    private static let silenceToEnd = 1.0              // seconds
    private static let minSpeech = 0.4                 // seconds; shorter is a click
    private static let maxUtterance = 20.0

    var isActive: Bool { phase != .off }

    func start(open: Bool = false) async {
        guard !isActive, !starting else { return }
        starting = true
        defer { starting = false }
        do {
            let status = try await APIClient.shared.voiceStatus()
            guard status.listenReady else {
                note = status.listenReason.isEmpty ? "Listening is not available." : status.listenReason
                return
            }
            self.status = status
        } catch {
            note = error.localizedDescription
            return
        }
        guard await AVAudioApplication.requestRecordPermission() else {
            note = "Microphone access is off. Allow it in iOS Settings → AgentSpine."
            return
        }
        note = nil
        heard = ""
        phase = open ? .awake : .idle
        UIApplication.shared.isIdleTimerDisabled = true
        loop = Task { await run() }
    }

    func stop() {
        loop?.cancel()
        loop = nil
        phase = .off
        UIApplication.shared.isIdleTimerDisabled = false
        AudioSessionGate.deactivate()
    }

    /// A message is being answered, typed or spoken: close the microphone until `resume()`. The
    /// reply is read into the same room, and a microphone left open would hear it as a command.
    func hold() {
        if isActive { phase = .busy }
    }

    /// The answer is over. The conversation is open again, with no wake word, until the timeout.
    func resume() {
        if phase == .busy { phase = .awake }
    }

    // MARK: - The loop

    private func run() async {
        guard let defaults = status?.defaults else { return }
        while !Task.isCancelled {
            if phase == .busy {
                try? await Task.sleep(for: .milliseconds(250))
                continue
            }
            let awake = phase == .awake
            // Idle waits as long as it takes; an open conversation closes when nobody has spoken
            // for the server's configured window.
            let patience = awake ? Double(defaults.timeoutSeconds) : 600
            guard let audio = await capture(noSpeechTimeout: patience) else {
                // A click is not the silence that closes a conversation.
                if phase != .busy { phase = awake && tooShort ? .awake : .idle }
                continue
            }
            capturedAt = Date()
            if phase == .busy || Task.isCancelled { continue }
            phase = awake ? .awake : .idle
            do {
                let result = try await APIClient.shared.listen(
                    audio: audio, mime: "audio/mp4", turn: awake,
                    wake: defaults.wakeWord, aliases: defaults.aliases, sounds: defaults.soundsAlike
                )
                if let heardText = result.heard, !heardText.isEmpty { heard = heardText }
                if awake {
                    deliver(result.text ?? "")
                } else if result.woke == true {
                    if let command = result.command, !command.isEmpty {
                        deliver(command)
                    } else {
                        phase = .awake
                    }
                }
                note = nil
            } catch {
                note = error.localizedDescription
                // Do not spin on a dead connection.
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }

    private func deliver(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        // Nothing the server would call speech. The conversation stays as it was; the timeout
        // closes it, not a cough.
        guard !trimmed.isEmpty else { return }
        phase = .busy
        stoppedAt = capturedAt
        onCommand?(trimmed)
    }

    func takeStoppedAt() -> Date? {
        defer { stoppedAt = nil }
        return stoppedAt
    }

    /// Record until one utterance has been spoken and followed by silence. Nil if nobody
    /// spoke within `noSpeechTimeout` or the take was too short to be speech.
    private func capture(noSpeechTimeout: Double) async -> Data? {
        let session = AVAudioSession.sharedInstance()
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("handsfree-\(UUID().uuidString).m4a")
        defer { try? FileManager.default.removeItem(at: url) }
        let recorder: AVAudioRecorder
        do {
            // A2DP so a reply read between takes still goes to connected headphones (see ReadAloud). Not
            // HFP: that would move the microphone to the headset and drop playback to call quality.
            try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothA2DP])
            AudioSessionGate.settle()
            try session.setActive(true)
            recorder = try AVAudioRecorder(url: url, settings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: 16_000,
                AVNumberOfChannelsKey: 1,
                AVEncoderBitRateKey: 32_000,
            ])
            recorder.isMeteringEnabled = true
            guard recorder.record() else { return nil }
        } catch {
            note = error.localizedDescription
            try? await Task.sleep(for: .seconds(2))
            return nil
        }

        tooShort = false
        var spokeAt: Double?
        var lastLoud: Double = 0
        var elapsed: Double = 0
        // The recorder is rolled over every half minute while idle so an hour of silence
        // is not one growing file.
        let rollover = min(noSpeechTimeout, 30)
        while !Task.isCancelled && phase != .busy {
            try? await Task.sleep(for: .milliseconds(100))
            elapsed = recorder.currentTime
            recorder.updateMeters()
            let loud = recorder.averagePower(forChannel: 0) > Self.speechThreshold
            if loud {
                lastLoud = elapsed
                if spokeAt == nil { spokeAt = elapsed; phase = phase == .awake ? .awake : .hearing }
            }
            if let start = spokeAt {
                if elapsed - lastLoud >= Self.silenceToEnd || elapsed - start >= Self.maxUtterance {
                    break
                }
            } else if elapsed >= rollover {
                recorder.stop()
                return nil
            }
        }
        recorder.stop()
        guard let start = spokeAt else { return nil }
        guard lastLoud - start >= Self.minSpeech else {
            tooShort = true
            return nil
        }
        return try? Data(contentsOf: url)
    }
}
