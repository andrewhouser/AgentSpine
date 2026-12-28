import SwiftUI

/// One line that starts a thread, with the Voice switch: the menu bar's ask box, and the one the
/// shortcut opens over other apps (`MacAskBox`). One type, so what you can do in one you can do in
/// the other. Each place has its own.
@MainActor
@Observable
final class MacQuickAsk {
    var draft = ""
    private(set) var sending = false
    private(set) var error: String?
    /// The Voice switch (PLAN-open-work section 17, V4). It owns the microphone only while the box
    /// is on screen: it is closed before a thread is started, and that thread's window opens its
    /// own with the switch on.
    let voice = VoiceChat(listener: MacHandsFree())
    /// The box went away while its message was being sent.
    private var left = false

    /// What is heard goes the way a typed line does.
    func listen(_ state: AppState, open: @escaping (Int) -> Void) {
        voice.listener.onCommand = { [weak self] text in
            self?.draft = text
            Task { await self?.send(state, open: open) }
        }
    }

    /// Nothing listens from a box nobody can see. The words stay, for the next time it opens.
    func leave() {
        left = true
        voice.switchOff()
    }

    func send(_ state: AppState, open: (Int) -> Void) async {
        let task = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !task.isEmpty, !sending else {
            // Nothing usable was heard: reopen rather than leave the microphone held.
            if voice.isOn, !sending { voice.listener.resume() }
            return
        }
        sending = true
        left = false
        defer { sending = false }
        // One owner of the microphone: this one is closed before the thread exists.
        let withVoice = voice.isOn
        if withVoice { voice.switchOff() }
        if let id = await state.startThread(task: task) {
            draft = ""
            error = nil
            // Named before its window opens, so only this thread takes the switch. Closing the box
            // in the meantime was switching voice off.
            if withVoice, !left { VoiceChat.handOffVoice(to: id) }
            open(id)
        } else {
            error = state.loadError ?? "Could not start the thread."
            // Nothing was started, so no thread was named: the switch stays here, on as it was,
            // unless the box has gone, where it would be a microphone open behind nothing.
            if withVoice, !left, !voice.isOn { voice.toggle { false } }
        }
    }
}

struct MacQuickAskView: View {
    @Bindable var ask: MacQuickAsk
    /// The shortcut's box takes the keyboard as it opens; the menu leaves that to macOS.
    var takesFocus = false
    let open: (Int) -> Void

    @Environment(AppState.self) private var state
    @FocusState private var focused: Bool

    private var voice: VoiceChat { ask.voice }

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.xs) {
            HStack(spacing: Spine.Space.sm) {
                TextField("Start a thread…", text: $ask.draft)
                    .textFieldStyle(.roundedBorder)
                    .focused($focused)
                    .onSubmit { Task { await ask.send(state, open: open) } }
                    .disabled(ask.sending)
                if ask.sending { ProgressView().controlSize(.small) }
                Button {
                    voice.toggle { ask.sending }
                } label: {
                    Image(systemName: voice.isOn ? "waveform.circle.fill" : "waveform.circle")
                        .font(.system(size: 18))
                }
                .buttonStyle(.plain)
                .foregroundStyle(voice.isOn ? Spine.Palette.accent : Spine.Palette.textDim)
                .help(voice.isOn ? "Voice is on: it listens and reads replies aloud. Click to turn it off." : "Voice: talk to it and hear the replies")
                .accessibilityLabel("Voice")
                .accessibilityValue(voice.isOn ? "On" : "Off")
            }
            // The same line the composer shows: why voice is not doing what the switch says, else what it is doing.
            if let problem = voice.problem {
                Text(problem)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.danger)
            } else if let label = voice.label(thinking: ask.sending) {
                Label(label, systemImage: "waveform")
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textDim)
                    .accessibilityLabel("Voice: \(label)")
            }
            if let error = ask.error {
                Text(error)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.danger)
            }
        }
        .task {
            ask.listen(state, open: open)
            if takesFocus { focused = true }
        }
        // A disabled field drops the keyboard; a failed send should leave you typing.
        .onChange(of: ask.sending) { _, sending in
            if takesFocus, !sending { focused = true }
        }
        .onDisappear { ask.leave() }
    }
}
