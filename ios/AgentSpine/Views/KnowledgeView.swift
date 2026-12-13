//
//  KnowledgeView.swift
//  AgentSpine
//
//  Shared by the iPhone and Mac targets.
//

import SwiftUI

/// Review what was extracted, and read what is known. A machine-extracted claim is only a proposal until you accept
/// it or reject it; when an accepted decision replaces an earlier one, you say so. Briefs use reviewed claims only.
struct KnowledgeView: View {
    @Environment(AppState.self) private var state
    @State private var claims: [KnowledgeClaim] = []
    @State private var conflicts: [KnowledgeConflict] = []
    @State private var loaded = false
    @State private var loadError: String?
    @State private var actionError: String?
    @State private var replacing: (accepted: KnowledgeClaim, earlier: [KnowledgeClaim])?
    @State private var briefProject: Int?
    @State private var operation = "next-meeting"
    @State private var brief = ""
    @State private var people: [KnowledgeEntity] = []
    @State private var briefPerson: Int?
    @State private var topics: [KnowledgeEntity] = []
    @State private var briefTopic: Int?
    @State private var plan = ""
    @State private var rules: [RetentionRule] = []
    @State private var editingID: Int?
    @State private var editingText = ""
    @State private var allEntities: [KnowledgeEntity] = []
    @State private var aliasEntity: Int?
    @State private var aliasText = ""
    @State private var aliasNotice = ""
    @State private var aliasClash: KnowledgeEntity?

    private static let operations: [(key: String, label: String)] = [
        ("next-meeting", "Brief me for the next meeting"),
        ("what-changed", "What changed this week"),
        ("commitments", "Commitments, overdue first"),
        ("recurring-risks", "Risks that recur"),
        ("stale-topics", "Topics unresolved for a month"),
        ("weekly-summary", "Weekly summary"),
    ]

    var body: some View {
        ScrollViewReader { proxy in
            content.onChange(of: brief) { _, text in
                guard !text.isEmpty else { return }
                // The result sits below the plan box, off screen on a phone. Yield so its row exists before scrolling.
                Task { @MainActor in
                    await Task.yield()
                    withAnimation { proxy.scrollTo("brief-result", anchor: .top) }
                }
            }
        }
    }

    private var content: some View {
        List {
            if let loadError {
                ErrorNotice(message: loadError) { Task { await load() } }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
            }
            Section("Waiting for your review") {
                if claims.isEmpty { Text(loaded ? "Nothing is waiting." : "Loading…").foregroundStyle(Spine.Palette.textDim) }
                ForEach(claims) { claim in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(meta(claim)).font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption)).foregroundStyle(Spine.Palette.textFaint)
                        if editingID == claim.id {
                            TextField("Corrected text", text: $editingText, axis: .vertical)
                                .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body))
                                .textFieldStyle(.roundedBorder)
                        } else {
                            Text(claim.text).font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body).weight(.semibold))
                        }
                        Text("\u{201C}\(claim.passage)\u{201D} (\(claim.sourceText))")
                            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                            .foregroundStyle(Spine.Palette.textDim)
                        Toggle("Sensitive: keep it out of briefs and answers", isOn: Binding(
                            get: { claim.sensitive == 1 },
                            set: { value in Task { await setSensitive(claim, value) } }
                        ))
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                        HStack {
                            Button(editingID == claim.id ? "Accept correction" : "Accept") { Task { await accept(claim) } }
                                .buttonStyle(.borderedProminent)
                                .disabled(editingID == claim.id && editingText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                            Button(editingID == claim.id ? "Cancel" : "Correct") {
                                if editingID == claim.id {
                                    editingID = nil
                                } else {
                                    editingID = claim.id
                                    editingText = claim.text
                                }
                            }
                            .buttonStyle(.bordered)
                            Button("Reject", role: .destructive) { Task { await review(claim, "reject") } }.buttonStyle(.bordered)
                        }
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    }
                }
            }
            if !conflicts.isEmpty {
                Section("Conflicting information") {
                    ForEach(conflicts, id: \.topic) { group in
                        VStack(alignment: .leading, spacing: 6) {
                            Text("\(group.kind): \(group.topic)").font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body).weight(.semibold))
                            ForEach(group.claims) { claim in
                                HStack(alignment: .top) {
                                    Text("\(claim.text) (\(claim.sourceText))")
                                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                                    Spacer()
                                    Button("Wrong") { Task { await retract(claim) } }.buttonStyle(.borderless)
                                }
                            }
                        }
                    }
                }
            }
            Section {
                Picker("Who or what", selection: $aliasEntity) {
                    Text(allEntities.isEmpty ? "Nothing recorded yet" : "Choose").tag(Int?.none)
                    ForEach(allEntities) { entity in Text("\(entity.name) (\(entity.kind))").tag(Int?.some(entity.id)) }
                }
                .disabled(allEntities.isEmpty)
                if let chosen = allEntities.first(where: { $0.id == aliasEntity }), !chosen.aliases.isEmpty {
                    Text("Also known as \(chosen.aliases.joined(separator: ", "))")
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                        .foregroundStyle(Spine.Palette.textDim)
                }
                TextField("Another name, spelling or acronym", text: $aliasText)
                    .autocorrectionDisabled()
                Button("Teach this name") { Task { await teachAlias() } }
                    .disabled(aliasEntity == nil || aliasText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                if !aliasNotice.isEmpty {
                    Text(aliasNotice)
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                        .foregroundStyle(Spine.Palette.textDim)
                }
            } header: {
                Text("Teach a name")
            } footer: {
                Text("From now on this name resolves to the same person, team or topic. If it already belongs to another, you are asked before they are merged.")
            }
            Section("Read a brief") {
                Picker("Project", selection: $briefProject) {
                    Text("Across everything").tag(Int?.none)
                    ForEach(state.projects) { project in Text(project.name).tag(Int?.some(project.id)) }
                }
                if briefProject == nil {
                    Picker("Operation", selection: $operation) {
                        ForEach(Self.operations, id: \.key) { Text($0.label).tag($0.key) }
                    }
                }
                Button(briefProject == nil ? "Show" : "Project brief") { Task { await readBrief() } }
                Picker("Person", selection: $briefPerson) {
                    Text(people.isEmpty ? "No people recorded yet" : "Choose a person").tag(Int?.none)
                    ForEach(people) { person in Text(person.name).tag(Int?.some(person.id)) }
                }
                .disabled(people.isEmpty)
                Button("Person brief") { Task { await readPerson("person") } }.disabled(briefPerson == nil)
                Button("One-on-one prep") { Task { await readPerson("one-on-one") } }.disabled(briefPerson == nil)
                Picker("Topic", selection: $briefTopic) {
                    Text(topics.isEmpty ? "No topics recorded yet" : "Choose a topic").tag(Int?.none)
                    ForEach(topics) { topic in Text(topic.name).tag(Int?.some(topic.id)) }
                }
                .disabled(topics.isEmpty)
                Button("Topic brief") { Task { await readTopic() } }.disabled(briefTopic == nil)
            }
            Section {
                TextEditor(text: $plan)
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .frame(minHeight: 110)
                    .accessibilityLabel("Written plan")
                Button("Compare") { Task { await comparePlan() } }
                    .disabled(plan.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            } header: {
                Text("Compare a plan with the meetings")
            } footer: {
                Text("Paste a written plan. Each line is matched to reviewed decisions and commitments that share its words, and you see what is recorded, what is not, and what the plan leaves out. Matching words is not agreement, so read each pair. Uses the project chosen above, or everything.")
            }
            if !brief.isEmpty {
                Section("Result") {
                    Text(brief)
                        .font(SpineFont.mono(Spine.TypeSize.footnote, relativeTo: .footnote))
                        .textSelection(.enabled)
                        .id("brief-result")
                }
            }
            if !rules.isEmpty {
                Section {
                    ForEach(rules, id: \.artifact) { rule in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(rule.artifact)
                                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.semibold))
                            Text(rule.rule)
                                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                                .foregroundStyle(Spine.Palette.textDim)
                        }
                    }
                } header: {
                    Text("What is kept, and for how long")
                } footer: {
                    Text("These are the server's global rules. A project can keep its raw transcripts for a different time in its Settings.")
                }
            }
        }
        .navigationTitle("Knowledge")
        .refreshable { await load() }
        .task { await load() }
        .onPlaceFront { await load() }
        .sheet(isPresented: Binding(get: { replacing != nil }, set: { if !$0 { replacing = nil } })) { replaceSheet }
        .alert(
            "Merge \(aliasClash?.name ?? "them")?",
            isPresented: Binding(get: { aliasClash != nil }, set: { if !$0 { aliasClash = nil } })
        ) {
            Button("Merge", role: .destructive) {
                aliasClash = nil
                Task { await teachAlias(merge: true) }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("That name already belongs to \(aliasClash?.name ?? "another entry"). Merging moves its claims and relationships here and cannot be undone.")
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

    private var replaceSheet: some View {
        NavigationStack {
            List {
                Section {
                    Text("Choose what this replaces, or leave it. The earlier claim is kept, marked as replaced, with the trail.")
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                        .foregroundStyle(Spine.Palette.textDim)
                }
                ForEach(replacing?.earlier ?? []) { old in
                    Button(old.text) {
                        if let accepted = replacing?.accepted { Task { await replace(old, with: accepted) } }
                    }
                }
            }
            .navigationTitle("Does this replace one?")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Nothing is replaced") { replacing = nil } } }
        }
    }

    private func meta(_ c: KnowledgeClaim) -> String {
        var parts = [c.kind]
        if let owner = c.ownerName { parts.append("owner \(owner)") }
        if let due = c.due { parts.append("due \(due)") }
        if let said = c.saidOn { parts.append("said \(said)") }
        return parts.joined(separator: " · ")
    }

    private func load() async {
        do {
            async let list = APIClient.shared.knowledgeClaims(query: ["review": "proposed", "status": "active"])
            async let conf = try? APIClient.shared.knowledgeConflicts()
            async let entities = try? APIClient.shared.knowledgeEntities()
            async let kept = try? APIClient.shared.retentionRules()
            claims = try await list
            conflicts = await conf ?? []
            // A failed refresh keeps what is on screen, so a chosen person is not lost to a network blip.
            if let found = await entities {
                allEntities = found
                people = found.filter { $0.kind == "person" }
                if let chosen = briefPerson, !people.contains(where: { $0.id == chosen }) { briefPerson = nil }
                topics = found.filter { $0.kind == "topic" }
                if let chosen = briefTopic, !topics.contains(where: { $0.id == chosen }) { briefTopic = nil }
                if let chosen = aliasEntity, !found.contains(where: { $0.id == chosen }) { aliasEntity = nil }
            }
            if let found = await kept { rules = found }
            loadError = nil
        } catch {
            loadError = error.localizedDescription
        }
        loaded = true
    }

    private func review(_ claim: KnowledgeClaim, _ decision: String) async {
        do {
            try await APIClient.shared.knowledgeReview(claim.id, review: decision)
            await load()
        } catch { actionError = error.localizedDescription }
    }

    private func accept(_ claim: KnowledgeClaim) async {
        do {
            let corrected = editingID == claim.id ? editingText : nil
            try await APIClient.shared.knowledgeReview(claim.id, review: "accept", text: corrected)
            if editingID == claim.id { editingID = nil }
            if claim.kind == "decision" || claim.kind == "status" {
                var q = ["kind": claim.kind, "review": "reviewed", "status": "active"]
                if let project = claim.projectID { q["project"] = String(project) }
                let earlier = try await APIClient.shared.knowledgeClaims(query: q).filter { $0.id != claim.id }
                if !earlier.isEmpty { replacing = (claim, Array(earlier.prefix(8))) }
            }
            await load()
        } catch { actionError = error.localizedDescription }
    }

    private func replace(_ old: KnowledgeClaim, with newer: KnowledgeClaim) async {
        replacing = nil
        do {
            try await APIClient.shared.knowledgeSupersede(older: old.id, by: newer.id)
            await load()
        } catch { actionError = error.localizedDescription }
    }

    private func retract(_ claim: KnowledgeClaim) async {
        do {
            try await APIClient.shared.knowledgeReview(claim.id, status: "retracted")
            await load()
        } catch { actionError = error.localizedDescription }
    }

    private func readBrief() async {
        do {
            if let project = briefProject {
                brief = try await APIClient.shared.knowledgeBrief(kind: "project", subject: String(project))
            } else {
                brief = try await APIClient.shared.knowledgeBrief(kind: "op", subject: operation)
            }
        } catch { actionError = error.localizedDescription }
    }

    /// A person's brief, or the one-on-one prep for them (what you owe each other, what is open between you).
    private func readPerson(_ kind: String) async {
        guard let person = briefPerson else { return }
        do {
            brief = try await APIClient.shared.knowledgeBrief(kind: kind, subject: String(person))
        } catch { actionError = error.localizedDescription }
    }

    /// One subject across every project: what is in force, what is open, and what it replaced.
    private func readTopic() async {
        guard let topic = briefTopic else { return }
        do {
            brief = try await APIClient.shared.knowledgeBrief(kind: "topic", subject: String(topic))
        } catch { actionError = error.localizedDescription }
    }

    private func setSensitive(_ claim: KnowledgeClaim, _ value: Bool) async {
        do {
            try await APIClient.shared.knowledgeReview(claim.id, sensitive: value)
            await load()
        } catch { actionError = error.localizedDescription }
    }

    private func teachAlias(merge: Bool = false) async {
        guard let id = aliasEntity else { return }
        let alias = aliasText.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            let result = try await APIClient.shared.knowledgeTeachAlias(id, alias: alias, merge: merge)
            if let clash = result.clash {
                aliasClash = clash
                return
            }
            aliasNotice = result.taught ? "\(result.entity.name) is now also known as \(alias)." : "\(result.entity.name) already has that name."
            aliasText = ""
            await load()
        } catch { actionError = error.localizedDescription }
    }

    private func comparePlan() async {
        do {
            brief = try await APIClient.shared.knowledgePlanBrief(plan, project: briefProject)
        } catch { actionError = error.localizedDescription }
    }
}

// MARK: - A client's commitments

/// What a client is owed and owes: the reviewed commitments in the client's project, each with the task made from
/// it or a button to make one (PLAN-open-work section 14, U6). Shared by the iPhone and Mac client lists. It draws
/// nothing for a client with no project or no commitments, so the list stays a list. Only reviewed commitments
/// are shown; unreviewed ones are counted, as in every brief.
struct ClientCommitmentsView: View {
    let clientID: Int
    @State private var data: ClientCommitments?
    @State private var error: String?

    var body: some View {
        Group {
            if let data, !(data.commitments.isEmpty && data.waitingForReview == 0) {
                VStack(alignment: .leading, spacing: Spine.Space.xs) {
                    Text("Commitments (\(data.commitments.count))")
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold))
                        .foregroundStyle(Spine.Palette.textDim)
                    if let error {
                        Text(error).font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption)).foregroundStyle(.red)
                    }
                    ForEach(data.commitments) { commitment in
                        row(commitment)
                    }
                    if data.waitingForReview > 0 {
                        Text("\(data.waitingForReview) more waiting for review in Knowledge.")
                            .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                            .foregroundStyle(Spine.Palette.textDim)
                    }
                }
            }
        }
        .task(id: clientID) { await load() }
    }

    private func row(_ commitment: ClientCommitment) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spine.Space.sm) {
            Text(commitment.line)
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
            Spacer(minLength: Spine.Space.sm)
            if let task = commitment.task {
                Text("task \(task.status)")
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textDim)
            } else {
                Button("Add as a task") { Task { await addTask(commitment.claimId) } }
                    .buttonStyle(.borderless)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
            }
        }
    }

    private func load() async {
        data = try? await APIClient.shared.clientCommitments(clientID)
    }

    private func addTask(_ claimID: Int) async {
        do {
            _ = try await APIClient.shared.taskFromCommitment(clientID: clientID, claimID: claimID)
            error = nil
            await load()
        } catch { self.error = error.localizedDescription }
    }
}

/// People (PLAN-open-work section 15, R7), shared by the iPhone and the Mac: everyone the knowledge
/// store names, your team first, with what is open each way. Built from reviewed meeting claims only;
/// nothing here collects anything about anyone.
struct PeopleView: View {
    @State private var people: [PersonRow] = []
    @State private var due = DueGroups.empty
    @State private var unplaced: [UnplacedItem] = []
    @State private var settingOwedTo = false
    @State private var loaded = false
    @State private var error: String?

    /// "Due" leads (section 15, R12, Andrew's 2026-11-27 review): what is owed and whose it is
    /// matters more than who. The people follow, each a tap from their page.
    var body: some View {
        List {
            if let error {
                ErrorNotice(message: error) { Task { await load() } }
                    .listRowBackground(Color.clear)
            }
            if loaded && error == nil && due.sections.allSatisfy({ $0.items.isEmpty }) {
                Section("Due") {
                    Text("Nothing open either way.").foregroundStyle(Spine.Palette.textDim)
                }
            }
            ForEach(due.sections.filter { !$0.items.isEmpty }, id: \.label) { section in
                Section("Due · \(section.label)") {
                    ForEach(section.items) { d in
                        NavigationLink {
                            PersonView(personID: d.personId)
                        } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(d.text)
                                Text([PeopleWords.dueOwnerLine(d.direction, name: d.personName), PeopleWords.dueWhenLine(d.due)]
                                    .filter { !$0.isEmpty }.joined(separator: " · "))
                                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                                    .foregroundStyle(d.late ? Spine.Palette.attention : Spine.Palette.textDim)
                            }
                        }
                    }
                }
            }
            if !unplaced.isEmpty { unplacedSection }
            if loaded && people.isEmpty && error == nil {
                EmptyNotice(symbol: "person.2", title: "No one yet", detail: "People appear here as meetings are reviewed.")
                    .listRowBackground(Color.clear)
            }
            Section("People") {
            ForEach(people) { p in
                NavigationLink {
                    PersonView(personID: p.id)
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: Spine.Space.sm) {
                            Text(p.name).fontWeight(.semibold)
                            if p.onTeam {
                                Text("my team")
                                    .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2).weight(.semibold))
                                    .foregroundStyle(Spine.Palette.accent)
                            }
                        }
                        Text(PeopleWords.openCountLine(youOwe: p.youOwe, theyOwe: p.theyOwe)
                             + (p.onTeam ? " · \(PeopleWords.oneToOneLine(p.daysSince))" : ""))
                            .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                            .foregroundStyle(Spine.Palette.textDim)
                    }
                }
            }
            }
        }
        .navigationTitle("People")
        .spineInlineTitle()
        .refreshable { await load() }
        .task { await load() }
    }

    /// Your commitments owed to nobody yet (section 15, R7). Choosing a name is the review that sets it. Only
    /// people already here are offered, so a choice never adds someone to the store.
    private var unplacedSection: some View {
        Section {
            ForEach(unplaced) { item in
                unplacedRow(item)
            }
        } header: {
            Text("\(PeopleWords.unplacedTitle) (\(unplaced.count))")
        } footer: {
            Text(PeopleWords.unplacedNote)
        }
    }

    private func unplacedRow(_ item: UnplacedItem) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(item.text)
            let when = [PeopleWords.dueWhenLine(item.due), item.late ? "late" : ""].filter { !$0.isEmpty }.joined(separator: " · ")
            if !when.isEmpty {
                Text(when)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(item.late ? Spine.Palette.attention : Spine.Palette.textDim)
            }
            if let m = item.moment {
                MomentLinkView(moment: MomentRef(at: m.at, atMs: m.atMs, audio: m.audio, meetingId: m.meetingId, meetingTitle: m.meetingTitle, quote: m.quote, speaker: m.speaker))
            }
            Menu(PeopleWords.unplacedPick) {
                ForEach(people) { p in
                    Button(p.name) { Task { await setOwedTo(item, p.name) } }
                }
            }
            .buttonStyle(.borderless)
            .disabled(settingOwedTo || people.isEmpty)
        }
    }

    private func setOwedTo(_ item: UnplacedItem, _ name: String) async {
        settingOwedTo = true
        defer { settingOwedTo = false }
        do {
            try await APIClient.shared.setOwedTo(item.claimId, name: name)
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func load() async {
        do {
            people = try await APIClient.shared.people()
            // An older server has no Due list; the people still show.
            due = (try? await APIClient.shared.peopleDue()) ?? .empty
            unplaced = (try? await APIClient.shared.peopleUnplaced()) ?? []
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
        loaded = true
    }
}

/// One person (section 15, R7): what is open between you both ways, what you have heard lately, and
/// your 1:1s. Swap corrects which way a promise runs, as a review on the server.
struct PersonView: View {
    let personID: Int

    @State private var person: Person?
    @State private var error: String?

    var body: some View {
        List {
            if let error {
                ErrorNotice(message: error) { Task { await load() } }
                    .listRowBackground(Color.clear)
            }
            if let p = person {
                Section {
                    Text(PeopleWords.oneToOneLine(p.daysSince))
                    if let next = p.nextOneToOne {
                        Text("Next: \(next.title), \(SpineDate.relative(next.at))")
                            .foregroundStyle(Spine.Palette.textDim)
                    }
                    Button(p.onTeam ? "Remove from my team" : "Add to my team") {
                        Task { await setTeam(!p.onTeam) }
                    }
                }
                if let items = p.forToday, !items.isEmpty {
                    Section("For today") {
                        ForEach(items) { f in
                            HStack(alignment: .firstTextBaseline, spacing: Spine.Space.sm) {
                                (Text("\(PeopleWords.forTodayLabel(f.kind, name: p.name)): ").foregroundColor(Spine.Palette.textDim) + Text(f.text))
                                if f.late {
                                    Text("late")
                                        .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2).weight(.semibold))
                                        .foregroundStyle(Spine.Palette.danger)
                                }
                            }
                        }
                    }
                }
                if p.open.isEmpty {
                    Section { Text("Nothing open between you.").foregroundStyle(Spine.Palette.textDim) }
                }
                openSection(p, "you-owe")
                openSection(p, "they-owe")
                if !p.heard.isEmpty {
                    Section("Heard lately") {
                        ForEach(p.heard) { h in
                            VStack(alignment: .leading, spacing: 3) {
                                Text(h.text).fontWeight(.semibold)
                                Text(h.kind)
                                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                                    .foregroundStyle(Spine.Palette.textFaint)
                                moment(h.moment)
                            }
                        }
                    }
                }
            } else if error == nil {
                ProgressView()
            }
        }
        .navigationTitle(person?.name ?? "Person")
        .spineInlineTitle()
        .refreshable { await load() }
        .task { await load() }
    }

    @ViewBuilder private func openSection(_ p: Person, _ direction: String) -> some View {
        let items = p.open.filter { $0.direction == direction }
        if !items.isEmpty {
            Section("\(PeopleWords.directionLabel(direction, name: p.name)) (\(items.count))") {
                ForEach(items) { o in
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: Spine.Space.sm) {
                            Text(o.text).fontWeight(.semibold)
                            if o.late {
                                Text("late")
                                    .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2).weight(.semibold))
                                    .foregroundStyle(Spine.Palette.danger)
                            }
                        }
                        moment(o.moment)
                        Button("Swap") { Task { await swap(o, person: p) } }
                            .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                            .buttonStyle(.borderless)
                    }
                }
            }
        }
    }

    @ViewBuilder private func moment(_ m: PersonMoment?) -> some View {
        if let m {
            VStack(alignment: .leading, spacing: 1) {
                Text("\u{201C}\(m.quote)\u{201D}")
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).italic())
                    .foregroundStyle(Spine.Palette.textDim)
                Text([m.meetingTitle, PeopleWords.atLine(m.atMs)].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textFaint)
            }
        }
    }

    private func load() async {
        do {
            person = try await APIClient.shared.person(personID)
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func setTeam(_ on: Bool) async {
        do {
            person = try await APIClient.shared.setOnTeam(personID, on: on)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func swap(_ o: PersonOpenItem, person p: Person) async {
        do {
            if o.direction == "you-owe" {
                try await APIClient.shared.setDirection(o.claimId, owner: p.name, owedTo: "me")
            } else {
                try await APIClient.shared.setDirection(o.claimId, owner: "me", owedTo: p.name)
            }
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
