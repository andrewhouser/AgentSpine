import SwiftUI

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

/// The Instagram posting queue (docs/INSTAGRAM.md), shared by the iPhone and the Mac. In this file
/// because a new one needs a project edit.
///
/// This list only finds a post. Approving makes it public, so that is done one post at a time on
/// `InstagramPostView`, under the whole of it: no swipe, no button on a row, nothing in bulk.
struct InstagramView: View {
    @State private var queue: InstagramQueue?
    @State private var error: String?

    var body: some View {
        List {
            if let error {
                ErrorNotice(message: error) { Task { await load() } }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
            }
            if let queue {
                InstagramModeLine(queue: queue)
                if queue.rows.isEmpty {
                    EmptyNotice(
                        symbol: "camera",
                        title: "The queue is empty",
                        detail: "Seed it with npm run instagram -- seed."
                    )
                    .listRowBackground(Color.clear)
                }
                ForEach(queue.rows) { post in
                    NavigationLink {
                        InstagramPostView(postID: post.id)
                    } label: {
                        row(post)
                    }
                }
            } else if error == nil {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .navigationTitle("Instagram")
        .refreshable { await load() }
        // Runs again on the way back from a post, so a row says what the server now says.
        .onAppear { Task { await load() } }
    }

    private func row(_ post: InstagramPost) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(post.id)
                .font(SpineFont.mono(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold))
                .foregroundStyle(Spine.Palette.text)
            Text(InstagramWords.statusLine(post.status, approved: post.approved, approvedChanged: post.approvedChanged))
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(Spine.Palette.textDim)
        }
        .padding(.vertical, 2)
    }

    private func load() async {
        do {
            queue = try await APIClient.shared.instagramQueue()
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
        Text(InstagramWords.mode(enabled: queue.enabled, live: queue.live))
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
            .foregroundStyle(queue.live ? Spine.Palette.danger : Spine.Palette.textDim)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// One post in full, and the only place to approve it.
///
/// What is approved is what was read. The card is the server's own text, caption and image line
/// included, never shortened, and Approve comes after it on the page, so reaching it means passing
/// all of it. It sends the hash of the post on screen, and the server refuses if the post has
/// changed. When different content loads, the page goes back to its top and any hold in progress
/// is dropped. It is live only while the last load succeeded, nothing here is saved, and the page
/// changes only when the server has answered.
struct InstagramPostView: View {
    let postID: String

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

    /// Says so when it is only what was last loaded: an answer whose reply was lost may have gone through.
    private func statusText(_ post: InstagramPost) -> String {
        let line = InstagramWords.statusLine(post.status, approved: post.approved, approvedChanged: post.approvedChanged)
        return isCurrent || busy ? line : "When last loaded: \(line)"
    }

    @ViewBuilder private func content(_ post: InstagramPost) -> some View {
        Text(statusText(post))
            .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
            .foregroundStyle(Spine.Palette.textDim)
        if let link = post.permalink, let url = URL(string: link) {
            Link("View the post", destination: url)
        }
        Text(verbatim: post.card)
            .font(SpineFont.mono(Spine.TypeSize.caption, relativeTo: .caption))
            .foregroundStyle(Spine.Palette.text)
            .textSelection(.enabled)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(Spine.Space.md)
            .background(Spine.Palette.bgInset, in: RoundedRectangle(cornerRadius: Spine.Radius.md))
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
                Text("This can be approved once it loads again.")
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.textDim)
            }
        } else if post.status == "pending" {
            warning("This cannot be approved: \(post.blockers.joined(separator: "; "))")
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
