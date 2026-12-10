import AVFoundation
import Observation

/// Reads a reply aloud using the server's voice: plan, then synthesise and play each piece
/// in order. The next piece is fetched while the current one plays, so there is no gap.
///
/// Foreground only. This is the speaking half; `VoiceChat` at the foot of this file joins it to a
/// listener behind the one Voice switch.
@MainActor
@Observable
final class ReadAloud: NSObject, AVAudioPlayerDelegate {
    private(set) var speaking = false
    /// The text being read, so each reply's button can tell whether it is the one playing.
    private(set) var current: String?
    private(set) var error: String?
    /// The text whose reading failed, so the error shows under that reply. `current` is cleared
    /// when a reading ends, and before this a failure on the phone showed nowhere at all.
    private(set) var failedText: String?
    private var task: Task<Void, Never>?
    private var player: AVAudioPlayer?
    private var finished: CheckedContinuation<Void, Never>?

    func toggle(_ text: String) {
        if speaking { stop() } else { start(text) }
    }

    /// Read this, whatever was being read. `toggle` is for a button; this is for the Voice switch,
    /// where a second reply must never be the press that silences the first.
    func read(_ text: String, onFirstSound: (() -> Void)? = nil) {
        if speaking { stop() }
        start(text, onFirstSound: onFirstSound)
    }

    // MARK: Reading a reply while it is still being written (V3 on the iPhone and Mac, 2026-12-10)
    //
    // The web has spoken a reply as it streams since 2026-11-29; the phone and the Mac waited for the last word and
    // then read it all, so a long answer kept you waiting for the whole of it. This is the web's loop
    // (`startSpeaking` in web/src/hooks/useVoiceSession.ts): ask the server which sentences can no longer change,
    // speak those, wait for more, and synthesise the next piece while this one plays.

    enum LiveOutcome: Equatable { case none, reading, failed, ended }
    /// What became of the last reading started with `readLive`. `ended` covers a Stop as well as the last word.
    private(set) var liveOutcome = LiveOutcome.none
    private var live: LiveReply?

    func readLive(_ text: String, onFirstSound: ((_ streamed: Bool) -> Void)? = nil) {
        if speaking { stop() }
        let reply = LiveReply(text: text)
        live = reply
        liveOutcome = .reading
        startLive(reply, onFirstSound: onFirstSound)
    }

    /// More of the reply being read live. Ignored once it is final or no longer being read.
    func updateLive(_ text: String) {
        guard let live, !live.done else { return }
        live.text = text
        live.poke()
    }

    /// The finished reply, from the ledger. Only what has not been said yet is added; a reply that turns out not to
    /// begin with what was said is said whole, as on the web.
    func finishLive(_ text: String) {
        guard let live else { return }
        live.text = text
        live.done = true
        current = text
        live.poke()
    }

    func stop() {
        task?.cancel()
        task = nil
        live?.poke()
        live = nil
        if liveOutcome == .reading { liveOutcome = .ended }
        player?.stop()
        player = nil
        finished?.resume()
        finished = nil
        speaking = false
        current = nil
        #if os(iOS)
        AudioSessionGate.deactivate()
        #endif
    }

    private func start(_ text: String, onFirstSound: (() -> Void)? = nil) {
        error = nil
        failedText = nil
        speaking = true
        current = text
        task = Task {
            do {
                // macOS has no audio session to configure: AVAudioPlayer just plays.
                #if os(iOS)
                // `.allowBluetoothA2DP` is what sends this to AirPods. A play-and-record session does not
                // use Bluetooth output unless told to, and without it Read aloud came out of the phone's
                // speaker with AirPods connected and in use (found 2026-11-29). `.defaultToSpeaker` only
                // chooses between the phone's own speaker and earpiece when nothing else is connected.
                try AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .spokenAudio, options: [.defaultToSpeaker, .allowBluetoothA2DP])
                AudioSessionGate.settle()
                try AVAudioSession.sharedInstance().setActive(true)
                #endif
                let chunks = try await APIClient.shared.planSpeech(text)
                guard !chunks.isEmpty else { throw APIError.server(422, "Nothing to read aloud.") }
                // Fetch one ahead of the one playing.
                var next: Task<Data, Error>? = Task { try await APIClient.shared.speak(chunks[0]) }
                for index in chunks.indices {
                    guard let current = next else { break }
                    let wav = try await current.value
                    next = index + 1 < chunks.count
                        ? Task { try await APIClient.shared.speak(chunks[index + 1]) }
                        : nil
                    try Task.checkCancellation()
                    if index == 0 { onFirstSound?() }
                    try await play(wav)
                    try Task.checkCancellation()
                }
            } catch is CancellationError {
            } catch {
                self.error = error.localizedDescription
                failedText = text
            }
            if !Task.isCancelled {
                speaking = false
                current = nil
                // Give the audio back. Only `stop()` used to do this, so a reading that ran to its end, or
                // failed, left the session active and whatever had been playing (a video in another app)
                // stayed silenced until this app was closed (found 2026-11-29, the same day speech first
                // reached AirPods). The player goes first: a session with a live player will not deactivate.
                // With Voice on, the listener activates the session again for its next take, and
                // `settle()` there keeps this from landing after it.
                player = nil
                #if os(iOS)
                AudioSessionGate.deactivate()
                #endif
            }
        }
    }

    private func startLive(_ reply: LiveReply, onFirstSound: ((_ streamed: Bool) -> Void)?) {
        error = nil
        failedText = nil
        speaking = true
        current = reply.text
        task = Task {
            var spoken = ""
            var pending: [String] = []
            /// Adds what can be said now to `pending`, waiting for more of the reply while nothing can. False once
            /// the reply is over with nothing left to say.
            @MainActor func planMore() async throws -> Bool {
                while true {
                    try Task.checkCancellation()
                    // Read before the request, so text that arrives while it is out is not missed.
                    let seen = reply.version
                    let done = reply.done
                    let plan = try await APIClient.shared.planSpeechNext(reply.text, spoken: spoken, done: done)
                    try Task.checkCancellation()
                    spoken = plan.spoken
                    if !plan.chunks.isEmpty {
                        pending += plan.chunks
                        return true
                    }
                    if done { return false }
                    await reply.wait(after: seen)
                }
            }
            do {
                #if os(iOS)
                try AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .spokenAudio, options: [.defaultToSpeaker, .allowBluetoothA2DP])
                AudioSessionGate.settle()
                try AVAudioSession.sharedInstance().setActive(true)
                #endif
                // A reply that is all code or links has nothing to say; it is on screen.
                var next: Task<Data, Error>?
                if try await planMore() {
                    let chunk = pending.removeFirst()
                    next = Task { try await APIClient.shared.speak(chunk) }
                }
                var first = true
                while let clip = next {
                    let wav = try await clip.value
                    try Task.checkCancellation()
                    if first {
                        first = false
                        onFirstSound?(!reply.done)
                    }
                    // The next piece is planned and synthesised while this one plays. The voice is only a little
                    // faster than real time, so without the overlap every sentence boundary would be a gap.
                    async let played: Void = play(wav)
                    next = nil
                    if pending.isEmpty { _ = try await planMore() }
                    if !pending.isEmpty {
                        let chunk = pending.removeFirst()
                        next = Task { try await APIClient.shared.speak(chunk) }
                    }
                    try await played
                    try Task.checkCancellation()
                }
                if liveOutcome == .reading { liveOutcome = .ended }
            } catch is CancellationError {
            } catch {
                self.error = error.localizedDescription
                failedText = reply.text
                liveOutcome = .failed
            }
            if !Task.isCancelled {
                speaking = false
                current = nil
                live = nil
                // Give the audio back, as `start` does when a reading ends on its own.
                player = nil
                #if os(iOS)
                AudioSessionGate.deactivate()
                #endif
            }
        }
    }

    /// Throws when the audio cannot be played, which used to end the reading in silence.
    private func play(_ wav: Data) async throws {
        let player: AVAudioPlayer
        do {
            player = try AVAudioPlayer(data: wav)
        } catch {
            throw APIError.server(0, "The voice audio could not be played (\(wav.count) bytes).")
        }
        player.delegate = self
        self.player = player
        var started = true
        await withCheckedContinuation { continuation in
            finished = continuation
            if !player.play() {
                started = false
                finished = nil
                continuation.resume()
            }
        }
        if !started { throw APIError.server(0, "The phone would not start playing the voice audio.") }
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in
            finished?.resume()
            finished = nil
        }
    }
}

/// The reply `ReadAloud.readLive` is reading: its text so far, and a way to wait for more of it.
@MainActor
private final class LiveReply {
    var text: String
    var done = false
    /// Bumped on every change, so a reader that saw version N knows whether anything came since.
    private(set) var version = 0
    private var waiter: CheckedContinuation<Void, Never>?

    init(text: String) { self.text = text }

    /// Something changed, or the reading is over: whoever waits looks again.
    func poke() {
        version += 1
        waiter?.resume()
        waiter = nil
    }

    func wait(after seen: Int) async {
        guard version == seen else { return }
        await withCheckedContinuation { waiter = $0 }
    }
}

// MARK: - The Voice switch
//
// These live in this file because it is one the Mac target already compiles. A new file under
// `ios/AgentSpine/` belongs to the iPhone target alone until it is added to the Mac target's
// membership exceptions in `project.pbxproj`, and that file is not edited without a yes.

/// One switch on a thread decides whether the microphone is open and whether replies are read
/// aloud (PLAN-open-work section 17, V4; decided 2026-11-29).
///
/// This is `web/src/lib/voiceSwitch.ts` in Swift. The source of truth for both is the table of
/// cases in `test/fixtures/voice-switch.json`: change the table first, then both ports. There is
/// no Swift test target, so nothing here is run against that table; keep it small enough to read
/// against it.
///
/// The rules are about the switch and never about how a message arrived. A message sent while
/// it is on has its reply read aloud, typed or spoken. Switching off stops the sound and closes
/// the microphone and does not cancel the run. Switching on while a reply is being written does
/// not start reading it halfway. Speech that fails costs the sound for that reply and nothing
/// else.
struct VoiceSwitch: Equatable {
    /// The switch itself.
    var on = false
    /// The reply now being written is read aloud. Settled when its message is sent.
    var speakReply = false

    enum Event { case send, speechFailed, switchOff, switchOn }
    /// What the client must do. There is no "cancel the run" here on purpose.
    enum Effect: Equatable { case closeMic, openMic, saySpeechFailed, stopSound }

    static let off = VoiceSwitch()

    /// Whether the current reply goes to the speaker.
    var speaksReply: Bool { on && speakReply }

    func step(_ event: Event) -> (effects: [Effect], state: VoiceSwitch) {
        switch event {
        case .send:
            return ([], VoiceSwitch(on: on, speakReply: on))
        case .speechFailed:
            return speakReply ? ([.saySpeechFailed], VoiceSwitch(on: on, speakReply: false)) : ([], self)
        case .switchOff:
            return on ? ([.closeMic, .stopSound], .off) : ([], self)
        case .switchOn:
            // `speakReply` is left alone: a reply already under way was not asked for aloud.
            return on ? ([], self) : ([.openMic], VoiceSwitch(on: true, speakReply: speakReply))
        }
    }
}

/// Where a listener is. The iPhone's and the Mac's listeners are separate classes (see the note
/// above about targets) and share this so one label and one controller serve both.
enum VoicePhase: Equatable {
    case off
    /// The conversation has closed after a silence; waiting for the wake word.
    case idle
    /// The conversation is open: the next thing said is for the assistant, no wake word needed.
    case awake
    case hearing
    /// A message is being answered. The microphone is closed until `resume()`, so the assistant
    /// never hears its own reply and answers that.
    case busy
}

@MainActor
protocol VoiceListener: AnyObject {
    var phase: VoicePhase { get }
    var note: String? { get }
    var wakeWord: String { get }
    /// Called with each thing said to the assistant. The owner sends it.
    var onCommand: ((String) -> Void)? { get set }
    /// `open` starts with the conversation open, which is what switching on by hand means.
    func start(open: Bool) async
    func stop()
    /// Close the microphone while a message is answered, however the message arrived.
    func hold()
    /// The answer is over: the conversation is open again.
    func resume()
    /// When the recorder decided the last command had ended, taken once. Nil after a typed message.
    func takeStoppedAt() -> Date?
}

/// The Voice switch for one thread: the reducer above, wired to a listener and a reader. The
/// thread view owns the run, so it tells this when a message goes and when a reply is in.
@MainActor
@Observable
final class VoiceChat {
    private(set) var state = VoiceSwitch.off
    /// Why voice is not doing what the switch says. The text of a reply is never part of this.
    private(set) var problem: String?
    let listener: any VoiceListener
    /// The phone shares one reader across the app, so it is handed over when the view appears.
    var reader: ReadAloud?

    init(listener: any VoiceListener, reader: ReadAloud? = nil) {
        self.listener = listener
        self.reader = reader
    }

    var isOn: Bool { state.on }
    var speaksReply: Bool { state.speaksReply }

    /// `busy` says whether a turn is running. It is asked after the microphone has started, which
    /// takes a moment, because a microphone opened during a turn would send a second one.
    func toggle(busy: @escaping () -> Bool) {
        apply(state.on ? .switchOff : .switchOn, busy: busy)
    }

    func switchOff() { apply(.switchOff) }

    /// A message has gone to the server, typed or spoken.
    func sent() {
        apply(.send)
        if state.on { listener.hold() }
        awaitingReply = state.speaksReply
        liveStarted = false
        let heardAt = listener.takeStoppedAt()
        typedTurn = heardAt == nil
        clockStart = state.speaksReply ? (heardAt ?? Date()) : nil
    }

    /// A reply to a message sent with the switch on is being written, and may be read as it is.
    private var awaitingReply = false
    /// That reply is being read live (`ReadAloud.readLive`), so its end adds to the reading rather than starting one.
    private var liveStarted = false
    /// When you stopped talking, or pressed Send with voice on. Cleared once the first sound is timed.
    private var clockStart: Date?
    private var typedTurn = false

    /// The reply so far, as it streams. "" means what streamed was not the answer (a tool call came next): stop, and
    /// wait for the real one. The web has done this since 2026-11-29; before 2026-12-10 the phone and the Mac waited
    /// for the last word.
    func replyPartial(_ text: String) {
        guard state.on, state.speaksReply, awaitingReply, let reader else { return }
        if text.isEmpty {
            if liveStarted {
                reader.stop()
                liveStarted = false
            }
            return
        }
        if liveStarted {
            reader.updateLive(text)
        } else {
            liveStarted = true
            reader.readLive(text) { [weak self] streamed in self?.firstSound(streamed: streamed) }
        }
    }

    /// The time from when you stopped talking to the first sound, sent to the server beside the other clients'
    /// (`npm run voice:timings`). Losing one is harmless.
    private func firstSound(streamed: Bool) {
        guard let start = clockStart else { return }
        clockStart = nil
        let ms = Int(Date().timeIntervalSince(start) * 1000)
        print("[voice] first sound \(ms) ms after you stopped (\(streamed ? "reply still being written" : "reply finished"))")
        let typed = typedTurn
        Task { try? await APIClient.shared.voiceTiming(ms: ms, streamed: streamed, typed: typed) }
    }

    /// The one conversation that may open with Voice on: set by the screen that started it while
    /// its own switch was on, and taken once by that conversation's thread. The thread is opened
    /// by id from several places and none of them can be handed the starting screen's listener,
    /// so what is carried is this note, and each screen owns its own microphone: the starting
    /// screen closes its one before it sends.
    ///
    /// It names the conversation (2026-11-29). It was first a plain flag, and then whichever
    /// thread was opened next took the switch: a microphone opening in a conversation nobody
    /// asked to talk to. The web client's note has always named it (web/src/lib/voiceHandoff.ts);
    /// this is the same rule.
    private(set) static var voiceStartsIn: Int?

    /// Leave the note for the conversation just started. A newer one replaces an older one.
    static func handOffVoice(to conversationID: Int) {
        voiceStartsIn = conversationID
    }

    /// Take the note if it names this conversation; any other conversation leaves it alone.
    /// Then the same two events the table has for a thread started with Voice on, switch on and
    /// send, so its reply is read aloud. The microphone opens held, because that reply is
    /// already being written.
    func adoptStartedWithVoice(conversationID: Int) -> Bool {
        guard VoiceChat.voiceStartsIn == conversationID else { return false }
        VoiceChat.voiceStartsIn = nil
        guard !state.on else { return true }
        apply(.switchOn, busy: { true })
        sent()
        return true
    }

    /// A reply is in. `reading` is its text when it is one to read aloud, decided by the caller
    /// before it sends anything else, since the next send settles the next reply's answer.
    func replyFinished(reading: String?, busy: () -> Bool) async {
        let wasLive = liveStarted
        awaitingReply = false
        liveStarted = false
        guard state.on else { return }
        if let text = reading, !text.isEmpty, let reader {
            if wasLive, reader.liveOutcome == .failed {
                apply(.speechFailed)
            } else if !wasLive || reader.liveOutcome == .reading {
                if wasLive {
                    reader.finishLive(text)
                } else {
                    reader.read(text) { [weak self] in self?.firstSound(streamed: false) }
                }
                while state.on, reader.speaking, reader.current == text {
                    try? await Task.sleep(for: .milliseconds(250))
                }
                if reader.failedText == text { apply(.speechFailed) }
            }
            // A live reading that already `ended` was stopped: it is not started again from the top.
            // A beat, so the tail of the reply in the room is not the first thing heard.
            try? await Task.sleep(for: .milliseconds(400))
        } else if wasLive {
            // A failed run, or nothing to read: what was being said of it stops.
            reader?.stop()
        }
        guard state.on, !busy() else { return }
        listener.resume()
    }

    /// One line for the composer, or nil when the switch is off.
    func label(thinking: Bool) -> String? {
        guard state.on else { return nil }
        if reader?.speaking == true { return "Speaking" }
        if thinking { return "Thinking" }
        switch listener.phase {
        case .off: return "Starting"
        case .idle: return "Say \u{201C}\(listener.wakeWord)\u{201D} to talk"
        case .awake: return "Listening"
        case .hearing: return "Hearing you"
        case .busy: return "Thinking"
        }
    }

    private func apply(_ event: VoiceSwitch.Event, busy: (() -> Bool)? = nil) {
        let step = state.step(event)
        state = step.state
        for effect in step.effects {
            switch effect {
            case .openMic:
                problem = nil
                Task {
                    await listener.start(open: true)
                    // Switched off while the microphone was starting.
                    guard state.on else { listener.stop(); return }
                    if listener.phase == .off {
                        problem = listener.note ?? "Listening could not start."
                        apply(.switchOff)
                    } else if busy?() == true {
                        listener.hold()
                    }
                }
            case .closeMic:
                listener.stop()
            case .stopSound:
                reader?.stop()
            case .saySpeechFailed:
                // The reply is on screen and the switch stays on; only the sound was lost.
                problem = "That reply could not be read aloud. \(reader?.error ?? "")"
                    .trimmingCharacters(in: .whitespaces)
            }
        }
    }
}
