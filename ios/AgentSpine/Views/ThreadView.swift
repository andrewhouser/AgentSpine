import PhotosUI
import SwiftUI

/// One thread: the turns so far, the live turn if there is one, and a composer.
///
/// The live turn is the part worth the effort. A cycle on the local model takes minutes, and
/// what happens during those minutes — each tool call and the broker's verdict on it — is the
/// thing this project is actually about. So a turn in flight renders from the SSE stream, and
/// the finished turns render from the thread reload, and the two look the same.
struct ThreadView: View {
    let conversationID: Int

    @Environment(AppState.self) private var state
    @State private var thread: Thread?
    /// Set while `thread` is the phone's saved copy. Nothing on it can be sent or answered.
    @State private var cachedAt: Date?
    @State private var showInspector = false
    @State private var stream = RunStream()
    @State private var nearBottom = true
    /// The run has ended and its saved turn is still loading. The stream keeps drawing it until
    /// then, because dropping it first collapses the scroll height and moves the reader.
    @State private var isSettling = false
    @State private var draft = ""
    /// The thread failing to arrive, shown at the top of an empty scroll.
    @State private var loadError: String?
    /// A send or an upload failing, shown just above the composer — the thread is fine and
    /// full of content, and a notice at the top of it would scroll away unseen while you
    /// sit at the bottom wondering why nothing happened.
    @State private var composerError: String?
    @State private var isSending = false
    /// A stop was asked for and the turn has not ended yet; keeps a second tap from re-sending it.
    @State private var isStopping = false
    @State private var liveTask: String?
    /// When this phone sent the turn in flight; nil when it was started elsewhere.
    @State private var liveSentAt: Date?
    @State private var picked: [PhotosPickerItem] = []
    /// Uploaded and waiting to be sent with the next message. Uploading happens when the
    /// photo is chosen, not on send, so picking three and then writing a question does not
    /// end in a wait.
    @State private var staged: [Attachment] = []
    /// Sent while a turn was running; goes out when it ends (see QueuedMessage).
    @State private var queued: QueuedMessage?
    /// The id of the message being sent, kept while Send is pressed again on the same words (M0.11).
    @State private var sendKey = APIClient.SendKey()
    @State private var uploading = 0
    @State private var dictation = Dictation()
    /// The Voice switch for this thread: the microphone and the reader behind one button.
    @State private var voice = VoiceChat(listener: HandsFree())
    /// Lets "Edit and resend" put the cursor in the box after it fills it.
    @FocusState private var composerFocused: Bool
    @Environment(ReadAloud.self) private var reader
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 18) {
                    // Only a *load* failure belongs here: the thread is empty behind it, so
                    // the top of the scroll is where you are looking. A send or upload
                    // failure goes above the composer instead — see `composer`.
                    if let error = loadError {
                        ErrorNotice(message: error) { Task { await load() } }
                    }
                    if let cachedAt {
                        CachedNotice(savedAt: cachedAt) { Task { await load() } }
                    }
                    if let about = thread?.aboutRun { AboutRunNotice(about: about) }
                    if thread?.conversation.isLocalOnly == true { LocalOnlyNotice() }

                    ForEach(ledgerTurns) { turn in
                        TurnView(
                            turn: turn,
                            projectID: thread?.conversation.projectID,
                            onEdit: editAction(for: turn),
                            onRetry: retryAction(for: turn)
                        )
                        .id("turn-\(turn.id)")
                        // The buttons go under the turn that asked, where you are reading.
                        ForEach(turn.confirmations) { confirmation in
                            ApprovalCard(confirmation: confirmation, answerable: cachedAt == nil) { await afterDecision() }
                                .id("confirmation-\(confirmation.id)")
                        }
                    }

                    if showsLiveTurn {
                        LiveTurnView(task: liveTask ?? "", isDecision: liveIsDecision, stream: stream, since: liveSince)
                            .id("live")
                        ForEach(liveConfirmations) { confirmation in
                            ApprovalCard(confirmation: confirmation, answerable: cachedAt == nil) { await afterDecision() }
                                .id("confirmation-\(confirmation.id)")
                        }
                    }

                    // Questions no turn here raised — the inbox's: a meeting's work items, a
                    // learner's proposal. At the end, where the newest thing in a thread goes.
                    ForEach(thread?.confirmations ?? []) { confirmation in
                        ApprovalCard(confirmation: confirmation, answerable: cachedAt == nil) { await afterDecision() }
                            .id("confirmation-\(confirmation.id)")
                    }

                    // Anchors the scroll so a new event keeps the newest content in view.
                    Color.clear.frame(height: 1).id("bottom").tracksNearScrollBottom($nearBottom)
                }
                .padding(.horizontal)
                .padding(.top, 12)
            }
            .onChange(of: stream.calls.count) { _, _ in
                guard nearBottom else { return }
                withAnimation { proxy.scrollTo("bottom", anchor: .bottom) }
            }
            // A new turn is the reader's own action, so it goes to the end wherever they were.
            .onChange(of: stream.runID) { _, id in
                if id != nil { proxy.scrollTo("bottom", anchor: .bottom) }
            }
            .onChange(of: stream.answerText) { _, text in
                if nearBottom, !text.isEmpty { proxy.scrollTo("bottom", anchor: .bottom) }
            }
            // The first load opens at the end. After that a finished turn must not pull a reader
            // who scrolled up back down (measured on web, 2026-11-23).
            .onChange(of: thread?.turns.count) { old, _ in
                if old == nil || nearBottom { proxy.scrollTo("bottom", anchor: .bottom) }
            }
            .onChange(of: openQuestionCount) { old, new in
                if new > old { withAnimation { proxy.scrollTo("bottom", anchor: .bottom) } }
            }
        }
        .navigationTitle(state.conversations.first { $0.id == conversationID }?.displayTitle ?? thread?.conversation.displayTitle ?? "Thread")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { showInspector = true } label: { Label("Inspector", systemImage: "sidebar.right") }
                    .disabled(thread == nil)
                    .accessibilityHint("Shows models, tokens, tool calls and child runs")
            }
            ToolbarItem(placement: .topBarTrailing) { tierMenu }
        }
        .safeAreaInset(edge: .bottom) { composer }
        .sheet(isPresented: $showInspector) {
            NavigationStack {
                if let thread {
                    ThreadInspectorView(thread: thread)
                        .navigationTitle("Inspector")
                        .navigationBarTitleDisplayMode(.inline)
                        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showInspector = false } } }
                }
            }
            .presentationDetents([.medium, .large])
        }
        .refreshable { await load() }
        .task {
            // Before the load, so a reply that ends during it is still read by the handler below.
            voice.reader = reader
            let startedWithVoice = voice.adoptStartedWithVoice(conversationID: conversationID)
            await load()
            // Started with Voice on and already answered before this screen had it: no stream
            // will end to read the reply and reopen the microphone, so do both here.
            if startedWithVoice, !stream.isLive, !isSettling {
                await voice.replyFinished(reading: thread?.turns.last?.summary) { stream.isLive || isSettling }
            }
        }
        // Read the reply aloud while it is still being written, as the web does. `answerText` is cleared when the
        // final arrives, and by then the stream is no longer live, so that clearing is not taken for "not the answer".
        .onChange(of: stream.answerText) { _, text in
            if stream.isLive { voice.replyPartial(text) }
        }
        .onChange(of: stream.phase) { _, phase in
            // The turn is over: reload so it is rendered from the ledger rather than from a
            // stream that is about to be discarded. The reload is also what picks up anything
            // the stream does not carry — the tier it was sized to, the child runs.
            if !stream.isLive { isStopping = false }
            switch phase {
            case .failed, .finished:
                isSettling = true
                Task {
                    await load()
                    isSettling = false
                    liveTask = nil
                    // Settled before the queued message goes: sending it settles the *next* reply.
                    var toRead: String?
                    if case .finished = phase, voice.speaksReply { toRead = thread?.turns.last?.summary }
                    if let next = queued {
                        queued = nil
                        await deliver(next.text, attachments: next.attachments)
                    }
                    await state.refreshConversations()
                    Task { await state.refreshUntilTitled(conversationID) }
                    await voice.replyFinished(reading: toRead) { stream.isLive || isSettling }
                }
            default:
                break
            }
        }
        // The live turn just asked something: fetch the thread so its buttons appear now,
        // under the turn, rather than when the turn ends.
        .onChange(of: stream.pendingConfirmationIDs) { _, ids in
            guard !ids.isEmpty else { return }
            Task { await load() }
        }
        // A question here was asked or answered somewhere else — a helper of this turn, the
        // lock screen, the dashboard. The list knows first; follow it.
        // Back from the lock screen with this thread open: whatever finished meanwhile is now
        // being read.
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await load() } }
            // Foreground only (decided 2026-11-29): iOS suspends the recorder in the background,
            // so a switch left showing "on" there would be a lie.
            if phase == .background { voice.switchOff() }
        }
        .onChange(of: listedAttention) { _, _ in
            guard !stream.isLive else { return }
            Task { await load() }
        }
        .onDisappear {
            stream.stop()
            voice.switchOff()
            reader.stop()
        }
        .onAppear {
            voice.reader = reader
            voice.listener.onCommand = { text in
                Task { await sendSpoken(text) }
            }
        }
    }

    /// Whether the turn in flight is being drawn from the stream.
    private var showsLiveTurn: Bool { stream.isLive || isSettling || stream.transportNote != nil }

    /// The live run's own row in the ledger, once a reload has fetched it.
    private var liveLedgerTurn: Turn? {
        guard let live = stream.runID else { return nil }
        return thread?.turns.first { $0.id == live }
    }

    /// From the moment of sending when this phone sent it: the server restarts a queued run's own start time.
    private var liveSince: Date? { liveSentAt ?? SpineDate.parse(liveLedgerTurn?.started) }

    /// Open questions the live turn has raised so far.
    private var liveConfirmations: [Confirmation] { liveLedgerTurn?.confirmations ?? [] }

    /// Whether the live turn is the one an Approve/Reject resumed.
    private var liveIsDecision: Bool { liveLedgerTurn?.isDecision ?? false }

    private var openQuestionCount: Int {
        (thread?.turns.reduce(0) { $0 + $1.confirmations.count } ?? 0) + (thread?.confirmations?.count ?? 0)
    }

    /// This thread's count of waiting questions, as the thread list last saw it.
    private var listedAttention: Int {
        state.conversations.first { $0.id == conversationID }?.attention ?? 0
    }

    /// After Approve or Reject: the server may have resumed this conversation with the result.
    /// Reloading picks that turn up as running (see `load`) and streams it.
    private func afterDecision() async {
        await load()
    }

    /// The finished turns, minus the one the live view is already drawing.
    ///
    /// The ledger carries a run from the moment it is created, not from the moment it ends, so
    /// any reload that happens while a run is in flight returns that run as a turn — which is
    /// every time a thread is opened on a run started elsewhere, the first message of a new
    /// thread included. Without this the message would be drawn twice: once as a finished-looking
    /// turn, once above the live step counter.
    private var ledgerTurns: [Turn] {
        let turns = thread?.turns ?? []
        guard showsLiveTurn, let live = stream.runID else { return turns }
        return turns.filter { $0.id != live }
    }

    /// Talk sits where send does while there is nothing to send and no turn to stop.
    private var showsTalk: Bool {
        !voice.isOn && !showsStop && !canSend && dictation.phase == .idle
            && draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && staged.isEmpty && uploading == 0
    }

    /// The Voice switch (PLAN-open-work section 17, V4), turned on. On: the microphone is open and replies are read
    /// aloud, whether the message was spoken or typed. A pill with a word on it, as the send button's stand-in, so
    /// that talking is the obvious thing to do with an empty box.
    private var talkButton: some View {
        Button {
            voice.toggle { stream.isLive || isSettling }
        } label: {
            Label("Talk", systemImage: "waveform")
                .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body).weight(.semibold))
                .foregroundStyle(Spine.Palette.onAccent)
                .padding(.horizontal, 14)
                .frame(height: 34)
                .background(Spine.Palette.accent, in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Talk")
        .accessibilityHint("Talk to it and hear the replies. Everything still appears on screen.")
    }

    /// The Voice switch, turned off: the microphone closes and replies are not read aloud. The run goes on.
    private var endVoiceButton: some View {
        Button {
            voice.toggle { stream.isLive || isSettling }
        } label: {
            Text("End")
                .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body).weight(.semibold))
                .foregroundStyle(Spine.Palette.bg)
                .padding(.horizontal, 16)
                .frame(height: 34)
                .background(Spine.Palette.text, in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("End voice")
        .accessibilityHint("Closes the microphone. Replies are no longer read aloud.")
    }

    /// What voice is doing, and why it is not doing what the switch says when it is not.
    @ViewBuilder
    private var voiceLine: some View {
        if let problem = voice.problem {
            Text(problem)
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(Spine.Palette.warn)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal)
        } else if let label = voice.label(thinking: stream.isLive || isSettling) {
            Label(label, systemImage: "waveform")
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(Spine.Palette.textDim)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal)
                .accessibilityLabel("Voice: \(label)")
        }
    }

    /// Something said to it. It goes as its own message and leaves the box alone: before V4 it was
    /// written over whatever was being typed.
    private func sendSpoken(_ text: String) async {
        if stream.isLive || isSettling {
            queued = (queued ?? QueuedMessage(text: "", attachments: [])).adding(text: text, attachments: [])
            return
        }
        // Not sent: nothing is coming back to reopen the microphone, so reopen it here.
        if !(await deliver(text, attachments: [])) { voice.listener.resume() }
    }

    /// An image with no words is a real message — "what is this?" is very often the
    /// photograph itself — so a staged attachment alone is enough to send. What is not
    /// allowed is sending mid-upload: the id does not exist yet, and the image would be
    /// silently dropped by a turn that then answered as though nothing had been attached.
    private var canSend: Bool {
        let hasText = !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        // Not from a saved copy: nothing is queued, and a reply to an old view of the thread could answer the wrong thing.
        return cachedAt == nil && (hasText || !staged.isEmpty) && !isSending && uploading == 0
    }

    /// Pin the thread to one model. Sizing is a regex and cannot tell that *this* question
    /// is hard, so "use the good model for this whole conversation" has to be sayable.
    private var tierMenu: some View {
        let pinned = thread?.conversation.tier
        return Menu {
            ForEach(Self.tierOptions, id: \.label) { option in
                Button {
                    Task { await setTier(option.value) }
                } label: {
                    if pinned == option.value {
                        Label("\(option.label) · \(option.hint)", systemImage: "checkmark")
                    } else {
                        Text("\(option.label) · \(option.hint)")
                    }
                }
            }
        } label: {
            Image(systemName: pinned == nil ? "cpu" : "cpu.fill")
        }
        .disabled(thread == nil || stream.isLive)
        .accessibilityLabel("Model tier")
    }

    private static let tierOptions: [(hint: String, label: String, value: String?)] = [
        ("Size each turn automatically", "Auto", nil),
        ("Small local model", "Fast", "fast"),
        ("Main local model", "Local", "standard"),
        ("Cloud model, leaves your machine", "Cloud", "deep"),
    ]

    private func setTier(_ tier: String?) async {
        do {
            try await APIClient.shared.setTier(conversationID, to: tier)
            await load()
        } catch {
            composerError = error.localizedDescription
        }
    }

    /// Inside the message box on the right, as in most chat apps: a mic while idle; while
    /// recording, a red stop that finishes the take and puts its transcript in the box.
    private var dictationButton: some View {
        Button {
            Task { await toggleDictation() }
        } label: {
            switch dictation.phase {
            case .idle:
                Image(systemName: "mic")
                    .font(.system(size: 19))
                    .foregroundStyle(Spine.Palette.textDim)
            case .recording:
                Image(systemName: "stop.circle.fill")
                    .font(.system(size: 28))
                    .foregroundStyle(Spine.Palette.danger)
            case .transcribing:
                ProgressView()
            }
        }
        .frame(width: 34, height: 34)
        .disabled(dictation.phase == .transcribing)
        .accessibilityLabel(dictation.phase == .recording ? "Finish dictation" : "Dictate")
    }

    /// Where the text field was, while the mic is open: cancel, the live waveform, the clock.
    private var recordingStrip: some View {
        HStack(spacing: 8) {
            Button {
                dictation.cancel()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Spine.Palette.textDim)
                    .frame(width: 30, height: 30)
            }
            .disabled(dictation.phase != .recording)
            .accessibilityLabel("Discard dictation")

            if dictation.phase == .transcribing {
                Text("Transcribing…")
                    .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body))
                    .foregroundStyle(Spine.Palette.textDim)
                Spacer(minLength: 0)
            } else {
                DictationWaveform(levels: dictation.levels)
                    .frame(height: 22)
                Text(Duration.seconds(Int(dictation.elapsed)).formatted(.time(pattern: .minuteSecond)))
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).monospacedDigit())
                    .foregroundStyle(Spine.Palette.textDim)
            }
        }
        .frame(minHeight: 36)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(dictation.phase == .transcribing ? "Transcribing" : "Recording")
    }

    /// While a turn is running and there is nothing new to send, the send button becomes stop.
    /// With a draft it stays send, which queues the follow-up until the running turn ends.
    private var showsStop: Bool {
        stream.isLive && draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && staged.isEmpty
    }

    private var sendOrStopButton: some View {
        Group {
            if showsStop {
                Button {
                    Task { await stopTurn() }
                } label: {
                    Image(systemName: "stop.circle.fill")
                        .font(.system(size: 30))
                        .foregroundStyle(Spine.Palette.text)
                }
                .disabled(isStopping)
                .accessibilityLabel("Stop this turn")
            } else {
                Button {
                    Task { await send() }
                } label: {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.system(size: 30))
                }
                .disabled(!canSend || dictation.phase != .idle)
                .accessibilityLabel("Send")
            }
        }
        .frame(width: 34, height: 34)
    }

    /// Ask the server to end the running turn. It stops at its next safe point and the stream
    /// ends with status "stopped", which reloads the thread like any other finished turn.
    private func stopTurn() async {
        guard let runID = stream.runID, !isStopping else { return }
        isStopping = true
        do {
            try await APIClient.shared.stopRun(runID)
        } catch {
            isStopping = false
            composerError = error.localizedDescription
        }
    }

    private func toggleDictation() async {
        switch dictation.phase {
        case .idle:
            if let problem = await dictation.start() { composerError = problem }
        case .recording:
            do {
                let text = try await dictation.finish().trimmingCharacters(in: .whitespacesAndNewlines)
                if text.isEmpty {
                    composerError = "Nothing was heard."
                } else {
                    draft = draft.isEmpty ? text : draft + " " + text
                }
            } catch {
                composerError = error.localizedDescription
            }
        case .transcribing:
            break
        }
    }

    private var composer: some View {
        VStack(spacing: 8) {
            voiceLine
            if let composerError {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    Text(composerError)
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    Button {
                        self.composerError = nil
                    } label: {
                        Image(systemName: "xmark").font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                    }
                    .accessibilityLabel("Dismiss this error")
                }
                .foregroundStyle(Spine.Palette.warn)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(Color.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))
                .padding(.horizontal)
            }

            if let queued {
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Sends when this reply ends")
                            .fontWeight(.semibold)
                            .foregroundStyle(Spine.Palette.textDim)
                        Text(queued.preview)
                            .lineLimit(1)
                            .truncationMode(.tail)
                            .foregroundStyle(Spine.Palette.text)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if queued.attachments.isEmpty {
                        Button("Edit") { editQueued() }
                    }
                    Button("Cancel") { self.queued = nil }
                }
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(Spine.Palette.bgInset, in: RoundedRectangle(cornerRadius: 10))
                .padding(.horizontal)
            }

            if !staged.isEmpty || uploading > 0 {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(staged) { attachment in
                            AttachmentImage(attachment: attachment, size: 64, openable: false)
                                .overlay(alignment: .topTrailing) {
                                    Button {
                                        staged.removeAll { $0.id == attachment.id }
                                    } label: {
                                        Image(systemName: "xmark.circle.fill")
                                            .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                                            .symbolRenderingMode(.palette)
                                            .foregroundStyle(.white, .black.opacity(0.5))
                                    }
                                    .padding(3)
                                    .accessibilityLabel("Remove this image")
                                }
                        }
                        // Materialised: ForEach over a live `0..<n` range is the one SwiftUI
                        // explicitly warns about, since the range is not constant data.
                        ForEach(Array(0..<uploading), id: \.self) { _ in
                            ProgressView()
                                .controlSize(.small)
                                .frame(width: 64, height: 64)
                                .background(Spine.Palette.bgInset, in: RoundedRectangle(cornerRadius: 12))
                        }
                    }
                    .padding(.horizontal)
                }
                .frame(height: 64)
            }

            // One rounded box holding everything, mic and send on the right inside it.
            HStack(alignment: .bottom, spacing: 4) {
                if dictation.phase == .idle {
                    PhotosPicker(selection: $picked, maxSelectionCount: 4, matching: .images) {
                        Image(systemName: "photo.on.rectangle.angled")
                            .font(.system(size: 18))
                            .foregroundStyle(Spine.Palette.textDim)
                            .frame(width: 34, height: 34)
                    }
                    .accessibilityLabel("Attach photos")

                    TextField("Reply", text: $draft, axis: .vertical)
                        .focused($composerFocused)
                        .textFieldStyle(.plain)
                        .padding(.vertical, 7)
                        .padding(.horizontal, 4)
                        .lineLimit(1...5)
                        .frame(minHeight: 34)
                } else {
                    recordingStrip
                }

                // Dictation and the Voice switch both want the microphone; the switch has it.
                if !voice.isOn { dictationButton }
                // The Voice switch takes the send button's place (2026-12-10): Talk while there is nothing to send,
                // End while voice is on. It used to be a small icon beside send that was easy to miss.
                if voice.isOn { endVoiceButton }
                if showsTalk {
                    talkButton
                } else if !voice.isOn || canSend || showsStop {
                    sendOrStopButton
                }
            }
            .padding(.horizontal, 6)
            .padding(.vertical, 4)
            .background(Spine.Palette.bgInset, in: RoundedRectangle(cornerRadius: 22))
            .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(Spine.Palette.border, lineWidth: 0.5))
            .padding(.horizontal)
            .onChange(of: dictation.atLimit) { _, hit in
                if hit { Task { await toggleDictation() } }
            }
            .onDisappear { dictation.cancel() }
        }
        // The extra room at the bottom keeps the box off the floating tab bar, which it used to
        // all but touch.
        .padding(.top, 8)
        .padding(.bottom, 14)
        .background(.bar)
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            picked = []
            Task { await upload(items) }
        }
    }

    /// Send each picked image up and keep its id.
    ///
    /// `uploading` is a count rather than a flag so three photos show three placeholders.
    /// A failure names the file and leaves the rest alone — one unreadable image should not
    /// discard the two that travelled fine.
    private func upload(_ items: [PhotosPickerItem]) async {
        uploading += items.count
        for item in items {
            defer { uploading -= 1 }
            do {
                guard let data = try await item.loadTransferable(type: Data.self) else {
                    composerError = "That image could not be read off the phone."
                    continue
                }
                let mime = Self.mime(for: data)
                let uploaded = try await APIClient.shared.uploadAttachment(
                    conversationID: conversationID,
                    data: data,
                    mime: mime,
                    name: item.itemIdentifier
                )
                staged.append(uploaded)
                composerError = nil
            } catch {
                composerError = error.localizedDescription
            }
        }
    }

    /// The format, from the bytes themselves.
    ///
    /// `PhotosPickerItem` does not reliably say, and the server sniffs the content anyway
    /// and refuses anything that is not one of four raster formats — so this only has to be
    /// right enough to not be contradicted. HEIC is what an iPhone camera produces by
    /// default and is the case worth getting right.
    private static func mime(for data: Data) -> String {
        let bytes = [UInt8](data.prefix(12))
        if bytes.starts(with: [0x89, 0x50, 0x4E, 0x47]) { return "image/png" }
        if bytes.starts(with: [0xFF, 0xD8, 0xFF]) { return "image/jpeg" }
        if bytes.count >= 12, Array(bytes[4..<8]) == Array("ftyp".utf8) {
            let brand = String(decoding: bytes[8..<12], as: UTF8.self)
            if brand.hasPrefix("hei") || brand.hasPrefix("mif") { return "image/heic" }
        }
        if bytes.count >= 12,
           Array(bytes[0..<4]) == Array("RIFF".utf8),
           Array(bytes[8..<12]) == Array("WEBP".utf8) { return "image/webp" }
        return "application/octet-stream"
    }

    private func load() async {
        do {
            let loaded = try await APIClient.shared.threadKeepingCopy(conversationID)
            let fresh = loaded.value
            thread = fresh
            cachedAt = loaded.cachedAt
            loadError = nil
            // A saved copy was not read just now, and a turn it shows as running is not known to be running.
            guard loaded.cachedAt == nil else { return }
            // On screen, so read — this is what clears the thread's unread dot everywhere.
            if scenePhase == .active {
                try? await APIClient.shared.markRead(conversationID)
                await state.refreshConversations()
            }
            // A turn still running when the thread loaded — because the task was started from
            // another device, or the app was killed mid-cycle — gets picked up and streamed.
            // Without this, reopening the app during a long run shows a thread that looks stuck.
            if !stream.isLive, let running = fresh.turns.last, running.isRunning {
                liveTask = running.task
                liveSentAt = nil
                stream.start(runID: running.id)
            }
        } catch {
            loadError = error.localizedDescription
        }
    }

    // MARK: - Retry and Edit on your own message

    /// Whether a past message can be sent again. Not while a turn is running (the send would queue
    /// behind it and read as a double-tap), not for the turn an Approve resumed (it is not a
    /// message you wrote), not for an empty one, and never for a message that carried images:
    /// an image binds to one run only once, so a retry would drop it and answer a different
    /// question.
    private func resendable(_ turn: Turn) -> Bool {
        cachedAt == nil && !stream.isLive && !isSending && !turn.isDecision && turn.attachments.isEmpty
            && !(turn.task ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// The long-press actions for a turn, or nil where they cannot work. Built here rather than
    /// inline in the view body, where the ternary closures were too much for the type checker.
    private func editAction(for turn: Turn) -> (() -> Void)? {
        guard resendable(turn) else { return nil }
        return { edit(turn) }
    }

    private func retryAction(for turn: Turn) -> (() -> Void)? {
        guard resendable(turn) else { return nil }
        return {
            Task { await resend(turn) }
        }
    }

    /// Put the message back in the box to change it. It does not overwrite what you have typed.
    private func edit(_ turn: Turn) {
        guard draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            composerError = "Clear the message box first, then choose Edit and resend."
            return
        }
        draft = turn.task ?? ""
        composerFocused = true
    }

    /// Send the same text again as a NEW turn. The earlier reply and its tool calls stay, since
    /// the ledger is append-only. It goes straight to the server without touching the draft or
    /// any staged images.
    private func resend(_ turn: Turn) async {
        let task = (turn.task ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !task.isEmpty, !isSending, !stream.isLive else { return }
        isSending = true
        defer { isSending = false }
        do {
            let started = try await APIClient.shared.send(message: task, to: conversationID, attachmentIDs: [])
            liveTask = task
            liveSentAt = Date()
            stream.start(runID: started.runID)
            composerError = nil
        } catch {
            composerError = error.localizedDescription
        }
    }

    private func send() async {
        let task = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard canSend else { return }
        // Typed mid-turn: wait for the turn instead of starting a second one, which used to
        // swap the live view to the new run and drop the answer still streaming.
        if stream.isLive || isSettling {
            queued = (queued ?? QueuedMessage(text: "", attachments: [])).adding(text: task, attachments: staged)
            draft = ""
            staged = []
            return
        }
        if await deliver(task, attachments: staged) {
            draft = ""
            staged = []
        }
    }

    /// Back into the box to change it. Only offered without images: a staged image cannot be
    /// put back into the picker.
    private func editQueued() {
        guard let q = queued else { return }
        let typed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        draft = typed.isEmpty ? q.text : "\(q.text)\n\n\(draft)"
        queued = nil
        composerFocused = true
    }

    @discardableResult
    private func deliver(_ task: String, attachments: [Attachment]) async -> Bool {
        guard !isSending else { return false }
        isSending = true
        defer { isSending = false }
        // Same words and images as a send that failed: the same id, so if that one did reach the
        // server this answers with its run instead of starting a second (M0.11).
        let key = sendKey.id(for: task, attachmentIDs: attachments.map(\.id))
        do {
            let started = try await APIClient.shared.send(
                message: task,
                to: conversationID,
                attachmentIDs: attachments.map(\.id),
                clientMessageID: key
            )
            sendKey.sent()
            // The server answers an image with no words as "What is this?", so the live
            // turn should say that rather than show an empty bubble.
            liveTask = task.isEmpty ? "What is this?" : task
            liveSentAt = Date()
            stream.start(runID: started.runID)
            composerError = nil
            // Typed or spoken: with the switch on, this reply is read aloud and the microphone
            // is closed until it has been.
            voice.sent()
            return true
        } catch {
            composerError = error.localizedDescription
            return false
        }
    }
}

// MARK: - A finished turn

struct TurnView: View {
    let turn: Turn
    /// The thread's project, so "Save to file" lands in its folder.
    var projectID: Int?
    /// Long-press actions on your message; nil where they cannot work (see `ThreadView.resendable`).
    var onEdit: (() -> Void)?
    var onRetry: (() -> Void)?
    @Environment(ReadAloud.self) private var reader
    @State private var starred: Bool?
    @State private var saving = false
    @State private var fileName = ""
    @State private var notice: String?
    @State private var showContext = false
    @State private var selecting = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            // Images first: they were part of the message, and they read as attached to it
            // rather than to the answer below.
            if !turn.attachments.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(turn.attachments) { AttachmentImage(attachment: $0) }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .trailing)
            }

            if let task = turn.task, !task.isEmpty {
                if turn.isDecision {
                    DecisionNote(text: task)
                } else {
                    ThreadBubble(text: task, onEdit: onEdit, onRetry: onRetry)
                }
            }

            // A failure the turn went on to get past is shown muted (see `RecoveredCalls`).
            let recovered = RecoveredCalls.flags(turn.actions.map { Optional($0.decision) }, turnFailed: turn.status == "failed")
            ForEach(Array(turn.actions.enumerated()), id: \.element.id) { index, action in
                ToolCallRow(
                    tool: action.tool,
                    target: action.target,
                    args: action.args,
                    output: action.output,
                    status: action.status,
                    recovered: recovered[index]
                )
            }

            ForEach(turn.children) { child in
                DelegationRow(child: child)
            }

            // What a knowledge answer rested on (section 15, R5), above the reply it supports.
            if let sources = turn.sources { TurnSourcesView(sources: sources) }

            if let summary = turn.summary, !summary.isEmpty {
                if let card = WeatherCard.of(calls: turn.actions.map { ($0.tool, $0.output, $0.status == .executed) }) {
                    WeatherCardView(card: card)
                }
                // The long-press menu needs selection off (see `MarkdownText`); Select text in it
                // brings selection back in a sheet, for copying part of a reply.
                MarkdownText(summary, selectable: false)
                    .contentShape(Rectangle())
                    .contextMenu {
                        Button {
                            UIPasteboard.general.string = summary
                            notice = "Copied"
                        } label: { Label("Copy", systemImage: "doc.on.doc") }
                        Button { selecting = true } label: { Label("Select text", systemImage: "selection.pin.in.out") }
                        Button {
                            if reader.speaking && reader.current != summary { reader.stop() }
                            reader.toggle(summary)
                        } label: {
                            reader.current == summary && reader.speaking
                                ? Label("Stop reading", systemImage: "stop.circle")
                                : Label("Read aloud", systemImage: "speaker.wave.2")
                        }
                        Divider()
                        replyActions
                    }
            } else if turn.status == "failed" {
                Label("This turn failed.", systemImage: "exclamationmark.triangle")
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.danger)
            }
            if let coverage = turn.coverage, turn.summary?.isEmpty == false {
                CoverageNoteView(coverage: coverage, onAskAgain: onRetry)
            }

            HStack(spacing: 6) {
                Text(SpineDate.timeOfDay(turn.started))
                if let summary = turn.summary, !summary.isEmpty {
                    Spacer()
                    Menu {
                        replyActions
                    } label: {
                        Image(systemName: (starred ?? turn.starred ?? false) ? "star.fill" : "ellipsis.circle")
                    }
                    .accessibilityLabel("Reply actions")
                    Button {
                        if reader.speaking && reader.current != summary { reader.stop() }
                        reader.toggle(summary)
                    } label: {
                        Image(systemName: reader.current == summary && reader.speaking ? "stop.circle" : "speaker.wave.2")
                    }
                    .accessibilityLabel(reader.current == summary && reader.speaking ? "Stop reading" : "Read aloud")
                }
            }
            .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
            .foregroundStyle(Spine.Palette.textFaint)

            // Where it ran (section 15, R10). A turn still running has not been answered anywhere yet.
            if !turn.isRunning { ReplyFootnote(facts: turn.replyFacts) }

            if let notice {
                Text(notice).font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption)).foregroundStyle(Spine.Palette.textDim)
            }
            if let summary = turn.summary, reader.failedText == summary, let error = reader.error {
                Label("Couldn't read this aloud: \(error)", systemImage: "speaker.slash")
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.danger)
            }
        }
        .alert("Save to file", isPresented: $saving) {
            TextField("File name", text: $fileName)
            Button("Save") {
                Task {
                    do {
                        let r = try await APIClient.shared.saveReply(runID: turn.id, name: fileName, projectID: projectID)
                        notice = "Saved to \(r.path)"
                    } catch {
                        notice = error.localizedDescription
                    }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("A bare name goes in the project's folder, or docs/ on the Mac.")
        }
        .sheet(isPresented: $showContext) {
            NavigationStack {
                List(turn.contextUsed ?? [], id: \.self) { Text($0).font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote)) }
                    .navigationTitle("Context used")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showContext = false } } }
            }
            .presentationDetents([.medium, .large])
        }
        .sheet(isPresented: $selecting) {
            NavigationStack {
                ScrollView {
                    MarkdownText(turn.summary ?? "")
                        .padding()
                }
                .navigationTitle("Select text")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { selecting = false } } }
            }
        }
    }

    /// Star, save and context, in both the footer's menu and the reply's long-press menu.
    @ViewBuilder private var replyActions: some View {
        Button {
            let next = !(starred ?? turn.starred ?? false)
            starred = next
            Task { try? await APIClient.shared.star(runID: turn.id, starred: next) }
        } label: {
            Label((starred ?? turn.starred ?? false) ? "Unstar" : "Star", systemImage: (starred ?? turn.starred ?? false) ? "star.slash" : "star")
        }
        Button {
            fileName = "reply-\(turn.id).md"
            saving = true
        } label: {
            Label("Save to file…", systemImage: "square.and.arrow.down")
        }
        if let used = turn.contextUsed, !used.isEmpty {
            Button { showContext = true } label: {
                Label("Context used (\(used.count))", systemImage: "brain")
            }
        }
    }
}

/// A unit this turn delegated to. Collapsed by default: a Dispatch subagent can make a dozen
/// calls of its own and inlining them would bury the turn that asked for the work.
struct DelegationRow: View {
    let child: ChildRun
    @State private var expanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                withAnimation { expanded.toggle() }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "arrow.triangle.branch")
                        .foregroundStyle(.purple)
                    VStack(alignment: .leading, spacing: 2) {
                        let ran = PrivacyWords.servedWhere(cloud: child.served?.cloud, via: child.served?.via)
                        Text([child.agent ?? "subagent", ran].filter { !$0.isEmpty }.joined(separator: " · "))
                            .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold))
                        if let task = child.task {
                            Text(task).font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2)).foregroundStyle(Spine.Palette.textDim).lineLimit(1)
                        }
                    }
                    Spacer()
                    Text("\(child.actions.count)")
                        .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2).monospacedDigit())
                        .foregroundStyle(Spine.Palette.textDim)
                    Image(systemName: expanded ? "chevron.up" : "chevron.down")
                        .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                        .foregroundStyle(Spine.Palette.textFaint)
                }
            }
            .buttonStyle(.plain)

            if expanded {
                ForEach(child.actions) { action in
                    ToolCallRow(
                        tool: action.tool,
                        target: action.target,
                        args: action.args,
                        output: action.output,
                        status: action.status
                    )
                }
                if let summary = child.summary, !summary.isEmpty {
                    MarkdownText(summary, compact: true).foregroundStyle(Spine.Palette.textDim)
                }
            }
        }
        .padding(10)
        .background(Spine.Palette.bgInset, in: RoundedRectangle(cornerRadius: 12))
    }
}
