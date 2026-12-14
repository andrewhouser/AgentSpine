import SwiftUI

/// ⌘N: the first message of a new thread. Sending creates the conversation and starts the run
/// (`AppState.startThread`), then the window switches to it and streams from there.
struct MacNewThread: View {
    let started: (Int) -> Void

    @Environment(AppState.self) private var state
    @State private var draft = ""
    @State private var isSending = false
    @State private var error: String?
    @State private var staged: [Attachment] = []
    /// The id of the message being sent, kept while Send is pressed again on the same words (M0.11).
    @State private var sendKey = APIClient.SendKey()
    @State private var uploading = 0
    /// Created when the first image is attached. The server only binds an upload to a turn in
    /// the same conversation, so the thread has to exist before the picture can go up.
    @State private var conversationID: Int?
    /// The Voice switch before there is a thread (PLAN-open-work section 17, V4). It owns the
    /// microphone only while this screen is up: it is closed before the first message goes, and
    /// the thread that opens takes the switch over with a microphone of its own.
    @State private var voice = VoiceChat(listener: MacHandsFree())

    var body: some View {
        VStack(spacing: 0) {
            EmptyNotice(
                symbol: "square.and.pencil",
                title: "New thread",
                detail: "Ask for something. Anything that needs your approval will wait in the thread."
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            Divider()
            MacComposer(
                draft: $draft,
                placeholder: "What do you need?",
                isBusy: isSending,
                error: error,
                staged: staged,
                uploading: uploading,
                attach: { urls in Task { await upload(urls) } },
                removeStaged: { gone in staged.removeAll { $0.id == gone.id } },
                voiceOn: voice.isOn,
                voiceLabel: voice.label(thinking: isSending),
                voiceProblem: voice.problem,
                toggleVoice: { voice.toggle { isSending } },
                send: { Task { await send() } }
            )
        }
        .background(Spine.Palette.bg)
        .navigationTitle("New thread")
        .onAppear {
            voice.listener.onCommand = { text in
                // Shown in the box while it goes, then sent as typing it would be.
                draft = text
                Task { await send() }
            }
        }
        .onDisappear { voice.switchOff() }
    }

    /// Uploaded with no conversation yet; the first message adopts them.
    private func upload(_ urls: [URL]) async {
        uploading += urls.count
        for url in urls {
            defer { uploading -= 1 }
            do {
                let id = try await ensureConversation()
                staged.append(try await MacImageUpload.upload(url, conversationID: id))
                error = nil
            } catch let failure {
                error = failure.localizedDescription
            }
        }
    }

    private func ensureConversation() async throws -> Int {
        if let conversationID { return conversationID }
        let made = try await APIClient.shared.createConversation(projectID: nil)
        conversationID = made.id
        return made.id
    }

    private func send() async {
        let typed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typed.isEmpty || !staged.isEmpty, !isSending, uploading == 0 else { return }
        // The server answers an image with no words as "What is this?".
        let task = typed.isEmpty ? "What is this?" : typed
        isSending = true
        defer { isSending = false }
        // One owner of the microphone: this screen's is closed before the thread exists. Once the
        // thread has an id it is named as the one that opens with Voice on. Put back below if
        // nothing was started.
        let withVoice = voice.isOn
        if withVoice { voice.switchOff() }
        if let existing = conversationID {
            // Made for the first attachment; the message goes into it.
            // A failed send keeps the box and the thread, so Send again is a retry with the same id (M0.11).
            let key = sendKey.id(for: task, attachmentIDs: staged.map(\.id))
            do {
                _ = try await APIClient.shared.send(message: task, to: existing, attachmentIDs: staged.map(\.id), clientMessageID: key)
                sendKey.sent()
                await state.refresh()
                draft = ""
                staged = []
                conversationID = nil
                error = nil
                if withVoice { VoiceChat.handOffVoice(to: existing) }
                started(existing)
            } catch {
                self.error = error.localizedDescription
                keepVoice(withVoice)
            }
        } else if let id = await state.startThread(task: task) {
            draft = ""
            error = nil
            if withVoice { VoiceChat.handOffVoice(to: id) }
            started(id)
        } else {
            error = state.loadError ?? "Could not start the thread."
            keepVoice(withVoice)
        }
    }

    /// Nothing was started, so no thread was named to take the switch: it stays here, on if it was on.
    private func keepVoice(_ wasOn: Bool) {
        if wasOn, !voice.isOn { voice.toggle { false } }
    }
}
