import AVKit
import ImageIO
import Observation
#if os(iOS)
import PhotosUI
#endif
import SwiftUI
import UniformTypeIdentifiers

/// A light client list, the next thing to do for each, and where the last 30 days went.
struct ClientsView: View {
    @State private var clients: [Client] = []
    @State private var totals: [TimeTotal] = []
    @State private var loaded = false
    @State private var loadError: String?
    @State private var actionError: String?
    @State private var adding = false
    @State private var newName = ""
    // Prospects (PLAN-open-work section 14, U4): ranked by the server, every sentence made there.
    @State private var prospects: [Client] = []
    /// For each row's project menu (U6). Nil until loaded, so no menu offers "No project" alone.
    @State private var projects: [Project]?
    @State private var pasting = false
    @State private var pasteText = ""
    /// What the last paste did, or what an outreach request started. Shown once, then cleared.
    @State private var notice: String?
    /// The prospect being audited or drafted for, so its row can say so.
    @State private var busyID: Int?

    /// Everyone who is not a prospect. Prospects have their own section, in ranked order.
    private var others: [Client] { clients.filter { !$0.isProspect } }

    var body: some View {
        List {
            if let loadError {
                ErrorNotice(message: loadError) { Task { await load() } }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
            }

            if !totals.isEmpty {
                Section("Last 30 days") {
                    ForEach(totals, id: \.self) { t in
                        HStack {
                            Text(t.client ?? "(no client)")
                            Spacer()
                            Text(t.label).foregroundStyle(Spine.Palette.textDim).monospacedDigit()
                        }
                    }
                }
            }

            if !prospects.isEmpty {
                Section {
                    ForEach(prospects) { p in prospectRow(p) }
                } header: {
                    Text("Prospects")
                } footer: {
                    Text("Ranked by what a look at each website found. Audit and Draft outreach are in each row's menu. Nothing is sent.")
                }
            }

            if clients.isEmpty && loadError == nil {
                EmptyNotice(
                    symbol: "person.crop.rectangle.stack",
                    title: loaded ? "No clients yet" : "Loading…",
                    detail: "Tell it in a thread — \"log 2 hours for Acme\" — or tap + to add one."
                )
                .listRowBackground(Color.clear)
            }

            Section(others.isEmpty ? "" : "Clients") {
                ForEach(others) { c in
                    VStack(alignment: .leading, spacing: 3) {
                        HStack {
                            Text(c.name).font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body).weight(.semibold))
                            Text(c.statusLabel ?? c.status)
                                .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                                .padding(.horizontal, 7).padding(.vertical, 2)
                                .background(.quaternary, in: Capsule())
                        }
                        if let next = c.nextAction {
                            let by = SpineDate.parse(c.nextActionDue).map {
                                " (by \($0.formatted(date: .abbreviated, time: .omitted)))"
                            } ?? ""
                            Label("\(next)\(by)", systemImage: "arrow.turn.down.right")
                                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote)).foregroundStyle(Spine.Palette.textDim)
                        }
                        if let email = c.email { Text(email).font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption)).foregroundStyle(Spine.Palette.textFaint) }
                        if let notes = c.notes, !notes.isEmpty {
                            Text(notes).font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption)).foregroundStyle(Spine.Palette.textDim).lineLimit(3)
                        }
                        projectMenu(c)
                        // Keyed on the project too, so choosing one loads its commitments.
                        ClientCommitmentsView(clientID: c.id).id("\(c.id)-\(c.projectID ?? 0)")
                    }
                    .swipeActions(edge: .trailing) {
                        Button(role: .destructive) {
                            Task { await remove(c) }
                        } label: {
                            Label("Delete", systemImage: "trash")
                        }
                    }
                }
            }
        }
        .navigationTitle("Clients")
        .refreshable { await load() }
        .task { await load() }
        .toolbar {
            ToolbarItem(placement: .spineTrailing) {
                Button { adding = true } label: { Image(systemName: "plus") }
                    .accessibilityLabel("New client")
            }
            ToolbarItem(placement: .spineTrailing) {
                Button { pasting = true } label: { Image(systemName: "doc.on.clipboard") }
                    .accessibilityLabel("Paste a list of prospects")
            }
        }
        .sheet(isPresented: $pasting) { prospectPasteSheet }
        .alert(
            "Prospects",
            isPresented: Binding(get: { notice != nil }, set: { if !$0 { notice = nil } })
        ) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(notice ?? "")
        }
        .alert("New client", isPresented: $adding) {
            TextField("Name", text: $newName)
            Button("Add") { Task { await add() } }
            Button("Cancel", role: .cancel) { newName = "" }
        }
        .alert(
            "That didn't work",
            isPresented: Binding(get: { actionError != nil }, set: { if !$0 { actionError = nil } })
        ) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(actionError ?? "")
        }
    }

    // MARK: - Prospects

    private func prospectRow(_ p: Client) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack {
                Text(p.name).font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body).weight(.semibold))
                Text(p.statusLabel ?? p.status)
                    .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                    .padding(.horizontal, 7).padding(.vertical, 2)
                    .background(.quaternary, in: Capsule())
                Spacer()
                if busyID == p.id { ProgressView().controlSize(.small) }
                prospectMenu(p)
            }
            if let site = p.site {
                Text(site).font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption)).foregroundStyle(Spine.Palette.textFaint).lineLimit(1)
            }
            if let line = p.fitLine {
                Text(line).font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote)).foregroundStyle(Spine.Palette.textDim)
            }
            ForEach(p.fitReasons ?? [], id: \.self) { reason in
                Label(reason, systemImage: "circle.fill")
                    .labelStyle(ProspectReasonStyle())
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
            }
            projectMenu(p)
        }
        .swipeActions(edge: .trailing) {
            Button(role: .destructive) {
                Task { await remove(p) }
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
    }

    /// One menu a row, because a row has three things to do and a swipe has room for one.
    private func prospectMenu(_ p: Client) -> some View {
        Menu {
            Button(p.auditAt == nil ? "Audit the website" : "Audit again") { Task { await audit(p) } }
                .disabled(p.site == nil || busyID != nil)
            Button("Draft outreach") { Task { await outreach(p) } }
                .disabled(busyID != nil)
            Divider()
            ForEach(ClientStatus.all, id: \.value) { s in
                Button(statusTitle(s.label, current: s.value == p.status)) { Task { await setStatus(p, s.value) } }
            }
        } label: {
            Image(systemName: "ellipsis.circle")
        }
        .accessibilityLabel("Actions for \(p.name)")
    }

    /// Which project a client is in (U6), as the server last said: nothing moves until it answers.
    private func projectMenu(_ c: Client) -> some View {
        Menu {
            projectButton("No project", id: nil, for: c)
            ForEach(projects ?? []) { p in
                projectButton(p.name, id: p.id, for: c)
            }
        } label: {
            Label(projectName(c), systemImage: "folder")
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
        }
        .fixedSize()
        .disabled(projects == nil || busyID != nil)
        .accessibilityLabel("Project of \(c.name): \(projectName(c))")
        .help("The client's reviewed commitments come from this project. Work in a project stays on your own machines.")
    }

    private func projectButton(_ title: String, id: Int?, for c: Client) -> some View {
        Button {
            Task { await setProject(c, id) }
        } label: {
            if c.projectID == id { Label(title, systemImage: "checkmark") } else { Text(title) }
        }
        .disabled(c.projectID == id)
    }

    /// A project missing from the list (archived or deleted) is still named, never shown as none.
    private func projectName(_ c: Client) -> String {
        guard let id = c.projectID else { return "No project" }
        return projects?.first { $0.id == id }?.name ?? "Project #\(id)"
    }

    private func statusTitle(_ label: String, current: Bool) -> String {
        current ? "\(label) (now)" : "Mark as \(label)"
    }

    private var prospectPasteSheet: some View {
        NavigationStack {
            Form {
                Section {
                    TextEditor(text: $pasteText)
                        .frame(minHeight: 180)
                        .accessibilityLabel("Prospects to add, one per line")
                } footer: {
                    Text("One a line, as \"name, website\". For example: Rivera Plumbing, rivera-plumbing.example. A line it cannot read is reported and skipped.")
                }
            }
            .formStyle(.grouped)
            .navigationTitle("Paste prospects")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { pasting = false } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Add") { Task { await addPasted() } }
                        .disabled(pasteText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
        #if os(macOS)
        .frame(minWidth: 460, minHeight: 380)
        #endif
    }

    private func addPasted() async {
        do {
            let r = try await APIClient.shared.addProspects(pasteText)
            var lines = ["Added \(r.added.count) of \(r.added.count + r.skipped.count)."]
            lines += r.skipped.map { "Skipped \"\($0.line)\": \($0.reason)." }
            pasting = false
            if r.skipped.isEmpty { pasteText = "" }
            notice = lines.joined(separator: "\n")
            await load()
        } catch {
            pasting = false
            actionError = error.localizedDescription
        }
    }

    private func audit(_ p: Client) async {
        busyID = p.id
        defer { busyID = nil }
        do {
            try await APIClient.shared.auditClient(p.id)
            await load()
        } catch {
            actionError = error.localizedDescription
        }
    }

    private func outreach(_ p: Client) async {
        busyID = p.id
        defer { busyID = nil }
        do {
            try await APIClient.shared.draftOutreach(p.id)
            notice = "A draft is being written in a new thread, \"Outreach: \(p.name)\". It will ask for your approval there. Nothing is sent."
        } catch {
            actionError = error.localizedDescription
        }
    }

    private func setStatus(_ p: Client, _ status: String) async {
        do {
            try await APIClient.shared.upsertClient(name: p.name, status: status)
            await load()
        } catch {
            actionError = error.localizedDescription
        }
    }

    private func setProject(_ c: Client, _ projectID: Int?) async {
        busyID = c.id
        defer { busyID = nil }
        do {
            try await APIClient.shared.setClientProject(c.id, projectID: projectID)
        } catch {
            actionError = error.localizedDescription
        }
        await load()
    }

    private func load() async {
        async let listed = try? APIClient.shared.projects()
        async let time = try? APIClient.shared.timeSummary(days: 30)
        // A server that predates prospects has no such route; the rest of the screen still loads.
        async let ranked = try? APIClient.shared.prospects()
        do {
            clients = try await APIClient.shared.clients()
            loadError = nil
        } catch {
            loadError = error.localizedDescription
        }
        prospects = await ranked ?? []
        if let found = await listed { projects = found }
        totals = await time?.totals ?? []
        loaded = true
    }

    private func add() async {
        let name = newName.trimmingCharacters(in: .whitespaces)
        newName = ""
        guard !name.isEmpty else { return }
        do {
            try await APIClient.shared.upsertClient(name: name, status: "lead")
            await load()
        } catch {
            actionError = error.localizedDescription
        }
    }

    private func remove(_ c: Client) async {
        do {
            try await APIClient.shared.deleteClient(c.id)
            await load()
        } catch {
            actionError = error.localizedDescription
        }
    }
}

/// A reason under a prospect: a small dot and the sentence, so three of them read as a list.
private struct ProspectReasonStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            configuration.icon.font(.system(size: 4)).foregroundStyle(Spine.Palette.textFaint)
            configuration.title.foregroundStyle(Spine.Palette.textDim)
        }
    }
}

// MARK: - Instagram queue

/// The last queue read for each channel, shared by every list and post page.
///
/// A list cannot keep its queue in its own state. On the Mac, opening a post builds a second copy
/// of the list behind the page, and that copy is the one on screen afterwards: it had loaded
/// before a Delete, nothing ran on it on the way back, and what the page sent to the first copy
/// was lost (a deleted post stayed listed, seen in the app's log 2026-12-13). Here a page writes
/// what it reads, and whichever copy is drawn reads the same thing.
@Observable
final class SocialQueueStore {
    static let shared = SocialQueueStore()
    var instagram: InstagramQueue?
    var social: [SocialPlatform: SocialQueue] = [:]
    /// The calendar of all three (`SocialCalendarView`): what was read for each month, and where it is.
    var planned: [SocialMonth: Planned] = [:]
    var month = SocialMonth(day: SocialMonth.today())
    /// The day tapped, or nil for the one the month opens on.
    var pickedDay: String?
    var showSkipped = false
}

/// The Instagram posting queue (docs/INSTAGRAM.md), shared by the iPhone and the Mac. In this file
/// because a new one needs a project edit.
///
/// The list is the web's cards: the picture, where and when it goes, the title and the start of the
/// caption. It only finds a post. Approving makes it public, so that is done one post at a time on
/// `InstagramPostView`, under the whole of it: no swipe, no button on a row, nothing in bulk. A new
/// post is written from the toolbar (decision of 2026-12-11) and arrives unapproved.
struct InstagramView: View {
    /// False while another Social Media tab is in front: the list stays built but offers no New post.
    @Environment(\.placeFront) private var isShowing

    private let store = SocialQueueStore.shared
    private var queue: InstagramQueue? { store.instagram }
    @State private var error: String?
    @State private var showClosed = false
    @State private var writing = false

    private var closed: [InstagramPost] { queue?.rows.filter(\.isClosed) ?? [] }
    private var shown: [InstagramPost] { showClosed ? queue?.rows ?? [] : queue?.rows.filter { !$0.isClosed } ?? [] }

    var body: some View {
        List {
            if let error {
                ErrorNotice(message: error) { Task { await load() } }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
            }
            SocialCalendarLink()
            if let queue {
                InstagramModeLine(queue: queue)
                if shown.isEmpty {
                    EmptyNotice(symbol: "camera", title: "The queue is empty", detail: InstagramWords.empty)
                        .listRowBackground(Color.clear)
                }
                ForEach(shown) { post in
                    NavigationLink {
                        InstagramPostView(postID: post.id)
                    } label: {
                        row(post)
                    }
                }
                if !closed.isEmpty {
                    Button(showClosed ? "Hide posted and skipped" : "Show posted and skipped (\(closed.count))") {
                        showClosed.toggle()
                    }
                }
            } else if error == nil {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        // No title of its own: it is one tab of `SocialMediaView`, which names the place.
        .refreshable { await load() }
        // Runs again on the way back from a post on iPhone, so a row says what the server now says.
        .onAppear { Task { await load() } }
        .onPlaceFront { await load() }
        .toolbar {
            if isShowing {
                ToolbarItem(placement: .spineTrailing) {
                    Button { writing = true } label: { Label("New post", systemImage: "plus") }
                }
            }
        }
        .sheet(isPresented: $writing) {
            InstagramEditor(post: nil, canUpload: queue?.canUpload == true) { await load() }
        }
    }

    private func row(_ post: InstagramPost) -> some View {
        HStack(alignment: .top, spacing: Spine.Space.md) {
            // A Reel with a chosen cover shows the cover, which is what the grid will show.
            InstagramPicture(link: post.coverLink ?? post.imageLink, video: post.coverLink == nil && post.isVideo)
                .frame(width: 56, height: post.isStory || post.isVideo ? 100 : 70)
            VStack(alignment: .leading, spacing: 4) {
                InstagramChips(post: post)
                Text(post.title)
                    .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body).weight(.semibold))
                    .foregroundStyle(Spine.Palette.text)
                Text(post.dueLabel)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textDim)
                // Cut short here and nowhere else: the post's own page has every word, above Approve.
                if !post.isStory {
                    Text(verbatim: post.caption.isEmpty ? InstagramWords.noCaption : post.caption)
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(Spine.Palette.textDim)
                        .lineLimit(2)
                }
            }
        }
        .padding(.vertical, 2)
        .opacity(post.isClosed ? 0.6 : 1)
    }

    private func load() async {
        do {
            store.instagram = try await APIClient.shared.instagramQueue()
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// Off, dry run or live, in the web's words. Live is in the danger colour: approving then is publishing.
private struct InstagramModeLine: View {
    let queue: InstagramQueue

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(InstagramWords.mode(enabled: queue.enabled, live: queue.live))
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                .foregroundStyle(queue.live ? Spine.Palette.danger : Spine.Palette.textDim)
                .fixedSize(horizontal: false, vertical: true)
            // The server's own sentence about the cleanup of hosted files, as the web shows it under the mode line.
            if let cleanup = queue.cleanup, !cleanup.isEmpty {
                Text(verbatim: cleanup)
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.textDim)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// The picture a post will go out with. `AsyncImage` is right here, unlike for attachments: the
/// address is the public one Meta fetches, not an `/api` path behind the dashboard token.
private struct InstagramPicture: View {
    let link: URL?
    /// The file is a video. A list row shows its first frame; a page or the editor plays it.
    var video = false
    var playable = false

    var body: some View {
        if let link, video {
            if playable {
                PostVideo(link: link)
            } else {
                PostVideoFrame(link: link)
            }
        } else if let link {
            AsyncImage(url: link) { phase in
                switch phase {
                case .success(let image):
                    image.resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: Spine.Radius.sm))
                case .failure: note("The picture did not load")
                default: ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .accessibilityLabel("The picture for this post")
        } else {
            note(InstagramWords.noPicture)
        }
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
            .foregroundStyle(Spine.Palette.textFaint)
            .multilineTextAlignment(.center)
            .padding(4)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Spine.Palette.bgInset, in: RoundedRectangle(cornerRadius: Spine.Radius.sm))
    }
}

/// A post's video, played where it stands. The player is kept in state: made in `body`, as it first was,
/// every redraw of the page swapped in a new one, back at the start. The file is asked whether it can be
/// played before a player is shown, because the system's player says nothing when it cannot: it stays black.
private struct PostVideo: View {
    let link: URL

    @State private var player: AVPlayer?
    /// Why there is no player. Shown in its place, with the way to the file itself.
    @State private var problem: String?
    @State private var tries = 0
    /// Filling the iPhone's screen, which can count as this page going away.
    @State private var full = false
    #if os(iOS)
    @State private var id = UUID()
    /// The players on screen now. The editor opens over a post's page with a player of its own, and closing it
    /// used to give the audio back while the page's video was still there, which Silent Mode then muted again.
    private static var shown: Set<UUID> = []
    #endif

    /// What the loading answers to: another address, or Try again.
    private struct Request: Equatable {
        let link: URL
        let tries: Int
    }

    var body: some View {
        Group {
            if let player {
                PlayerSurface(player: player, full: $full)
                    .accessibilityLabel("The video for this post")
            } else {
                VStack(spacing: Spine.Space.sm) {
                    if let problem {
                        Text(problem)
                            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                            .foregroundStyle(Spine.Palette.textDim)
                            .multilineTextAlignment(.center)
                        // Borderless, or in the editor's form a tap anywhere in the row presses both.
                        Button("Try again") { tries += 1 }.buttonStyle(.borderless)
                        Link("Open the video", destination: link).buttonStyle(.borderless)
                    } else {
                        ProgressView()
                    }
                }
                .padding(Spine.Space.md)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Spine.Palette.bgInset)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: Spine.Radius.sm))
        .task(id: Request(link: link, tries: tries)) { await load() }
        #if os(iOS)
        .onAppear { Self.shown.insert(id) }
        #endif
        // Leaving the page must stop the sound.
        .onDisappear {
            guard !full else { return }
            player?.pause()
            #if os(iOS)
            Self.shown.remove(id)
            Self.giveAudioBack()
            #endif
        }
    }

    #if os(iOS)
    /// iOS mutes an app's sound in Silent Mode unless the app says it is playing media, and nothing here had:
    /// a post's video ran without sound on a silenced phone (found 2026-12-23). Asking takes nothing from
    /// another app's audio until Play is pressed. A play-and-record session is heard in Silent Mode already,
    /// and it may be a meeting being recorded, so that one is left exactly as it is.
    private static func soundInSilentMode() {
        let session = AVAudioSession.sharedInstance()
        guard session.category != .playAndRecord else { return }
        try? session.setCategory(.playback, mode: .moviePlayback)
    }

    /// Lets whatever the video interrupted carry on. Never for a session that records or reads aloud.
    /// The category goes back to the app's default too: a meeting's "Play from here" sets none of its own,
    /// so after a video it would have played a meeting out loud on a silenced phone.
    private static func giveAudioBack() {
        let session = AVAudioSession.sharedInstance()
        guard shown.isEmpty, session.category == .playback else { return }
        try? session.setCategory(.soloAmbient, mode: .default)
        AudioSessionGate.deactivate()
    }
    #endif

    private func load() async {
        // Runs again on the way back to the page: the same video keeps its player and its place.
        if let asset = player?.currentItem?.asset as? AVURLAsset, asset.url == link {
            #if os(iOS)
            Self.soundInSilentMode()
            #endif
            return
        }
        player?.pause()
        player = nil
        problem = nil
        let asset = AVURLAsset(url: link)
        do {
            let playable = try await asset.load(.isPlayable)
            guard !Task.isCancelled else { return }
            if playable {
                #if os(iOS)
                Self.soundInSilentMode()
                #endif
                player = AVPlayer(playerItem: AVPlayerItem(asset: asset))
            } else {
                problem = "This device cannot play this video."
            }
        } catch {
            guard !Task.isCancelled else { return }
            problem = "The video did not load: \(error.localizedDescription)"
        }
    }
}

/// The system's own player, with its full screen button: a Story or a Reel is watched full screen, so that is
/// how it has to be checked. SwiftUI's `VideoPlayer` has no setting for that button on either platform, which is
/// why this wraps the AVKit view itself.
#if os(iOS)
private struct PlayerSurface: UIViewControllerRepresentable {
    let player: AVPlayer
    @Binding var full: Bool

    func makeCoordinator() -> Coordinator { Coordinator(full: $full) }

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let controller = AVPlayerViewController()
        controller.player = player
        controller.delegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: AVPlayerViewController, context: Context) {
        context.coordinator.full = $full
        if controller.player !== player { controller.player = player }
    }

    @MainActor final class Coordinator: NSObject, @MainActor AVPlayerViewControllerDelegate {
        var full: Binding<Bool>

        init(full: Binding<Bool>) { self.full = full }

        func playerViewController(
            _ playerViewController: AVPlayerViewController,
            willBeginFullScreenPresentationWithAnimationCoordinator coordinator: any UIViewControllerTransitionCoordinator
        ) {
            full.wrappedValue = true
            // A pinch that is let go early never got there.
            coordinator.animate(alongsideTransition: nil) { context in
                if context.isCancelled { self.full.wrappedValue = false }
            }
        }

        func playerViewController(
            _ playerViewController: AVPlayerViewController,
            willEndFullScreenPresentationWithAnimationCoordinator coordinator: any UIViewControllerTransitionCoordinator
        ) {
            // Likewise a swipe down that springs back is still full screen.
            coordinator.animate(alongsideTransition: nil) { context in
                if !context.isCancelled { self.full.wrappedValue = false }
            }
        }
    }
}
#else
private struct PlayerSurface: NSViewRepresentable {
    let player: AVPlayer
    /// The Mac's full screen is a window of its own and the page stays where it is, so nothing sets this.
    @Binding var full: Bool

    func makeNSView(context: Context) -> AVPlayerView {
        let view = AVPlayerView()
        view.controlsStyle = .inline
        view.showsFullScreenToggleButton = true
        view.player = player
        return view
    }

    func updateNSView(_ view: AVPlayerView, context: Context) {
        if view.player !== player { view.player = player }
    }
}
#endif

/// A video in a list row: its first frame, which is also what Instagram shows for a Reel without a cover,
/// under a play mark. The plain tile stands in until the frame is read, and stays if it cannot be.
private struct PostVideoFrame: View {
    let link: URL

    @State private var frame: CGImage?

    /// Rows come and go as the list scrolls and the queue reloads; each frame costs a trip to the host.
    private static let kept: NSCache<NSURL, CGImage> = {
        let cache = NSCache<NSURL, CGImage>()
        cache.countLimit = 100
        return cache
    }()

    var body: some View {
        ZStack {
            if let frame {
                Image(decorative: frame, scale: 1).resizable().scaledToFit()
            } else {
                Spine.Palette.bgInset
            }
            Image(systemName: "play.circle.fill")
                .font(.title2)
                .foregroundStyle(frame == nil ? Spine.Palette.textDim : .white)
                .shadow(radius: frame == nil ? 0 : 3)
        }
        .clipShape(RoundedRectangle(cornerRadius: Spine.Radius.sm))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("A video")
        .task(id: link) { await load() }
    }

    private func load() async {
        frame = Self.kept.object(forKey: link as NSURL)
        guard frame == nil else { return }
        let generator = AVAssetImageGenerator(asset: AVURLAsset(url: link))
        // A phone's portrait video is stored sideways, with a rotation beside it.
        generator.appliesPreferredTrackTransform = true
        // Three times the row's 56 by 100 points, so a 4K video is not kept at full size.
        generator.maximumSize = CGSize(width: 300, height: 300)
        guard let made = try? await generator.image(at: .zero).image, !Task.isCancelled else { return }
        Self.kept.setObject(made, forKey: link as NSURL)
        frame = made
    }
}

/// Where it goes, how far along it is and, for a waiting post, whether it is approved.
private struct InstagramChips: View {
    let post: InstagramPost

    var body: some View {
        FlowLayout(spacing: 4) {
            StatusChip(text: post.isStory ? InstagramWords.story : post.isReel ? InstagramWords.reel : InstagramWords.feed)
            if post.isStory && post.isVideo { StatusChip(text: InstagramWords.video) }
            if post.coverUrl != nil { StatusChip(text: InstagramWords.coverChosen) }
            StatusChip(text: InstagramWords.status(post.status))
            if post.status == "pending" {
                StatusChip(
                    text: InstagramWords.approval(approved: post.approved, approvedChanged: post.approvedChanged),
                    tone: post.approved ? .ok : .warn
                )
            }
            if post.requireLive { StatusChip(text: InstagramWords.waitsForStream) }
        }
    }
}

/// One post in full, and the only place to approve it.
///
/// What is approved is what was read. The picture, the time and the caption are the server's own,
/// the caption never shortened, and Approve comes after them on the page, so reaching it means
/// passing all of it. It sends the hash of the post on screen, and the server refuses if the post
/// has changed. When different content loads, the page goes back to its top and any hold in progress
/// is dropped: that includes a change made in the editor here, which also ends the approval. It is
/// live only while the last load succeeded, and the page changes only when the server has answered.
struct InstagramPostView: View {
    let postID: String

    @Environment(\.dismiss) private var dismiss
    @State private var queue: InstagramQueue?
    @State private var post: InstagramPost?
    /// The post on screen is what the last load returned.
    @State private var isCurrent = false
    @State private var busy = false
    @State private var error: String?
    /// Different content loaded, or the post is gone. Shown at the top, where the page goes back to.
    @State private var changed: String?
    /// Why the last answer did not go through. Shown beside the button that was used.
    @State private var problem: String?
    /// The newest load; an older one that finishes late is ignored.
    @State private var loads = 0
    /// The post as it was when Edit was pressed: the editor sends what differs from this.
    @State private var editing: InstagramPost?
    @State private var removing: InstagramPost?

    var body: some View {
        ScrollView {
            // Not lazy: the whole post is laid out above the button.
            VStack(alignment: .leading, spacing: Spine.Space.lg) {
                notices
                if let queue { InstagramModeLine(queue: queue) }
                if let post {
                    // One identity for what is read and what approves it: a change to either resets both.
                    VStack(alignment: .leading, spacing: Spine.Space.lg) {
                        content(post)
                        actions(post)
                        details(post)
                    }
                    .id(post)
                } else if error == nil && changed == nil {
                    ProgressView().frame(maxWidth: .infinity)
                }
            }
            .padding(Spine.Space.lg)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .id(post?.hash ?? "")
        .navigationTitle("Instagram post")
        .spineInlineTitle()
        .refreshable { await load() }
        .task(id: postID) { await load() }
        .sheet(item: $editing) { shown in
            InstagramEditor(post: shown, canUpload: queue?.canUpload == true) { await load() }
        }
        .confirmationDialog(
            "Delete from the queue",
            isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
            titleVisibility: .visible,
            presenting: removing
        ) { shown in
            Button("Delete", role: .destructive) { Task { await remove(shown) } }
        } message: { shown in
            Text("Delete “\(shown.title)” (\(shown.dueLabel)) from the queue? \(InstagramWords.deleteNote)")
        }
    }

    @ViewBuilder private var notices: some View {
        if let error {
            ErrorNotice(message: error) { Task { await load() } }
        }
        if let changed { warning(changed) }
    }

    private func warning(_ text: String) -> some View {
        Text(text)
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.semibold))
            .foregroundStyle(Spine.Palette.danger)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func quiet(_ text: String) -> some View {
        Text(text)
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
            .foregroundStyle(Spine.Palette.textDim)
            .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private func content(_ post: InstagramPost) -> some View {
        // Says so when it is only what was last loaded: an answer whose reply was lost may have gone through.
        if isCurrent || busy {
            InstagramChips(post: post)
        } else {
            let line = InstagramWords.statusLine(post.status, approved: post.approved, approvedChanged: post.approvedChanged)
            quiet("When last loaded: \(line)")
        }
        InstagramPicture(link: post.imageLink, video: post.isVideo, playable: true)
            .frame(maxWidth: 420, minHeight: post.isVideo ? 320 : 120, maxHeight: 420, alignment: .leading)
        // The cover is part of what is approved, so it is shown as a picture beside the video, not only named.
        if let cover = post.coverLink {
            VStack(alignment: .leading, spacing: 4) {
                quiet(InstagramWords.coverChosen)
                InstagramPicture(link: cover)
                    .frame(maxWidth: 160, minHeight: 120, maxHeight: 284, alignment: .leading)
                    .accessibilityLabel("The cover chosen for this Reel")
            }
        }
        VStack(alignment: .leading, spacing: 4) {
            Text(post.title)
                .font(SpineFont.sans(Spine.TypeSize.title3, relativeTo: .title3).weight(.semibold))
                .foregroundStyle(Spine.Palette.text)
            quiet(post.dueLabel)
        }
        if post.isStory {
            quiet(InstagramWords.storyAlone)
        } else {
            Text(verbatim: post.caption.isEmpty ? InstagramWords.noCaption : post.caption)
                .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body))
                .foregroundStyle(Spine.Palette.text)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Spine.Space.md)
                .background(Spine.Palette.bgInset, in: RoundedRectangle(cornerRadius: Spine.Radius.md))
        }
        if let condition = post.condition { quiet("Only if: \(condition)") }
        if let held = post.held { warning("Held: \(held)") }
        if let link = post.permalink, let url = URL(string: link) {
            Link("View on Instagram", destination: url)
        }
    }

    @ViewBuilder private func actions(_ post: InstagramPost) -> some View {
        if let problem { warning(problem) }
        if post.canTakeBack {
            Button("Take the approval back") { Task { await takeBack(post) } }
                .buttonStyle(.bordered)
                .disabled(busy)
        } else if post.canApprove {
            if isCurrent || busy {
                HoldToApprove(busy: busy) { Task { await approve(post) } }
                    .frame(maxWidth: 320)
            } else {
                quiet("This can be approved once it loads again.")
            }
        } else if post.status == "pending" {
            warning("This cannot be approved: \(post.blockers.joined(separator: "; "))")
        }
        if post.canEdit || post.canDelete {
            HStack(spacing: Spine.Space.md) {
                // Only from a fresh load: the editor sends what differs from the post it was given.
                if post.canEdit {
                    Button("Edit") { editing = post }
                        .buttonStyle(.bordered)
                        .disabled(busy || !isCurrent)
                }
                if post.canDelete {
                    Button("Delete", role: .destructive) { removing = post }
                        .buttonStyle(.bordered)
                        .disabled(busy)
                }
            }
        }
    }

    /// The ids and fingerprints a person rarely needs, as under the web card's Details.
    private func details(_ post: InstagramPost) -> some View {
        DisclosureGroup("Details") {
            VStack(alignment: .leading, spacing: Spine.Space.sm) {
                fact("Queue id", post.id)
                fact("Account", "@\(post.account)")
                fact("Not posted after", post.untilLabel)
                if post.approved { fact("Approved", "\(post.approvedAt ?? "") by \(post.approvedBy ?? "")") }
                if let note = post.note { fact("Note", note) }
                if let last = post.lastError { fact("Last result", last) }
                fact("Picture address", post.imageUrl ?? "(none yet)")
                fact("Kit file", post.imageFile ?? "(set by address, not from the kit)")
                fact("Picture fingerprint", post.imageSha256 ?? "(none)")
                if post.coverUrl != nil || post.coverFile != nil {
                    fact("Cover address", post.coverUrl ?? "(none yet)")
                    fact("Cover kit file", post.coverFile ?? "(set by address, not from the kit)")
                    fact("Cover fingerprint", post.coverSha256 ?? "(none)")
                }
                fact("Source", post.edited ? "changed or written here, so an import leaves it alone" : "the marketing kit")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, Spine.Space.sm)
        }
        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
    }

    private func fact(_ name: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(name)
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(Spine.Palette.textFaint)
            Text(verbatim: value)
                .font(SpineFont.mono(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(Spine.Palette.textDim)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    /// `shown` is the post that was under the button. If it is not still the one on screen, this does nothing.
    private func approve(_ shown: InstagramPost) async {
        guard isCurrent, !busy, shown == post, shown.canApprove else { return }
        await answer { try await APIClient.shared.approveInstagram(shown) }
    }

    /// Taking one back only ever makes less public, so it does not wait for a fresh load.
    private func takeBack(_ shown: InstagramPost) async {
        guard !busy else { return }
        await answer { try await APIClient.shared.revokeInstagram(shown.id) }
    }

    /// Deleting is of the queue entry only, and like taking back it makes nothing public. The page
    /// closes once the server says it is gone; a refusal stays here, on what the server now says.
    private func remove(_ shown: InstagramPost) async {
        guard !busy else { return }
        busy = true
        problem = nil
        defer { busy = false }
        do {
            try await APIClient.shared.removeInstagram(shown.id)
            // The list behind is told before the page closes (`SocialQueueStore`).
            let after = try? await APIClient.shared.instagramQueue()
            if let after { SocialQueueStore.shared.instagram = after }
            dismiss()
        } catch {
            problem = error.localizedDescription
            await load()
        }
    }

    /// Send it, then load again whatever happened, so a refusal, a timeout and a success all end
    /// on what the server says. Nothing is sent twice.
    private func answer(_ send: () async throws -> InstagramPost) async {
        busy = true
        isCurrent = false
        problem = nil
        defer { busy = false }
        do {
            _ = try await send()
        } catch {
            problem = error.localizedDescription
        }
        await load()
    }

    private func load() async {
        loads += 1
        let mine = loads
        do {
            let found = try await APIClient.shared.instagramQueue()
            guard mine == loads else { return }
            SocialQueueStore.shared.instagram = found
            let fresh = found.rows.first { $0.id == postID }
            if let post, let fresh, post.hash != fresh.hash {
                changed = "This post changed. Read it again before approving."
            } else if fresh == nil {
                changed = "This post is no longer in the queue."
            } else {
                changed = nil
            }
            queue = found
            post = fresh
            isCurrent = fresh != nil
            error = nil
        } catch {
            guard mine == loads else { return }
            isCurrent = false
            self.error = error.localizedDescription
        }
    }
}

/// The editor's time is a clock reading in the queue's zone, which the server owns and the device
/// may not share. So it is held as that reading in GMT, shown by a picker told it is in GMT, and
/// sent as its digits: the device never converts it.
private enum InstagramClock {
    static let calendar: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = .gmt
        return c
    }()

    private static let format: DateFormatter = {
        let f = DateFormatter()
        f.calendar = calendar
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = .gmt
        f.dateFormat = "yyyy-MM-dd'T'HH:mm"
        return f
    }()

    static func date(_ local: String) -> Date? { format.date(from: local) }
    static func text(_ date: Date) -> String { format.string(from: date) }

    /// The next full hour on this device's clock, as a reading: where a new post's time starts.
    static func nextHour(after now: Date = Date()) -> Date {
        let parts = Calendar.current.dateComponents([.year, .month, .day, .hour], from: now)
        return (calendar.date(from: parts) ?? now).addingTimeInterval(3600)
    }
}

/// The image host takes a JPEG and nothing else, and a phone's library is mostly HEIC. A JPEG goes
/// up as it is, byte for byte, as the web's picker sends it. Anything else is redrawn upright as a
/// JPEG, its long side capped so a 48 MP photo stays well under Instagram's 8 MB.
private enum InstagramJPEG {
    static let longSide = 2160
    static let quality = 0.9

    /// An MP4 or MOV: an `ftyp` box at byte 4, as the server's own check (src/instagram/queue.ts `isMp4`).
    static func isMovie(_ data: Data) -> Bool {
        data.count >= 12 && Array(data[data.startIndex + 4 ..< data.startIndex + 8]) == [0x66, 0x74, 0x79, 0x70]
    }

    static func data(from data: Data) -> Data? {
        if data.starts(with: [0xFF, 0xD8, 0xFF]) { return data }
        return redraw(data, longSide: longSide, quality: quality)
    }

    /// The same, held to a platform's size: Bluesky takes 1 MB, which most photos are over. Each try is smaller than the last.
    static func data(from data: Data, maxBytes: Int) -> Data? {
        guard let first = Self.data(from: data) else { return nil }
        if first.count <= maxBytes { return first }
        for (side, quality) in [(2160, 0.8), (2000, 0.7), (1600, 0.7), (1200, 0.7), (1000, 0.6)] {
            if let smaller = redraw(data, longSide: side, quality: quality), smaller.count <= maxBytes { return smaller }
        }
        return nil
    }

    private static func redraw(_ data: Data, longSide: Int, quality: Double) -> Data? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: longSide,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        let out = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        return CGImageDestinationFinalize(dest) ? out as Data : nil
    }
}

/// A video made ready for Bluesky and Threads. An iPhone records a QuickTime movie with its header at the end: Bluesky
/// refuses the first and Threads the second. Such a file is put into an MP4 with its header in front. The picture and
/// sound are copied as they are where the file allows it, and only encoded again where it does not. A file that is
/// already an MP4 with its header in front goes up byte for byte.
private enum SocialMovie {
    static func ready(_ data: Data) async -> Data? {
        if !needsWork(data) { return data }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("social-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let from = folder.appendingPathComponent("in.mov")
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try data.write(to: from)
        } catch {
            return nil
        }
        let asset = AVURLAsset(url: from)
        for (n, preset) in [AVAssetExportPresetPassthrough, AVAssetExportPresetHighestQuality].enumerated() {
            let to = folder.appendingPathComponent("out-\(n).mp4")
            if await export(asset, preset: preset, to: to), let out = try? Data(contentsOf: to), !needsWork(out) { return out }
        }
        return nil
    }

    private static func export(_ asset: AVURLAsset, preset: String, to url: URL) async -> Bool {
        guard let session = AVAssetExportSession(asset: asset, presetName: preset) else { return false }
        session.shouldOptimizeForNetworkUse = true
        #if os(macOS)
        do {
            try await session.export(to: url, as: .mp4)
            return true
        } catch {
            return false
        }
        #else
        // The call above needs iOS 18, and the app still runs on 17.
        session.outputURL = url
        session.outputFileType = .mp4
        await session.export()
        return session.status == .completed
        #endif
    }

    /// A QuickTime movie, or a file whose media comes before its header. Walks the top-level boxes, as the server's
    /// `mp4MoovFirst` does (src/instagram/mp4.ts).
    static func needsWork(_ data: Data) -> Bool {
        if name(data, at: 8) == "qt  " { return true }
        var at = 0
        while at + 8 <= data.count {
            switch name(data, at: at + 4) {
            case "moov": return false
            case "mdat": return true
            default: break
            }
            var size = number(data, at: at, bytes: 4)
            if size == 1, at + 16 <= data.count { size = number(data, at: at + 8, bytes: 8) }
            guard size >= 8, size <= data.count - at else { return true }
            at += size
        }
        return true
    }

    private static func name(_ data: Data, at offset: Int) -> String {
        guard offset + 4 <= data.count else { return "" }
        let start = data.startIndex + offset
        return String(decoding: data[start ..< start + 4], as: UTF8.self)
    }

    private static func number(_ data: Data, at offset: Int, bytes: Int) -> Int {
        let start = data.startIndex + offset
        let value = data[start ..< start + bytes].reduce(UInt64(0)) { $0 << 8 | UInt64($1) }
        return Int(clamping: value)
    }
}

/// The form for a new post or a change to a waiting one, as the web's editor. Only what changed is
/// sent, and the server decides the rest (account, zone, window). Saving a change to the caption,
/// image, cover, time or live gate ends the post's approval, so it has to be read and approved again on
/// its page: what is approved is always the exact content.
private struct InstagramEditor: View {
    @Environment(\.dismiss) private var dismiss
    /// The post being changed, or nil for a new one.
    let post: InstagramPost?
    /// The server can host a picture, so offer a picker beside the address.
    let canUpload: Bool
    let saved: () async -> Void

    @State private var draft: InstagramDraft
    @State private var when: Date
    @State private var busy = false
    @State private var uploading = false
    @State private var problem: String?
    #if os(iOS)
    @State private var picked: PhotosPickerItem?
    @State private var pickedCover: PhotosPickerItem?
    #else
    @State private var choosing = false
    @State private var choosingCover = false
    #endif

    init(post: InstagramPost?, canUpload: Bool, saved: @escaping () async -> Void) {
        self.post = post
        self.canUpload = canUpload
        self.saved = saved
        var draft = post.map(InstagramDraft.init) ?? InstagramDraft()
        let start = InstagramClock.date(draft.publishLocal) ?? InstagramClock.nextHour()
        // A new post starts at the time the picker shows. An existing one keeps the server's own
        // text until the picker is moved, so opening and saving never sends a time.
        if post == nil { draft.publishLocal = InstagramClock.text(start) }
        _draft = State(initialValue: draft)
        _when = State(initialValue: start)
    }

    var body: some View {
        NavigationStack {
            Form {
                if post == nil {
                    Section {
                        Picker("Where it goes", selection: $draft.story) {
                            Text(InstagramWords.feed).tag(false)
                            Text(InstagramWords.story).tag(true)
                        }
                    }
                }
                Section {
                    TextField("Title", text: $draft.title)
                        .onChange(of: draft.title) { _, now in
                            if now.count > InstagramWords.titleMax { draft.title = String(now.prefix(InstagramWords.titleMax)) }
                        }
                } header: {
                    heading(InstagramWords.titleLabel)
                }
                Section {
                    DatePicker("When", selection: $when, displayedComponents: [.date, .hourAndMinute])
                        .environment(\.calendar, InstagramClock.calendar)
                        .environment(\.timeZone, .gmt)
                        .onChange(of: when) { _, now in draft.publishLocal = InstagramClock.text(now) }
                } header: {
                    heading("Date and time (\(post?.tz ?? "the queue's time zone"))")
                }
                if draft.story {
                    Section { Text(InstagramWords.storyHint).foregroundStyle(Spine.Palette.textDim) }
                } else {
                    Section {
                        TextEditor(text: $draft.caption)
                            .frame(minHeight: 140)
                            .accessibilityLabel("Caption")
                    } header: {
                        // UTF-16 units, the web's count and the one Instagram's limit is checked in.
                        heading("Caption, exactly as it will be posted (\(draft.caption.utf16.count) of \(InstagramWords.captionMax))")
                    }
                }
                Section {
                    // `verbatim`, or the placeholder is read as a link and drawn like a filled field.
                    TextField("Image address", text: $draft.imageUrl, prompt: Text(verbatim: "https://cdn.example.com/posts/my-post.jpg"))
                        .autocorrectionDisabled()
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .keyboardType(.URL)
                        #endif
                    if let link = InstagramWords.pictureLink(draft.imageUrl) {
                        let video = draft.isVideo(was: post)
                        InstagramPicture(link: link, video: video, playable: true)
                            .frame(maxWidth: .infinity, minHeight: video ? 220 : 80, maxHeight: 220)
                    }
                    if canUpload { picker }
                } header: {
                    heading(InstagramWords.imageLabel)
                } footer: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Instagram fetches the picture from this address itself, so it has to be hosted somewhere public first. Feed pictures must be between 4:5 and 1.91:1.")
                        Text(draft.story ? InstagramWords.storyVideoHint : InstagramWords.reelVideoHint)
                        if canUpload { Text(uploading ? "Uploading…" : InstagramWords.uploadHint) }
                    }
                }
                if draft.isReel(was: post) {
                    Section {
                        TextField("Cover address", text: $draft.coverUrl, prompt: Text(verbatim: "https://cdn.example.com/posts/my-reel-cover.jpg"))
                            .autocorrectionDisabled()
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            .keyboardType(.URL)
                            #endif
                        if let link = InstagramWords.pictureLink(draft.coverUrl) {
                            InstagramPicture(link: link)
                                .frame(maxWidth: .infinity, minHeight: 80, maxHeight: 220)
                        }
                        if canUpload { coverPicker }
                    } header: {
                        heading(InstagramWords.coverLabel)
                    } footer: {
                        Text(InstagramWords.coverHint)
                    }
                }
                Section {
                    Toggle(InstagramWords.holdForStream, isOn: $draft.requireLive)
                } footer: {
                    if post?.approved == true { Text(InstagramWords.approvedHint) }
                }
                if let problem {
                    Section {
                        Text(problem)
                            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                            .foregroundStyle(Spine.Palette.danger)
                    }
                }
            }
            .formStyle(.grouped)
            .navigationTitle(post == nil ? "New post" : "Edit post")
            .spineInlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(post == nil ? "Add to the queue" : "Save changes") { Task { await save() } }
                        .disabled(busy || uploading || !draft.canSave)
                }
            }
        }
        #if os(macOS)
        .frame(minWidth: 520, minHeight: 640)
        #endif
    }

    private func heading(_ text: String) -> some View { Text(text).textCase(nil) }

    /// The phone picks from its photo library and the Mac from its files, where a post's picture
    /// is likelier to be. Either way it is hosted first and the post saved second, so a failed
    /// save leaves the address in the field.
    @ViewBuilder private var picker: some View {
        #if os(iOS)
        // Either surface may be a video (a Reel on the feed); the library's are QuickTime movies, taken as they are.
        PhotosPicker(selection: $picked, matching: .any(of: [.images, .videos])) {
            Label("Or choose a picture or video from this phone", systemImage: "photo")
        }
        .disabled(busy || uploading)
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task { await upload { try await item.loadTransferable(type: Data.self) } }
        }
        #else
        Button("Or choose a picture or video from this computer…") { choosing = true }
            .disabled(busy || uploading)
            .fileImporter(isPresented: $choosing, allowedContentTypes: [.image, .mpeg4Movie, .quickTimeMovie]) { result in
                guard case .success(let url) = result else { return }
                Task {
                    await upload {
                        let scoped = url.startAccessingSecurityScopedResource()
                        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                        return try Data(contentsOf: url)
                    }
                }
            }
        #endif
    }

    /// The cover's own picker: a picture only. It is hosted first, as the post's file is.
    @ViewBuilder private var coverPicker: some View {
        #if os(iOS)
        PhotosPicker(selection: $pickedCover, matching: .images) {
            Label("Or choose a cover from this phone", systemImage: "photo")
        }
        .disabled(busy || uploading)
        .onChange(of: pickedCover) { _, item in
            guard let item else { return }
            pickedCover = nil
            Task { await upload(cover: true) { try await item.loadTransferable(type: Data.self) } }
        }
        #else
        Button("Or choose a cover from this computer…") { choosingCover = true }
            .disabled(busy || uploading)
            .fileImporter(isPresented: $choosingCover, allowedContentTypes: [.image]) { result in
                guard case .success(let url) = result else { return }
                Task {
                    await upload(cover: true) {
                        let scoped = url.startAccessingSecurityScopedResource()
                        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                        return try Data(contentsOf: url)
                    }
                }
            }
        #endif
    }

    private func upload(cover: Bool = false, _ read: () async throws -> Data?) async {
        uploading = true
        problem = nil
        defer { uploading = false }
        do {
            guard let raw = try await read() else {
                problem = "That file could not be read."
                return
            }
            if cover {
                // Redrawn as a JPEG when it is anything else, as a post's picture is. A cover is never a video.
                guard !InstagramJPEG.isMovie(raw), let jpeg = InstagramJPEG.data(from: raw) else {
                    problem = "A cover has to be a picture."
                    return
                }
                draft.coverUrl = try await APIClient.shared.uploadInstagramImage(jpeg, story: false, cover: true).url
                return
            }
            // A video goes up byte for byte: the server checks its length and size, and nothing here re-encodes it.
            if InstagramJPEG.isMovie(raw) {
                draft.imageUrl = try await APIClient.shared.uploadInstagramImage(raw, story: draft.story, video: true).url
                return
            }
            guard let jpeg = InstagramJPEG.data(from: raw) else {
                problem = "That picture could not be read."
                return
            }
            draft.imageUrl = try await APIClient.shared.uploadInstagramImage(jpeg, story: draft.story).url
        } catch {
            problem = error.localizedDescription
        }
    }

    private func save() async {
        busy = true
        problem = nil
        do {
            if let post {
                let fields = draft.changes(from: post)
                if !fields.isEmpty { try await APIClient.shared.editInstagram(post.id, fields: fields) }
            } else {
                try await APIClient.shared.createInstagram(draft.created)
            }
            await saved()
            dismiss()
        } catch {
            problem = error.localizedDescription
            busy = false
        }
    }
}

// MARK: - Social Media (Instagram, Bluesky, Threads)

/// The three posting queues the Social Media place holds.
enum SocialChannel: String, CaseIterable, Identifiable {
    case instagram, bluesky, threads

    var id: String { rawValue }
    var label: String {
        switch self {
        case .instagram: return "Instagram"
        case .bluesky: return SocialWords.bluesky
        case .threads: return SocialWords.threads
        }
    }
}

/// The place that holds the three posting queues, as the web's Social Media does (2026-12-12). Still
/// the `instagram` menu entry on both apps, so saved menu orders keep working. Each queue keeps its
/// own screen; the switch in the bar picks which, as `PlacePicker` does for two.
///
/// The choice is the caller's state, as `PlacePicker`'s is.
///
/// All three lists stay built and only the chosen one is drawn (`placeLayer`, which says why).
struct SocialMediaView: View {
    @Binding var channel: SocialChannel

    var body: some View {
        ZStack {
            InstagramView().placeLayer(front: channel == .instagram)
            SocialChannelView(platform: .bluesky).placeLayer(front: channel == .bluesky)
            SocialChannelView(platform: .threads).placeLayer(front: channel == .threads)
        }
        .navigationTitle("Social Media")
        .toolbar {
            ToolbarItem(placement: .principal) {
                Picker("Social Media", selection: $channel) {
                    ForEach(SocialChannel.allCases) { Text($0.label).tag($0) }
                }
                .pickerStyle(.segmented)
                .fixedSize()
                .accessibilityLabel("Social Media channel")
            }
        }
    }
}

// MARK: - Social Media calendar

/// The way in from each queue. A row, not a fourth segment in the bar: the bar's switch is as wide as an iPhone
/// allows with three names in it, and the calendar is of all three.
private struct SocialCalendarLink: View {
    var body: some View {
        NavigationLink {
            SocialCalendarView()
        } label: {
            Label("Calendar of every channel", systemImage: "calendar")
        }
    }
}

/// How a post stands, as the web colours it. Which channel it is for is always written out.
private struct PlannedMark: View {
    let post: PlannedPost
    /// Room for words. Without it the mark is a dot, and the list under the grid says the rest.
    let wide: Bool

    private var fill: Color {
        switch post.state {
        case "scheduled": return Spine.Palette.accent
        case "needs-approval": return Spine.Palette.attentionSoft
        case "dry-run": return Spine.Palette.accentSoft
        case "failed": return Spine.Palette.dangerSoft
        default: return Spine.Palette.bgInset
        }
    }

    private var ink: Color {
        switch post.state {
        case "scheduled": return Spine.Palette.onAccent
        case "needs-approval": return Spine.Palette.attention
        case "dry-run": return Spine.Palette.accent
        case "failed": return Spine.Palette.danger
        default: return Spine.Palette.textDim
        }
    }

    /// Dashed is the one waiting for a person, so it can be told apart without its colour.
    @ViewBuilder private func edge(_ shape: some InsettableShape) -> some View {
        switch post.state {
        case "needs-approval": shape.strokeBorder(Spine.Palette.attention, style: StrokeStyle(lineWidth: 1, dash: wide ? [3, 2] : [2, 1.5]))
        case "scheduled": EmptyView()
        case "failed": shape.strokeBorder(Spine.Palette.danger, lineWidth: 1)
        case "dry-run": shape.strokeBorder(Spine.Palette.accentLine, lineWidth: 1)
        default: shape.strokeBorder(Spine.Palette.borderStrong, lineWidth: 1)
        }
    }

    var body: some View {
        if wide {
            Text("\(SocialMonth.shortTime(post.time)) \(post.channelName)")
                .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                .strikethrough(post.isSkipped || post.state == "off")
                .lineLimit(1)
                .foregroundStyle(ink)
                .padding(.horizontal, 4)
                .padding(.vertical, 1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(fill, in: RoundedRectangle(cornerRadius: 4))
                .overlay { edge(RoundedRectangle(cornerRadius: 4)) }
        } else {
            RoundedRectangle(cornerRadius: 2.5)
                .fill(fill)
                .overlay { edge(RoundedRectangle(cornerRadius: 2.5)) }
                .frame(width: 9, height: 9)
        }
    }
}

/// When every channel's posts go out, a month at a time (docs/SOCIAL.md, "The calendar on the screen"), as the web's
/// Calendar tab. It only shows: a post is opened on its own page, which is the one place to approve or change it.
struct SocialCalendarView: View {
    /// The month, the day and what was loaded are in the store for the reason the queues are: on the Mac, coming back
    /// from a post draws another copy of this screen, which would be on this month again and know nothing.
    private let store = SocialQueueStore.shared
    @State private var error: String?
    /// The newest load; an older one that finishes late is ignored.
    @State private var loads = 0
    @State private var width: CGFloat = 0
    @ScaledMetric(relativeTo: .caption2) private var tall: CGFloat = 104
    @ScaledMetric(relativeTo: .caption2) private var short: CGFloat = 52

    private static let inSquare = 3
    private static let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    private static let columns = Array(repeating: GridItem(.flexible(minimum: 0), spacing: 1), count: 7)

    private var month: SocialMonth { store.month }
    private var planned: Planned? { store.planned[month] }
    private var posts: [PlannedPost] { (planned?.posts ?? []).filter { store.showSkipped || !$0.isSkipped } }
    private var skipped: Int { planned?.posts.filter { $0.isSkipped && month.contains($0.day) }.count ?? 0 }
    private var wide: Bool { width >= 600 }

    var body: some View {
        let today = SocialMonth.today()
        let byDay = Dictionary(grouping: posts, by: \.day)
        let day = month.shownDay(picked: store.pickedDay, today: today, posts: posts)
        ScrollView {
            VStack(alignment: .leading, spacing: Spine.Space.md) {
                bar
                Text(planned.map { _ in month.summary(posts) } ?? (error == nil ? "Loading…" : ""))
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.textDim)
                if let error { ErrorNotice(message: error) { Task { await load() } } }
                grid(byDay, today: today, shown: day)
                under
                if planned != nil, let day { list(byDay[day] ?? [], on: day) }
            }
            .padding(Spine.Space.lg)
            .frame(maxWidth: 900, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle("Calendar")
        .spineInlineTitle()
        .refreshable { await load() }
        .task(id: month) { await load() }
        // A post's page writes what it reads to the store, so an approval or a delete made there shows here.
        .onChange(of: store.instagram) { Task { await load() } }
        .onChange(of: store.social) { Task { await load() } }
    }

    private var bar: some View {
        HStack(spacing: Spine.Space.sm) {
            Text(month.label)
                .font(SpineFont.sans(Spine.TypeSize.title3, relativeTo: .title3).weight(.semibold))
                .foregroundStyle(Spine.Palette.text)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            Button { move(to: month.shifted(by: -1)) } label: { Image(systemName: "chevron.left") }
                .accessibilityLabel("Previous month")
            Button("Today") {
                let today = SocialMonth.today()
                move(to: SocialMonth(day: today), picked: today)
            }
            Button { move(to: month.shifted(by: 1)) } label: { Image(systemName: "chevron.right") }
                .accessibilityLabel("Next month")
        }
        .buttonStyle(.bordered)
    }

    private func grid(_ byDay: [String: [PlannedPost]], today: String, shown: String?) -> some View {
        VStack(spacing: 4) {
            HStack(spacing: 1) {
                ForEach(Self.weekdays, id: \.self) { name in
                    Text(name)
                        .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                        .foregroundStyle(Spine.Palette.textFaint)
                        .frame(maxWidth: .infinity)
                }
            }
            .accessibilityHidden(true)
            // The gaps show the ground colour, so the squares share one hairline.
            LazyVGrid(columns: Self.columns, spacing: 1) {
                ForEach(month.days, id: \.self) { day in
                    square(day, posts: byDay[day] ?? [], isToday: day == today, isShown: day == shown)
                }
            }
            .padding(1)
            .background(Spine.Palette.border)
            .clipShape(RoundedRectangle(cornerRadius: Spine.Radius.md))
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    private func square(_ day: String, posts here: [PlannedPost], isToday: Bool, isShown: Bool) -> some View {
        let inMonth = month.contains(day)
        return Button { store.pickedDay = day } label: {
            VStack(alignment: .leading, spacing: 3) {
                Text(String(Int(day.suffix(2)) ?? 0))
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption2).weight(isToday ? .semibold : .regular))
                    .foregroundStyle(isToday ? Spine.Palette.bg : inMonth ? Spine.Palette.text : Spine.Palette.textFaint)
                    .padding(.horizontal, 5)
                    .padding(.vertical, 1)
                    .background { if isToday { Capsule().fill(Spine.Palette.text) } }
                if wide {
                    ForEach(here.prefix(Self.inSquare)) { PlannedMark(post: $0, wide: true) }
                } else {
                    HStack(spacing: 2) {
                        ForEach(here.prefix(Self.inSquare)) { PlannedMark(post: $0, wide: false) }
                    }
                    .padding(.leading, 3)
                }
                if here.count > Self.inSquare {
                    Text("+\(here.count - Self.inSquare)")
                        .font(SpineFont.sans(Spine.TypeSize.caption - 2, relativeTo: .caption2))
                        .foregroundStyle(Spine.Palette.textDim)
                        .padding(.leading, 4)
                }
            }
            .padding(wide ? 4 : 3)
            .frame(maxWidth: .infinity, alignment: .topLeading)
            .frame(height: wide ? tall : short, alignment: .top)
            .background(inMonth ? Spine.Palette.bgElevated : Spine.Palette.bg)
            .overlay { if isShown { Rectangle().strokeBorder(Spine.Palette.accent, lineWidth: 2) } }
            .clipped()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(spoken(day, here))
        .accessibilityAddTraits(isShown ? .isSelected : [])
    }

    private func spoken(_ day: String, _ here: [PlannedPost]) -> String {
        let said = here.isEmpty ? "no posts" : here.map { "\($0.time) \($0.label), \($0.word)" }.joined(separator: "; ")
        return "\(SocialMonth.dayLabel(day)), \(said)"
    }

    /// What the colours mean, for those in use, and the way to the skipped ones.
    @ViewBuilder private var under: some View {
        let used = Self.legend.compactMap { state in posts.first { $0.state == state } }
        if !used.isEmpty {
            FlowLayout(spacing: Spine.Space.md) {
                ForEach(used, id: \.state) { post in
                    HStack(spacing: 5) {
                        PlannedMark(post: post, wide: false)
                        Text(post.word)
                            .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                            .foregroundStyle(Spine.Palette.textDim)
                    }
                    .accessibilityHidden(true)
                }
            }
        }
        if skipped > 0 {
            Button(store.showSkipped ? "Hide skipped" : "Show skipped (\(skipped))") { store.showSkipped.toggle() }
                .buttonStyle(.bordered)
        }
        if let left = planned?.unplaced, left > 0 {
            Text("\(left) left out, because the time zone on the post could not be read.")
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                .foregroundStyle(Spine.Palette.danger)
        }
    }

    private static let legend = ["scheduled", "needs-approval", "dry-run", "failed", "off", "posted"]

    private func list(_ here: [PlannedPost], on day: String) -> some View {
        VStack(alignment: .leading, spacing: Spine.Space.sm) {
            Text(SocialMonth.dayLabel(day))
                .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body).weight(.semibold))
                .foregroundStyle(Spine.Palette.text)
                .accessibilityAddTraits(.isHeader)
            if here.isEmpty {
                Text("Nothing goes out on this day.")
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.textDim)
            }
            ForEach(here) { post in
                Divider()
                // A posted one is best seen where it was posted, and an old one may have left the queue.
                if post.state == "posted", let link = post.permalink.flatMap({ URL(string: $0) }) {
                    Link(destination: link) { line(post, symbol: "arrow.up.right") }
                        .buttonStyle(.plain)
                } else {
                    NavigationLink { page(post) } label: { line(post, symbol: "chevron.right") }
                        .buttonStyle(.plain)
                }
            }
        }
    }

    @ViewBuilder private func page(_ post: PlannedPost) -> some View {
        if let platform = SocialPlatform(rawValue: post.channel) {
            SocialPostView(platform: platform, postID: post.postID)
        } else {
            InstagramPostView(postID: post.postID)
        }
    }

    private func tone(_ post: PlannedPost) -> StatusChip.Tone {
        switch post.state {
        case "scheduled": return .ok
        case "needs-approval": return .warn
        case "dry-run": return .accent
        case "failed": return .danger
        default: return .neutral
        }
    }

    private func line(_ post: PlannedPost, symbol: String) -> some View {
        HStack(alignment: .top, spacing: Spine.Space.md) {
            VStack(alignment: .leading, spacing: 4) {
                FlowLayout(spacing: 6) {
                    Text("\(post.time) · \(post.label)")
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.semibold))
                        .foregroundStyle(Spine.Palette.text)
                    StatusChip(text: post.word, tone: tone(post))
                }
                Text(verbatim: post.title)
                    .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body))
                    .foregroundStyle(Spine.Palette.text)
                if let wait = post.onlyIf {
                    Text(wait)
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(Spine.Palette.textDim)
                }
                if !post.text.isEmpty {
                    Text(verbatim: post.text)
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(Spine.Palette.textDim)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: 0)
            Image(systemName: symbol)
                .font(.footnote)
                .foregroundStyle(Spine.Palette.textFaint)
                .accessibilityHidden(true)
        }
        .multilineTextAlignment(.leading)
        .padding(.vertical, 2)
        .contentShape(Rectangle())
    }

    private func move(to next: SocialMonth, picked: String? = nil) {
        store.month = next
        store.pickedDay = picked
        error = nil
    }

    private func load() async {
        let asked = month
        let days = asked.days
        guard let from = days.first, let to = days.last else { return }
        loads += 1
        let mine = loads
        do {
            let found = try await APIClient.shared.socialCalendar(from: from, to: to)
            guard mine == loads else { return }
            store.planned[asked] = found
            error = nil
        } catch {
            // Leaving the month cancels its load, which is not a failure to report.
            guard mine == loads, asked == month, !Task.isCancelled else { return }
            self.error = error.localizedDescription
        }
    }
}

/// A Bluesky or Threads posting queue (docs/SOCIAL.md), one tab of Social Media. The rules are the
/// Instagram queue's: the list only finds a post, and approving is done on the post's own page.
/// Posts come from the marketing kit; there is no New post here, as there is none on the web.
struct SocialChannelView: View {
    let platform: SocialPlatform

    private let store = SocialQueueStore.shared
    private var queue: SocialQueue? { store.social[platform] }
    @State private var error: String?
    @State private var showClosed = false

    private var closed: [SocialPost] { queue?.rows.filter(\.isClosed) ?? [] }
    private var shown: [SocialPost] { showClosed ? queue?.rows ?? [] : queue?.rows.filter { !$0.isClosed } ?? [] }

    var body: some View {
        List {
            if let error {
                ErrorNotice(message: error) { Task { await load() } }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
            }
            SocialCalendarLink()
            if let queue {
                SocialModeLine(platform: platform, queue: queue)
                if shown.isEmpty {
                    EmptyNotice(symbol: "text.bubble", title: "The queue is empty", detail: SocialWords.empty(platform))
                        .listRowBackground(Color.clear)
                }
                ForEach(shown) { post in
                    NavigationLink {
                        SocialPostView(platform: platform, postID: post.id)
                    } label: {
                        row(post)
                    }
                }
                if !closed.isEmpty {
                    Button(showClosed ? "Hide posted and skipped" : "Show posted and skipped (\(closed.count))") {
                        showClosed.toggle()
                    }
                }
            } else if error == nil {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .refreshable { await load() }
        // Runs again on the way back from a post, so a row says what the server now says.
        .onAppear { Task { await load() } }
        .onPlaceFront { await load() }
    }

    private func row(_ post: SocialPost) -> some View {
        HStack(alignment: .top, spacing: Spine.Space.md) {
            InstagramPicture(link: post.imageLink, video: post.isVideo)
                .frame(width: 56, height: post.isVideo ? 100 : 70)
            VStack(alignment: .leading, spacing: 4) {
                SocialChips(post: post)
                Text(post.postId)
                    .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body).weight(.semibold))
                    .foregroundStyle(Spine.Palette.text)
                Text(post.dueLabel)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textDim)
                // Cut short here and nowhere else: the post's own page has every word, above Approve.
                Text(verbatim: post.text.isEmpty ? SocialWords.noText : post.text)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textDim)
                    .lineLimit(2)
            }
        }
        .padding(.vertical, 2)
        .opacity(post.isClosed ? 0.6 : 1)
    }

    private func load() async {
        let asked = platform
        do {
            let found = try await APIClient.shared.socialQueue(asked)
            guard asked == platform else { return }
            store.social[asked] = found
            error = nil
        } catch {
            guard asked == platform else { return }
            self.error = error.localizedDescription
        }
    }
}

/// Off, dry run or live, and how the server is signed in. Live is in the danger colour.
private struct SocialModeLine: View {
    let platform: SocialPlatform
    let queue: SocialQueue

    var body: some View {
        Text(SocialWords.mode(platform, queue: queue))
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
            .foregroundStyle(queue.live ? Spine.Palette.danger : Spine.Palette.textDim)
            .fixedSize(horizontal: false, vertical: true)
    }
}

private struct SocialChips: View {
    let post: SocialPost

    var body: some View {
        FlowLayout(spacing: 4) {
            StatusChip(text: SocialWords.status(post.status))
            if post.status == "pending" {
                StatusChip(
                    text: SocialWords.approval(approved: post.approved, stale: post.staleApproval),
                    tone: post.approved ? .ok : .warn
                )
            }
            if post.isVideo { StatusChip(text: SocialWords.video) }
            if post.edited { StatusChip(text: SocialWords.editedHere) }
            if post.requireLive == "live" { StatusChip(text: SocialWords.waitsForLive) }
            if post.requireLive == "replay" { StatusChip(text: SocialWords.waitsForReplay) }
        }
    }
}

/// One Bluesky or Threads post in full, and the only place to approve it. The same page as
/// `InstagramPostView`, for the same reasons: the text is never shortened, Approve comes after it
/// and names the hash of what was on screen, and the page changes only when the server has answered.
struct SocialPostView: View {
    let platform: SocialPlatform
    let postID: String

    @Environment(\.dismiss) private var dismiss
    @State private var queue: SocialQueue?
    @State private var post: SocialPost?
    /// The post on screen is what the last load returned.
    @State private var isCurrent = false
    @State private var busy = false
    @State private var error: String?
    /// Different content loaded, or the post is gone.
    @State private var changed: String?
    /// Why the last answer did not go through.
    @State private var problem: String?
    /// The newest load; an older one that finishes late is ignored.
    @State private var loads = 0
    @State private var editing: SocialPost?
    @State private var removing: SocialPost?

    var body: some View {
        ScrollView {
            // Not lazy: the whole post is laid out above the button.
            VStack(alignment: .leading, spacing: Spine.Space.lg) {
                if let error { ErrorNotice(message: error) { Task { await load() } } }
                if let changed { warning(changed) }
                if let queue { SocialModeLine(platform: platform, queue: queue) }
                if let post {
                    // One identity for what is read and what approves it: a change to either resets both.
                    VStack(alignment: .leading, spacing: Spine.Space.lg) {
                        content(post)
                        actions(post)
                        details(post)
                    }
                    .id(post)
                } else if error == nil && changed == nil {
                    ProgressView().frame(maxWidth: .infinity)
                }
            }
            .padding(Spine.Space.lg)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .id(post?.hash ?? "")
        .navigationTitle("\(platform.label) post")
        .spineInlineTitle()
        .refreshable { await load() }
        .task(id: postID) { await load() }
        .sheet(item: $editing) { shown in
            SocialEditor(platform: platform, post: shown, canUpload: queue?.canUpload) { await load() }
        }
        .confirmationDialog(
            "Delete from the queue",
            isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
            titleVisibility: .visible,
            presenting: removing
        ) { shown in
            Button("Delete", role: .destructive) { Task { await remove(shown) } }
        } message: { shown in
            Text(SocialWords.deleteMessage(platform, post: shown))
        }
    }

    private func warning(_ text: String) -> some View {
        Text(text)
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.semibold))
            .foregroundStyle(Spine.Palette.danger)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func quiet(_ text: String) -> some View {
        Text(text)
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
            .foregroundStyle(Spine.Palette.textDim)
            .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private func content(_ post: SocialPost) -> some View {
        // Says so when it is only what was last loaded: an answer whose reply was lost may have gone through.
        if isCurrent || busy {
            SocialChips(post: post)
        } else {
            quiet("When last loaded: \(SocialWords.statusLine(post))")
        }
        InstagramPicture(link: post.imageLink, video: post.isVideo, playable: true)
            .frame(maxWidth: 420, minHeight: post.isVideo ? 320 : 120, maxHeight: 420, alignment: .leading)
            .accessibilityLabel(post.altText)
        VStack(alignment: .leading, spacing: 4) {
            Text(post.postId)
                .font(SpineFont.sans(Spine.TypeSize.title3, relativeTo: .title3).weight(.semibold))
                .foregroundStyle(Spine.Palette.text)
            quiet(post.dueLabel)
        }
        Text(verbatim: post.text.isEmpty ? SocialWords.noText : post.text)
            .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body))
            .foregroundStyle(Spine.Palette.text)
            .textSelection(.enabled)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(Spine.Space.md)
            .background(Spine.Palette.bgInset, in: RoundedRectangle(cornerRadius: Spine.Radius.md))
        if let held = post.holdReason { warning("Held: \(held)") }
        if let link = post.permalink, let url = URL(string: link) {
            Link("View on \(platform.label)", destination: url)
        }
    }

    @ViewBuilder private func actions(_ post: SocialPost) -> some View {
        if let problem { warning(problem) }
        if post.canTakeBack {
            Button("Take the approval back") { Task { await answer { try await APIClient.shared.revokeSocial(post) } } }
                .buttonStyle(.bordered)
                .disabled(busy)
        } else if post.canApprove {
            if isCurrent || busy {
                HoldToApprove(busy: busy) { Task { await approve(post) } }
                    .frame(maxWidth: 320)
            } else {
                quiet("This can be approved once it loads again.")
            }
        } else if post.status == "pending" {
            warning("This cannot be approved: \(post.blockers.joined(separator: "; "))")
        }
        if post.canEdit || post.canDelete {
            HStack(spacing: Spine.Space.md) {
                // Only from a fresh load: an edit names the hash of the post it was given.
                if post.canEdit {
                    Button("Edit") { editing = post }
                        .buttonStyle(.bordered)
                        .disabled(busy || !isCurrent)
                }
                if post.canDelete {
                    Button("Delete", role: .destructive) { removing = post }
                        .buttonStyle(.bordered)
                        .disabled(busy)
                }
            }
        }
    }

    private func details(_ post: SocialPost) -> some View {
        DisclosureGroup("Details") {
            VStack(alignment: .leading, spacing: Spine.Space.sm) {
                fact("Queue id", post.id)
                fact("Account", "@\(post.account)")
                fact("Not posted after", post.expiresLabel)
                fact("Alt text", post.altText)
                if !post.links.isEmpty { fact("Links", post.links.joined(separator: ", ")) }
                if let note = post.note { fact("Note", note) }
                if let last = post.lastError { fact("Last result", last) }
                fact("Picture address", post.imageUrl ?? "(none yet)")
                fact("Picture fingerprint", post.imageSha256 ?? "(none)")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, Spine.Space.sm)
        }
        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
    }

    private func fact(_ name: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(name)
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(Spine.Palette.textFaint)
            Text(verbatim: value)
                .font(SpineFont.mono(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(Spine.Palette.textDim)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    /// `shown` is the post that was under the button. If it is not still the one on screen, this does nothing.
    private func approve(_ shown: SocialPost) async {
        guard isCurrent, !busy, shown == post, shown.canApprove else { return }
        await answer { try await APIClient.shared.approveSocial(shown) }
    }

    /// Skipped on the server, not erased, and nothing on the platform is touched. The page closes
    /// once the server says so; a refusal stays here, on what the server now says.
    private func remove(_ shown: SocialPost) async {
        guard !busy else { return }
        busy = true
        problem = nil
        defer { busy = false }
        do {
            try await APIClient.shared.skipSocial(shown)
            let after = try? await APIClient.shared.socialQueue(platform)
            if let after { SocialQueueStore.shared.social[platform] = after }
            dismiss()
        } catch {
            problem = error.localizedDescription
            await load()
        }
    }

    /// Send it, then load again whatever happened. Nothing is sent twice.
    private func answer(_ send: () async throws -> SocialPost) async {
        guard !busy else { return }
        busy = true
        isCurrent = false
        problem = nil
        defer { busy = false }
        do {
            _ = try await send()
        } catch {
            problem = error.localizedDescription
        }
        await load()
    }

    private func load() async {
        loads += 1
        let mine = loads
        do {
            let found = try await APIClient.shared.socialQueue(platform)
            guard mine == loads else { return }
            SocialQueueStore.shared.social[platform] = found
            let fresh = found.rows.first { $0.id == postID }
            if let post, let fresh, post.hash != fresh.hash {
                changed = "This post changed. Read it again before approving."
            } else if fresh == nil {
                changed = "This post is no longer in the queue."
            } else {
                changed = nil
            }
            queue = found
            post = fresh
            isCurrent = fresh != nil
            error = nil
        } catch {
            guard mine == loads else { return }
            isCurrent = false
            self.error = error.localizedDescription
        }
    }
}

/// Change a waiting post's text, alt text, and picture or video, as the web's editor does. Saving takes any approval
/// back, and a later seed from the kit leaves the post alone.
private struct SocialEditor: View {
    @Environment(\.dismiss) private var dismiss
    let platform: SocialPlatform
    let post: SocialPost
    /// Whether the server can host a file. Nil from one that cannot change a post's file: no field is shown then.
    let canUpload: Bool?
    let saved: () async -> Void

    @State private var text: String
    @State private var alt: String
    @State private var file: String
    @State private var busy = false
    @State private var uploading = false
    @State private var problem: String?
    #if os(iOS)
    @State private var picked: PhotosPickerItem?
    #else
    @State private var choosing = false
    #endif

    init(platform: SocialPlatform, post: SocialPost, canUpload: Bool?, saved: @escaping () async -> Void) {
        self.platform = platform
        self.post = post
        self.canUpload = canUpload
        _file = State(initialValue: post.imageUrl ?? "")
        self.saved = saved
        _text = State(initialValue: post.text)
        _alt = State(initialValue: post.altText)
    }

    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var used: Int { platform.length(trimmed) }
    private var over: Bool { used > platform.textMax }
    private var address: String { file.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var newFile: Bool { address != (post.imageUrl ?? "") }
    private var showsVideo: Bool { InstagramWords.looksLikeVideo(address) || (post.isVideo && !newFile) }
    private var unchanged: Bool { text == post.text && alt == post.altText && !newFile }
    private var altEmpty: Bool { alt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextEditor(text: $text)
                        .frame(minHeight: 160)
                        .accessibilityLabel("Text")
                } header: {
                    Text("\(SocialWords.textLabel) (\(used) of \(platform.textMax))").textCase(nil)
                } footer: {
                    if over {
                        Text("That is over \(platform.label)'s \(platform.textMax).").foregroundStyle(Spine.Palette.danger)
                    }
                }
                if canUpload != nil {
                    Section {
                        // `verbatim`, or the placeholder is read as a link and drawn like a filled field.
                        TextField("Picture or video address", text: $file, prompt: Text(verbatim: "https://cdn.example.com/posts/my-post.mp4"))
                            .autocorrectionDisabled()
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            .keyboardType(.URL)
                            #endif
                        if let link = InstagramWords.pictureLink(address) {
                            InstagramPicture(link: link, video: showsVideo, playable: true)
                                .frame(maxWidth: .infinity, minHeight: showsVideo ? 220 : 80, maxHeight: 220)
                        }
                        if canUpload == true { picker }
                    } header: {
                        Text(SocialWords.fileLabel).textCase(nil)
                    } footer: {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(platform.fileHint)
                            if canUpload == true { Text(uploading ? "Uploading…" : SocialWords.uploadHint) }
                        }
                    }
                }
                Section {
                    TextEditor(text: $alt)
                        .frame(minHeight: 80)
                        .accessibilityLabel("Alt text")
                        .onChange(of: alt) { _, now in
                            if now.count > SocialWords.altMax { alt = String(now.prefix(SocialWords.altMax)) }
                        }
                } header: {
                    Text(SocialWords.altLabel).textCase(nil)
                } footer: {
                    Text("\(newFile ? "\(SocialWords.newFileHint) " : "")\(post.approved ? SocialWords.approvedHint : "")\(SocialWords.seedHint)")
                }
                if let problem {
                    Section {
                        Text(problem)
                            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                            .foregroundStyle(Spine.Palette.danger)
                    }
                }
            }
            .formStyle(.grouped)
            .navigationTitle("Edit post")
            .spineInlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save changes") { Task { await save() } }
                        .disabled(busy || uploading || unchanged || over || trimmed.isEmpty || altEmpty || (newFile && address.isEmpty))
                }
            }
        }
        #if os(macOS)
        .frame(minWidth: 520, minHeight: 480)
        #endif
    }

    /// The phone's photo library or the Mac's files, as the Instagram editor's. The file is hosted first and the post
    /// saved second, so a failed save leaves the address in the field.
    @ViewBuilder private var picker: some View {
        #if os(iOS)
        PhotosPicker(selection: $picked, matching: .any(of: [.images, .videos])) {
            Label("Or choose a picture or video from this phone", systemImage: "photo")
        }
        .disabled(busy || uploading)
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task { await upload { try await item.loadTransferable(type: Data.self) } }
        }
        #else
        Button("Or choose a picture or video from this computer…") { choosing = true }
            .disabled(busy || uploading)
            .fileImporter(isPresented: $choosing, allowedContentTypes: [.image, .mpeg4Movie, .quickTimeMovie]) { result in
                guard case .success(let url) = result else { return }
                Task {
                    await upload {
                        let scoped = url.startAccessingSecurityScopedResource()
                        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                        return try Data(contentsOf: url)
                    }
                }
            }
        #endif
    }

    private func upload(_ read: () async throws -> Data?) async {
        uploading = true
        problem = nil
        defer { uploading = false }
        do {
            guard let raw = try await read() else {
                problem = "That file could not be read."
                return
            }
            let video = InstagramJPEG.isMovie(raw)
            let ready = video ? await SocialMovie.ready(raw) : InstagramJPEG.data(from: raw, maxBytes: platform.imageMax)
            guard let ready else {
                problem = video ? "That video could not be made into an MP4." : "That picture could not be read."
                return
            }
            file = try await APIClient.shared.uploadSocialMedia(ready, platform: platform, video: video).url
        } catch {
            problem = error.localizedDescription
        }
    }

    private func save() async {
        busy = true
        problem = nil
        do {
            try await APIClient.shared.editSocial(post, text: text, altText: alt, imageUrl: newFile ? address : nil)
            await saved()
            dismiss()
        } catch {
            problem = error.localizedDescription
            busy = false
        }
    }
}
