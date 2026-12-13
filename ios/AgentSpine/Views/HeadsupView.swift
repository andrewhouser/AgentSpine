import SwiftUI

/// Things the assistant noticed coming up: birthdays, anniversaries, bills, appointments.
///
/// The morning push summarises them; this is the full list, and where you answer. On a birthday or
/// an anniversary, "Yes" also sends the assistant off to find gift ideas or restaurants, and the
/// results appear under the item as cards you can scroll and tap. A card opens the real page in
/// the browser; its photo comes from the AgentSpine server, not the retailer, so this phone never
/// contacts a shop just because you looked at an idea.
struct HeadsupView: View {
    /// The Mac draws the dates in a column of their own beside this list (`MacHeadsupView`), so it
    /// turns them off here. The phone keeps them as sections.
    var showsDates = true
    /// The Mac hangs each item on the spine, dated, in the order it comes due (the directions'
    /// timeline). The phone keeps the plain list.
    var timeline = false

    @Environment(AppState.self) private var state
    @State private var items: [Headsup] = []
    @State private var dates = HeadsupDates(proposals: [], remembered: [])
    @State private var loaded = false
    @State private var loadError: String?
    @State private var actionError: String?
    @State private var checking = false
    @State private var note: String?
    @State private var previewing = false
    @State private var preview: HeadsupPreview?
    /// The remembered date being corrected, when the editor is up.
    @State private var editing: RememberedDate?

    /// Research is running in the background for something you said Yes to. Drives the polling.
    private var looking: Bool {
        items.contains {
            $0.researchesOnYes && $0.state == "accepted" && $0.cards.isEmpty && $0.researchError == nil
        }
    }

    var body: some View {
        List {
            if let loadError {
                ErrorNotice(message: loadError) { Task { await load() } }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
            }

            Section {
                Button {
                    Task { await checkNow() }
                } label: {
                    if checking {
                        HStack(spacing: 8) {
                            ProgressView().controlSize(.small)
                            Text("Checking…")
                        }
                    } else {
                        Label("Check now", systemImage: "arrow.clockwise")
                    }
                }
                .disabled(checking)
                Button {
                    Task { await previewNow() }
                } label: {
                    if previewing {
                        HStack(spacing: 8) {
                            ProgressView().controlSize(.small)
                            Text("Looking…")
                        }
                    } else {
                        Label("Preview what Check now would send", systemImage: "eye")
                    }
                }
                .disabled(previewing || checking)
                if let preview {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(Self.previewSummary(preview))
                        ForEach(preview.offers, id: \.self) { o in
                            Text("\(o.subject) · \(o.kind.capitalized) · \(Self.previewWhen(o.daysUntil)) · \(Self.previewReason(o.reason))")
                        }
                        if !preview.errors.isEmpty {
                            Text("Couldn't read everything: \(preview.errors.joined(separator: "; "))")
                        }
                    }
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.textDim)
                }
                if let note {
                    Text(note).font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote)).foregroundStyle(Spine.Palette.textDim)
                }
            }

            if items.isEmpty && loadError == nil {
                EmptyNotice(
                    symbol: "sparkles",
                    title: loaded ? "Nothing coming up" : "Loading…",
                    detail: "It looks at your calendar each morning. Tell it a date in a thread — \"Garrett's birthday is March 4\" — and it will remember."
                )
                .listRowBackground(Color.clear)
            }

            ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                let row = HeadsupRow(
                    item: item,
                    timeline: timeline,
                    answer: { a in Task { await answer(item, a) } },
                    research: { Task { await research(item) } }
                )
                if timeline {
                    // Open questions are hollow amber, as everywhere else on the spine.
                    SpineRow(
                        node: item.isOpen ? .waiting : .plain,
                        isFirst: index == 0,
                        isLast: index == items.count - 1
                    ) { row }
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 0, leading: Spine.Space.lg, bottom: 0, trailing: Spine.Space.lg))
                } else {
                    row
                }
            }

            if showsDates, !dates.proposals.isEmpty {
                Section("Dates it noticed") {
                    ForEach(dates.proposals) { proposal in
                        VStack(alignment: .leading, spacing: 6) {
                            Text(proposal.title).font(SpineFont.sans(Spine.TypeSize.title3, relativeTo: .headline).weight(.semibold))
                            Text("You mentioned this in a thread. Nothing is remembered until you say so.")
                                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                                .foregroundStyle(Spine.Palette.textDim)
                            HStack(spacing: 8) {
                                Button("Remember it") { Task { await decide(proposal, yes: true) } }
                                    .buttonStyle(.borderedProminent)
                                Button("Not a date") { Task { await decide(proposal, yes: false) } }
                                    .buttonStyle(.bordered)
                            }
                            .controlSize(.small)
                        }
                        .padding(.vertical, 4)
                    }
                }
            }

            if showsDates, !dates.remembered.isEmpty {
                Section("Dates it remembers") {
                    ForEach(dates.remembered) { date in
                        // The whole row opens the editor: a date is corrected far more often than forgotten.
                        Button {
                            editing = date
                        } label: {
                            HStack {
                                Text(date.title).foregroundStyle(Spine.Palette.text)
                                Spacer(minLength: 0)
                                Image(systemName: "pencil").foregroundStyle(Spine.Palette.textFaint)
                            }
                        }
                        .accessibilityHint("Edits this date")
                        .swipeActions(edge: .trailing) {
                            Button(role: .destructive) {
                                Task { await forget(date) }
                            } label: {
                                Label("Forget", systemImage: "trash")
                            }
                        }
                    }
                }
            }
        }
        .spineGroupedListStyle()
        .navigationTitle("Heads-up")
        .refreshable { await load() }
        .task { await load() }
        .onPlaceFront { await load() }
        // Research finishes in the background after a Yes. Poll while any is still looking, and
        // stop after two minutes: an item accepted before research existed never gets cards, and
        // must not keep this screen polling for as long as it is open.
        .task(id: looking) {
            guard looking else { return }
            for _ in 0..<30 {
                try? await Task.sleep(for: .seconds(4))
                if Task.isCancelled { return }
                await load()
            }
        }
        .sheet(item: $editing) { date in
            RememberedDateEditor(date: date) { withdrawn in
                note = RememberedDateRules.savedNote(withdrawn: withdrawn)
                Task { await load() }
            }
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

    // MARK: - Loading and acting

    private func load() async {
        do {
            items = try await APIClient.shared.headsups()
            // A failure to load the dates alone must not hide the list above it.
            if let latest = try? await APIClient.shared.headsupDates() { dates = latest }
            // Keep the tab's badge in step with what this screen just showed, without a second request.
            state.headsupWaiting = items.filter { $0.state == "offered" }.count + dates.proposals.count
            loadError = nil
        } catch {
            loadError = error.localizedDescription
        }
        loaded = true
    }

    private func answer(_ item: Headsup, _ answer: String) async {
        do {
            try await APIClient.shared.answerHeadsup(item.id, answer: answer)
            await load()
        } catch {
            actionError = error.localizedDescription
        }
    }

    private func research(_ item: Headsup) async {
        do {
            _ = try await APIClient.shared.researchHeadsup(item.id)
            await load()
        } catch {
            actionError = error.localizedDescription
        }
    }

    private static func previewSummary(_ p: HeadsupPreview) -> String {
        if !p.offers.isEmpty {
            return "Check now would offer \(p.offers.count). Nothing was sent or recorded."
                + (p.deferred > 0 ? " \(p.deferred) more would wait for tomorrow." : "")
        }
        if p.deferred > 0 {
            return "Nothing would go out right now: it's quiet hours or the daily limit is reached. "
                + "Nothing was sent or recorded."
        }
        return "Nothing would be offered right now. Nothing was sent or recorded."
    }

    private static func previewWhen(_ days: Int) -> String {
        days == 0 ? "today" : days == 1 ? "tomorrow" : "in \(days) days"
    }

    private static func previewReason(_ reason: String) -> String {
        switch reason {
        case "new": return "first mention"
        case "reminder": return "reminder"
        case "snoozed": return "back from snooze"
        case "changed": return "details changed"
        default: return reason
        }
    }

    private func previewNow() async {
        previewing = true
        note = nil
        defer { previewing = false }
        do {
            preview = try await APIClient.shared.previewHeadsups()
        } catch {
            preview = nil
            note = error.localizedDescription
        }
    }

    private func checkNow() async {
        preview = nil
        checking = true
        defer { checking = false }
        do {
            let r = try await APIClient.shared.runHeadsups()
            switch r.status {
            case "sent":
                note = "Sent \(r.offered) heads-up\(r.offered == 1 ? "" : "s")."
                    + (r.deferred > 0 ? " \(r.deferred) more waiting for tomorrow." : "")
            case "nothing":
                note = "Nothing new to mention right now."
            case "quiet":
                note = "It's quiet hours (9 pm to 6 am), so nothing was sent."
            case "disabled":
                note = "Heads-up is turned off on the server (HEADSUP_ENABLED)."
            default:
                note = "Couldn't check the calendar: \(r.errors.joined(separator: "; "))"
            }
            await load()
        } catch {
            note = error.localizedDescription
        }
    }

    private func decide(_ proposal: HeadsupProposal, yes: Bool) async {
        do {
            // notify: false. Answering a date proposal needs no push back to this phone.
            if yes {
                try await APIClient.shared.approve(proposal.confirmationID, notify: false)
            } else {
                try await APIClient.shared.reject(proposal.confirmationID, notify: false)
            }
            await load()
        } catch {
            actionError = error.localizedDescription
        }
    }

    private func forget(_ date: RememberedDate) async {
        do {
            try await APIClient.shared.deleteHeadsupDate(date.id)
            await load()
        } catch {
            actionError = error.localizedDescription
        }
    }
}

// MARK: - A row

private struct HeadsupRow: View {
    let item: Headsup
    var timeline = false
    let answer: (String) -> Void
    let research: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if timeline, let due = item.dueDate {
                // "Fri Nov 20 · in 2 days", the date in mono and amber while it waits on you.
                HStack(spacing: Spine.Space.sm) {
                    Text(due.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day()))
                        .font(SpineFont.mono(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(item.isOpen ? Spine.Palette.attention : Spine.Palette.textDim)
                    Text(item.relativeDays)
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(Spine.Palette.textFaint)
                }
            }
            HStack(alignment: .firstTextBaseline) {
                Text(item.subject).font(SpineFont.sans(Spine.TypeSize.title3, relativeTo: .headline).weight(.semibold))
                Spacer()
                Text(item.kindLabel)
                    .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2).weight(.semibold))
                    .padding(.horizontal, 7)
                    .padding(.vertical, 3)
                    .background(Spine.Palette.bgInset, in: Capsule())
                    .foregroundStyle(Spine.Palette.textDim)
            }
            // The timeline already says when in its date line.
            let detail = timeline ? item.detailLine(includingWhen: false) : item.detailLine
            if !detail.isEmpty {
                Text(detail)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textDim)
            }

            if item.isOpen {
                HStack(spacing: 8) {
                    Button(item.yesLabel) { answer("yes") }
                        .buttonStyle(.borderedProminent)
                    Menu {
                        Button("Remind me tomorrow") { answer("later") }
                        Button("Don't suggest this", role: .destructive) { answer("never") }
                    } label: {
                        Text("Not now")
                    }
                    .buttonStyle(.bordered)
                }
                .controlSize(.small)
            }

            if let watch = item.watch {
                watchStatus(watch)
            }

            if item.yesAction == "remind", let reminders = item.reminders, !reminders.isEmpty {
                reminderStatus(reminders)
            }

            if item.researchesOnYes && (item.state == "accepted" || item.state == "researched") {
                results
            }
        }
        .padding(.vertical, 4)
    }

    /// The reminders a Yes on a booking set up: each step, when it is due and what became of it,
    /// under the server's one-line account of what was set and where the drafted messages are.
    @ViewBuilder
    private func reminderStatus(_ reminders: [HeadsupReminder]) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Label("Reminders", systemImage: "bell")
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.semibold))
            if let note = item.researchNote, !note.isEmpty {
                Text(note).font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote)).foregroundStyle(Spine.Palette.textDim)
            }
            ForEach(reminders) { reminder in
                Text(Self.reminderLine(reminder))
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.textDim)
            }
        }
    }

    private static func reminderLine(_ reminder: HeadsupReminder) -> String {
        guard let due = SpineDate.parse(reminder.dueAt) else { return "\(reminder.label): \(reminder.outcome)" }
        return "\(reminder.label), \(due.formatted(date: .abbreviated, time: .shortened)): \(reminder.outcome)"
    }

    /// Where a tracked flight or watched drive stands, in the server's own words, and what is
    /// blocking it when it cannot run yet (a missing key, a policy switch that is off).
    @ViewBuilder
    private func watchStatus(_ watch: HeadsupWatch) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Label(
                watch.active
                    ? (watch.kind == "flight" ? "Tracking this flight" : "Watching traffic")
                    : (watch.kind == "flight" ? "Flight tracking ended" : "Traffic watch ended"),
                systemImage: watch.kind == "flight" ? "airplane" : "car"
            )
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.semibold))
            if let note = watch.note, !note.isEmpty {
                Text(note).font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote)).foregroundStyle(Spine.Palette.textDim)
            }
            if let polled = SpineDate.parse(watch.lastPolled) {
                Text("Last checked " + polled.formatted(date: .omitted, time: .shortened))
                    .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                    .foregroundStyle(Spine.Palette.textDim)
            }
        }
    }

    @ViewBuilder
    private var results: some View {
        if !item.cards.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 10) {
                    ForEach(item.cards) { card in
                        HeadsupCardTile(card: card)
                    }
                }
            }
            if let query = item.query {
                // Shown on purpose: what was asked is never a mystery.
                Text("Searched for: “\(query)”. No names are ever sent.")
                    .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                    .foregroundStyle(Spine.Palette.textDim)
            }
            if let note = item.researchNote, !note.isEmpty {
                Text("\(note).").font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2)).foregroundStyle(Spine.Palette.textDim)
            }
        } else if let error = item.researchError {
            Text("Couldn't finish looking: \(error)")
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                .foregroundStyle(Spine.Palette.warn)
        } else {
            HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text("Looking…").font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote)).foregroundStyle(Spine.Palette.textDim)
            }
        }
        Button(item.cards.isEmpty ? "Try again" : "Look again", action: research)
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
            .buttonStyle(.bordered)
            .controlSize(.small)
    }
}

// MARK: - A result card

private struct HeadsupCardTile: View {
    let card: HeadsupCard

    /// Only ever a web page. A card's URL is whatever the open web said it was, so anything that
    /// is not plain http(s) is shown but not made tappable.
    private var destination: URL? {
        guard let url = URL(string: card.url),
              let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https"
        else { return nil }
        return url
    }

    var body: some View {
        let tile = VStack(alignment: .leading, spacing: 4) {
            HeadsupPhoto(path: card.imageURL)
            Text(card.title)
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.semibold))
                .lineLimit(2)
                .multilineTextAlignment(.leading)
            if card.kind == "gift" {
                // Said out loud rather than hidden: a page that could not be read has no price.
                Text(card.priceText ?? "no price available")
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(card.priceText == nil ? Color.secondary : Color.primary)
            }
            Text(card.host).font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2)).foregroundStyle(Spine.Palette.textDim)
            if let note = card.note, !note.isEmpty {
                Text(note)
                    .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                    .foregroundStyle(Spine.Palette.textDim)
                    .lineLimit(3)
                    .multilineTextAlignment(.leading)
            }
        }
        .frame(width: 150, alignment: .leading)

        if let destination {
            Link(destination: destination) { tile }
                .buttonStyle(.plain)
        } else {
            tile
        }
    }
}

/// A product photo, fetched through the server with the token in a header (never in a URL) and
/// kept in memory only. `AsyncImage` cannot set a header, which is the same reason
/// `AttachmentImage` exists.
private struct HeadsupPhoto: View {
    let path: String?

    @State private var image: PlatformImage?
    @State private var failed = false

    var body: some View {
        Group {
            if let image {
                Image(platformImage: image)
                    .resizable()
                    .scaledToFill()
            } else if path == nil || failed {
                ZStack {
                    Spine.Palette.bgInset
                    Text("no photo").font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2)).foregroundStyle(Spine.Palette.textFaint)
                }
            } else {
                ZStack {
                    Spine.Palette.bgInset
                    ProgressView().controlSize(.small)
                }
            }
        }
        .frame(width: 150, height: 112)
        .clipShape(RoundedRectangle(cornerRadius: 8))
        .task(id: path) { await load() }
    }

    private func load() async {
        guard let path else { return }
        if let cached = HeadsupImageCache.shared.image(for: path) {
            image = cached
            return
        }
        do {
            let data = try await APIClient.shared.headsupImageData(path: path)
            guard let decoded = PlatformImage(data: data) else {
                failed = true
                return
            }
            HeadsupImageCache.shared.store(decoded, for: path)
            image = decoded
        } catch {
            failed = true
        }
    }
}

/// In memory only, like `AttachmentCache`: `NSCache` drops these under pressure and keeps nothing
/// on disk. A path names one set of bytes for as long as the server keeps them.
@MainActor
final class HeadsupImageCache {
    static let shared = HeadsupImageCache()

    private let cache = NSCache<NSString, PlatformImage>()

    private init() {
        cache.countLimit = 80
    }

    func image(for path: String) -> PlatformImage? { cache.object(forKey: path as NSString) }

    func store(_ image: PlatformImage, for path: String) {
        cache.setObject(image, forKey: path as NSString)
    }
}

// MARK: - Display helpers

extension HeadsupProposal {
    /// "Garrett's Birthday, every March 4". The server's card text, minus its shouting prefix.
    var title: String {
        let first = summary.split(separator: "\n").first.map(String.init) ?? who
        return first.replacingOccurrences(of: "REMEMBER A DATE: ", with: "")
    }
}

extension Headsup {
    /// Still needs an answer.
    var isOpen: Bool { state == "offered" || state == "snoozed" }

    /// "Yes" on these goes and looks things up. The server decides, so every client agrees.
    var researchesOnYes: Bool { yesAction == "research" }

    var kindLabel: String {
        switch kind {
        case "anniversary": return "Anniversary"
        case "appointment": return "Appointment"
        case "bill": return "Bill"
        case "birthday": return "Birthday"
        case "booking": return "Booking"
        case "flight": return "Flight"
        case "recurring": return "Recurring"
        default: return kind.capitalized
        }
    }

    /// The due moment. A bare "2026-11-28" is a calendar day, so it is built from its parts in the
    /// current calendar rather than parsed as a UTC instant, which would land a day early west of
    /// Greenwich. Anything longer is a full timestamp.
    var dueDate: Date? {
        let parts = dueAt.split(separator: "-").compactMap { Int($0) }
        if dueAt.count == 10, parts.count == 3 {
            return Calendar.current.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
        }
        return SpineDate.parse(dueAt)
    }

    /// "in 10 days", "tomorrow", "today"; empty once it is past.
    var relativeDays: String {
        guard let due = dueDate else { return "" }
        let calendar = Calendar.current
        let days = calendar.dateComponents(
            [.day],
            from: calendar.startOfDay(for: Date()),
            to: calendar.startOfDay(for: due)
        ).day ?? 0
        switch days {
        case 0: return "today"
        case 1: return "tomorrow"
        case 2...: return "in \(days) days"
        default: return ""
        }
    }

    /// "in 10 days, Sat, Nov 28".
    var whenText: String {
        guard let due = dueDate else { return dueAt }
        let day = due.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
        let relative = relativeDays
        return relative.isEmpty ? day : "\(relative), \(day)"
    }

    var detailLine: String { detailLine(includingWhen: true) }

    func detailLine(includingWhen: Bool) -> String {
        var parts = includingWhen ? [whenText] : []
        if let amount { parts.append(amount) }
        if let location, !location.isEmpty { parts.append(location) }
        if state == "snoozed", let until = SpineDate.parse(snoozeUntil) {
            parts.append("snoozed until " + until.formatted(date: .abbreviated, time: .shortened))
        }
        return parts.joined(separator: " · ")
    }
}

// MARK: - Correcting a remembered date

/// The editor for one remembered date: who, the kind, the day, and the year when you know it.
///
/// Shared by the phone's Heads-up list and the Mac's dates column. Saving does not ask for an
/// approval. The confirmation queue is for what the assistant proposes, and this is you fixing
/// your own list. The server reads the fields with the same rules as the `date_remember` tool,
/// so its refusal is shown as it is written.
struct RememberedDateEditor: View {
    let date: RememberedDate
    /// Called after a save, with how many heads-ups made from the old date were withdrawn.
    let onSaved: (Int) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var who = ""
    @State private var occasion = "birthday"
    @State private var month = 1
    @State private var day = 1
    @State private var yearText = ""
    @State private var error: String?
    @State private var saving = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Who") {
                    TextField("Name, or a relation like my wife", text: $who)
                }
                Section("When") {
                    Picker("Kind", selection: $occasion) {
                        ForEach(RememberedDateRules.occasions, id: \.value) { Text($0.label).tag($0.value) }
                    }
                    Picker("Month", selection: $month) {
                        ForEach(1...12, id: \.self) { Text(monthName($0)).tag($0) }
                    }
                    Picker("Day", selection: $day) {
                        ForEach(1...RememberedDateRules.daysIn(month: month), id: \.self) { Text("\($0)").tag($0) }
                    }
                    TextField("Year, if you know it", text: $yearText)
                        .spineNumberPad()
                }
                if let error {
                    Section { Text(error).foregroundStyle(Spine.Palette.danger) }
                }
                Section {
                    Text("A heads-up already made from the old date is withdrawn. The corrected date is offered again when it is close.")
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(Spine.Palette.textDim)
                }
            }
            .navigationTitle("Edit date")
            .spineInlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await save() } }.disabled(!canSave)
                }
            }
            // A day that the new month does not have is pulled back, so the picker never shows a blank.
            .onChange(of: month) { _, newMonth in
                day = min(day, RememberedDateRules.daysIn(month: newMonth))
            }
            .onAppear(perform: fill)
        }
        #if os(macOS)
        .frame(minWidth: 420, minHeight: 420)
        #endif
    }

    private var canSave: Bool {
        !saving && !who.trimmingCharacters(in: .whitespaces).isEmpty && RememberedDateRules.yearIsValid(yearText)
    }

    private func monthName(_ month: Int) -> String {
        let names = Calendar.current.monthSymbols
        return names.indices.contains(month - 1) ? names[month - 1] : "\(month)"
    }

    private func fill() {
        who = date.who
        occasion = date.occasion
        month = date.month
        day = date.day
        yearText = date.year.map(String.init) ?? ""
    }

    private func save() async {
        saving = true
        defer { saving = false }
        do {
            let reply = try await APIClient.shared.updateHeadsupDate(
                date.id,
                who: who.trimmingCharacters(in: .whitespaces),
                occasion: occasion,
                month: month,
                day: day,
                year: RememberedDateRules.year(from: yearText)
            )
            onSaved(reply.withdrawn)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
