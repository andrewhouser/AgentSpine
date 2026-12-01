import SwiftUI

/// What a sidebar row selects: one of the sections, or one thread. Threads live in the sidebar
/// under the sections, as in the design, so a single selection covers both.
enum MacSidebarItem: Hashable {
    case section(MacSection)
    case thread(Int)
}

/// The Mac sidebar, in the web sidebar's order since 2026-12-01: the brand, Today and Ask and the
/// pinned sections as full rows, the recent threads, then More, Settings and the connection status
/// at the foot. `docs/archive/PLAN-native-apps-and-ui-refresh.md` ("Mac layout") has the first design.
struct MacSidebar: View {
    @Binding var selection: MacSidebarItem?
    let newThread: () -> Void
    let search: () -> Void

    @Environment(AppState.self) private var state
    @Environment(Settings.self) private var settings
    @Environment(\.openWindow) private var openWindow
    @State private var prompt: ThreadPrompt?
    @State private var newTitle = ""

    /// Rename and delete share one alert: two alert modifiers on one view do not both fire reliably.
    private enum ThreadPrompt: Identifiable {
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
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            places
            Rectangle().fill(Spine.Palette.sidebarLine).frame(height: 1)
            recentHead
            List(selection: $selection) { threadRows }
                .listStyle(.sidebar)
                .scrollContentBackground(.hidden)
                // Only the threads give way when the window is short, as on the web; never to nothing.
                .frame(minHeight: 72)
                // The Delete key on the selected thread asks first, like the menu item.
                .onDeleteCommand {
                    if case .thread(let id) = selection, let c = state.conversations.first(where: { $0.id == id }) {
                        prompt = .delete(c)
                    }
                }
            Rectangle().fill(Spine.Palette.sidebarLine).frame(height: 1)
            VStack(spacing: 2) {
                MacSidebarMenu(part: .folded, selection: $selection)
                SettingsLink {
                    MacSidebarRowLabel(title: "Settings", symbol: "gearshape")
                }
                .buttonStyle(.plain)
                .help("Server, assistant, sidebar menu (⌘,)")
            }
            .padding(.horizontal, 10)
            .padding(.vertical, Spine.Space.sm)
            ConnectionFooter()
        }
        // The sidebar is dark green in both themes (2026-11-26 redesign): every label in it takes the sidebar's
        // light text, so the system list's own rows read on the green too.
        .foregroundStyle(Spine.Palette.sidebarText)
        .background(Spine.Palette.bgSidebar)
        .alert(
            alertTitle,
            isPresented: Binding(get: { prompt != nil }, set: { if !$0 { prompt = nil } }),
            presenting: prompt
        ) { prompt in
            switch prompt {
            case .delete(let conversation):
                Button("Cancel", role: .cancel) {}
                Button("Delete", role: .destructive) {
                    Task {
                        try? await APIClient.shared.delete(conversation: conversation.id)
                        if selection == .thread(conversation.id) { selection = nil }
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
                Text("The turns, the tool calls and any photographs you sent are removed from the server. This cannot be undone. Archiving keeps all of it.")
            case .rename:
                Text("The auto-titler names a thread from its first turn. This replaces it.")
            }
        }
    }

    private var alertTitle: String {
        switch prompt {
        case .delete: return "Delete this thread?"
        case .rename: return "Rename thread"
        case nil: return ""
        }
    }

    // MARK: Header

    /// The brand alone, as on the web. New thread and Search were two wide buttons here until
    /// 2026-12-01; they are now the Ask row and the two small buttons beside "Recent".
    private var header: some View {
        HStack(spacing: Spine.Space.md) {
            SpineMark()
                .fill(Spine.Palette.sidebarText)
                .frame(width: 10, height: 26)
                .accessibilityHidden(true)
            Text("AgentSpine")
                .font(SpineFont.headline(24))
                .foregroundStyle(Spine.Palette.sidebarText)
            Spacer(minLength: 0)
        }
        .padding(.leading, 20)
        .padding(.trailing, Spine.Space.lg)
        .padding(.top, Spine.Space.lg)
        .padding(.bottom, Spine.Space.md + 2)
    }

    /// Today, Ask, then the pinned sections, one to a row: the web's `.places`.
    private var places: some View {
        VStack(spacing: 2) {
            Button {
                selection = .section(.today)
            } label: {
                MacSidebarRowLabel(
                    title: MacSection.today.title, symbol: MacSection.today.symbol,
                    count: TodayStore.shared.screen?.count ?? 0, attention: true,
                    active: selection == .section(.today)
                )
            }
            .buttonStyle(.plain)
            .help(MacSection.today.hint)

            // Ask is a new thread here: the threads are listed just below, and ⌘K searches them.
            // The selection is nil only while the new-thread screen is up (MacRootView).
            Button(action: newThread) {
                MacSidebarRowLabel(title: "Ask", symbol: "bubble.left", active: selection == nil)
            }
            .buttonStyle(.plain)
            .keyboardShortcut("n", modifiers: .command)
            .disabled(!settings.isConfigured)
            .help("Ask anything in a new thread (⌘N)")

            MacSidebarMenu(part: .pinned, selection: $selection)
        }
        .padding(.horizontal, 10)
        .padding(.bottom, Spine.Space.md + 2)
    }

    /// "RECENT" with search and new-thread at its right, as the web has its plus.
    private var recentHead: some View {
        HStack(spacing: Spine.Space.xs) {
            Text("RECENT")
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold))
                .tracking(1.4)
                .foregroundStyle(Spine.Palette.sidebarDim)
            Spacer(minLength: 0)
            Button(action: search) {
                Image(systemName: "magnifyingglass").frame(width: 22, height: 22).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .keyboardShortcut("k", modifiers: .command)
            .disabled(!settings.isConfigured)
            .help("Search threads (⌘K)")
            .accessibilityLabel("Search threads")
            Button(action: newThread) {
                Image(systemName: "plus").frame(width: 22, height: 22).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(!settings.isConfigured)
            .help("New thread (⌘N)")
            .accessibilityLabel("New thread")
        }
        .foregroundStyle(Spine.Palette.sidebarDim)
        .padding(.leading, 22)
        .padding(.trailing, Spine.Space.lg)
        .padding(.top, Spine.Space.lg)
        .padding(.bottom, 2)
    }

    // MARK: Rows

    @ViewBuilder private var threadRows: some View {
        if !settings.isConfigured {
            Text("Add your server in Settings (⌘,).")
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(Spine.Palette.sidebarDim)
            SettingsLink { Text("Open Settings…") }
                .buttonStyle(.link)
        } else if let error = state.loadError, state.conversations.isEmpty {
            Text(error)
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(Spine.Palette.sidebarDim)
            Button("Try again") { Task { await state.refresh() } }
                .buttonStyle(.link)
        } else if state.conversations.isEmpty && state.lastLoaded != nil {
            Text("No threads yet. Start one and it shows up here.")
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(Spine.Palette.sidebarDim)
        } else {
            ForEach(state.conversations) { conversation in
                threadRow(conversation)
                    .tag(MacSidebarItem.thread(conversation.id))
                    .contextMenu {
                        Button("Open in New Window") { openWindow(id: "thread", value: conversation.id) }
                        Divider()
                        Button("Rename…") {
                            newTitle = conversation.title ?? ""
                            prompt = .rename(conversation)
                        }
                        Button("Archive") {
                            Task {
                                try? await APIClient.shared.archive(conversation.id)
                                if selection == .thread(conversation.id) { selection = nil }
                                await state.refresh()
                            }
                        }
                        Button("Delete…", role: .destructive) { prompt = .delete(conversation) }
                    }
            }
        }
    }

    private func threadRow(_ conversation: Conversation) -> some View {
        HStack(spacing: Spine.Space.sm) {
            // Hollow amber: a question is waiting on you. Solid accent: a reply you have not
            // read. A shape difference as well as a colour one, as on the phone.
            Group {
                if conversation.isWaiting {
                    AttentionDot()
                } else if conversation.isUnread {
                    Circle().fill(Spine.Palette.accent).frame(width: 8, height: 8)
                        .accessibilityLabel("Unread reply")
                } else {
                    Color.clear.frame(width: 8, height: 8)
                }
            }
            Text(conversation.displayTitle)
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote)
                    .weight(conversation.needsYou ? .semibold : .regular))
                .lineLimit(1)
                .foregroundStyle(Spine.Palette.sidebarText)
            Spacer(minLength: Spine.Space.xs)
            // The privacy rail (section 15, R10): marked only where the cloud was used.
            if PrivacyWords.threadWhere(localOnly: conversation.localOnly, projectID: conversation.projectID, ranCloud: conversation.ranCloud) == "Cloud used" {
                Image(systemName: "cloud")
                    .font(.caption2)
                    .foregroundStyle(Spine.Palette.accent)
                    .help("A turn here was answered by the cloud model")
            }
            Text(SpineDate.relative(conversation.updated))
                .font(SpineFont.mono(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(Spine.Palette.sidebarDim)
        }
        .accessibilityElement(children: .combine)
    }
}

/// The foot of the sidebar: whether the server answers, how long it took, and where it is.
///
/// The first line is the *server's* round trip (`/api/status`, the same cheapest authenticated
/// route the Settings test uses). Under it, the model host as the server sees it: `/api/status`
/// carries a cached probe of the host, so this app never talks to the model host itself.
private struct ConnectionFooter: View {
    @Environment(AppState.self) private var state
    @Environment(Settings.self) private var settings
    @Environment(\.scenePhase) private var scenePhase

    @State private var reachable: Bool?
    @State private var milliseconds: Int?
    @State private var modelHost: ModelHostStatus?

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
                Circle().fill(dotColor).frame(width: 8, height: 8)
                Text(label)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.sidebarDim)
                Spacer()
                if reachable == true, let milliseconds {
                    Text("\(milliseconds) ms")
                        .font(SpineFont.mono(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(Spine.Palette.sidebarDim)
                }
            }
            if reachable == true, let modelHost {
                HStack(spacing: 6) {
                    Circle().fill(modelHost.ok ? Spine.Palette.ok : Spine.Palette.attention).frame(width: 8, height: 8)
                    Text(modelHost.ok ? "Model host connected" : "Model host not answering")
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(Spine.Palette.sidebarDim)
                    Spacer()
                    if modelHost.ok, let ms = modelHost.ms {
                        Text("\(ms) ms")
                            .font(SpineFont.mono(Spine.TypeSize.caption, relativeTo: .caption))
                            .foregroundStyle(Spine.Palette.sidebarDim)
                    }
                }
            }
            if let host = settings.baseURL?.host {
                Text(host)
                    .font(SpineFont.mono(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.sidebarDim)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
        }
        .padding(.horizontal, Spine.Space.md)
        .padding(.vertical, Spine.Space.sm)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .top) { Divider() }
        .accessibilityElement(children: .combine)
        // Restarts when the address, the token or the window's activity changes; it is cancelled
        // with the view, so a background window does not keep polling.
        .task(id: "\(settings.rawBaseURL)|\(settings.token)|\(scenePhase == .active)") {
            guard settings.isConfigured, scenePhase == .active else { reachable = nil; return }
            while !Task.isCancelled {
                await probe()
                try? await Task.sleep(for: .seconds(30))
            }
        }
    }

    private var label: String {
        switch reachable {
        case .some(true): return "Server connected"
        case .some(false): return "Can't reach server"
        case .none: return settings.isConfigured ? "Checking…" : "Not connected"
        }
    }

    private var dotColor: Color {
        switch reachable {
        case .some(true): return Spine.Palette.ok
        case .some(false): return Spine.Palette.attention
        case .none: return Spine.Palette.sidebarDim
        }
    }

    private func probe() async {
        let start = ContinuousClock.now
        do {
            let status = try await APIClient.shared.status()
            state.openTaskCount = status.tasks
            state.scheduleCount = status.schedules
            state.cloud = status.cloud
            modelHost = status.model
            let elapsed = start.duration(to: .now).components
            milliseconds = Int(elapsed.seconds * 1000 + elapsed.attoseconds / 1_000_000_000_000_000)
            reachable = true
        } catch {
            // URLSession reports a cancelled request as URLError, not CancellationError, so ask
            // the task: a window going inactive must not flash "Can't reach server".
            if Task.isCancelled { return }
            reachable = false
        }
    }
}
