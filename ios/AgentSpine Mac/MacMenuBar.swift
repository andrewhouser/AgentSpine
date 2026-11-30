import AppKit
import SwiftUI

/// Pending approvals for the menu bar. The phone gets these from its thread; the menu bar has
/// no thread open, so it asks the confirmation queue directly. Approve and Reject go through
/// `AppState.answer`, the same path as the thread's card — nothing new can write.
@MainActor
@Observable
final class MacApprovalWatcher {
    private(set) var pending: [Confirmation] = []
    private var polling = false
    /// Approvals already seen, so a notification fires once per approval. The first answer after
    /// launch only seeds this: whatever was already waiting when the app opened is not news.
    private var seen: Set<Int> = []
    private var seeded = false
    /// The newest outbox id this app has dealt with. Nil until the first poll, which only seeds it:
    /// what was sent before the app opened is not news.
    private var lastBanner: Int?

    func refresh() async {
        guard Settings.shared.isConfigured else {
            pending = []
            return
        }
        if let fresh = try? await APIClient.shared.confirmations(state: "pending") {
            let waiting = fresh.filter(\.isPending)
            let unseen = waiting.filter { !seen.contains($0.id) }
            seen.formUnion(waiting.map(\.id))
            pending = waiting
            if seeded {
                for confirmation in unseen { await MacNotifier.shared.approvalWaiting(confirmation) }
            }
            seeded = true
            await MacNotifier.shared.retire(keeping: Set(waiting.map(\.id)))
        }
        await showServerBanners()
    }

    /// Banners the server left for the Mac app. With MAC_BANNER=osascript the server shows them
    /// itself and `mode` says so, so this only keeps its place.
    private func showServerBanners() async {
        guard let poll = try? await APIClient.shared.macBanners(after: lastBanner) else { return }
        if poll.mode == "app" {
            for banner in poll.banners { await MacNotifier.shared.banner(banner) }
        }
        lastBanner = max(lastBanner ?? 0, poll.banners.last?.id ?? 0, lastBanner == nil ? poll.latest : 0)
    }

    /// Re-ask every 30 seconds while the app runs, so the count in the menu bar is not stale.
    /// One loop only, however many times the label appears.
    func startPolling(_ state: AppState) async {
        guard !polling else { return }
        polling = true
        defer { polling = false }
        while !Task.isCancelled {
            await refresh()
            await state.refreshConversations()
            // Today's count is the one number (section 15, R10): the Dock badge, the iPhone badge, and here.
            await TodayStore.shared.load()
            try? await Task.sleep(for: .seconds(30))
        }
    }

    func drop(_ id: Int) { pending.removeAll { $0.id == id } }
}

/// The icon in the menu bar: the thread glyph, and a count when something is waiting on you.
struct MacMenuBarLabel: View {
    @Environment(AppState.self) private var state
    @Environment(MacApprovalWatcher.self) private var watcher

    private let recorder = MacRecorder.shared
    /// What needs you: Today's count, the same number as the Dock badge and the iPhone's icon (section 15,
    /// R10). Before Today has loaded once, the older reckoning stands in so the icon is never blank.
    private var waiting: Int { TodayStore.shared.screen?.count ?? max(state.waitingThreads, watcher.pending.count) }

    var body: some View {
        HStack(spacing: 3) {
            if recorder.isRecording {
                // Static on purpose. The menu bar draws this label as a status item, and a
                // TimelineView in it (a ticking clock) is a known way to hang the app. The
                // clock lives in the panel that opens from the icon. It is a template image
                // too, so colour would not show: a distinct glyph says "recording".
                Image(systemName: "record.circle.fill")
            } else {
                Image(nsImage: SpineMenuMark.image)
                if waiting > 0 { Text("\(waiting)") }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
            recorder.isRecording ? "AgentSpine, recording a meeting"
                : waiting > 0 ? "AgentSpine, \(waiting) waiting for you" : "AgentSpine"
        )
        .task { await watcher.startPolling(state) }
    }
}

/// What opens from the icon: a line to start a thread, the approvals waiting, and the threads
/// with something for you.
struct MacMenuBarContent: View {
    @Environment(AppState.self) private var state
    @Environment(Settings.self) private var settings
    @Environment(MacApprovalWatcher.self) private var watcher
    @Environment(MacThreadHub.self) private var hub
    @Environment(\.openWindow) private var openWindow

    @State private var draft = ""
    @State private var sending = false
    @State private var error: String?
    @State private var answering: Set<Int> = []
    @State private var viewID = UUID()
    /// The Voice switch for the quick ask (PLAN-open-work section 17, V4). It owns the microphone
    /// only while the menu is open: it is closed before a thread is started, and that thread's
    /// window opens its own with the switch on.
    @State private var voice = VoiceChat(listener: MacHandsFree())

    private var waitingThreads: [Conversation] {
        let asking = Set(watcher.pending.compactMap(\.conversationID))
        return state.conversations.filter { $0.needsYou && !asking.contains($0.id) }.prefix(5).map { $0 }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.md) {
            if !settings.isConfigured {
                Text("Add the server address and token in Settings (⌘,).")
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.textDim)
            } else {
                MacRecordingPanel()
                capture
                if let error {
                    Text(error)
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(Spine.Palette.danger)
                }
                if !watcher.pending.isEmpty {
                    section("Approvals waiting") {
                        ForEach(watcher.pending) { approval in approvalRow(approval) }
                    }
                }
                if !waitingThreads.isEmpty {
                    section("Threads") {
                        ForEach(waitingThreads) { thread in
                            Button { open(thread.id) } label: {
                                HStack(spacing: Spine.Space.sm) {
                                    AttentionDot()
                                    Text(thread.displayTitle).lineLimit(1)
                                    Spacer(minLength: 0)
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                if watcher.pending.isEmpty && waitingThreads.isEmpty {
                    Text("Nothing is waiting on you.")
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                        .foregroundStyle(Spine.Palette.textDim)
                }
            }
            Divider()
            HStack {
                Button("Open AgentSpine") { showMainWindow() }
                Spacer()
                Button("Quit") { NSApplication.shared.terminate(nil) }
            }
            .buttonStyle(.plain)
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
            .foregroundStyle(Spine.Palette.textDim)
        }
        .padding(Spine.Space.md)
        .frame(width: 340)
        .task { await watcher.refresh() }
        .task {
            // What is heard goes the way a typed line does.
            voice.listener.onCommand = { text in
                draft = text
                Task { await send() }
            }
        }
        // The menu closing is leaving the screen: nothing listens from a menu nobody can see.
        .onDisappear { voice.switchOff() }
    }

    // MARK: - Pieces

    private var capture: some View {
        VStack(alignment: .leading, spacing: Spine.Space.xs) {
            HStack(spacing: Spine.Space.sm) {
                TextField("Start a thread…", text: $draft)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit { Task { await send() } }
                    .disabled(sending)
                if sending { ProgressView().controlSize(.small) }
                Button {
                    voice.toggle { sending }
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
            } else if let label = voice.label(thinking: sending) {
                Label(label, systemImage: "waveform")
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textDim)
                    .accessibilityLabel("Voice: \(label)")
            }
        }
    }

    private func section(_ title: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Spine.Space.sm) {
            Text(title.uppercased())
                .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2).weight(.semibold))
                .foregroundStyle(Spine.Palette.textFaint)
            content()
        }
    }

    private func approvalRow(_ approval: Confirmation) -> some View {
        VStack(alignment: .leading, spacing: Spine.Space.xs) {
            Text(approval.summary)
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                .foregroundStyle(Spine.Palette.text)
                .lineLimit(3)
            HStack(spacing: Spine.Space.sm) {
                Text(approval.tool)
                    .font(SpineFont.mono(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textDim)
                Spacer(minLength: 0)
                if let id = approval.conversationID {
                    Button("Open") { open(id) }.buttonStyle(.link)
                }
                Button("Reject") { Task { await decide(approval, approve: false) } }
                Button("Approve") { Task { await decide(approval, approve: true) } }
                    .buttonStyle(.borderedProminent)
            }
            .controlSize(.small)
            .disabled(answering.contains(approval.id))
        }
        .padding(Spine.Space.sm)
        .background(Spine.Palette.bgElevated, in: RoundedRectangle(cornerRadius: Spine.Radius.md))
    }

    // MARK: - Actions

    private func send() async {
        let task = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !task.isEmpty, !sending else {
            // Nothing usable was heard: reopen rather than leave the microphone held.
            if voice.isOn, !sending { voice.listener.resume() }
            return
        }
        sending = true
        defer { sending = false }
        // One owner of the microphone: this one is closed before the thread exists.
        let withVoice = voice.isOn
        if withVoice { voice.switchOff() }
        if let id = await state.startThread(task: task) {
            draft = ""
            error = nil
            // Named before its window opens, so only this thread takes the switch.
            if withVoice { VoiceChat.handOffVoice(to: id) }
            open(id)
        } else {
            error = state.loadError ?? "Could not start the thread."
            // Nothing was started, so no thread was named: the switch stays here, on as it was.
            if withVoice, !voice.isOn { voice.toggle { false } }
        }
    }

    private func decide(_ approval: Confirmation, approve: Bool) async {
        answering.insert(approval.id)
        defer { answering.remove(approval.id) }
        do {
            try await state.answer(approval, approve: approve)
            watcher.drop(approval.id)
            if let thread = approval.conversationID { hub.nudge(thread, from: viewID) }
            error = nil
            await watcher.refresh()
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// A thread opens in its own window, which brings the app forward.
    private func open(_ id: Int) {
        openWindow(id: "thread", value: id)
        NSApplication.shared.activate(ignoringOtherApps: true)
    }

    private func showMainWindow() {
        openWindow(id: "main")
        NSApplication.shared.activate(ignoringOtherApps: true)
    }
}
