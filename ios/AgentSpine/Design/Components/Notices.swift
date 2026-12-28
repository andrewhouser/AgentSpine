import AVFoundation
import SwiftUI

/// An error that says what to go and check, rather than a toast that vanishes.
struct ErrorNotice: View {
    let message: String
    var retry: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.sm + 2) {
            Label("Can't load", systemImage: "exclamationmark.triangle.fill")
                .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .subheadline).weight(.semibold))
                .foregroundStyle(Spine.Palette.warn)
            Text(message)
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                .foregroundStyle(Spine.Palette.textDim)
                .fixedSize(horizontal: false, vertical: true)
            if let retry {
                Button("Try again", action: retry)
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.semibold))
                    .buttonStyle(.bordered)
                    .tint(Spine.Palette.accent)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spine.Space.md + 2)
        .background(Spine.Palette.warnSoft, in: RoundedRectangle(cornerRadius: Spine.Radius.md))
        .overlay(RoundedRectangle(cornerRadius: Spine.Radius.md).strokeBorder(Spine.Palette.warnLine, lineWidth: 0.5))
        .padding(.horizontal)
        .accessibilityElement(children: .contain)
    }
}

/// Said once, quietly, at the top of a thread that has touched private material: every reply in
/// it runs on the local model, and a new chat is the way back to the cloud tier. A standing fact
/// about the thread rather than an alert, so it uses the neutral inset colours, not the warning ones.
struct LocalOnlyNotice: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Label("Local only", systemImage: "lock.fill")
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.semibold))
                .foregroundStyle(Spine.Palette.text)
            Text("This thread has touched private material, so every reply runs on the local model. Start a new chat to use the cloud tier.")
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                .foregroundStyle(Spine.Palette.textFaint)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spine.Space.md)
        .background(Spine.Palette.bgInset, in: RoundedRectangle(cornerRadius: Spine.Radius.md))
        .overlay(RoundedRectangle(cornerRadius: Spine.Radius.md).strokeBorder(Spine.Palette.border, lineWidth: 0.5))
        .padding(.horizontal)
        .accessibilityElement(children: .combine)
    }
}

/// Which finished job a follow-up thread asks about, at its top. Without it the first question reads as if from nowhere.
struct AboutRunNotice: View {
    let about: AboutRun

    var body: some View {
        Label(about.text, systemImage: "clock.arrow.circlepath")
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
            .foregroundStyle(Spine.Palette.textDim)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(Spine.Space.md)
            .background(Spine.Palette.bgInset, in: RoundedRectangle(cornerRadius: Spine.Radius.md))
            .overlay(RoundedRectangle(cornerRadius: Spine.Radius.md).strokeBorder(Spine.Palette.border, lineWidth: 0.5))
            .padding(.horizontal)
    }
}

/// This screen is the phone's saved copy, because the server cannot be reached. Always stated, with its age, so an old
/// answer is never read as the current one.
struct CachedNotice: View {
    let savedAt: Date
    var retry: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.sm) {
            Label("Offline: saved copy", systemImage: "icloud.slash")
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.semibold))
                .foregroundStyle(Spine.Palette.warn)
            Text("From \(SpineDate.relative(ISO8601DateFormatter().string(from: savedAt))). Nothing here can be changed or answered until you reconnect.")
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                .foregroundStyle(Spine.Palette.textDim)
                .fixedSize(horizontal: false, vertical: true)
            if let retry {
                Button("Try again", action: retry)
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.semibold))
                    .buttonStyle(.bordered)
                    .tint(Spine.Palette.accent)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spine.Space.md)
        .background(Spine.Palette.warnSoft, in: RoundedRectangle(cornerRadius: Spine.Radius.md))
        .overlay(RoundedRectangle(cornerRadius: Spine.Radius.md).strokeBorder(Spine.Palette.warnLine, lineWidth: 0.5))
        .padding(.horizontal)
        .accessibilityElement(children: .contain)
    }
}

struct EmptyNotice: View {
    let symbol: String
    let title: String
    let detail: String

    @ScaledMetric(relativeTo: .largeTitle) private var glyph: CGFloat = 34

    var body: some View {
        VStack(spacing: Spine.Space.sm) {
            Image(systemName: symbol)
                .font(.system(size: glyph))
                .foregroundStyle(Spine.Palette.textFaint)
                .accessibilityHidden(true)
            Text(title)
                .font(SpineFont.display(Spine.TypeSize.title3, relativeTo: .headline))
                .foregroundStyle(Spine.Palette.text)
            Text(detail)
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                .foregroundStyle(Spine.Palette.textDim)
                .multilineTextAlignment(.center)
        }
        .padding(Spine.Space.xxl)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Today

/// What a tap on a Today row asks its screen to open. The iPhone pushes or switches tab and the
/// Mac changes its detail pane, so the rows only say what, never how.
enum TodayTarget: Hashable {
    case approval(TodayApproval)
    case thread(Int)
    case run(Int)
    case tasks
    case headsup
    case schedules
    case meetings
    /// A 1:1 on the line opens that person's page and its "For today" (section 15, R9).
    case person(Int)
    /// A meeting's "To-dos found" card opens that meeting (section 15, R12).
    case meeting(Int)
    /// The Drop zone row opens the Drop zone, where unfiled items wait (K3).
    case dropZone
}

/// The sections of the Today screen, for a `List` (PLAN-open-work section 14, U1 and U2).
///
/// Here, in a file both targets compile, so the iPhone's `TodayView` and the Mac's `MacTodayView`
/// are the same rows in two frames. Every sentence is `TodayWords` (Models.swift), which
/// `test/today-screen.test.mjs` holds equal to the web's.
///
/// An approval's row has no Approve on it. A tap, or the swipe's Review, opens the whole
/// proposed action in the card a thread uses, and the button is there: a one-line preview with
/// Approve beside it would make approving a rubber stamp.
struct TodaySections: View {
    let store: TodayStore
    let open: (TodayTarget) -> Void
    /// Set where the client can speak; nil hides the button.
    var readAloud: ((String) -> Void)?
    var speaking = false

    private var now: Date { store.screen.flatMap { TodayWords.parse($0.now) } ?? Date() }
    /// Clean runs with no row of their own. Zero from an older server, which still lists them.
    private var quiet: Int { store.screen?.brief.done.quiet ?? 0 }

    var body: some View {
        if let screen = store.screen {
            // The greeting (2026-11-26 redesign): the date, a serif line, then what happened and what needs you.
            Section {
                VStack(alignment: .leading, spacing: Spine.Space.sm) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(Self.eyebrow(screen.now))
                            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.semibold))
                            .tracking(2.4)
                            .foregroundStyle(Spine.Palette.textDim)
                        Spacer(minLength: 0)
                        if let readAloud {
                            Button(speaking ? "Stop reading" : "Read aloud") { readAloud(TodayWords.briefText(screen.brief)) }
                                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                                .buttonStyle(.borderless)
                                .foregroundStyle(Spine.Palette.textDim)
                        }
                    }
                    Text("A little clarity for your day.")
                        .font(SpineFont.headline(Self.greetingSize))
                        .foregroundStyle(Spine.Palette.text)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.vertical, Spine.Space.xs)
                    Text(TodayWords.summaryLine(done: screen.brief.done, waiting: screen.brief.waiting))
                        .font(SpineFont.sans(Spine.TypeSize.title3, relativeTo: .title3).weight(.semibold))
                        .foregroundStyle(Spine.Palette.text)
                        .fixedSize(horizontal: false, vertical: true)
                    line(TodayWords.firstLine(screen.brief.first))
                }
                .padding(.vertical, Spine.Space.sm)
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Brief")
            }
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)

            if store.firstRun {
                FirstRunSection()
            }

            if let board = store.focus {
                FocusSection(board: board, store: store, open: open)
            }

            // The line (2026-12-01): on the Mac the three bands hang on the web's rail, with a joint at
            // each band's label. One modifier on the group reaches every row; `todayRail` says how.
            Group {
                // Exceptions only (2026-12-12): a run with nothing for you has no row, only the count under the list.
                if !screen.since.isEmpty || quiet > 0 {
                    Section {
                        ForEach(screen.since) { s in
                            Button {
                                open(s.runId.map { .run($0) } ?? .schedules)
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    HStack(alignment: .firstTextBaseline, spacing: Spine.Space.sm) {
                                        Text(s.title)
                                            .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .subheadline).weight(.semibold))
                                            .foregroundStyle(Spine.Palette.text)
                                        // A run that finished is on this list for what it said or left waiting, so "finished" adds nothing.
                                        if s.kind != "ok" {
                                            Text(TodayWords.sinceLabel(s.kind))
                                                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold))
                                                .foregroundStyle(Spine.Palette.warn)
                                        }
                                        if (s.waiting ?? 0) > 0 {
                                            Text(TodayWords.sinceWaiting(s.waiting ?? 0))
                                                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold))
                                                .foregroundStyle(Spine.Palette.attention)
                                        }
                                        Spacer(minLength: 0)
                                        Text(SpineDate.relative(s.at))
                                            .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                                            .foregroundStyle(Spine.Palette.textFaint)
                                    }
                                    // What the run told you; for one that went wrong, its closing note.
                                    let said = (s.finding ?? "").isEmpty ? (s.kind == "ok" ? "" : s.detail) : (s.finding ?? "")
                                    if !said.isEmpty {
                                        Text(said)
                                            .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                                            .foregroundStyle((s.finding ?? "").isEmpty ? Spine.Palette.textDim : Spine.Palette.text)
                                            .lineLimit(3)
                                            .multilineTextAlignment(.leading)
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                        if quiet > 0 {
                            line(TodayWords.quietLine(quiet))
                        }
                    } header: {
                        HStack {
                            bandLabel("Behind")
                            Spacer()
                            // An overdue job is not cleared by Seen, so it alone does not offer the button.
                            if quiet > 0 || screen.since.contains(where: { $0.kind != "overdue" }) {
                                Button("Seen") { Task { await store.seen() } }
                                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold))
                                    .accessibilityHint("Clears this list")
                            }
                        }
                        .listRowInsets(EdgeInsets())
                    }
                }
                if !store.undo.isEmpty {
                    Section {
                        ForEach(store.undo) { u in
                            HStack(alignment: .firstTextBaseline, spacing: Spine.Space.sm) {
                                label(title: u.line, detail: SpineDate.timeOfDay(u.at), urgent: false)
                                Spacer(minLength: 0)
                                Button("Undo: \(u.undoLine)") { Task { await store.undoAction(u) } }
                                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold))
                                    .buttonStyle(.bordered)
                            }
                        }
                    } header: {
                        Text("Behind · just now").todaySubhead()
                    }
                }
                if screen.since.isEmpty && quiet == 0 {
                    Section {
                        line("Nothing has run since you last looked.")
                    }
                }

                // Now (section 15, R1): what needs you, in Today's order. The header stands alone as the band's label.
                Section {
                    // A meeting recording now opens from its moment on the line (R4).
                    if let live = screen.live {
                        Button { open(.meetings) } label: {
                            label(title: live.title, detail: MomentWords.liveLine(live.elapsedMs), urgent: true)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                    if store.isEmpty {
                        line("Nothing needs you right now.")
                    }
                } header: {
                    HStack(spacing: Spine.Space.sm) {
                        bandLabel("Now")
                        let need = screen.approvals.count + screen.tasks.count + screen.headsups.count + screen.threads.count + screen.mail.count
                        if need > 0 {
                            Text("\(need) NEED YOU")
                                .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2).weight(.bold))
                                .tracking(1.2)
                                .foregroundStyle(Spine.Palette.attention)
                                .padding(.horizontal, Spine.Space.sm)
                                .padding(.vertical, 3)
                                .background(Spine.Palette.attentionSoft, in: Capsule())
                        }
                    }
                    .listRowInsets(EdgeInsets())
                }

                if !screen.approvals.isEmpty {
                    Section {
                        // An approval is a card with the attention edge (2026-11-26 redesign); Approve is never on it.
                        ForEach(screen.approvals) { a in
                            HStack(spacing: Spine.Space.sm) {
                                row(title: a.summary, detail: expiry(a), note: TodayWords.askedLine(from: a.from?.title, why: a.why), urgent: a.expiringSoon, target: .approval(a)) {
                                    action("Review", prominent: true) { open(.approval(a)) }
                                    action("Later") { Task { await store.later("approval:\(a.id)") } }
                                }
                                Text("Needs approval")
                                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                                    .foregroundStyle(Spine.Palette.attention)
                                    .padding(.horizontal, Spine.Space.sm)
                                    .padding(.vertical, 3)
                                    .background(Spine.Palette.attentionSoft, in: RoundedRectangle(cornerRadius: Spine.Radius.sm))
                                    .overlay(RoundedRectangle(cornerRadius: Spine.Radius.sm).strokeBorder(Spine.Palette.attentionLine))
                            }
                            .listRowBackground(
                                HStack(spacing: 0) {
                                    Rectangle().fill(Spine.Palette.attention).frame(width: 4)
                                    Spine.Palette.attentionSoft
                                }
                                .todayRailBehind()
                            )
                        }
                    }
                }

                if !screen.mail.isEmpty {
                    Section {
                        ForEach(screen.mail) { m in
                            HStack(alignment: .firstTextBaseline, spacing: Spine.Space.sm) {
                                label(title: m.sender, detail: m.subject, urgent: false)
                                Spacer(minLength: 0)
                                StatusChip(text: m.bucket, tone: m.bucket == "urgent" ? .warn : .neutral)
                            }
                        }
                    } header: {
                        Text("Mail from people (\(screen.mail.count))").todaySubhead()
                    }
                }

                if !screen.tasks.isEmpty {
                    Section {
                        ForEach(screen.tasks) { t in
                            row(title: t.title, detail: taskDetail(t), urgent: t.overdue, target: .tasks) {
                                action("Done", prominent: true) { Task { await store.done(t) } }
                                action("Later") { Task { await store.later("task:\(t.id)") } }
                            }
                        }
                    } header: {
                        Text("Due (\(screen.tasks.count))").todaySubhead()
                    }
                }

                if let todos = screen.meetingTodos, !todos.isEmpty {
                    // Section 15, R12: a meeting's to-dos wait here until you review them on the meeting.
                    Section {
                        ForEach(todos) { m in
                            row(title: m.title ?? "Untitled meeting", detail: "\(TodayWords.todosLine(m.count)), to review before they go on Tasks", urgent: false, target: .meeting(m.meetingId)) {
                                action("Review", prominent: true) { open(.meeting(m.meetingId)) }
                            }
                        }
                    } header: {
                        Text("To-dos found in meetings").todaySubhead()
                    }
                }

                if let drop = screen.dropZone, drop.count > 0 {
                    // K3: what was shared or dropped in and has no project yet, so a file sent from the
                    // share sheet is seen without knowing the Drop zone sits inside Knowledge.
                    Section {
                        row(title: "Drop zone", detail: TodayWords.dropZoneLine(drop.count, drop.names), urgent: false, target: .dropZone) {
                            action("File", prominent: true) { open(.dropZone) }
                        }
                    } header: {
                        Text("To file").todaySubhead()
                    }
                }

                if !screen.headsups.isEmpty {
                    Section {
                        ForEach(screen.headsups) { h in
                            row(title: h.subject, detail: [h.kind, h.amount ?? ""].filter { !$0.isEmpty }.joined(separator: " · "), urgent: false, target: .headsup) {
                                action(h.yesLabel, prominent: true) { Task { await store.answer(h, "yes") } }
                                action("Tomorrow") { Task { await store.answer(h, "later") } }
                            }
                        }
                    } header: {
                        Text("Heads-up (\(screen.headsups.count))").todaySubhead()
                    }
                }

                if !screen.threads.isEmpty {
                    Section {
                        ForEach(screen.threads) { c in
                            row(title: c.title, detail: SpineDate.relative(c.updated), urgent: false, target: .thread(c.id)) {
                                action("Later") { Task { await store.later("thread:\(c.id)") } }
                            }
                        }
                    } header: {
                        Text("Replies you have not read (\(screen.threads.count))").todaySubhead()
                    }
                }

                if screen.later > 0 {
                    Section {
                        HStack {
                            line(TodayWords.laterLine(screen.later))
                            Spacer(minLength: 0)
                            Button("Bring back") { Task { await store.bringBack() } }
                                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold))
                                .buttonStyle(.bordered)
                        }
                    }
                }

                // Ahead (section 15, R1): today's remaining schedule runs and calendar, as last read.
                Section {
                    if store.ahead.isEmpty {
                        line(store.calendarAsOf == nil
                             ? "Nothing scheduled today. The calendar shows here once Heads-up or the check-in has read it."
                             : "Nothing else on the calendar or the schedules today.")
                    }
                    ForEach(store.ahead) { a in
                        Button {
                            if a.kind == "schedule" { open(.schedules) } else if let id = a.personId { open(.person(id)) }
                        } label: {
                            HStack(alignment: .firstTextBaseline, spacing: Spine.Space.sm) {
                                Text(a.allDay ? "all day" : SpineDate.timeOfDay(a.at))
                                    .font(SpineFont.mono(Spine.TypeSize.caption))
                                    .foregroundStyle(Spine.Palette.textFaint)
                                label(title: a.title, detail: a.kind == "schedule" ? "runs: \(a.detail)" : a.prep.map { PeopleWords.prepLine(youOwe: $0.youOwe, theyOwe: $0.theyOwe) } ?? a.detail, urgent: false)
                                Spacer(minLength: 0)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(a.kind != "schedule" && a.personId == nil)
                    }
                } header: {
                    bandLabel("Ahead")
                } footer: {
                    if let asOf = store.calendarAsOf { Text("Calendar as of \(SpineDate.relative(asOf))") }
                }
            }
            .todayRail()
        }
    }

    /// "THURSDAY, NOVEMBER 26", from the screen's own clock.
    static func eyebrow(_ iso: String) -> String {
        guard let d = TodayWords.parse(iso) else { return "" }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US")
        f.dateFormat = "EEEE, MMMM d"
        return f.string(from: d).uppercased()
    }

    #if os(iOS)
    static let greetingSize: CGFloat = 34
    #else
    static let greetingSize: CGFloat = 44
    #endif

    /// A band's label on the line: BEHIND, NOW, AHEAD.
    private func bandLabel(_ text: String) -> some View {
        Text(text.uppercased())
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.bold))
            .tracking(2.2)
            .foregroundStyle(Spine.Palette.text)
            .todayJoint(filled: text == "Now")
    }

    private func line(_ text: String) -> some View {
        Text(text)
            .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .subheadline))
            .foregroundStyle(Spine.Palette.textDim)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func expiry(_ a: TodayApproval) -> String {
        let left = TodayWords.expiryLine(TodayWords.hoursUntil(a.expiresAt, now: now))
        return left.isEmpty ? a.tool : left
    }

    private func taskDetail(_ t: TodayTask) -> String {
        let base = TodayWords.taskLine(overdue: t.overdue, waitingOn: t.waitingOn)
        return t.overdue ? base : "\(base) · \(SpineDate.timeOfDay(t.due))"
    }

    private func label(title: String, detail: String, note: String = "", urgent: Bool) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .subheadline).weight(.semibold))
                .foregroundStyle(Spine.Palette.text)
                .multilineTextAlignment(.leading)
            if !detail.isEmpty {
                Text(detail)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(urgent ? .semibold : .regular))
                    .foregroundStyle(urgent ? Spine.Palette.warn : Spine.Palette.textDim)
                    .multilineTextAlignment(.leading)
            }
            // Which job asked and why (A6): never in the warning colour, which belongs to the expiry.
            if !note.isEmpty {
                Text(note)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textDim)
                    .multilineTextAlignment(.leading)
            }
        }
    }

    /// One row. On the phone the actions are behind a swipe, which shows buttons and does nothing
    /// by itself; on the Mac, where there is room and no swipe, they sit at the end of the row.
    @ViewBuilder
    private func row<Actions: View>(title: String, detail: String, note: String = "", urgent: Bool, target: TodayTarget, @ViewBuilder actions: () -> Actions) -> some View {
        #if os(iOS)
        Button { open(target) } label: {
            label(title: title, detail: detail, note: note, urgent: urgent)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .swipeActions(edge: .trailing, allowsFullSwipe: false) { actions() }
        #else
        HStack(alignment: .center, spacing: Spine.Space.sm) {
            Button { open(target) } label: {
                label(title: title, detail: detail, note: note, urgent: urgent)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            actions()
        }
        #endif
    }

    @ViewBuilder
    private func action(_ title: String, prominent: Bool = false, _ run: @escaping () -> Void) -> some View {
        #if os(iOS)
        Button(title, action: run).tint(prominent ? Spine.Palette.accent : Spine.Palette.textDim)
        #else
        Button(title, action: run).controlSize(.small)
        #endif
    }
}

/// The Today line's rail, as the web draws it (`.band` in TodayView.module.css): one rule down the
/// left of each band and a joint beside its label, hollow for Behind and Ahead, filled for Now.
/// The rows sit in a List, so the rule is each row's background and joins because the rows touch.
/// On the Mac since 2026-12-01, and on the iPhone the same day, where the rows lose their card
/// fill to it and lie flat on the page as the web's do.
enum TodayRail {
    /// From the row's left edge to the rule, the rule's width, and from the row's left edge to the text.
    static let lead: CGFloat = 12
    static let width: CGFloat = 2
    static let joint: CGFloat = 12
    #if os(macOS)
    static let indent: CGFloat = 40
    /// The Mac's list starts a row's background this far left of where it puts a header's content
    /// (measured on the first build: the rule came out 16 points left of the joint).
    static let rowEdge: CGFloat = 16
    #else
    /// Tighter on the phone, as the web's band is under 720 pixels (18 against 26).
    static let indent: CGFloat = 32
    static let rowEdge: CGFloat = 0
    #endif

    static func rule(from edge: CGFloat = 0) -> some View {
        Rectangle().fill(Spine.Palette.spine).frame(width: width).padding(.leading, lead + edge)
    }
}

extension View {
    /// Every row in the bands: indented, with the rule behind it.
    @ViewBuilder func todayRail() -> some View {
        self
            .listRowInsets(EdgeInsets(top: 6, leading: TodayRail.indent, bottom: 6, trailing: 8))
            .listRowBackground(TodayRail.rule(from: TodayRail.rowEdge).frame(maxWidth: .infinity, alignment: .leading))
    }

    /// A row that has a background of its own (an approval's card) keeps the rule to its left.
    @ViewBuilder func todayRailBehind() -> some View {
        self
            .padding(.leading, TodayRail.rowEdge + TodayRail.indent - 12)
            .background(alignment: .leading) { TodayRail.rule(from: TodayRail.rowEdge) }
    }

    /// A heading inside a band ("Due (1)"): under the band's label, with the rule passing it.
    @ViewBuilder func todaySubhead() -> some View {
        self
            // Said outright: left alone, the phone draws a list header large and the Mac small.
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.semibold))
            .foregroundStyle(Spine.Palette.textDim)
            .textCase(nil)
            .padding(.leading, TodayRail.indent)
            .padding(.top, Spine.Space.md)
            .padding(.bottom, 4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(alignment: .leading) { TodayRail.rule().frame(maxHeight: .infinity) }
            .listRowInsets(EdgeInsets())
    }

    /// A band's label, with its joint on the rule and the rule running on down from it.
    @ViewBuilder func todayJoint(filled: Bool) -> some View {
        let color = filled ? Spine.Palette.attention : Spine.Palette.textFaint
        self
            .padding(.leading, TodayRail.indent)
            .padding(.vertical, 4)
            .background(alignment: .bottomLeading) {
                TodayRail.rule().frame(maxHeight: .infinity).padding(.top, 10)
            }
            .overlay(alignment: .leading) {
                Circle()
                    .strokeBorder(color, lineWidth: 2)
                    .background(Circle().fill(filled ? color : Spine.Palette.bg))
                    .frame(width: TodayRail.joint, height: TodayRail.joint)
                    .padding(.leading, TodayRail.lead + TodayRail.width / 2 - TodayRail.joint / 2)
                    .accessibilityHidden(true)
            }
            // The phone gives a header its own left margin unless told not to, and only the header's
            // outermost view can say so: Behind and Now, whose labels share a row, repeat this there.
            .listRowInsets(EdgeInsets())
    }
}

/// The ask bar (PLAN-open-work section 15, R1), shared by the iPhone and the Mac. It starts an
/// ordinary chat turn in a new conversation through `TodayStore.ask`. The scope is a project id
/// passed by the screen, never words added to the text; nothing on the screen is copied in.
struct AskBar: View {
    let placeholder: String
    var projectID: Int?
    /// The finished run the question is about, on the run screen.
    var aboutRun: Int?
    var scopeLabel: String?
    /// The Voice switch (PLAN-open-work section 17, V4), for the screens that ask for it: Today, since
    /// 2026-11-29. Nil shows no switch, which is every other ask bar. The screen makes it, because the
    /// listener is the phone's or the Mac's and this file is compiled for both. It owns the microphone
    /// only while this bar is on screen: it is closed before the question goes, and the thread that
    /// opens takes the switch with a microphone of its own.
    var voice: VoiceChat?
    /// Open the conversation the question started.
    let opened: (Int) -> Void

    @Environment(\.scenePhase) private var scenePhase
    @State private var text = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.xs) {
            HStack(spacing: Spine.Space.sm) {
                if let scopeLabel {
                    Text(scopeLabel)
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(Spine.Palette.accent)
                        .padding(.horizontal, Spine.Space.sm)
                        .padding(.vertical, 2)
                        .background(RoundedRectangle(cornerRadius: Spine.Radius.sm).fill(Spine.Palette.accentSoft))
                }
                TextField(placeholder, text: $text)
                    .textFieldStyle(.plain)
                    .disabled(busy)
                    .onSubmit { Task { await send() } }
                Button { Task { await send() } } label: {
                    Image(systemName: busy ? "ellipsis" : "arrow.right")
                        .font(.body.weight(.semibold))
                        .frame(width: 22, height: 22)
                }
                    .accessibilityLabel(busy ? "Asking" : "Ask")
                    .buttonStyle(.borderedProminent)
                    .tint(Spine.Palette.accent)
                    .disabled(busy || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(.leading, Spine.Space.md)
            .padding([.vertical, .trailing], Spine.Space.xs + 2)
            .background(RoundedRectangle(cornerRadius: Spine.Radius.lg).fill(Spine.Palette.bgElevated))
            .overlay(RoundedRectangle(cornerRadius: Spine.Radius.lg).stroke(Spine.Palette.borderStrong, lineWidth: 1))
            if let error {
                Text(error)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.danger)
            }
            if let voice { voiceRow(voice) }
        }
        .padding(.horizontal, Spine.Space.md)
        .padding(.vertical, Spine.Space.sm)
        .onAppear {
            voice?.listener.onCommand = { said in
                // Shown in the box while it goes, then sent as typing it would be.
                text = said
                Task { await send() }
            }
        }
        .onDisappear { voice?.switchOff() }
        // Foreground only (decided 2026-11-29), the same as in a thread.
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { voice?.switchOff() }
        }
    }

    /// The same switch and the same line as the new-conversation screens.
    private func voiceRow(_ voice: VoiceChat) -> some View {
        HStack(spacing: Spine.Space.sm) {
            Button {
                voice.toggle { busy }
            } label: {
                Image(systemName: voice.isOn ? "waveform.circle.fill" : "waveform.circle")
                    .font(.system(size: 20))
                    .foregroundStyle(voice.isOn ? Spine.Palette.accent : Spine.Palette.textDim)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Voice")
            .accessibilityValue(voice.isOn ? "On" : "Off")
            .accessibilityHint("Say the question instead of typing it, and hear the reply. Everything still appears on screen.")

            if let problem = voice.problem {
                Text(problem)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.warn)
                    .fixedSize(horizontal: false, vertical: true)
            } else if let label = voice.label(thinking: busy) {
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
        .padding(.leading, Spine.Space.xs)
    }

    private func send() async {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, !busy else {
            // Nothing usable was heard: reopen rather than leave the microphone held.
            if let voice, voice.isOn, !busy { voice.listener.resume() }
            return
        }
        // One owner of the microphone: this bar's is closed before the thread exists.
        let withVoice = voice?.isOn ?? false
        if withVoice { voice?.switchOff() }
        busy = true
        error = nil
        defer { busy = false }
        do {
            let id = try await TodayStore.shared.ask(t, projectID: projectID, aboutRun: aboutRun)
            text = ""
            // Named before the thread is opened, so only this conversation takes the switch.
            if withVoice { VoiceChat.handOffVoice(to: id) }
            opened(id)
        } catch {
            self.error = error.localizedDescription
            // Nothing was started, so no conversation was named: the switch stays here, on if it was on.
            if withVoice, let voice, !voice.isOn { voice.toggle { false } }
        }
    }
}

/// The thread an ask bar opened. Its own type because a screen can already push an `Int` of its own (a run on
/// Schedules), and two destinations for one type would clash.
struct AskedThread: Hashable, Identifiable {
    let id: Int
}

/// The thread a question about a run opened. Not `AskedThread`: Schedules pushes the run screen in a stack that already
/// has a destination for that type.
struct FollowUpThread: Hashable, Identifiable {
    let id: Int
}

/// The ask box at the foot of a finished run (src/followup.ts), opening its thread in the same stack. Nothing is drawn
/// for a run that cannot be asked about, or one read from the saved copy, which cannot send.
struct FollowUpFoot: ViewModifier {
    let runID: Int
    let followUp: FollowUp?

    @State private var asked: FollowUpThread?

    func body(content: Content) -> some View {
        content
            .safeAreaInset(edge: .bottom) {
                if let followUp, followUp.ok {
                    VStack(alignment: .leading, spacing: 0) {
                        AskBar(placeholder: "Ask about this run…", aboutRun: runID) { asked = FollowUpThread(id: $0) }
                        if let note = followUp.note {
                            Text(note)
                                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                                .foregroundStyle(Spine.Palette.textDim)
                                .fixedSize(horizontal: false, vertical: true)
                                .padding(.horizontal, Spine.Space.md)
                                .padding(.bottom, Spine.Space.sm)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Spine.Palette.bg)
                }
            }
            .navigationDestination(item: $asked) { thread in
                #if os(macOS)
                MacThreadDetail(conversationID: thread.id)
                #else
                ThreadView(conversationID: thread.id)
                #endif
            }
    }
}

/// The ask bar at the foot of a screen (section 15, R1), opening the thread it starts in that screen's own stack.
struct AskBarFoot: ViewModifier {
    let placeholder: String
    var projectID: Int?
    var scopeLabel: String?

    @State private var asked: AskedThread?

    func body(content: Content) -> some View {
        content
            .safeAreaInset(edge: .bottom) {
                AskBar(placeholder: placeholder, projectID: projectID, scopeLabel: scopeLabel) { asked = AskedThread(id: $0) }
                    // A new scope starts an empty box, so words typed for one project never go to another, or to none.
                    .id(projectID)
                    .background(Spine.Palette.bg)
            }
            .navigationDestination(item: $asked) { thread in
                #if os(macOS)
                MacThreadDetail(conversationID: thread.id)
                #else
                ThreadView(conversationID: thread.id)
                #endif
            }
    }
}

/// One card for many (A3), shared by the iPhone's `ApprovalCard` and the Mac's `MacApprovalCard`: every row
/// the call holds, each with a way to take it off or put it back. Every row stays listed, taken off or not,
/// because the answer must name each one (src/confirmations.ts, `narrowBatch`). A label is the sender's
/// text, shown as text; the key is shown when there is none.
struct BatchRowsView: View {
    let rows: [DecisionCard.BatchRow]
    @Binding var dropped: Set<String>

    var body: some View {
        let kept = rows.filter { !dropped.contains($0.key) }.count
        VStack(alignment: .leading, spacing: Spine.Space.xs + 2) {
            VStack(spacing: 0) {
                ForEach(rows) { r in
                    let off = dropped.contains(r.key)
                    HStack(spacing: Spine.Space.sm) {
                        Text(r.label ?? r.key)
                            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                            .foregroundStyle(off ? Spine.Palette.textFaint : Spine.Palette.text)
                            .strikethrough(off)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .fixedSize(horizontal: false, vertical: true)
                        Button(off ? "Put back" : "Take off") {
                            if off { dropped.remove(r.key) } else { dropped.insert(r.key) }
                        }
                        .buttonStyle(.borderless)
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .tint(Spine.Palette.textDim)
                        .accessibilityLabel(off ? "Put back: \(r.label ?? r.key)" : "Take off: \(r.label ?? r.key)")
                    }
                    .padding(.horizontal, Spine.Space.sm + 2)
                    .padding(.vertical, Spine.Space.xs + 2)
                    if r.key != rows.last?.key { Divider() }
                }
            }
            .overlay(RoundedRectangle(cornerRadius: Spine.Radius.sm + 2).strokeBorder(Spine.Palette.border))
            Text(DecisionWords.batchLine(kept: kept, of: rows.count))
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(kept == 0 ? Spine.Palette.warn : Spine.Palette.textDim)
        }
    }
}

/// The four facts of a decision card (PLAN-open-work section 15, R2), shared by the iPhone's
/// `ApprovalCard` and the Mac's `MacApprovalCard`. The sentences are the server's.
struct DecisionFactsView: View {
    let card: DecisionCard

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.sm) {
            fact("What leaves", card.facts.leavesLine, warn: false)
            fact("Where it ran", card.facts.whereLine, warn: false)
            fact("Can it be undone", card.facts.undoLine, warn: false)
            fact("Why it is asking", card.facts.whyLine, warn: card.facts.readOutside)
            if let leaves = card.facts.leaves, !leaves.isEmpty {
                DisclosureGroup("The text that leaves (\(leaves.count))") {
                    ForEach(Array(leaves.enumerated()), id: \.offset) { _, text in
                        Text(text)
                            .font(SpineFont.mono(Spine.TypeSize.caption, relativeTo: .caption))
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(Spine.Space.sm)
                            .background(Spine.Palette.bgInset, in: RoundedRectangle(cornerRadius: Spine.Radius.sm))
                    }
                }
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .tint(Spine.Palette.textDim)
            }
        }
        .padding(Spine.Space.sm + 2)
        .background(Spine.Palette.bgInset, in: RoundedRectangle(cornerRadius: Spine.Radius.sm + 2))
    }

    private func fact(_ title: String, _ text: String, warn: Bool) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(title.uppercased())
                .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2).weight(.bold))
                .foregroundStyle(Spine.Palette.textFaint)
            Text(text)
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                .foregroundStyle(warn ? Spine.Palette.warn : Spine.Palette.text)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// Approve, held rather than tapped (section 15, R2): it fires only after `DecisionWords.holdSeconds`
/// of pressing, and letting go early does nothing. No keyboard shortcut reaches it, on purpose: a
/// Return pressed out of habit must not approve. VoiceOver gets a named action, which is deliberate.
struct HoldToApprove: View {
    var busy = false
    let approve: () -> Void

    @State private var holding = false

    var body: some View {
        ZStack(alignment: .leading) {
            Capsule().fill(Color.attention)
            GeometryReader { geo in
                Capsule()
                    .fill(Color.white.opacity(0.28))
                    .frame(width: holding ? geo.size.width : 0)
                    .animation(holding ? .linear(duration: DecisionWords.holdSeconds) : .easeOut(duration: 0.15), value: holding)
            }
            Text(busy ? "Running…" : holding ? "Keep holding…" : "Hold to approve")
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.semibold))
                .foregroundStyle(Color.white)
                .frame(maxWidth: .infinity)
        }
        .frame(height: 34)
        .clipShape(Capsule())
        .contentShape(Capsule())
        .opacity(busy ? 0.6 : 1)
        .onLongPressGesture(minimumDuration: DecisionWords.holdSeconds, maximumDistance: 30) {
            if !busy { approve() }
        } onPressingChanged: { pressing in
            holding = pressing && !busy
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Hold to approve")
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(named: "Approve") { if !busy { approve() } }
    }
}

/// "Always allow this", when the server offers it: the existing auto-approval proposal, applied
/// through `/api/proposals` by your tap. It applies from the next time; this card still needs an answer.
struct AlwaysAllowRow: View {
    let offer: DecisionCard.AlwaysAllow

    @State private var note: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.xs) {
            if let note {
                Text("\(note). It applies from the next time; this one still needs your answer.")
            } else {
                Text(DecisionWords.alwaysAllowLine(offer))
                Button("Always allow") {
                    Task {
                        do {
                            note = try await APIClient.shared.applyProposal(tool: offer.tool, target: offer.target).message
                        } catch {
                            note = error.localizedDescription
                        }
                    }
                }
                .buttonStyle(.bordered)
            }
        }
        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
        .foregroundStyle(Spine.Palette.textDim)
    }
}

/// Where a moment was said, with the way back to it (section 15, R4 and R5), shared by the iPhone and
/// the Mac: the transcript a minute either side, always, and playback from that second while the
/// recording is kept. The quote and transcript are someone's words: shown, never sent anywhere.
struct MomentLinkView: View {
    let moment: MomentRef

    @State private var lines: [AroundLine]?
    @State private var player: AVAudioPlayer?
    @State private var loadingAudio = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            // A moment you marked has no quote: a mark is a time and nothing else.
            if !moment.quote.isEmpty {
                Text("\u{201C}\(moment.quote)\u{201D}")
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).italic())
                    .foregroundStyle(Spine.Palette.textDim)
            }
            HStack(spacing: Spine.Space.md) {
                Text([moment.meetingTitle, moment.speaker ?? "", MomentWords.atLine(moment.atMs)].filter { !$0.isEmpty }.joined(separator: " · "))
                    .foregroundStyle(Spine.Palette.textFaint)
                if moment.atMs != nil {
                    Button(lines == nil ? "Transcript around it" : "Hide transcript") { Task { await toggleTranscript() } }
                        .buttonStyle(.borderless)
                }
                if moment.audio, moment.atMs != nil {
                    Button(player?.isPlaying == true ? "Stop" : loadingAudio ? "Loading…" : "Play from here") { Task { await togglePlay() } }
                        .buttonStyle(.borderless)
                        .disabled(loadingAudio)
                }
            }
            .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
            if let error {
                Text(error).font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption)).foregroundStyle(Spine.Palette.danger)
            }
            if let lines {
                VStack(alignment: .leading, spacing: 4) {
                    if lines.isEmpty { Text("No transcript is kept for this moment.").foregroundStyle(Spine.Palette.textDim) }
                    ForEach(Array(lines.enumerated()), id: \.offset) { _, l in
                        (Text("\(l.speaker ?? "?") ").bold().foregroundColor(Spine.Palette.textFaint) + Text(l.text))
                            .padding(.horizontal, 4)
                            .background(l.here ? Spine.Palette.accentSoft : Color.clear, in: RoundedRectangle(cornerRadius: 4))
                    }
                }
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                .padding(Spine.Space.sm)
                .background(Spine.Palette.bgInset, in: RoundedRectangle(cornerRadius: Spine.Radius.sm))
            }
        }
        .onDisappear { player?.stop() }
    }

    private func toggleTranscript() async {
        if lines != nil {
            lines = nil
            return
        }
        lines = (try? await APIClient.shared.meetingAround(moment.meetingId, atMs: moment.atMs ?? 0)) ?? []
    }

    private func togglePlay() async {
        if let player, player.isPlaying {
            player.stop()
            self.player = nil
            return
        }
        loadingAudio = true
        defer { loadingAudio = false }
        do {
            let file = try await APIClient.shared.meetingAudioFile(moment.meetingId)
            let p = try AVAudioPlayer(contentsOf: file)
            p.currentTime = Double(moment.atMs ?? 0) / 1000
            p.play()
            player = p
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// A turn's sources (section 15, R5): each claim with its moment, and the part nothing recorded.
struct TurnSourcesView: View {
    let sources: TurnSources

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.sm) {
            if !sources.notFound.isEmpty {
                Text(MomentWords.notFoundLine(sources.notFound))
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.warn)
                    .padding(Spine.Space.sm)
                    .background(Spine.Palette.warnSoft, in: RoundedRectangle(cornerRadius: Spine.Radius.sm))
            }
            ForEach(sources.claims) { c in
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: Spine.Space.sm) {
                        Text(c.text).font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.semibold))
                        if !c.reviewed {
                            Text("lead, not reviewed")
                                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                                .foregroundStyle(Spine.Palette.warn)
                        }
                    }
                    if let m = c.moment { MomentLinkView(moment: m) }
                }
            }
        }
        .padding(.leading, Spine.Space.md)
        .overlay(alignment: .leading) { Rectangle().fill(Spine.Palette.spine).frame(width: 3) }
    }
}

/// The one line under a finished turn: where it ran, folded over the details (section 15, R10). Shared by the
/// iPhone and the Mac, with the web's words (`PrivacyWords`). It opens on a tap, since a phone has no hover.
/// Approvals are drawn by the thread, never in here: a question must not be folded.
struct ReplyFootnote: View {
    let facts: ReplyFacts
    /// Opens the calls and their verdicts, where a screen keeps them elsewhere (the Mac's Trace tab).
    var onTrace: (() -> Void)?
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.xs) {
            Button { open.toggle() } label: {
                HStack(alignment: .firstTextBaseline, spacing: Spine.Space.xs) {
                    Text("\(PrivacyWords.replyLine(facts)) · Details")
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    Image(systemName: open ? "chevron.up" : "chevron.down").imageScale(.small)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(open ? "Hides the details" : "Shows the details")
            if open {
                ForEach(PrivacyWords.replyDetails(facts)) { row in
                    VStack(alignment: .leading, spacing: 0) {
                        Text(row.label)
                        Text(row.value)
                            .foregroundStyle(Spine.Palette.textDim)
                            .fixedSize(horizontal: false, vertical: true)
                            .textSelection(.enabled)
                    }
                }
                if let onTrace, facts.tools > 0 {
                    Button("See each call and its verdict", action: onTrace)
                        .buttonStyle(.plain)
                        .foregroundStyle(Spine.Palette.accent)
                }
            }
        }
        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
        .foregroundStyle(Spine.Palette.textFaint)
    }
}

/// Under an answer: the files it rests on that changed or went missing before it was given, and what
/// was searched when nothing answered. The words are the server's; the web's copy is CoverageNote.tsx.
///
/// Reindexing does not clear the warning, on purpose: this answer was still given from the old copy.
/// It asks again only when something was actually read, or the same warning would come back.
struct CoverageNoteView: View {
    let coverage: AnswerCoverage
    /// Sends the question again; nil where that cannot work.
    var onAskAgain: (() -> Void)?
    @State private var busy = false
    @State private var note: String?
    @State private var reviewing = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.sm) {
            if !coverage.warnings.isEmpty {
                VStack(alignment: .leading, spacing: Spine.Space.sm) {
                    ForEach(coverage.warnings, id: \.self) { line in
                        Text(line)
                            .foregroundStyle(Spine.Palette.warn)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    HStack(spacing: Spine.Space.md) {
                        if !coverage.refresh.isEmpty {
                            Button(busy ? "Reindexing…" : onAskAgain == nil ? "Reindex" : "Reindex and ask again") {
                                Task { await reindex() }
                            }
                            .disabled(busy)
                        }
                        if coverage.projectId != nil {
                            Button("Review sources") { reviewing = true }
                        }
                    }
                    .buttonStyle(.borderless)
                    .tint(Spine.Palette.accent)
                    if let note { Text(note).foregroundStyle(Spine.Palette.textDim) }
                }
                .padding(Spine.Space.sm)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Spine.Palette.warnSoft, in: RoundedRectangle(cornerRadius: Spine.Radius.sm))
            }
            ForEach(coverage.searched, id: \.self) { line in
                Text(line)
                    .foregroundStyle(Spine.Palette.textDim)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("What this answer rests on")
        // A sheet, not a push: the Mac's thread pane and thread window have no navigation stack to push onto.
        .sheet(isPresented: $reviewing) {
            if let project = coverage.projectId {
                NavigationStack {
                    ProjectDetailView(projectID: project, opensDocuments: true)
                        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { reviewing = false } } }
                }
                #if os(macOS)
                .frame(minWidth: 560, minHeight: 560)
                #endif
            }
        }
    }

    private func reindex() async {
        busy = true
        note = nil
        var read = 0
        var problem = ""
        for source in coverage.refresh {
            do {
                let result = try await APIClient.shared.reindexSource(projectID: source.projectId, sourceID: source.sourceId)
                if let error = result.error { problem = error } else { read += 1 }
            } catch {
                problem = error.localizedDescription
            }
        }
        busy = false
        if read == 0 {
            note = "Still can't be read: \(problem)"
        } else if let onAskAgain {
            onAskAgain()
        } else {
            note = "Reindexed. Ask again to use the current files."
        }
    }
}

/// A finished meeting's marks by the transcript line each goes in front of (section 15, R4), shared by the
/// iPhone and the Mac. Placement is `MomentWords.placeMarks`, the same rule as the web's.
struct TranscriptMarks {
    private var before: [Int: [MeetingMark]] = [:]
    /// Marked after the last line, or in a meeting whose transcript is no longer kept.
    private(set) var after: [MeetingMark] = []

    init(_ segments: [MeetingSegment], _ marks: [MeetingMark]) {
        let places = MomentWords.placeMarks(segments.map(\.endMs), marks.map(\.atMs))
        for (mark, place) in zip(marks, places) {
            if place < segments.count {
                before[segments[place].id, default: []].append(mark)
            } else {
                after.append(mark)
            }
        }
    }

    /// The lines' words as one paragraph, each mark in front of the line being said when it was made.
    func text(_ segments: [MeetingSegment]) -> AttributedString {
        var out = AttributedString()
        for (i, segment) in segments.enumerated() {
            if i > 0 { out += AttributedString(" ") }
            for mark in before[segment.id] ?? [] { out += Self.chip(mark) + AttributedString(" ") }
            out += AttributedString(segment.text)
        }
        return out
    }

    /// The marks that come after the last line, or nil when there are none.
    var tail: AttributedString? {
        guard !after.isEmpty else { return nil }
        var out = AttributedString()
        for (i, mark) in after.enumerated() {
            if i > 0 { out += AttributedString(" ") }
            out += Self.chip(mark)
        }
        return out
    }

    private static func chip(_ mark: MeetingMark) -> AttributedString {
        var chip = AttributedString(MomentWords.markLine(mark.atMs))
        chip.font = SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold)
        chip.foregroundColor = Color.attention
        return chip
    }
}

/// The whisper shown while a meeting records (section 18, W6), shared by the iPhone and the Mac: one sentence,
/// why code raised it, and what it points at. It is only ever drawn, never spoken and never a banner: you are
/// in a call, and the decision was that a line is not yet worth an interruption.
struct LiveWhisperLine: View {
    let whisper: MeetingWhisper
    let onDismiss: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: Spine.Space.sm) {
            VStack(alignment: .leading, spacing: 2) {
                Text(whisper.text)
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.text)
                    .fixedSize(horizontal: false, vertical: true)
                Text(whisper.reason)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textFaint)
            }
            Spacer(minLength: 0)
            Button(action: onDismiss) { Image(systemName: "xmark") }
                .buttonStyle(.borderless)
                .foregroundStyle(Spine.Palette.textFaint)
                .accessibilityLabel("Dismiss this suggestion")
        }
        .padding(Spine.Space.sm)
        .background(Spine.Palette.accentSoft, in: RoundedRectangle(cornerRadius: Spine.Radius.sm))
        .accessibilityElement(children: .contain)
    }
}

/// The whispers of a finished meeting (section 18, W5): every line that was written, with Useful and Not.
/// In Watch this is the only place they are seen, and the marks are the only feedback there is, so the
/// header says where the count stands. Pressing a mark again takes it back.
struct WhisperCloseoutList: View {
    let meetingID: Int
    let list: MeetingWhispers
    /// Reload after a mark, so what is drawn is what the server has.
    let onChange: () async -> Void

    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.sm) {
            Text(WhisperWords.statusLine(list.status))
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(Spine.Palette.textFaint)
                .fixedSize(horizontal: false, vertical: true)
            if let error {
                Text(error).font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption)).foregroundStyle(Spine.Palette.danger)
            }
            ForEach(list.whispers) { w in
                VStack(alignment: .leading, spacing: Spine.Space.xs) {
                    Text(w.text.isEmpty ? WhisperWords.pruned : w.text)
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                        .foregroundStyle(w.text.isEmpty ? Spine.Palette.textFaint : Spine.Palette.text)
                        .fixedSize(horizontal: false, vertical: true)
                    Text("\(WhisperWords.minute(w.atMs)) · \(w.reason)\(w.live ? "" : " · not shown")")
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(Spine.Palette.textFaint)
                    HStack(spacing: Spine.Space.sm) {
                        markButton("Useful", value: "useful", for: w)
                        markButton("Not", value: "not", for: w)
                    }
                }
                .padding(.vertical, Spine.Space.xs)
            }
        }
    }

    @ViewBuilder
    private func markButton(_ title: String, value: String, for w: MeetingWhisper) -> some View {
        let chosen = w.mark == value
        // Two styles cannot share one expression, hence the branch.
        if chosen {
            Button(title) { Task { await set(w, nil) } }
                .buttonStyle(.borderedProminent)
                .accessibilityLabel("\(title), chosen. Press to take it back")
        } else {
            Button(title) { Task { await set(w, value) } }
                .buttonStyle(.bordered)
        }
    }

    private func set(_ w: MeetingWhisper, _ mark: String?) async {
        do {
            try await APIClient.shared.markWhisper(meetingID, whisper: w.id, mark: mark)
            error = nil
            await onChange()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// While a meeting records (section 15, R4), shared by the iPhone and the Mac: "Mark this moment",
/// which stores the server's own clock reading and nothing else, and what you still owe the people
/// named in the room, from reviewed claims. Code, not the coach; when nothing is open it says nothing.
struct LiveMomentsView: View {
    let meetingID: Int

    @State private var history: [HistoryLine] = []
    @State private var marks: [MeetingMark] = []
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.sm) {
            HStack(spacing: Spine.Space.md) {
                Button("Mark this moment") { Task { await mark() } }
                    .buttonStyle(.bordered)
                    .tint(Color.attention)
                if !marks.isEmpty {
                    Text("Marked at \(marks.map { MomentWords.atLine($0.atMs).replacingOccurrences(of: " into the meeting", with: "") }.joined(separator: ", "))")
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(Spine.Palette.textFaint)
                }
            }
            if let error {
                Text(error).font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption)).foregroundStyle(Spine.Palette.danger)
            }
            ForEach(history) { h in
                VStack(alignment: .leading, spacing: 2) {
                    (Text("From your history ").bold() + Text(h.line + (h.late ? " (late)" : "")))
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    if let m = h.moment { MomentLinkView(moment: m) }
                }
                .padding(Spine.Space.sm)
                .background(Spine.Palette.accentSoft, in: RoundedRectangle(cornerRadius: Spine.Radius.sm))
            }
        }
        .task(id: meetingID) { history = (try? await APIClient.shared.meetingHistory(meetingID)) ?? [] }
    }

    private func mark() async {
        do {
            let live = try await APIClient.shared.meetingLive()
            marks.append(try await APIClient.shared.addMeetingMark(meetingID, atMs: live.elapsedMs))
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct FocusSection: View {
    let board: FocusBoard
    let store: TodayStore
    let open: (TodayTarget) -> Void
    @State private var selection = 0

    private func discuss(_ prompt: String, project: Int? = nil) {
        Task {
            if let id = await store.discussFocus(prompt, project: project) { open(.thread(id)) }
        }
    }

    var body: some View {
        Section("For you") {
            if let idea = board.ideas.indices.contains(selection) ? board.ideas[selection] : board.ideas.first {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Text(idea.prepared ? "Prepared draft" : "Suggested next step").font(.caption)
                        Spacer()
                        if board.ideas.count > 1 {
                            Button("Next idea") { selection = (selection + 1) % board.ideas.count }
                        }
                    }
                    Text(idea.title).font(.headline)
                    Text(idea.why).font(.caption).foregroundStyle(.secondary)
                    Text(idea.draft).textSelection(.enabled)
                    DisclosureGroup("What this draws on") { Text(idea.source).font(.callout) }
                    HStack {
                        Button("Work on this") {
                            discuss("Use focus_review with id " + idea.id + " and develop this Today idea. Give me a concrete first pass. Do not send anything.", project: idea.project)
                        }
                        Spacer()
                        Menu("Feedback") {
                            Button("More like this") { Task { await store.updateFocus("more", id: idea.id) } }
                            Button("Less like this") { Task { await store.updateFocus("less", id: idea.id) } }
                            Button("Dismiss") { Task { await store.updateFocus("dismiss", id: idea.id) } }
                        }
                    }
                }
                .id(idea.id)
                .buttonStyle(.borderless)
                .padding(.vertical, 6)
            }
            DisclosureGroup("Goals & interests (\(board.goals.count))") {
                ForEach(board.goals) { goal in
                    VStack(alignment: .leading) {
                        Text(goal.title).font(.headline)
                        if !goal.next.isEmpty { Text(goal.next) }
                        Text(goal.status == "active" && goal.kind == "goal" ? "Priority \(goal.priority) · Check in " + goal.check : goal.status).font(.caption)
                        Button("Discuss or update") {
                            discuss("Use focus_review with id " + goal.id + ". Help me review progress and decide whether to change my next step. Ask before saving.")
                        }
                    }
                }
                Button("Explore a new interest") { discuss("Help me identify an interest to follow. Ask me what I want to explore and offer to save it.") }
                Toggle("Prepare drafts in the background", isOn: Binding(get: { board.prepare }, set: { enabled in
                    Task { await store.updateFocus("toggle", enabled: enabled) }
                }))
                if board.feedback > 0 {
                    Button("Reset feedback") { Task { await store.updateFocus("reset") } }
                }
            }
            Button("Talk through my 2027 goals") {
                discuss("Help me plan my 2027 goals, including how I want to grow as a CX tech lead. Review existing goals first, ask one question at a time, and ask before saving.")
            }
        }
    }
}
