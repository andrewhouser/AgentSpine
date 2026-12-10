import AVFoundation
import Observation

/// The listening half of the Voice switch on the Mac (PLAN-open-work section 17, V5): talk, and
/// what you said becomes a message in the thread.
///
/// **This is `ios/AgentSpine/Core/HandsFree.swift` again, on purpose and not for good.** That
/// file belongs to the iPhone target; letting the Mac compile it means one line in
/// `project.pbxproj` (`Core/HandsFree.swift,` in the Mac target's membership exceptions), and
/// that file is not edited without a yes. Until then a change to the loop in one has to be made
/// in the other. What differs is only what the platforms differ in: the Mac has no audio session
/// to configure and no idle timer to hold.
///
/// The loop: the Mac detects speech by level, cuts an utterance at about a second of silence and
/// uploads it to `/api/voice/listen`, where the server transcribes it, and in the idle state
/// decides whether it was the wake word. Nothing is kept: each take is a temporary file removed
/// as soon as it has been sent or thrown away.
///
/// The microphone is closed from the moment a message goes until its reply has been read. The
/// Mac's speakers and microphone are closer together than any other client's, so this is where
/// an open microphone would most surely hear the reply and answer it (V1 is the measurement that
/// says whether that can ever be relaxed).
@MainActor
@Observable
final class MacHandsFree: VoiceListener {
    private(set) var phase: VoicePhase = .off
    private(set) var heard = ""
    private(set) var note: String?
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

    // The same numbers as the phone. They are guesses for a laptop microphone until someone has
    // used this in a real room.
    private static let speechThreshold: Float = -38   // dB; above this is "someone talking"
    private static let silenceToEnd = 1.0              // seconds
    private static let minSpeech = 0.4                 // seconds; shorter is a click
    private static let maxUtterance = 20.0

    var isActive: Bool { phase != .off }
    var wakeWord: String { status?.defaults.wakeWord ?? "" }

    func start(open: Bool = false) async {
        guard !isActive, !starting else { return }
        starting = true
        defer { starting = false }
        // One microphone, one use. A meeting being recorded from this Mac keeps it.
        guard !MacRecorder.shared.isRecording, MacRecorder.shared.phase == .idle else {
            note = "A meeting is being recorded on this Mac, so the microphone is in use."
            return
        }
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
        guard await MacRecorder.shared.requestMicAccess() else {
            note = "Microphone access is off. Allow it in System Settings → Privacy & Security → Microphone."
            return
        }
        note = nil
        heard = ""
        phase = open ? .awake : .idle
        loop = Task { await run() }
    }

    func stop() {
        loop?.cancel()
        loop = nil
        phase = .off
    }

    /// A message is being answered, typed or spoken: close the microphone until `resume()`.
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
            // A meeting started from the menu bar or the Meetings screen takes the microphone.
            if MacRecorder.shared.phase != .idle {
                note = "Voice stopped listening: a meeting is being recorded on this Mac."
                phase = .off
                return
            }
            let awake = phase == .awake
            // Idle waits as long as it takes; an open conversation closes when nobody has spoken
            // for the server's configured window.
            let patience = awake ? Double(defaults.timeoutSeconds) : 600
            guard let audio = await capture(noSpeechTimeout: patience) else {
                // A click is not the silence that closes a conversation.
                if phase != .busy, phase != .off { phase = awake && tooShort ? .awake : .idle }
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
        guard !trimmed.isEmpty, phase != .off else { return }
        phase = .busy
        stoppedAt = capturedAt
        onCommand?(trimmed)
    }

    func takeStoppedAt() -> Date? {
        defer { stoppedAt = nil }
        return stoppedAt
    }

    /// Record until one utterance has been spoken and followed by silence. Nil if nobody spoke
    /// within `noSpeechTimeout` or the take was too short to be speech.
    private func capture(noSpeechTimeout: Double) async -> Data? {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("voice-\(UUID().uuidString).m4a")
        defer { try? FileManager.default.removeItem(at: url) }
        let recorder: AVAudioRecorder
        do {
            recorder = try AVAudioRecorder(url: url, settings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: 16_000,
                AVNumberOfChannelsKey: 1,
                AVEncoderBitRateKey: 32_000,
            ])
            recorder.isMeteringEnabled = true
            guard recorder.record() else {
                note = "The microphone would not start."
                try? await Task.sleep(for: .seconds(2))
                return nil
            }
        } catch {
            note = error.localizedDescription
            try? await Task.sleep(for: .seconds(2))
            return nil
        }

        tooShort = false
        var spokeAt: Double?
        var lastLoud: Double = 0
        var elapsed: Double = 0
        // The recorder is rolled over every half minute while idle so an hour of silence is not
        // one growing file.
        let rollover = min(noSpeechTimeout, 30)
        while !Task.isCancelled && phase != .busy && phase != .off {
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
