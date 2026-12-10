import SwiftUI
import UniformTypeIdentifiers

/// The message box under a thread. Return sends, Shift-Return starts a new line, as in a chat.
struct MacComposer: View {
    @Binding var draft: String
    var placeholder = "Message"
    var isBusy = false
    var isDisabled = false
    var error: String?
    /// Images already uploaded and waiting to go with the next message.
    var staged: [Attachment] = []
    /// Uploads in flight, so three dropped files show three placeholders and Send waits.
    var uploading = 0
    /// Files chosen with the button or dropped on the box. The thread view uploads them.
    var attach: ([URL]) -> Void = { _ in }
    var removeStaged: (Attachment) -> Void = { _ in }
    /// Bump this to put the cursor in the box (after "Edit and resend" fills it).
    var focusRequest = 0
    /// Set while a turn is running: the send button becomes stop, and Escape presses it. Stays
    /// enabled while the rest of the box is disabled, since stopping is the one thing to do then.
    var stop: (() -> Void)?
    var isStopping = false
    /// A message waiting for the running turn to end, as one line, with ways to change it.
    /// Edit is nil when the message carries images (they cannot go back into the picker).
    var queued: String?
    var editQueued: (() -> Void)?
    var cancelQueued: () -> Void = {}
    /// The Voice switch (PLAN-open-work section 17, V4). Nil where there is no thread to talk in
    /// yet, which hides the button.
    var voiceOn: Bool?
    /// What voice is doing ("Listening", "Speaking"), shown only while the switch is on.
    var voiceLabel: String?
    /// Why voice is not doing what the switch says. Never the reply's text: that is in the thread.
    var voiceProblem: String?
    var toggleVoice: () -> Void = {}
    let send: () -> Void

    @State private var choosing = false
    @State private var dropTargeted = false

    @FocusState private var focused: Bool

    /// The height of the box's first line (one line of text plus its padding). The buttons are
    /// centred in that, not on the whole box, so they stay level with the first line as the
    /// field grows to several.
    @ScaledMetric(relativeTo: .body) private var textLine: CGFloat = 20
    private var firstLine: CGFloat { textLine + 2 * (Spine.Space.sm + 2) }

    /// Talk sits where send does while voice is off and there is nothing to send and no turn to stop.
    private var showsTalk: Bool {
        voiceOn == false && stop == nil && !isBusy && uploading == 0 && staged.isEmpty
            && draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var canSend: Bool {
        let hasText = !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return !isBusy && !isDisabled && uploading == 0 && (hasText || !staged.isEmpty)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.sm) {
            if let error {
                Text(error)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.danger)
            }
            if let voiceProblem {
                Text(voiceProblem)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.warn)
            } else if let voiceLabel {
                Label(voiceLabel, systemImage: "waveform")
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textDim)
                    .accessibilityLabel("Voice: \(voiceLabel)")
            }
            if let queued {
                HStack(spacing: Spine.Space.sm) {
                    Text("Sends when this reply ends")
                        .fontWeight(.semibold)
                        .foregroundStyle(Spine.Palette.textDim)
                    Text(queued)
                        .lineLimit(1)
                        .truncationMode(.tail)
                        .foregroundStyle(Spine.Palette.text)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if let editQueued {
                        Button("Edit", action: editQueued).buttonStyle(.borderless)
                    }
                    Button("Cancel", action: cancelQueued).buttonStyle(.borderless)
                }
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .padding(.horizontal, Spine.Space.sm)
                .padding(.vertical, Spine.Space.xs)
                .background(Spine.Palette.bgInset, in: RoundedRectangle(cornerRadius: 8))
            }
            if !staged.isEmpty || uploading > 0 {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Spine.Space.sm) {
                        ForEach(staged) { attachment in
                            MacAttachmentImage(attachment: attachment, size: 64)
                                .overlay(alignment: .topTrailing) {
                                    Button { removeStaged(attachment) } label: {
                                        Image(systemName: "xmark.circle.fill")
                                            .symbolRenderingMode(.palette)
                                            .foregroundStyle(.white, .black.opacity(0.6))
                                    }
                                    .buttonStyle(.plain)
                                    .padding(3)
                                    .accessibilityLabel("Remove image")
                                }
                        }
                        ForEach(0..<uploading, id: \.self) { _ in
                            ProgressView().controlSize(.small)
                                .frame(width: 64, height: 64)
                                .background(Spine.Palette.bgInset, in: RoundedRectangle(cornerRadius: 8))
                        }
                    }
                }
            }
            HStack(alignment: .top, spacing: Spine.Space.sm) {
                Button { choosing = true } label: {
                    Image(systemName: "photo.on.rectangle.angled").font(.system(size: 20))
                        .frame(height: firstLine)
                }
                .buttonStyle(.plain)
                .foregroundStyle(Spine.Palette.textDim)
                .disabled(isDisabled)
                .help("Attach images")
                .accessibilityLabel("Attach images")

                TextField(placeholder, text: $draft, axis: .vertical)
                    .textFieldStyle(.plain)
                    .lineLimit(1...8)
                    .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body))
                    .focused($focused)
                    .onSubmit { if canSend { send() } }
                    .padding(.horizontal, Spine.Space.md)
                    .padding(.vertical, Spine.Space.sm + 2)
                    .background(Spine.Palette.bgElevated, in: RoundedRectangle(cornerRadius: Spine.Radius.lg))
                    .overlay(RoundedRectangle(cornerRadius: Spine.Radius.lg).strokeBorder(Spine.Palette.borderStrong, lineWidth: 0.5))

                // The Voice switch takes the send button's place (2026-12-10), as on the web and the iPhone: Talk
                // while there is nothing to send, End while voice is on. It used to be a small icon beside send.
                if voiceOn == true {
                    Button(action: toggleVoice) {
                        Text("End")
                            .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body).weight(.semibold))
                            .foregroundStyle(Spine.Palette.bg)
                            .padding(.horizontal, 16)
                            .frame(height: 30)
                            .background(Spine.Palette.text, in: Capsule())
                    }
                    .frame(height: firstLine)
                    .buttonStyle(.plain)
                    .help("End voice: the microphone closes and replies are not read aloud")
                    .accessibilityLabel("End voice")
                }

                if let stop {
                    Button(action: stop) {
                        if isStopping {
                            ProgressView().controlSize(.small)
                        } else {
                            Image(systemName: "stop.circle.fill").font(.system(size: 26))
                        }
                    }
                    .frame(height: firstLine)
                    .buttonStyle(.plain)
                    .foregroundStyle(Spine.Palette.text)
                    .disabled(isStopping)
                    .keyboardShortcut(.escape, modifiers: [])
                    .help("Stop this turn (Esc)")
                    .accessibilityLabel("Stop this turn")
                }
                if showsTalk {
                    Button(action: toggleVoice) {
                        Label("Talk", systemImage: "waveform")
                            .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body).weight(.semibold))
                            .foregroundStyle(Spine.Palette.onAccent)
                            .padding(.horizontal, 14)
                            .frame(height: 30)
                            .background(Spine.Palette.accent, in: Capsule())
                    }
                    .frame(height: firstLine)
                    .buttonStyle(.plain)
                    .disabled(isDisabled)
                    .help("Talk: it listens, answers aloud, and writes everything here too")
                    .accessibilityLabel("Talk")
                }
                // While a turn runs, send appears beside stop once there is something to queue. With voice on and
                // nothing typed, End stands alone.
                if !showsTalk, stop == nil || canSend, voiceOn != true || canSend {
                Button(action: send) {
                    if isBusy {
                        ProgressView().controlSize(.small)
                    } else {
                        Image(systemName: "arrow.up.circle.fill").font(.system(size: 26))
                    }
                }
                .frame(height: firstLine)
                .buttonStyle(.plain)
                .foregroundStyle(canSend ? Spine.Palette.accent : Spine.Palette.textFaint)
                .disabled(!canSend)
                .help(stop == nil ? "Send (Return)" : "Queue: sends when this reply ends (Return)")
                .accessibilityLabel(stop == nil ? "Send" : "Queue message")
                }
            }
        }
        .padding(Spine.Space.md)
        .background(Spine.Palette.bg)
        .overlay {
            if dropTargeted {
                RoundedRectangle(cornerRadius: Spine.Radius.lg)
                    .strokeBorder(Spine.Palette.accent, style: StrokeStyle(lineWidth: 2, dash: [6]))
                    .padding(4)
            }
        }
        .dropDestination(for: URL.self) { urls, _ in
            guard !isDisabled else { return false }
            attach(urls.filter(\.isFileURL))
            return true
        } isTargeted: { dropTargeted = $0 }
        .fileImporter(isPresented: $choosing, allowedContentTypes: [.image], allowsMultipleSelection: true) { result in
            if case .success(let urls) = result { attach(urls) }
        }
        .onAppear { focused = true }
        .onChange(of: focusRequest) { _, _ in focused = true }
    }
}
