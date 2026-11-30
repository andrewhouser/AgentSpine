import SwiftUI

/// The thread list, and the compose button that is the reason to open this app on the move.
struct ConversationsView: View {
    @Environment(AppState.self) private var state
    @Environment(Settings.self) private var settings

    @State private var isComposing = false
    @State private var draft = ""
    @State private var isSending = false
    @State private var openThread: Int?
    @State private var newTitle = ""
    @State private var prompt: Prompt?
    /// The project a new task is being composed for, when started from its header's "+".
    @State private var composeProjectID: Int?
    /// Projects folded shut, as comma-separated ids. Kept in defaults so the list opens the
    /// way it was left; a `Set<Int>` is not an `@AppStorage` type, hence the string.
    @AppStorage("conversations-folded-projects") private var foldedRaw = ""
    /// The Ask tab's own search (2026-11-27, section 15, R12): Search was a tab of its own, and on
    /// the web two boxes on one page could not be told apart. Matches show above the threads under
    /// "Said before"; the pencil still starts a new thread.
    @State private var query = ""
    @State private var hits: [SearchHit] = []

    /// Rename and delete share one `.alert`, for the same reason the schedules screen shares
    /// one `.sheet`: two presentation modifiers of the same kind on one view silently do not
    /// both work — the later one wins and the earlier never fires.
    private enum Prompt: Identifiable {
        case delete(Conversation)
        case rename(Conversation)

        var conversation: Conversation {
            switch self {
            case .delete(let c), .rename(let c): return c
            }
        }

        var id: String {
            switch self {
            case .delete(let c): return "delete-\(c.id)"
            case .rename(let c): return "rename-\(c.id)"
            }
        }

        var title: String {
            switch self {
            case .delete: return "Delete this thread?"
            case .rename: return "Rename thread"
            }
        }
    }

    /// Every project with its threads, in the order the server lists projects. Empty ones are
    /// included: their header is where the "+" lives, and a project you cannot start a thread
    /// in is one you cannot get started.
    private var projectSections: [(project: Project, threads: [Conversation])] {
        state.projects.map { project in
            (project, state.conversations.filter { $0.projectID == project.id })
        }
    }

    private var folded: Set<Int> {
        Set(foldedRaw.split(separator: ",").compactMap { Int($0) })
    }

    private func setFolded(_ id: Int, _ isFolded: Bool) {
        var next = folded
        if isFolded { next.insert(id) } else { next.remove(id) }
        foldedRaw = next.sorted().map(String.init).joined(separator: ",")
    }

    /// A project's header: tap the name to fold or unfold its threads, "+" to start one in it.
    @ViewBuilder
    private func header(for project: Project, count: Int) -> some View {
        let isFolded = folded.contains(project.id)
        HStack(spacing: 8) {
            Button {
                withAnimation { setFolded(project.id, !isFolded) }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "chevron.right")
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold))
                        .rotationEffect(.degrees(isFolded ? 0 : 90))
                    Label(project.name, systemImage: "folder")
                    if isFolded && count > 0 {
                        Text("\(count)").foregroundStyle(Spine.Palette.textDim)
                    }
                    if isFolded && state.conversations.contains(where: { $0.projectID == project.id && $0.needsYou }) {
                        AttentionDot()
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(project.name), \(isFolded ? "collapsed" : "expanded")")
            .accessibilityHint("Shows or hides this project's threads")

            Button {
                // Open the section so the thread is there when it is created.
                setFolded(project.id, false)
                composeProjectID = project.id
                draft = ""
                isComposing = true
            } label: {
                Image(systemName: "plus.circle")
            }
            .buttonStyle(.borderless)
            .disabled(!settings.isConfigured)
            .accessibilityLabel("New thread in \(project.name)")
        }
        .textCase(nil)
        .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .subheadline).weight(.semibold))
        .foregroundStyle(Spine.Palette.textDim)
    }

    /// Threads with no project, or whose project this app does not know about.
    private var looseThreads: [Conversation] {
        let known = Set(state.projects.map(\.id))
        return state.conversations.filter { $0.projectID == nil || !known.contains($0.projectID!) }
    }

    /// One thread row. Inside a project's own section the project is the heading, so the row
    /// does not repeat it.
    @ViewBuilder
    private func row(_ conversation: Conversation, showProject: Bool) -> some View {
        NavigationLink(value: conversation.id) {
            HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(conversation.displayTitle)
                    .font(.body.weight(conversation.needsYou ? .semibold : .regular))
                    .lineLimit(2)
                HStack(spacing: 6) {
                    Text(SpineDate.relative(conversation.updated))
                    // The privacy rail (section 15, R10): marked only where the cloud was used.
                    if PrivacyWords.threadWhere(localOnly: conversation.localOnly, projectID: conversation.projectID, ranCloud: conversation.ranCloud) == "Cloud used" {
                        Text("·")
                        Label("cloud", systemImage: "cloud").labelStyle(.titleAndIcon)
                    }
                    if let tier = conversation.tier {
                        Text("·")
                        Text(tier).textCase(.lowercase)
                    }
                    // A thread in a project reads that project's indexed sources,
                    // which changes what its answers are based on. Now that a
                    // thread can be filed into one from this app, the list has to
                    // say which — otherwise the picker sets something invisible.
                    if showProject, let id = conversation.projectID, let name = state.projectNames[id] {
                        Text("·")
                        Label(name, systemImage: "folder")
                            .labelStyle(.titleAndIcon)
                    }
                }
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(Spine.Palette.textDim)
            }
            // Something in this thread is waiting on you — an approval. Open it to answer.
            if conversation.needsYou {
                Spacer(minLength: 0)
                AttentionDot()
            }
            }
        }
        .swipeActions(edge: .trailing) {
            // Archive, not delete, as the swipe's main verb. Archiving is also what
            // folds the thread into cross-conversation memory on the server, so it
            // is the useful one; a destructive swipe on a phone in a pocket is the
            // wrong default. Delete is here too, but behind a confirmation — it
            // takes the thread's photographs off the server's disk with it.
            Button {
                Task {
                    try? await APIClient.shared.archive(conversation.id)
                    await state.refresh()
                }
            } label: {
                Label("Archive", systemImage: "archivebox")
            }
            .tint(.indigo)

            Button(role: .destructive) {
                prompt = .delete(conversation)
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
        .swipeActions(edge: .leading) {
            // The auto-titler names a thread from its first turn and sometimes names
            // it badly; a thread you cannot rename is one you learn to scroll past.
            Button {
                newTitle = conversation.title ?? ""
                prompt = .rename(conversation)
            } label: {
                Label("Rename", systemImage: "pencil")
            }
            .tint(.gray)
        }
        // The swipe is easy to miss, so the same three actions are on a long press.
        .contextMenu {
            Button {
                newTitle = conversation.title ?? ""
                prompt = .rename(conversation)
            } label: {
                Label("Rename", systemImage: "pencil")
            }
            Button {
                Task {
                    try? await APIClient.shared.archive(conversation.id)
                    await state.refresh()
                }
            } label: {
                Label("Archive", systemImage: "archivebox")
            }
            Button(role: .destructive) {
                prompt = .delete(conversation)
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
    }

    var body: some View {
        List {
            if query.trimmingCharacters(in: .whitespaces).count >= 2 {
                Section("Said before") {
                    if hits.isEmpty {
                        Text("Nothing said before matches these words.")
                            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                            .foregroundStyle(Spine.Palette.textDim)
                    }
                    ForEach(hits) { hit in
                        Button {
                            if let id = hit.conversationId { openThread = id }
                        } label: {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(hit.conversationTitle ?? "Untitled conversation").font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body).weight(.semibold))
                                Text("asked: \(hit.task)").font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption)).foregroundStyle(Spine.Palette.textFaint).lineLimit(1)
                                if !SearchWords.matchedLine(hit.matched).isEmpty {
                                    Text(SearchWords.matchedLine(hit.matched)).font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption)).foregroundStyle(Spine.Palette.textFaint)
                                }
                                Text(hit.snippet).font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote)).foregroundStyle(Spine.Palette.textDim).lineLimit(3)
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            if let error = state.loadError {
                Section {
                    ErrorNotice(message: error) { Task { await state.refresh() } }
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                }
            }

            if let cachedAt = state.cachedAt {
                Section {
                    CachedNotice(savedAt: cachedAt) { Task { await state.refresh() } }
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                }
            }
            if state.conversations.isEmpty && state.loadError == nil {
                Section {
                    EmptyNotice(
                        symbol: "bubble.left.and.text.bubble.right",
                        title: state.lastLoaded == nil ? "Loading…" : "No threads yet",
                        detail: "Tap the pencil to give AgentSpine something to do."
                    )
                    .listRowBackground(Color.clear)
                }
            }

            // A project's threads sit under it, as in the web sidebar; everything else follows.
            ForEach(projectSections, id: \.project.id) { section in
                Section {
                    if !folded.contains(section.project.id) {
                        ForEach(section.threads) { row($0, showProject: false) }
                    }
                } header: {
                    header(for: section.project, count: section.threads.count)
                }
            }
            if !looseThreads.isEmpty {
                Section(projectSections.isEmpty ? "" : "Conversations") {
                    ForEach(looseThreads) { row($0, showProject: true) }
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle("AgentSpine")
        .searchable(text: $query, prompt: "Find what was said before")
        // `.task(id:)` cancels the previous search when the text changes, and the sleep makes that a
        // debounce: only a pause in typing reaches the server.
        .task(id: query) {
            try? await Task.sleep(for: .milliseconds(300))
            guard !Task.isCancelled else { return }
            let q = query.trimmingCharacters(in: .whitespaces)
            guard q.count >= 2 else { hits = []; return }
            hits = (try? await APIClient.shared.search(q)) ?? []
        }
        .refreshable { await state.refresh() }
        // Keep the dots current while the list is on screen: a reply finishing, a question
        // being asked. Cancelled when the list goes away, so it costs nothing elsewhere.
        .task {
            if state.needsFullLoad { await state.refresh() }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(15))
                if Task.isCancelled { break }
                await state.refreshConversations()
            }
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    draft = ""
                    composeProjectID = nil
                    isComposing = true
                } label: {
                    Image(systemName: "square.and.pencil")
                }
                .disabled(!settings.isConfigured)
                .accessibilityLabel("New task")
            }
        }
        .sheet(isPresented: $isComposing) {
            NewTaskSheet(draft: $draft, isSending: $isSending, initialProjectID: composeProjectID) { task, projectID, withVoice in
                guard let id = await state.startThread(task: task, projectID: projectID) else { return false }
                // Named before the thread is opened, so only this conversation takes the switch.
                if withVoice { VoiceChat.handOffVoice(to: id) }
                isComposing = false
                openThread = id
                return true
            }
        }
        .navigationDestination(item: $openThread) { id in
            ThreadView(conversationID: id)
        }
        .alert(
            prompt?.title ?? "",
            isPresented: Binding(get: { prompt != nil }, set: { if !$0 { prompt = nil } }),
            presenting: prompt
        ) { prompt in
            switch prompt {
            case .delete(let conversation):
                Button("Cancel", role: .cancel) {}
                Button("Delete", role: .destructive) {
                    Task {
                        try? await APIClient.shared.delete(conversation: conversation.id)
                        await state.refresh()
                    }
                }
            case .rename(let conversation):
                TextField("Title", text: $newTitle)
                Button("Cancel", role: .cancel) {}
                Button("Save") {
                    let title = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !title.isEmpty else { return }
                    Task {
                        try? await APIClient.shared.rename(conversation.id, to: title)
                        await state.refresh()
                    }
                }
            }
        } message: { prompt in
            switch prompt {
            case .delete:
                Text("The turns, the tool calls and any photographs you sent are removed "
                     + "from the server. This cannot be undone — archiving keeps all of it.")
            case .rename:
                Text("The auto-titler names a thread from its first turn. This replaces it.")
            }
        }
    }
}

/// Compose a task.
///
/// Deliberately a sheet with one large field and one button. The thing being typed becomes an
/// instruction to something that can call tools, and the composer that invites a careless
/// one-liner is the composer that gets one.
struct NewTaskSheet: View {
    @Binding var draft: String
    @Binding var isSending: Bool
    /// Preselects the picker when the sheet was opened from a project's own "+".
    var initialProjectID: Int?
    /// True when the thread was started, which is when the Voice switch moves to it.
    /// The last argument says the Voice switch was on, so the caller names the new conversation
    /// as the one that opens with it.
    let send: (String, Int?, Bool) async -> Bool

    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @FocusState private var focused: Bool
    @State private var projectID: Int?
    /// The Voice switch before there is a thread (PLAN-open-work section 17, V4). It owns the
    /// microphone only while this sheet is up: it is closed before the task goes, and the thread
    /// that opens takes the switch over with a microphone of its own.
    @State private var voice = VoiceChat(listener: HandsFree())

    private var projects: [Project] { state.projects }

    private var trimmed: String {
        draft.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                TextField("What should AgentSpine do?", text: $draft, axis: .vertical)
                    .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body))
                    .focused($focused)
                    .frame(minHeight: 120, alignment: .topLeading)

                // Only once there is something to pick. A picker reading "None" on a server
                // with no projects is a control that explains nothing and costs a tap.
                if !projects.isEmpty {
                    Picker("Project", selection: $projectID) {
                        Text("No project").tag(nil as Int?)
                        ForEach(projects) { Text($0.name).tag($0.id as Int?) }
                    }
                    .pickerStyle(.menu)

                    Text("A thread in a project can read that project's indexed sources.")
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(Spine.Palette.textDim)
                }

                Label(
                    "You'll get a notification when it finishes, so you can close the app.",
                    systemImage: "bell.badge"
                )
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(Spine.Palette.textDim)

                voiceRow

                Spacer()
            }
            .padding()
            .navigationTitle("New task")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if isSending {
                        ProgressView()
                    } else {
                        Button("Send") {
                            Task { await submit() }
                        }
                        .disabled(trimmed.isEmpty)
                        .fontWeight(.semibold)
                    }
                }
            }
            .onAppear {
                focused = true
                projectID = initialProjectID
                voice.listener.onCommand = { text in
                    // Shown in the field while it goes, then sent as typing it would be.
                    draft = text
                    Task { await submit() }
                }
            }
            .onDisappear { voice.switchOff() }
            // Foreground only (decided 2026-11-29), the same as in a thread.
            .onChange(of: scenePhase) { _, phase in
                if phase == .background { voice.switchOff() }
            }
        }
    }

    /// Typed or spoken, the task goes the same way. With Voice on, this sheet's microphone is
    /// closed first, so there is one owner at a time, and the thread is told to open with Voice
    /// on. If nothing was started the switch stays here, as it was.
    private func submit() async {
        guard !trimmed.isEmpty, !isSending else {
            // Nothing usable was heard: reopen rather than leave the microphone held.
            if voice.isOn, !isSending { voice.listener.resume() }
            return
        }
        let withVoice = voice.isOn
        if withVoice { voice.switchOff() }
        isSending = true
        let started = await send(trimmed, projectID, withVoice)
        isSending = false
        // Nothing was started, so there is no conversation to name and no note was left.
        if !started, withVoice, !voice.isOn { voice.toggle { false } }
    }

    /// The same switch and the same line as a thread's composer.
    private var voiceRow: some View {
        HStack(spacing: 8) {
            Button {
                voice.toggle { isSending }
            } label: {
                Image(systemName: voice.isOn ? "waveform.circle.fill" : "waveform.circle")
                    .font(.system(size: 22))
                    .foregroundStyle(voice.isOn ? Spine.Palette.accent : Spine.Palette.textDim)
                    .frame(width: 34, height: 34)
            }
            .accessibilityLabel("Voice")
            .accessibilityValue(voice.isOn ? "On" : "Off")
            .accessibilityHint("Say the task instead of typing it, and hear the reply. Everything still appears on screen.")

            if let problem = voice.problem {
                Text(problem)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.warn)
                    .fixedSize(horizontal: false, vertical: true)
            } else if let label = voice.label(thinking: isSending) {
                Label(label, systemImage: "waveform")
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textDim)
                    .accessibilityLabel("Voice: \(label)")
            } else {
                Text("Voice")
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textDim)
            }
        }
    }
}
