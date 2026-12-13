import SwiftUI

/// The Mac's sections. The sidebar lists them in the web's order (MacSidebar): Today and Ask at
/// the top, the pinned ones under them, the rest under More at the foot. Search is not a section here: ⌘K does it
/// from anywhere, and Settings is the ⌘, scene.
enum MacSection: String, CaseIterable, Hashable {
    case today, threads, headsup, tasks, study, schedules, files, knowledge, clients, meetings
    case activity, instagram, proposals, agents, people, boards

    /// The menu order on a fresh install: the first six are pinned, the rest fold under More.
    /// Threads is not here: the threads are listed above the menu, so `.threads` is the state of
    /// having a thread (or the new-thread screen) open rather than a row. Today is not here
    /// either: it has a fixed row at the top of the sidebar, because it is where the window opens.
    ///
    /// Since the 2026-11-27 menu review (section 15, R12): Projects and Memory are in Settings,
    /// Check-in is inside Heads-up, Drop zone inside Knowledge, Builds inside Activity. The threads
    /// above the menu are Ask, and ⌘K searches them.
    static let defaultOrder: [MacSection] = [
        .meetings, .tasks, .people, .knowledge, .headsup, .schedules,
        .files, .study, .clients, .activity, .instagram, .proposals, .agents,
        // Added 2026-12-01, last so a saved order keeps its pinned six (MenuLayout.reconcile appends it).
        .boards,
    ]

    /// "3" since the 2026-11-27 menu review took five sections away: an older order would pull
    /// whatever followed them up into the pinned six, so it starts again once.
    static let orderKey = "sidebarMenuOrder3"

    /// The saved order, repaired. An empty string is the default order.
    static func ordered(_ stored: String) -> [MacSection] {
        MenuLayout.reconcile(MenuLayout.decode(stored), all: defaultOrder.map(\.rawValue))
            .compactMap(MacSection.init(rawValue:))
    }

    var title: String {
        switch self {
        case .today: return "Today"
        case .threads: return "Threads"
        case .headsup: return "Heads-up"
        case .tasks: return "Tasks"
        case .study: return "Study"
        case .schedules: return "Schedules"
        case .files: return "Files"
        case .knowledge: return "Knowledge"
        case .clients: return "Clients"
        case .meetings: return "Meetings"
        case .activity: return "Activity"
        case .instagram: return "Social Media"
        case .people: return "People"
        case .proposals: return "Auto-approvals"
        case .agents: return "Agents"
        case .boards: return "Boards"
        }
    }

    /// The hover tooltip: what the section is for, in a line.
    var hint: String {
        switch self {
        case .headsup: return "New mail from people, and birthdays, bills and trips coming up"
        case .tasks: return "To-dos and follow-ups"
        case .study: return "Flash cards and learning topics"
        case .schedules: return "Recurring jobs and watchers"
        case .files: return "Files the assistant wrote for you"
        case .knowledge: return "Decisions and commitments to review, and files to add"
        case .clients: return "Clients and time tracking"
        case .meetings: return "Recorded meetings, transcripts and the to-dos they found"
        case .activity: return "Every run with its full trace, and coding runs with their diffs"
        case .instagram: return "Posts for Instagram, Bluesky and Threads, to read and approve"
        case .people: return "What is due, whose it is, and the people behind it"
        case .proposals: return "Suggested rules to skip repeat approvals"
        case .agents: return "Sub-agents and the model tier each uses"
        case .boards: return "Whiteboards of sticky notes, for what to keep in view"
        case .threads: return "Your conversations"
        case .today: return "What is waiting on you, what is due, and what ran while you were away"
        }
    }

    /// The line under the page title, in the web's words (each view's `PageHeader` subtitle), so
    /// a section says what it is for in the same sentence on both.
    var subtitle: String {
        switch self {
        case .headsup: return "New mail from people, and the birthdays, bills, appointments and trips it noticed on your calendar. Answer here."
        case .tasks: return "To-dos and things you're waiting on. Ask in a thread (\"remind me to call the dentist Friday\") or add them here. It nudges you when one falls due."
        case .study: return "Recall first, then the answer. Everything else (interview, map, quiz, explain-back, sparring) happens in a thread."
        case .schedules: return "Jobs that run on a clock. A watcher is one of these whose task compares against stored state and stays silent unless something changed."
        case .files: return "Files it has saved, edited or moved for you, in a folder for the project each came from. Ask \"save that as plan.md\", or use Save on any reply."
        case .knowledge: return "Decisions, commitments, risks and questions found in your meetings and documents. Nothing counts as known until you review it."
        case .clients: return "People and accounts you work with, and the ones you might. Tell it in a thread (\"log 2 hours for Acme\")."
        case .meetings: return "Captured on this Mac or the server's microphone, and transcribed locally. Audio isn't kept unless you turn that on; the words are."
        case .activity: return "Every agent cycle (chat turns, scheduled jobs, watchers) with the broker's decision on each tool call."
        case .instagram: return "Posts waiting for their slot on each channel. What you approve is exactly what goes out."
        case .people: return "What is due and whose it is, then the people behind it. Built from meeting claims you reviewed."
        case .proposals: return "Rules it suggests so a repeat approval need not be asked again. Nothing changes until you accept one."
        case .agents: return "The sub-agents it can hand work to, and the model tier each one uses."
        case .boards: return "Sticky notes for what you want to keep in view, like a quarter's objectives. Ask in a thread (\"add this to the Train A board\") or write them here."
        case .threads, .today: return ""
        }
    }

    /// The web's pages sit in a 52rem column (ListPage.module.css). These do not: Boards has a
    /// canvas that scrolls both ways, Activity and Heads-up are a list with its detail beside it,
    /// and Meetings centres its own column so the whole pane scrolls.
    var fillsPane: Bool {
        switch self {
        case .boards, .activity, .headsup, .meetings: return true
        default: return false
        }
    }

    var symbol: String {
        switch self {
        case .today: return "sun.max"
        case .threads: return "bubble.left.and.text.bubble.right"
        case .headsup: return "sparkles"
        case .tasks: return "checklist"
        case .study: return "brain.head.profile"
        case .schedules: return "clock"
        case .files: return "doc.text"
        case .knowledge: return "books.vertical"
        case .clients: return "person.crop.rectangle.stack"
        case .meetings: return "person.2.wave.2"
        case .activity: return "list.bullet.rectangle"
        case .instagram: return "camera"
        case .people: return "person.2"
        case .proposals: return "checkmark.shield"
        case .agents: return "person.crop.square"
        case .boards: return "note.text"
        }
    }
}

/// The page measurements the web uses, in points: `.page` is 52rem wide with 28px of padding
/// (ListPage.module.css), and the title is the display face at title2 (PageHeader.module.css).
enum MacPage {
    static let column: CGFloat = 832
    static let padding: CGFloat = 28
}

/// The web's `PageHeader`: the section's name in the display face and one dim line under it.
struct MacPageHeader: View {
    let title: String
    var subtitle = ""

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.xs) {
            Text(title)
                .font(SpineFont.display(Spine.TypeSize.title2, relativeTo: .title2).weight(.semibold))
                .foregroundStyle(Spine.Palette.text)
                .accessibilityAddTraits(.isHeader)
            if !subtitle.isEmpty {
                Text(subtitle)
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.textDim)
                    .frame(maxWidth: 736, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The phone's screen for a section, in a navigation stack of its own so its pushed screens work.
///
/// Since 2026-12-01 it is laid out as the web's page: the title and its line at the top, the
/// screen in a centred column under it instead of stretched across the pane, and its lists flat. The header is inside
/// the stack's root, so a pushed screen (a meeting, a person) replaces it and uses the whole pane.
/// Meetings draws its own header, because its whole page scrolls with it.
struct MacSectionContent: View {
    let section: MacSection
    /// Which half of a place that holds two screens is showing (section 15, R12).
    @State private var showSecond: Bool
    /// Which queue Social Media is showing.
    @State private var socialChannel = SocialChannel.instagram

    /// `startOnSecond` opens the second half, as Today's Drop zone row does for Knowledge's "Add files" (K3).
    init(section: MacSection, startOnSecond: Bool = false) {
        self.section = section
        _showSecond = State(initialValue: startOnSecond)
    }

    var body: some View {
        NavigationStack {
            // The reader is here for its sizing, not its numbers: it takes the room it is offered
            // and keeps the page's own height from the window. With the column as the stack's
            // root, the split view laid the whole window out about 1600 points tall, so the
            // sidebar's top and this header sat above the title bar on every section (2026-12-01).
            GeometryReader { _ in
                VStack(alignment: .leading, spacing: 0) {
                    if section != .meetings {
                        MacPageHeader(title: section.title, subtitle: section.subtitle)
                            .padding(.horizontal, MacPage.padding)
                            .padding(.top, MacPage.padding)
                            .padding(.bottom, Spine.Space.md)
                    }
                    screen
                }
                .frame(maxWidth: section.fillsPane ? .infinity : MacPage.column, maxHeight: .infinity, alignment: .top)
                .frame(maxWidth: .infinity)
            }
            // The page says its own name now, so the window's bar does not repeat it. Only this
            // root: a pushed screen (a meeting, a person) has no header and keeps its title.
            .toolbar(removing: .title)
            // The web's rows are flat on the page with a hairline between them. A plain list is
            // that; the phone's screens that do not choose a style would otherwise get the
            // Mac's inset one, with its own row fill. A screen that sets a style keeps it.
            .listStyle(.plain)
        }
        .spineScreen()
    }

    @ViewBuilder private var screen: some View {
        switch section {
        case .threads, .today: EmptyView() // drawn by MacRootView, which owns the selection
        case .headsup:
            PlacePicker(title: "Heads-up", firstLabel: "From your mail", secondLabel: "Coming up", showSecond: $showSecond) {
                MacCheckinView()
            } second: {
                MacHeadsupView()
            }
        case .tasks: TasksView()
        case .study: StudyView()
        case .schedules: SchedulesView()
        case .files: FilesView()
        case .knowledge:
            PlacePicker(title: "Knowledge", firstLabel: "Review", secondLabel: "Add files", showSecond: $showSecond) {
                KnowledgeView()
            } second: {
                InboxView()
            }
        case .clients: ClientsView()
        case .meetings: MacMeetingsView()
        case .activity:
            PlacePicker(title: "Activity", firstLabel: "All runs", secondLabel: "Coding runs", showSecond: $showSecond) {
                MacActivityView()
            } second: {
                MacBuildsView()
            }
        case .instagram: SocialMediaView(channel: $socialChannel)
        case .people: PeopleView()
        case .proposals: ProposalsView()
        case .agents: AgentsView()
        case .boards: BoardsView()
        }
    }
}
