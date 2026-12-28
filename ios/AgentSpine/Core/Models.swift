import Foundation

/// Codable mirrors of what the AgentSpine API returns. Still a *subset* — the server also
/// knows about meetings, memories and voice, which stay on the dashboard for now because
/// they are bound to the Mac's microphone or to a screen you can read a JSON dump on. What
/// is here is what a phone is actually better at: starting work, watching it, approving it,
/// being told about it, and now reaching the schedules and run history behind all of that.
///
/// The server's JSON is snake_case because it comes straight out of SQLite rows, so most of
/// these carry a `CodingKeys` to meet Swift halfway rather than renaming things server-side.
/// Every optional here is optional in the database too; nothing is optional defensively.

// MARK: - Conversations

struct Conversation: Codable, Identifiable, Hashable {
    let archived: Int
    /// Decisions waiting on you in this thread — the blue dot. Absent from older servers.
    let attention: Int?
    let created: String
    let id: Int
    /// 1 once the thread has touched private material: every turn runs on the local model only.
    /// Absent from older servers.
    let localOnly: Int?
    let projectID: Int?
    /// 1 when any turn here was served by the cloud tier (section 15, R10). Absent from older servers.
    let ranCloud: Int?
    let tier: String?
    let title: String?
    /// 1 when a reply finished after you last looked at this thread. Absent from older servers.
    let unread: Int?
    let updated: String

    enum CodingKeys: String, CodingKey {
        case archived, attention, created, id, tier, title, unread, updated
        case localOnly = "local_only"
        case projectID = "project_id"
        case ranCloud = "ran_cloud"
    }

    /// Replies here run on the local model only.
    var isLocalOnly: Bool { (localOnly ?? 0) > 0 }

    /// A question here is waiting on your answer.
    var isWaiting: Bool { (attention ?? 0) > 0 }
    /// A reply finished here since you last looked.
    var isUnread: Bool { (unread ?? 0) > 0 }
    /// The blue dot: either of the above, as in Claude — open the thread to see which.
    var needsYou: Bool { isWaiting || isUnread }

    /// What to show in a list before the auto-titler has named the thread.
    var displayTitle: String {
        if let title, !title.isEmpty { return title }
        return "Untitled thread"
    }
}

// MARK: - Tool calls

/// The broker's verdict on one call. This is the point of the whole project, so the app shows
/// it on every call rather than only when something was refused.
enum BrokerStatus: String, Codable {
    case denied
    case dryRun = "dry-run"
    case error
    case executed
    case queued

    var label: String {
        switch self {
        case .denied: return "denied"
        case .dryRun: return "dry run"
        case .error: return "error"
        case .executed: return "ran"
        case .queued: return "needs approval"
        }
    }

    var symbol: String {
        switch self {
        case .denied: return "hand.raised.fill"
        case .dryRun: return "eyeglasses"
        case .error: return "exclamationmark.triangle.fill"
        case .executed: return "checkmark.circle.fill"
        case .queued: return "clock.badge.questionmark"
        }
    }
}

struct Action: Codable, Identifiable, Hashable {
    let args: String
    let decision: String
    let id: Int
    let output: String?
    let reversibility: String?
    let target: String?
    let tool: String
    let ts: String

    /// Unknown verdicts read as `error` rather than crashing the thread. A new broker status
    /// shipped on the server must not make an older build of the app unable to render a turn.
    var status: BrokerStatus { BrokerStatus(rawValue: decision) ?? .error }
}

// MARK: - Mac banners

/// A notification the server left for the Mac app to show (`GET /api/outbox/banners`).
struct MacBanner: Codable, Identifiable, Hashable {
    let id: Int
    let title: String
    let body: String
}

struct MacBannerPoll: Codable {
    let banners: [MacBanner]
    /// The newest outbox id, so a freshly opened app starts after it.
    let latest: Int
    /// "app" when the Mac app is the one to show them; "osascript" when the server already did.
    let mode: String
}

// MARK: - Approvals

struct Confirmation: Codable, Identifiable, Hashable {
    let args: String
    /// The thread whose buttons answer this.
    let conversationID: Int?
    let id: Int
    let result: String?
    let runID: Int?
    let state: String
    let summary: String
    let tool: String
    let ts: String

    enum CodingKeys: String, CodingKey {
        case args, id, result, state, summary, tool, ts
        case conversationID = "conversation_id"
        case runID = "run_id"
    }

    var isPending: Bool { state == "pending" }
}

// MARK: - Threads

struct ChildRun: Codable, Identifiable, Hashable {
    let actions: [Action]
    let agent: String?
    let id: Int
    /// What answered this helper's own model calls; nil when not recorded, and from older servers.
    let served: ServedModel?
    let status: String
    let summary: String?
    let task: String?
    let tier: String?
}

struct Attachment: Codable, Identifiable, Hashable {
    let bytes: Int
    let described: Bool?
    let id: Int
    let mime: String
    let name: String?
}

/// Whether the files behind an answer were current when it was given, and what was searched when
/// nothing answered. The words are the server's (src/projects/coverage.ts), the same on every client.
struct AnswerCoverage: Codable, Hashable {
    struct Source: Codable, Hashable {
        let projectId: Int
        let sourceId: Int
    }

    /// The project whose documents hold the sources, when there is one.
    let projectId: Int?
    /// Sources a reindex might put right.
    let refresh: [Source]
    let searched: [String]
    let warnings: [String]
}

/// One exchange: what was asked, what came back, and every tool call in between.
struct Turn: Codable, Identifiable, Hashable {
    let actions: [Action]
    let attachments: [Attachment]
    let children: [ChildRun]
    let confirmations: [Confirmation]
    let finished: String?
    let id: Int
    /// "chat" for a message you typed; "approval" for the turn your Approve/Reject resumed.
    let kind: String?
    let started: String
    let status: String
    let summary: String?
    let task: String?
    let tier: String?
    /// What actually answered, as opposed to `tier`, which is what was asked for. Absent from
    /// turns recorded before the server kept it, and from older servers.
    let served: ServedModel?
    /// What the assistant had in front of it for this turn; absent from older servers.
    let contextUsed: [String]?
    /// Nil when there is nothing to say about it, and from older servers.
    let coverage: AnswerCoverage?
    let starred: Bool?
    /// What a knowledge answer rested on, with its moments, and what was not found (section 15, R5).
    let sources: TurnSources?
    /// Model calls and tokens for this turn and the child runs it started; absent from older servers.
    let usage: RunUsage?
    /// The finished step checklist, folded server-side from `actions` (src/plan.ts); absent
    /// from older servers.
    let plan: [PlanStep]?

    var isRunning: Bool { status == "running" || status == "queued" }
    var isDecision: Bool { kind == "approval" }
}

/// What a turn (and its child runs) spent on the model. A call whose server reported no usage is
/// counted in `calls` and `unreported` but adds no tokens, so the totals are a floor.
struct RunUsage: Codable, Hashable {
    struct ByModel: Codable, Hashable {
        let calls: Int
        let completionTokens: Int
        let model: String
        let ms: Int
        let promptTokens: Int
        let tier: String?
    }

    let byModel: [ByModel]
    let calls: Int
    let completionTokens: Int
    let promptTokens: Int
    /// Time on calls that reported output tokens. Nil from a server or saved copy older than this field.
    let reportedMs: Int?
    let unreported: Int
}

struct Thread: Codable {
    /// The finished run this thread asks about. Null on an ordinary thread, absent from older servers.
    let aboutRun: AboutRun?
    /// Open questions no turn here raised — the inbox thread's. Drawn after the last turn.
    let confirmations: [Confirmation]?
    let conversation: Conversation
    /// The system's own thread, where questions nobody's chat raised are asked.
    let inbox: Bool?
    let turns: [Turn]
}

/// The run a follow-up thread came from (src/followup.ts), in the server's words so every client says the same.
struct AboutRun: Codable, Hashable {
    /// False once retention has cleared the run.
    let available: Bool
    let id: Int
    let text: String
}

// MARK: - Status

struct QueueStatus: Codable {
    let depth: Int?
    let running: Bool?
}

/// The model that answered a turn. `cloud` is true if any call of the turn went to the cloud,
/// whichever call came last; `via` and `model` describe the latest call.
struct ServedModel: Codable, Hashable {
    let cloud: Bool
    let model: String
    let tier: String
    let via: String
    /// Why the first provider in the role's list did not answer (M1.5); absent when it did, and from older servers.
    let firstChoice: FirstChoice?
}

/// The data for the quiet line on a reply: which way it went and why. `until` is when a cool-down ends.
struct FirstChoice: Codable, Hashable {
    let provider: String
    /// "cooling", "broken", "failed" or "moved".
    let reason: String
    let until: String?
    let why: String?
}

/// Whether the server has a Cloud tier at all. When it does not, a thread pinned to Cloud runs
/// on the local model.
struct CloudStatus: Codable {
    let configured: Bool
    let host: String?
    let model: String?
}

/// Whether the server can reach its model host, and the round trip. `ms` is nil when it cannot.
struct ModelHostStatus: Codable {
    let ms: Int?
    let ok: Bool
}

struct ServerStatus: Codable {
    /// Absent from servers older than the Mac sidebar's model-host line.
    let model: ModelHostStatus?
    let cloud: CloudStatus?
    let queue: QueueStatus?
    let schedules: Int?
    /// Open tasks. Absent from servers older than the Mac sidebar's badge.
    let tasks: Int?
    let time: String?
}

// MARK: - Runs

struct Run: Codable, Identifiable, Hashable {
    let finished: String?
    let id: Int
    let kind: String
    let note: String?
    /// Set on a run the scheduler started. The ledger has always carried it and the API has
    /// always returned it; it is read here so the Schedules tab can show a job's own
    /// history rather than sending you to Activity to go looking for it.
    let scheduleID: Int?
    let started: String
    let status: String
    let task: String?

    enum CodingKeys: String, CodingKey {
        case finished, id, kind, note, started, status, task
        case scheduleID = "schedule_id"
    }

    var isFinished: Bool { status != "running" && status != "queued" }
}

/// One run in full: what it was asked, every tool call with the broker's verdict, and the
/// raw conversation the model actually saw.
///
/// The trace is the reason this exists. It carries the standing context injected before the
/// run — the profile and the recalled memories — which is the first thing you want when a
/// run behaves oddly, because it shows what the assistant thought it knew going in.
struct RunDetail: Codable {
    let actions: [Action]
    /// Whether this run can be asked about. Absent from an older server or saved copy, which reads as no.
    let followUp: FollowUp?
    /// What happened along the way that is not a tool call (LP3). Absent from an older server or saved copy.
    let notes: [RunNote]?
    let run: Run
    let trace: [TraceMessage]
}

/// Whether a finished run can be asked about, and what an answer would be missing (src/followup.ts).
struct FollowUp: Codable, Hashable {
    let note: String?
    let ok: Bool
}

struct TraceMessage: Codable, Identifiable, Hashable {
    /// Nullable in the ledger (`messages.content TEXT`): an assistant message that was
    /// nothing but tool calls carries no text. Optional here for that reason — decoding the
    /// whole trace must not fail because one row of it was a tool call.
    let content: String?
    let role: String
    let seq: Int

    var id: Int { seq }

    var text: String { content ?? "(no text — this message was tool calls)" }
}

// MARK: - Schedules

/// A job that runs on a clock. A watcher is one of these whose task compares against stored
/// state and stays silent unless something changed.
struct Schedule: Codable, Identifiable, Hashable {
    let enabled: Int
    let id: Int
    let lastRun: String?
    let name: String
    let nextRun: String?
    /// Human-readable, e.g. "weekdays at 8:00am". Null only on a legacy row that still
    /// carries `interval_minutes` instead.
    let spec: String?
    let task: String
    /// The last run skipped for being too late (PLAN-open-work section 13, H6): when it was
    /// skipped, which slot it was, and the server's sentence for why. Absent on an older server.
    var lastSkipAt: String? = nil
    var lastSkipSlot: String? = nil
    var lastSkipReason: String? = nil

    enum CodingKeys: String, CodingKey {
        case enabled, id, name, spec, task
        case lastRun = "last_run"
        case nextRun = "next_run"
        case lastSkipAt = "last_skip_at"
        case lastSkipSlot = "last_skip_slot"
        case lastSkipReason = "last_skip_reason"
    }

    var isEnabled: Bool { enabled != 0 }
}

// MARK: - Projects

/// Only what a picker needs. Project *management* — sources, re-indexing, instructions —
/// stays on the dashboard, where the paths it deals in actually exist.
struct Project: Codable, Identifiable, Hashable {
    let id: Int
    let name: String
    /// Only on the list and detail routes; absent where a project is merely a label.
    let instructions: String?
    let chunks: Int?
    /// The one file (AGENTSPINE.md) the owner vouches for as trusted instructions. Absent from older servers.
    let instructionsFile: String?
    /// Days to keep this project's raw meeting transcripts; nil follows the global setting, 0 keeps
    /// them until the meeting is deleted. Absent from older servers.
    let transcriptRetentionDays: Int?
    /// 0 = off, anything else = on. Absent from older servers, which is read as on: every project starts on.
    let neverLeaves: Int?

    /// While on, this project's material is only ever sent to a model on the owner's own hardware.
    var neverLeavesOn: Bool { (neverLeaves ?? 1) != 0 }

    enum CodingKeys: String, CodingKey {
        case id, name, instructions, chunks
        case instructionsFile = "instructions_file"
        case transcriptRetentionDays = "transcript_retention_days"
        case neverLeaves = "never_leaves"
    }
}

/// One line of GET /api/retention: what is kept for how long, stated from the numbers the code enforces.
struct RetentionRule: Codable, Hashable {
    let artifact: String
    let rule: String
    let setting: String?
}

/// A source's state in words, checked against the disk by the server (src/projects/coverage.ts).
struct SourceHealth: Codable, Hashable {
    let text: String
    /// "good", "warn" or "bad".
    let tone: String
}

struct ProjectSource: Codable, Identifiable, Hashable {
    let chunkCount: Int
    let fileCount: Int
    /// Absent from an older server, which sends only `status`.
    let health: SourceHealth?
    let id: Int
    /// `path` for an indexed directory, `meeting` for a transcript.
    let kind: String
    /// The last pass that read it; a try that failed leaves this alone.
    let lastIndexed: String?
    let ref: String
    let status: String?

    enum CodingKeys: String, CodingKey {
        case health, id, kind, ref, status
        case chunkCount = "chunk_count"
        case fileCount = "file_count"
        case lastIndexed = "last_indexed"
    }
}

struct ProjectDetail: Codable {
    let chunks: Int
    let conversations: [Conversation]
    let project: Project
    let sources: [ProjectSource]
}

/// What one indexing pass did. Every field is optional because a failed pass answers with
/// only `error`.
struct IngestResult: Codable, Hashable {
    let added: Int?
    let chunks: Int?
    let error: String?
    let removed: Int?
    let skipped: [String]?
    let unchanged: Int?
    let updated: Int?

    var summary: String {
        if let error { return error }
        var parts = ["\(added ?? 0) added", "\(updated ?? 0) updated",
                     "\(removed ?? 0) removed", "\(unchanged ?? 0) unchanged"]
        if let skipped, !skipped.isEmpty { parts.append("skipped: " + skipped.joined(separator: "; ")) }
        return parts.joined(separator: ", ")
    }
}

// MARK: - Streamed run events

/// One event off `/api/runs/:id/stream`.
///
/// Every field is optional because the server sends a tagged union over one shape and each
/// `type` fills in a different handful. That is cheap on the wire and it means this struct
/// decodes an event type it has never heard of without throwing — which matters, because the
/// server will gain event types faster than a hand-installed app gets rebuilt.
struct RunEvent: Codable {
    let agent: String?
    let callID: Int?
    let childRunID: Int?
    let confirmationID: Int?
    let count: Int?
    let depth: Int?
    let elapsedMs: Int?
    let error: String?
    /// `plan`: the whole plan card, newest state (src/plan.ts).
    let items: [PlanStep]?
    let message: String?
    let output: String?
    let reason: String?
    let seq: Int
    let status: String?
    let step: Int?
    let summary: String?
    let target: String?
    /// `answer`: the whole reply so far, or "" when it was taken back.
    let text: String?
    let tier: String?
    let tool: String?
    let ts: String?
    let type: String

    enum CodingKeys: String, CodingKey {
        case agent, count, depth, elapsedMs, error, items, message, output, reason, seq
        case status, step, summary, target, text, tier, tool, ts, type
        case callID = "callId"
        case childRunID = "childRunId"
        case confirmationID = "confirmationId"
    }

    /// `args` is deliberately absent. The server types it as `unknown` — it is whatever the
    /// model passed — so decoding it into a Swift type is a losing game. The thread shows the
    /// *resolved* call from `/api/conversations/:id`, which carries args as a JSON string.
}

/// One row of the plan card. Mirrors `PlanStep` in src/plan.ts; the server owns the status.
struct PlanStep: Codable, Hashable {
    enum Status: String, Codable {
        case active, done, failed, pending, waiting
    }

    let count: Int
    let label: String
    let status: Status

    enum CodingKeys: String, CodingKey { case count, label, status }

    /// A status this build doesn't know (the server gained one) reads as pending rather than
    /// failing the whole event, the same tolerance RunEvent has for unknown types.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        count = (try? c.decode(Int.self, forKey: .count)) ?? 1
        label = try c.decode(String.self, forKey: .label)
        status = (try? c.decode(Status.self, forKey: .status)) ?? .pending
    }

    init(count: Int, label: String, status: Status) {
        self.count = count
        self.label = label
        self.status = status
    }
}

// MARK: - Devices

struct DeviceRegistration: Codable {
    let environment: String
    let id: Int
    let name: String?
}

struct RegisteredDevice: Codable, Identifiable, Hashable {
    let created: String
    let detail: String?
    let disabled: String?
    let environment: String
    let failures: Int
    let id: Int
    let name: String?
    let seen: String
    let token: String
}

/// What `POST /api/push/test` reports back, per device.
struct PushTestResult: Codable {
    let delivered: Int
    let detail: String
    let ok: Bool
    let tried: Int
}

// MARK: - Dates

/// The API speaks ISO-8601 throughout, from `new Date().toISOString()`, so it always carries
/// fractional seconds and a `Z`. One formatter, configured once — `ISO8601DateFormatter` is
/// not free to create and a thread view parses a few hundred of these. `nonisolated` so row
/// builders off the main actor can format dates; `ISO8601DateFormatter` is thread-safe.
nonisolated enum SpineDate {
    private static let formatter: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    private static let plain: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()

    static func parse(_ string: String?) -> Date? {
        guard let string else { return nil }
        return formatter.date(from: string) ?? plain.date(from: string)
    }

    /// "4m ago", "yesterday" — the only format a list of threads ever wants.
    static func relative(_ string: String?) -> String {
        guard let date = parse(string) else { return "" }
        let f = RelativeDateTimeFormatter()
        f.unitsStyle = .abbreviated
        return f.localizedString(for: date, relativeTo: Date())
    }

    static func timeOfDay(_ string: String?) -> String {
        guard let date = parse(string) else { return "" }
        return date.formatted(date: .omitted, time: .shortened)
    }
}


// MARK: - Tasks, files, clients, search

/// Named `TodoItem`, not `Task`: a type called `Task` would shadow Swift concurrency's.
struct TodoItem: Codable, Identifiable, Hashable {
    let id: Int
    let title: String
    let notes: String?
    /// "task", or "followup" for something you are waiting on someone else for.
    let kind: String
    let status: String
    let due: String?
    let waitingOn: String?
    /// The project this belongs to — meeting work items on a project land here.
    let projectID: Int?

    enum CodingKeys: String, CodingKey {
        case id, title, notes, kind, status, due
        case waitingOn = "waiting_on"
        case projectID = "project_id"
    }

    var isDone: Bool { status == "done" }
    var isFollowUp: Bool { kind == "followup" }
    var dueDate: Date? { SpineDate.parse(due) }
    var isOverdue: Bool { !isDone && (dueDate.map { $0 < Date() } ?? false) }
}

// MARK: - Boards

/// A sticky-note board, as the list gives it.
struct Board: Codable, Identifiable, Hashable {
    let id: Int
    let name: String
    /// How many notes are on it. Absent on the answer to creating or renaming one.
    let notes: Int?
}

struct BoardNote: Codable, Identifiable, Hashable {
    let id: Int
    let boardID: Int
    let text: String
    /// One of the board's colour names ("yellow", "pink", ...). An unknown one draws as yellow.
    let color: String
    /// Where its top left corner sits on the board's canvas, in canvas units. All three clients draw from these.
    let x: Double
    let y: Double
    /// Stacking order: higher is on top. The server raises it when the note is moved.
    let z: Int

    enum CodingKeys: String, CodingKey {
        case id, text, color, x, y, z
        case boardID = "board_id"
    }
}

/// One board with its notes, and the numbers the server draws by.
struct BoardPage: Codable {
    /// The server's numbers (src/boards/store.ts), so no client keeps its own copy.
    struct Canvas: Codable {
        let width: Double
        let height: Double
        /// The side of a note, in the same units.
        let note: Double
        let textMax: Int
    }

    let board: Board
    let canvas: Canvas
    let colors: [String]
    let notes: [BoardNote]
}

struct Client: Codable, Identifiable, Hashable {
    let id: Int
    let name: String
    let email: String?
    let status: String
    let nextAction: String?
    let nextActionDue: String?
    let notes: String?
    /// The project this client is in (U6); its reviewed commitments are the client's.
    var projectID: Int? = nil
    // Prospects (PLAN-open-work section 14, U4). Every sentence here is made by the server
    // (src/clients/prospects.ts), so this app, the Mac and the web show the same words. All
    // optional: a server that predates prospects sends none of them.
    /// The website, as an address.
    var site: String? = nil
    /// Where the name came from, in your words.
    var source: String? = nil
    /// True when the status is one of the prospect ones.
    var prospect: Bool? = nil
    var statusLabel: String? = nil
    /// One sentence on where the site audit stands.
    var fitLine: String? = nil
    /// The audit's most important findings, one sentence each.
    var fitReasons: [String]? = nil
    var fitScore: Int? = nil
    var auditAt: String? = nil

    enum CodingKeys: String, CodingKey {
        case id, name, email, status, notes, site, source, prospect
        case nextAction = "next_action"
        case nextActionDue = "next_action_due"
        case projectID = "project_id"
        case statusLabel = "status_label"
        case fitLine = "fit_line"
        case fitReasons = "fit_reasons"
        case fitScore = "fit_score"
        case auditAt = "audit_at"
    }

    var isProspect: Bool { prospect ?? false }
}

/// What pasting a list of prospects did: the rows saved, and each line that could not be read, with the reason.
struct ProspectPaste: Codable, Hashable {
    struct Skipped: Codable, Hashable {
        let line: String
        let reason: String
    }

    let added: [Client]
    let skipped: [Skipped]
}

/// One prospect after its site was audited.
struct ProspectAudit: Codable, Hashable {
    let client: Client
}

/// The thread a drafted outreach will arrive in.
struct OutreachStart: Codable, Hashable {
    let conversationId: Int
    let runId: Int
}

/// The statuses a client or prospect can have, as the server knows them (src/clients/prospects.ts).
/// The first five are where a prospect stands, in the order the work goes.
enum ClientStatus {
    static let all: [(value: String, label: String)] = [
        ("new", "New"), ("contacted", "Contacted"), ("replied", "Replied"), ("pilot", "Pilot"), ("not-a-fit", "Not a fit"),
        ("active", "Active"), ("lead", "Lead"), ("paused", "Paused"), ("done", "Done"),
    ]
}

struct TimeTotal: Codable, Hashable {
    let client: String?
    let label: String
    let minutes: Int
}

struct TimeSummary: Codable {
    let totals: [TimeTotal]
}

// MARK: - Builds

/// One command a build run issued, with the verdict the tool reported.
struct BuildCommand: Codable, Hashable {
    let decision: String
    let name: String
    let ts: String
    let verdict: String
}

/// A run that built or tested something. Derived on the server from the actions log
/// rather than stored — see src/builds.ts — so old runs appear here too.
struct Build: Codable, Identifiable, Hashable {
    let branch: String?
    let commands: [BuildCommand]
    let commits: Int
    let files: [String]
    /// Three-valued on purpose: nil means no command ran, which is not the same as failing.
    let ok: Bool?
    let repo: String?
    let runID: Int
    let started: String
    let status: String?
    let task: String?

    var id: Int { runID }

    enum CodingKeys: String, CodingKey {
        case branch, commands, commits, files, ok, repo, started, status, task
        case runID = "run_id"
    }

    var verdict: String {
        guard let ok else { return "no command ran" }
        return ok ? "passed" : "failed"
    }

    var repoName: String { repo?.split(separator: "/").last.map(String.init) ?? "—" }
}

struct BuildDiff: Codable {
    let base: String?
    let branch: String?
    let patch: String
    let repo: String
    let stat: String
    let uncommitted: String
    let untracked: [String]
}

/// A file the assistant wrote for you.
struct SavedFile: Codable, Identifiable, Hashable {
    let path: String
    let name: String
    let action: String
    let bytes: Int
    let exists: Bool
    let ts: String
    /// The project the file was written in; nil (or an offline copy from before this existed) is "General".
    var project_id: Int? = nil
    var project_name: String? = nil

    var id: String { path }
}

/// One folder on the Files page. Same rules as `groupFiles` in web/src/lib/fileGroups.ts:
/// a folder per project A to Z, General last, newest first inside each.
struct FileGroup: Identifiable {
    let id: String
    let name: String
    let files: [SavedFile]

    static func group(_ files: [SavedFile]) -> [FileGroup] {
        var order: [String] = []
        var buckets: [String: (name: String, files: [SavedFile], isGeneral: Bool)] = [:]
        for f in files {
            let general = f.project_id == nil || (f.project_name ?? "").isEmpty
            let key = general ? "general" : "p\(f.project_id!)"
            if buckets[key] == nil {
                buckets[key] = (general ? "General" : f.project_name!, [], general)
                order.append(key)
            }
            buckets[key]!.files.append(f)
        }
        return order.sorted { a, b in
            let x = buckets[a]!, y = buckets[b]!
            if x.isGeneral != y.isGeneral { return y.isGeneral }
            let c = x.name.localizedCaseInsensitiveCompare(y.name)
            // Two projects with one name: by id, as numbers, like the web. As text "p10" sorts before "p2".
            return c == .orderedSame ? (x.files.first?.project_id ?? 0) < (y.files.first?.project_id ?? 0) : c == .orderedAscending
        }.map { FileGroup(id: $0, name: buckets[$0]!.name, files: buckets[$0]!.files) }
    }

    /// Case-insensitive match on name, path or project name; empty keeps everything.
    static func filter(_ files: [SavedFile], _ query: String) -> [SavedFile] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        if q.isEmpty { return files }
        return files.filter { "\($0.name)\n\($0.path)\n\($0.project_name ?? "General")".lowercased().contains(q) }
    }
}

struct FileContent: Codable {
    let path: String
    let text: String
    let truncated: Bool
}

// MARK: - Search over past runs

/// One hit of `GET /api/search` (PLAN-open-work section 13 H4).
struct SearchHit: Codable, Identifiable, Hashable {
    let conversationId: Int?
    let conversationTitle: String?
    let finished: String?
    /// Which part of the run held the words: "answer", "goal", "title" or "tool". Nil from an older server.
    let matched: String?
    let runId: Int
    let snippet: String
    let task: String

    var id: Int { runId }
}

/// Mirrors `web/src/lib/search.ts`; test/search-screen.test.mjs holds the two equal.
enum SearchWords {
    /// "Found in the answer", or "" for a part this build does not know (a newer server).
    static func matchedLine(_ matched: String?) -> String {
        switch matched {
        case "answer": return "Found in the answer"
        case "goal": return "Found in what you asked"
        case "title": return "Found in the thread's title"
        case "tool": return "Found in what it looked up"
        default: return ""
        }
    }
}

// MARK: - Saved paths

struct SavedPath: Codable {
    let message: String
    let path: String
}

// MARK: - Memory, policy, proposals

struct Memory: Codable, Identifiable, Hashable {
    /// Section 15, R6. Optional so an older server still decodes. Cloud-safe is only ever set by code.
    let cloudSafe: Bool?
    let confirmed: Bool?
    let guess: Bool?
    let lastUsed: String?
    let uses: Int?
    let id: Int
    let kind: String
    /// The route that wrote it (reflection, tool, profile ...), set by the server's code and never by the
    /// model. Nil for a memory from before provenance was tracked; the UI says so rather than guessing.
    let origin: String?
    /// The run that wrote it, when there is one.
    let runId: Int?
    /// `runId` is set but that run's trace has been pruned, so there is nothing to open.
    let runPruned: Bool?
    let text: String
    let ts: String

    /// What `origin` means, in words. An origin this build does not know is shown as written.
    var originLabel: String {
        guard let origin else { return "before provenance" }
        switch origin {
        case "conversation": return "conversation summary"
        case "date": return "date you approved"
        case "friction": return "tool failure note"
        case "interrupt": return "from a dismissed notification"
        case "profile": return "profile fact you approved"
        case "recipe": return "recipe learned from a run"
        case "reflection": return "reflection after a run"
        case "rejection": return "from a rejected proposal"
        case "review": return "you said so in the weekly review"
        case "reviewed_lesson": return "lesson you read and kept"
        case "reviewed_memory": return "memory you read and kept"
        case "reviewed_recipe": return "recipe you read and kept"
        case "tool": return "saved by the assistant"
        default: return origin
        }
    }
}

/// `GET /api/cloud-usage`: cloud tokens against the caps in `.env`. A cap of 0 means no cap.
struct CloudUsage: Codable, Hashable {
    struct Caps: Codable, Hashable {
        let day: Int
        let month: Int
        let run: Int
    }

    struct Used: Codable, Hashable {
        let day: Int
        let month: Int
    }

    /// One refusal: the cap that stopped a cloud call, and what had been spent.
    struct Refusal: Codable, Hashable {
        let cap: String
        let limit: Int
        let period: String
        let runId: Int?
        let ts: String
        let used: Int
    }

    let caps: Caps
    /// False when no cloud key is set: nothing can be spent and the caps are idle.
    let enabled: Bool
    let model: String?
    let recent: [Refusal]
    let used: Used
}

/// One message in the weekly review, from `GET /api/outbox/review` (src/outbox-review.ts).
struct ReviewItem: Codable, Identifiable, Hashable {
    let body: String
    let created: String
    /// Your answer so far: "useful", "skip", or nil.
    var feedback: String?
    let id: Int
    let kind: String
    /// What became of it: "opened" and "dismissed" come from the phone; a Mac banner says "unknown".
    let outcome: String
    let source: String
    let title: String
    /// What "Skip this kind" files the dismissal under.
    let topic: String

    var outcomeLabel: String {
        switch outcome {
        case "opened": return "you opened it"
        case "dismissed": return "you swiped it away"
        case "ignored": return "not opened"
        case "pending": return "delivered, not opened yet"
        default: return "this channel cannot tell"
        }
    }

    var sourceLabel: String {
        switch source {
        case "checkin": return "Check-in"
        case "digest": return "Daily digest"
        case "headsup": return "Heads-up"
        case "run": return "Scheduled jobs"
        case "study": return "Study"
        case "tool": return "Watchers and briefs"
        default: return source
        }
    }
}

/// Per-source counts for the review window. Computed in SQL; no model is involved.
struct ReviewTally: Codable, Hashable {
    let deduped: Int
    let dismissed: Int
    let held: Int
    let ignored: Int
    let opened: Int
    let sent: Int
    let source: String
}

/// A kind you mostly skip, over 90 days (`quiet` in `GET /api/outbox/review`).
struct SkippedKind: Codable, Hashable {
    let counted: Int
    let kind: String
    let rate: Double
    let skipped: Int
    let source: String
    let tier: String
    let topic: String
}

/// What code measured after a job's task changed. The server writes the words, so all three clients agree.
struct ScheduleAfterCheck: Codable, Hashable {
    let detail: String?
    let headline: String
    let status: String
    let verdict: String?
}

/// One change to a job's task, from `GET /api/schedules/:id/versions`, newest first.
struct ScheduleVersion: Codable, Identifiable, Hashable {
    let after: String
    let before: String
    let canRestore: Bool
    let changed: String
    let check: ScheduleAfterCheck?
    let id: Int
    let restored: Bool
    let sourceLabel: String
}

struct ScheduleVersions: Codable {
    let versions: [ScheduleVersion]
}

struct ScheduleRestoreResult: Codable {
    let confirmationId: Int
    let message: String
}

/// A finished after-check waiting for your answer in the weekly review.
struct AfterCheckCard: Codable, Identifiable, Hashable {
    let changed: String
    let detail: String?
    let headline: String
    let id: Int
    let name: String
    let scheduleId: Int
    let verdict: String
}

struct OutboxReview: Codable {
    /// Absent from a server older than SL8.
    var afterChecks: [AfterCheckCard]?
    let days: Int
    var items: [ReviewItem]
    /// Absent from a server older than lesson review.
    var lessons: LessonQueue?
    /// Absent from a server older than Phase 4.
    let quiet: [SkippedKind]?
    /// Absent from a server older than SL2.
    var retro: [RetroCard]?
    let tally: [ReviewTally]
}

/// One card from the weekly retrospective. Code chose it; the local model only worded it.
struct RetroCard: Codable, Identifiable, Hashable {
    let id: Int
    let kind: String
    let runIds: [Int]
    let title: String
    let week: String
    let why: String

    var kindLabel: String {
        switch kind {
        case "auto_approval": return "Auto-approval"
        case "code_change": return "Code change"
        case "memory_correction": return "Memory correction"
        case "missing_capability": return "Missing capability"
        case "recipe": return "Recipe"
        case "routine": return "Routine"
        default: return kind
        }
    }

    var source: String {
        "\(kindLabel), from runs " + runIds.map { "#\($0)" }.joined(separator: ", ")
    }
}

struct RetroAnswerResult: Codable {
    let message: String
    let queued: Int?
}

/// Lessons, learned recipes and memories from unattended runs, waiting for a person. `cards` is the newest few and `total` is how many wait in all.
struct LessonQueue: Codable {
    var cards: [LessonCard]
    var total: Int
}

/// A self-critique, learned recipe or unattended run's memory no run can see until you keep it.
struct LessonCard: Codable, Identifiable, Hashable {
    let id: Int
    /// Absent from a server older than recipe review, where every card is a lesson.
    let kind: String?
    let runId: Int?
    let source: String
    let text: String

    var origin: String {
        let saved = source == "before_review"
        let from = switch kind {
        case "memory": source == "after_outside" ? "Memory from a chat that had read an email, a page or a file"
            : source == "reflection" ? "Learned after an unattended run" : "Memory from an unattended run"
        case "recipe": saved ? "Recipe saved before review existed" : "Recipe from a finished run"
        default: saved ? "Saved before lessons were reviewed" : "From a self-critique"
        }
        return runId.map { "\(from), run #\($0)" } ?? from
    }
}

struct LessonAnswerResult: Codable {
    let message: String
}

/// The server's answer to a review verdict. `remembered` is false when a note like it already existed.
struct ReviewAnswerResult: Codable {
    let remembered: Bool
    let topic: String
}

struct ReviewWishResult: Codable {
    let remembered: Bool
}

/// A named recipe from `GET /api/recipes`: a procedure you approved in chat, which a later run
/// follows when you ask for it by name.
/// Which recipients a writing style applies to: exact addresses, and domains (which include subdomains).
struct StyleAppliesTo: Codable, Hashable {
    var addresses: [String]
    var domains: [String]
}

/// A writing style in force, learned from your sent mail or written by hand.
struct WritingStyle: Codable, Identifiable, Hashable {
    var id: String { name }
    let name: String
    let note: String
    let appliesTo: StyleAppliesTo
    let sampled: Int
    let updated: String

    enum CodingKeys: String, CodingKey {
        case name, note, sampled, updated
        case appliesTo = "applies_to"
    }
}

/// A style built from your sent mail, waiting for you to read and accept it. `replaces` is true when
/// accepting it would overwrite a style you have now.
struct StyleProposal: Codable, Identifiable, Hashable {
    var id: String { name }
    let name: String
    let note: String
    let appliesTo: StyleAppliesTo
    let sampled: Int
    let replaces: Bool

    enum CodingKeys: String, CodingKey {
        case name, note, sampled, replaces
        case appliesTo = "applies_to"
    }
}

struct StylesState: Codable {
    let defaultStyle: String
    let proposals: [StyleProposal]
    let styles: [WritingStyle]
}

struct Recipe: Codable, Identifiable, Hashable {
    let created: String
    let id: Int
    let lastUsed: String?
    let name: String
    let steps: [String]
    let uses: Int
    let whenText: String

    enum CodingKeys: String, CodingKey {
        case created, id, name, steps, uses
        case lastUsed = "last_used"
        case whenText = "when_text"
    }
}

/// An auto-approval proposal from `GET /api/proposals`.
struct PromotionProposal: Codable, Identifiable, Hashable {
    let approvals: Int
    /// The exact change accepting would make to `policy.json`, rendered server-side.
    let diff: String
    let spanDays: Int
    let summary: String
    let target: String
    let tool: String
    let wouldHaveAutoRun: [Int]

    var id: String { tool + "\u{0}" + target }
}

struct ProposalResult: Codable {
    let message: String
    let ok: Bool
}

// MARK: - Study
//
// `GET /api/study`, `GET /api/study/due` and `POST /api/study/cards/:id/review`, produced by
// src/study/review.ts. test/ios-models.test.mjs decodes real server output against this
// section, so keep it plain Foundation data.

/// One module of the mapmaker's curriculum, in order.
struct StudyMapModule: Codable, Hashable {
    let dependsOn: [String]
    let name: String
    let summary: String
}

struct StudyTopic: Codable, Identifiable, Hashable {
    let cards: Int
    /// Explanations read, last 14 days.
    let consumed: Int
    let due: Int
    let goal: String?
    let id: Int
    /// The examiner's level, 0–5, or nil before the first quiz.
    let level: Int?
    let map: [StudyMapModule]
    let name: String
    /// Things produced (answered, explained back, checked, sparred, recalled), last 14 days.
    let produced: Int
    /// Set when the topic is linked to a project, which pins its grading to the local model.
    let projectID: Int?

    enum CodingKeys: String, CodingKey {
        case cards, consumed, due, goal, id, level, map, name, produced
        case projectID = "projectId"
    }
}

struct StudyOverview: Codable {
    let due: Int
    let topics: [StudyTopic]
}

/// A due card before a recall: the question only. The server never sends the answer here.
struct StudyDueCard: Codable, Identifiable, Hashable {
    let front: String
    let id: Int
    let lapses: Int
    let reps: Int
    let topicID: Int
    let topicName: String

    enum CodingKeys: String, CodingKey {
        case front, id, lapses, reps, topicName
        case topicID = "topicId"
    }
}

/// The graded recall. The answer arrives only here, after you've given yours.
struct StudyReview: Codable, Hashable {
    let back: String
    let cardID: Int
    let due: String
    let feedback: String
    /// Days to the next review; 0 means it comes back in this sitting. A Double because the
    /// column is REAL. A whole number today, but `elapsedMs` showed what assuming Int costs.
    let interval: Double
    let remaining: Int
    let score: Double

    enum CodingKeys: String, CodingKey {
        case back, due, feedback, interval, remaining, score
        case cardID = "cardId"
    }
}


// MARK: - Heads-up

/// One research result under a heads-up: a gift or a restaurant, or a plain link when the page
/// could not be read. The photo, if any, is served by the AgentSpine server (`imageURL` is a path
/// on it, not the retailer's address), so the phone never contacts a retailer directly.
struct HeadsupCard: Codable, Identifiable, Hashable {
    let id: Int
    /// "gift", "restaurant", or "link".
    let kind: String
    let title: String
    /// The page this came from. Untrusted web data: shown as text and opened in the browser only.
    let url: String
    let host: String
    let imageURL: String?
    let priceText: String?
    let amount: Double?
    let note: String?
    let fetchedAt: String

    enum CodingKeys: String, CodingKey {
        case id, kind, title, url, host, amount, note, fetchedAt
        case imageURL = "imageUrl"
        case priceText
    }
}

/// The standing watch behind a Yes on a flight or a drive: tracking delays and gate changes, or
/// watching traffic toward an appointment.
struct HeadsupWatch: Codable, Hashable {
    /// "flight" or "drive".
    let kind: String
    let active: Bool
    let lastPolled: String?
    /// The latest plain-words state, or what is blocking it ("needs an API key").
    let note: String?
}

/// One step of the reminder sequence a Yes on a booking sets up: when it is due and what became
/// of it. The label and the reason are the server's words, so every client says the same thing.
struct HeadsupReminder: Codable, Hashable, Identifiable {
    /// "two-days", "morning" or "hour".
    let step: String
    /// "Two days before", "That morning", "An hour before".
    let label: String
    let dueAt: String
    /// "pending", "sent", "skipped" or "withdrawn".
    let state: String
    /// Why it was skipped, held or withdrawn. Nil when there is nothing to say.
    let reason: String?

    var id: String { step }

    /// What became of it, in a word, with the reason after it when there is one.
    var outcome: String {
        let word: String
        switch state {
        case "pending": word = "to come"
        case "sent": word = "sent"
        case "skipped": word = "skipped"
        case "withdrawn": word = "withdrawn"
        default: word = state
        }
        if let reason, !reason.isEmpty { return "\(word) (\(reason))" }
        return word
    }
}

/// Something the assistant noticed coming up: a birthday, a bill, an appointment.
///
/// `dueAt` is either a bare "2026-11-28" (an all-day event: a calendar day, not an instant) or a
/// full timestamp. It is kept as the string the server sent, because turning a bare date into a
/// `Date` the naive way puts it a day early west of Greenwich; the view does that carefully.
struct Headsup: Codable, Identifiable, Hashable {
    let id: Int
    /// "birthday", "anniversary", "bill", "appointment", "booking", "flight" or "recurring".
    let kind: String
    let subject: String
    let dueAt: String
    /// "offered", "snoozed", "accepted", "researched", "dismissed", "done" or "expired".
    let state: String
    let amount: String?
    let location: String?
    let answer: String?
    let snoozeUntil: String?
    let firstOfferedAt: String?
    /// The exact search that left the server, so what was asked is never a mystery.
    let query: String?
    let researchError: String?
    let researchNote: String?
    let cards: [HeadsupCard]
    /// What Yes does, decided by the server so every client agrees: "research" (find ideas),
    /// "watch" (track a flight or a drive), "remind" (set up a booking's reminders) or "ack"
    /// (just note it).
    let yesAction: String
    /// The button's words for that action ("Yes, track this flight", "Got it").
    let yesLabel: String
    let watch: HeadsupWatch?
    /// The reminders a Yes on a booking set up, soonest first. Nil from a server that predates
    /// them, empty for every other kind.
    let reminders: [HeadsupReminder]?
}

/// A date it noticed in something you said, waiting for you to confirm. Nothing is remembered
/// until you do. Answered through the ordinary confirmations routes.
struct HeadsupProposal: Codable, Identifiable, Hashable {
    let confirmationID: Int
    let who: String
    let occasion: String
    let day: Int?
    let month: Int?
    let summary: String

    var id: Int { confirmationID }

    enum CodingKeys: String, CodingKey {
        case confirmationID = "confirmationId"
        case who, occasion, day, month, summary
    }
}

/// A date you told it about, kept so it can be mentioned ahead of time every year.
struct RememberedDate: Codable, Identifiable, Hashable {
    let id: Int
    let who: String
    let occasion: String
    let month: Int
    let day: Int
    let title: String
    /// The year, when you said it. Nil when you did not, and from a server that does not send it.
    let year: Int?
}

struct HeadsupDates: Codable {
    let proposals: [HeadsupProposal]
    let remembered: [RememberedDate]
}

/// What the server answers when you correct a remembered date: the lists as they now stand, and
/// how many heads-ups made from the old date it withdrew.
struct HeadsupDateUpdate: Codable {
    let proposals: [HeadsupProposal]
    let remembered: [RememberedDate]
    let withdrawn: Int
}

/// The rules for the date editor, kept here so both screens agree and a test can run them.
/// The server is still the judge of what may be saved: it reads the fields exactly as the
/// `date_remember` tool does and says what is wrong.
enum RememberedDateRules {
    static let occasions: [(value: String, label: String)] = [("birthday", "Birthday"), ("anniversary", "Anniversary")]

    /// The most days a month can have. February is 29, because leap-day birthdays exist.
    static func daysIn(month: Int) -> Int {
        let days = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
        return (1...12).contains(month) ? days[month - 1] : 31
    }

    /// The year field as typed: empty means "not known", anything else must be a plausible year.
    /// Returns nil for "not known" and for text that is not a year; `yearIsValid` tells them apart.
    static func year(from text: String) -> Int? {
        let t = text.trimmingCharacters(in: .whitespaces)
        guard let y = Int(t), y > 1900, y < 2200 else { return nil }
        return y
    }

    static func yearIsValid(_ text: String) -> Bool {
        text.trimmingCharacters(in: .whitespaces).isEmpty || year(from: text) != nil
    }

    /// What to say after a save.
    static func savedNote(withdrawn: Int) -> String {
        withdrawn > 0
            ? "Saved. The heads-up made from the old date was withdrawn; the new date will be offered when it is close."
            : "Saved."
    }
}

/// Why a kind of watch cannot run yet, in words: a missing key, a policy switch that is off.
/// Nil means it can run.
struct HeadsupUnavailable: Codable, Hashable {
    let flights: String?
    let drive: String?
}

/// What became of one kind of heads-up over the last 90 days, and what the learning has done about it.
/// `tier` is "none", "quiet" (reminders dropped) or "off" (it has asked whether to turn the kind off).
struct HeadsupKindLearning: Codable, Hashable {
    let kind: String
    let offered: Int
    let yes: Int
    let tier: String
}

/// What it may bring up, how many per morning, and when it must stay quiet. The 30 minute floor on
/// watches is carried so it can be shown; it is not something the app can change.
struct HeadsupPrefs: Codable, Hashable {
    let dailyCap: Int
    let floorMinutes: Int
    /// Read-only. Absent from a server that predates the learning.
    let learning: [HeadsupKindLearning]?
    /// A kind set to false is never offered. Keys are "birthday", "anniversary", "bill",
    /// "appointment", "flight" and "recurring".
    let kinds: [String: Bool]
    /// Days before the event at each mention, largest first. Absent from a server that predates lead-time overrides.
    let leadDays: [String: [Int]]?
    /// The shipped lead times. Read-only.
    let leadDaysDefault: [String: [Int]]?
    let quietStartHour: Int
    let quietEndHour: Int
    let unavailable: HeadsupUnavailable
}

/// What "Check now" would do, without doing it: nothing is sent or recorded.
struct HeadsupPreview: Codable {
    struct Offer: Codable, Hashable {
        let subject: String
        let kind: String
        let daysUntil: Int
        /// "new", "reminder", "snoozed" or "changed".
        let reason: String
    }
    /// Due but held back by the daily limit or quiet hours.
    let deferred: Int
    let errors: [String]
    let offers: [Offer]
}

/// What "Check now" reports.
struct HeadsupRunResult: Codable {
    let status: String
    let offered: Int
    let deferred: Int
    let errors: [String]
}

/// What "Look again" reports.
struct HeadsupResearchResult: Codable {
    let status: String
    let cards: Int
    let query: String?
    let error: String?
}

// MARK: - Check-in

/// One thing the check-in found. Only mail `triggers` a push: the rest rides along.
struct CheckinItem: Codable, Hashable, Identifiable {
    let key: String
    /// "mail", "approval", "calendar", "task" or "headsup".
    let kind: String
    let title: String
    let detail: String
    /// Not seen at an earlier check.
    let fresh: Bool
    let triggers: Bool
    var id: String { key }
}

/// What a check right now would find and say. Reads only: nothing is recorded or sent.
struct CheckinPreview: Codable {
    let title: String
    let body: String
    let errors: [String]
    /// Why a check now would stay silent even with something to say: "off", "quiet", "cap" or nil.
    let heldBy: String?
    let items: [CheckinItem]
    /// "off", "log" or "push".
    let mode: String
    /// Sources switched off in Settings, which were not read. Nil from a server that predates the setting.
    let off: [String]?
    let wouldSend: Bool
    /// Inbox buckets (section 14, U7): a label per mail item, by the item's key. Empty unless the
    /// server's INBOX_SORT_MODE is "on"; nil from a server that predates them.
    let buckets: [String: CheckinBucket]?
}

/// One mail's label. Both are nil when the model's answer was not a label: the mail is unsorted.
struct CheckinBucket: Codable, Hashable {
    /// "urgent", "reply-today", "fyi" or nil.
    let bucket: String?
    let reason: String?
}

/// What "Draft a reply" did. A draft waits for approval like any other; nothing is sent.
struct CheckinReply: Codable {
    let confirmationId: Int?
    let message: String
    let ok: Bool
}

/// One past check.
struct CheckinRun: Codable, Hashable, Identifiable {
    let id: Int
    let at: String
    let mode: String
    let status: String
    /// New mail from a person at that check.
    let fresh: Int
    let total: Int
    let title: String
    let body: String
    let errors: [String]
}

struct CheckinStatus: Codable {
    let intervalHours: Int
    let lastError: String?
    let lastRun: String?
    let mode: String
    let pushDetail: String
    let runs: [CheckinRun]
    /// Which sources it reads, by kind. Nil from a server that predates the setting: everything on.
    let sources: [String: Bool]?
    /// Whether mail is sorted into buckets: "off", "log" or "on". Nil from an older server: off.
    let sortMode: String?
}

/// What "Check now" reports.
struct CheckinResult: Codable {
    let status: String
    let title: String
    let body: String
    let fresh: Int
    let total: Int
    let errors: [String]
}

/// The Check-in screen's words, as plain functions of what the server returned.
///
/// Here, and Foundation-only, for two reasons: the iPhone and Mac screens are separate files and
/// must say the same thing, and `test/checkin-screen.test.mjs` compiles this and compares every
/// sentence with the web's (`web/src/lib/checkin.ts`).
enum CheckinWords {
    struct Group: Identifiable {
        let kind: String
        let label: String
        let items: [CheckinItem]
        var id: String { kind }
    }

    /// Sections in the order they are shown: what can start a push first, then what rides along.
    static let sections: [(kind: String, label: String)] = [
        ("mail", "Mail from people"),
        ("approval", "Approvals waiting"),
        ("calendar", "Coming up"),
        ("task", "Tasks due"),
        ("headsup", "Heads-up"),
    ]

    static func groups(_ items: [CheckinItem]) -> [Group] {
        sections
            .map { s in Group(kind: s.kind, label: s.label, items: items.filter { $0.kind == s.kind }) }
            .filter { !$0.items.isEmpty }
    }

    /// The switches under "What it looks at", in list order, each with what it reads. Mail first:
    /// it is the only one that can start a notification, and its hint says so.
    static let sources: [(kind: String, label: String, hint: String)] = [
        ("mail", "Mail from people", "Unread inbox mail that Gmail does not sort as bulk. The only thing that can start a notification."),
        ("approval", "Approvals waiting", "Actions waiting for your answer."),
        ("calendar", "Calendar", "Events before the next check."),
        ("task", "Tasks due", "Tasks overdue or due within a day."),
        ("headsup", "Heads-up", "Offers you have not answered."),
    ]

    private static let sourceName: [String: String] = [
        "approval": "Approvals", "calendar": "Calendar", "headsup": "Heads-up", "mail": "Mail", "task": "Tasks",
    ]

    /// The kinds switched off, in list order. A missing or partial answer reads as on.
    static func offKinds(_ switches: [String: Bool]?) -> [String] {
        sources.map(\.kind).filter { switches?[$0] == false }
    }

    /// What switching sources off means, or "" when everything is on. Mail is named apart from the
    /// rest, because without it nothing can start a notification and the screen must say so.
    static func offLine(_ off: [String]) -> String {
        let names = off.filter { $0 != "mail" }.map { sourceName[$0] ?? $0 }
        let rest = names.isEmpty ? "" : "Switched off, so not read: \(names.joined(separator: ", "))."
        if !off.contains("mail") { return rest }
        let mail = "Mail is switched off. Only mail can start a notification, so the check-in sends none until it is back on."
        return rest.isEmpty ? mail : "\(mail) \(rest)"
    }

    /// What the switch is set to, and what that means.
    static func modeLine(mode: String, intervalHours: Int) -> String {
        switch mode {
        case "push":
            return "On. It checks every \(intervalHours) hours and sends one notification when there is new mail from a person."
        case "log":
            return "Log mode. It checks every \(intervalHours) hours and records what it would have sent, without sending."
        default:
            return "Switched off. This list still works, because it only reads. To start, set CHECKIN_MODE=log in .env on the server and restart."
        }
    }

    /// The sentence above the notification a check right now would send, or the reason there is none.
    static func sendLine(wouldSend: Bool, heldBy: String?, mode: String, off: [String]? = nil) -> String {
        if off?.contains("mail") == true { return "Mail is switched off, so a check now would send nothing." }
        if !wouldSend { return "No new mail from a person, so a check now would send nothing." }
        switch heldBy {
        case "off": return "If it were switched on, a check now would send:"
        case "quiet": return "It is quiet hours, so this would wait. The mail stays new until then:"
        case "cap": return "Today's proactive messages are used up, so this would wait. The mail stays new:"
        default: return mode == "log" ? "A check now would record this, and send nothing (log mode):" : "A check now would send:"
        }
    }

    /// What "Check now" did.
    static func runNote(status: String, title: String, errors: [String]) -> String {
        switch status {
        case "sent": return "Sent: \(title)"
        case "logged": return "Recorded, not sent (log mode): \(title)"
        case "nothing": return "Checked. Nothing new to mention."
        case "capped": return "There is new mail, but today's proactive messages are used up. It stays new for the next check."
        case "quiet": return "It is quiet hours, so nothing was checked or sent."
        case "off": return "The check-in is switched off, so nothing was checked."
        case "nomail": return "Mail is switched off, and only mail can start a notification, so nothing was checked."
        case "error": return "Couldn't read mail: \(errors.isEmpty ? "no reason given" : errors.joined(separator: "; "))"
        default: return "Check-in: \(status)"
        }
    }

    /// One past check, in a word or two.
    static func runLabel(_ status: String) -> String {
        switch status {
        case "capped": return "held, daily limit"
        case "error": return "couldn't read mail"
        case "logged": return "would have sent"
        case "nomail": return "mail switched off"
        case "nothing": return "nothing new"
        case "sent": return "sent"
        default: return status
        }
    }

    // Inbox buckets (section 14, U7). A label is two words from two fixed lists on the server. The
    // sentences for them are here, so what is on screen beside a mail is this app's wording and
    // never a sender's.

    private static let bucketName: [String: String] = ["fyi": "For your information", "reply-today": "Reply today", "urgent": "Urgent"]

    private static let reasonWords: [String: String] = [
        "about-money": "it is about money",
        "asks-you-a-question": "it asks you a question",
        "deadline": "it has a deadline",
        "information-only": "nothing is asked of you",
        "personal": "it is personal",
        "time-or-place-changed": "a time or place changed",
        "waiting-on-you": "someone is waiting on you",
    ]

    /// Sort order within the mail section: urgent first, mail nobody has labelled yet last.
    static func bucketRank(_ b: CheckinBucket?) -> Int {
        guard let b else { return 4 }
        switch b.bucket {
        case "urgent": return 0
        case "reply-today": return 1
        case "fyi": return 2
        default: return 3
        }
    }

    /// The words beside one mail: "Urgent: it has a deadline". "" when the mail has no label yet. A
    /// mail the model answered about with something that was not a label reads "Unsorted". A reason
    /// this build does not know is left off: the label still stands.
    static func bucketLine(_ b: CheckinBucket?) -> String {
        guard let b else { return "" }
        guard let bucket = b.bucket, let name = bucketName[bucket] else { return "Unsorted" }
        guard let reason = b.reason, let why = reasonWords[reason] else { return name }
        return "\(name): \(why)"
    }

    /// The mail rows in bucket order, keeping the server's order inside each bucket.
    static func mailOrder(_ items: [CheckinItem], buckets: [String: CheckinBucket]?) -> [CheckinItem] {
        // One pass per rank instead of a sort: five ranks, and the order inside each is the
        // server's by construction. (A tuple sort here was too much for the type checker.)
        var ordered: [CheckinItem] = []
        for rank in 0...4 {
            for item in items where bucketRank(buckets?[item.key]) == rank { ordered.append(item) }
        }
        return ordered
    }

    /// What the sorting switch is set to, or "" when it is off and there is nothing to explain.
    static func sortLine(_ sortMode: String?) -> String {
        switch sortMode {
        case "on":
            return "Mail is sorted on this machine into urgent, reply today and for your information. A label never decides whether you are notified."
        case "log":
            return "Mail sorting is in log mode: labels are recorded for you to read with npm run checkin sort log, and not shown here."
        default:
            return ""
        }
    }

    /// The Gmail message id inside a mail item's key, or "" for any other item.
    static func messageId(_ key: String) -> String {
        key.hasPrefix("mail:") ? String(key.dropFirst(5)) : ""
    }
}

// MARK: - Meetings

struct Meeting: Codable, Identifiable, Hashable {
    /// When the kept recording is deleted; nil when none is kept.
    let audioExpires: String?
    let device: String
    let ended: String?
    let id: Int
    /// 1 the full transcript stays searchable in its project, 0 only the summary, nil never chosen
    /// (acts as 1). Absent from older servers.
    let keepTranscript: Int?
    let note: String?
    let projectID: Int?
    let started: String
    let status: String
    /// Lower-cased labels the server normalizes and sorts; absent from older servers, which
    /// is why this is optional even though a current server sends `[]` for an untagged one.
    let tags: [String]?
    let title: String?
    let wordCount: Int

    enum CodingKeys: String, CodingKey {
        case device, ended, id, note, started, status, tags, title
        case audioExpires = "audio_expires"
        case keepTranscript = "keep_transcript"
        case projectID = "project_id"
        case wordCount = "word_count"
    }

    /// What the project index holds for this meeting, in words. Empty when it is not filed.
    var projectKeeps: String? {
        guard projectID != nil else { return nil }
        switch keepTranscript {
        case 0: return "Summary, topics and decisions only"
        case 1: return "Full transcript, searchable after the 30 day retention window"
        default: return "Full transcript (filed before you were asked), searchable after the 30 day retention window"
        }
    }

    var displayTitle: String {
        if let title, !title.isEmpty { return title }
        return "Meeting \(SpineDate.relative(started))"
    }
    /// The tags to show. Nothing downstream has to care that an old server sends none.
    var tagList: [String] { tags ?? [] }
    var isRecording: Bool { status == "recording" }
    /// True while a kept recording still exists, so the transcript can be re-made.
    var hasKeptAudio: Bool {
        guard let date = SpineDate.parse(audioExpires) else { return false }
        return date > Date()
    }
}

/// One row of `/api/meetings/tags`: a tag in use and how many meetings carry it.
///
/// The server orders these most-used first, which is the order to offer them in: the tag you
/// reach for next is nearly always one you have used a lot already.
struct MeetingTagCount: Codable, Identifiable, Hashable {
    let count: Int
    let tag: String

    var id: String { tag }
}

struct MeetingSegment: Codable, Identifiable, Hashable {
    let endMs: Int
    let id: Int
    let ord: Int
    let startMs: Int
    let text: String
    /// 0-based speaker index; nil on the live pass or when speaker detection did not run.
    let speaker: Int?
    /// A name you gave the speaker, else "Speaker N".
    let speakerName: String?

    enum CodingKeys: String, CodingKey {
        case id, ord, text, speaker
        case endMs = "end_ms"
        case startMs = "start_ms"
        case speakerName = "speaker_name"
    }

    /// `m:ss` into the recording.
    var timestamp: String {
        let total = startMs / 1000
        return String(format: "%d:%02d", total / 60, total % 60)
    }
}

struct MeetingDecision: Codable, Hashable {
    let quote: String?
    let text: String
}

struct MeetingExtraction: Codable, Hashable {
    let decisions: [MeetingDecision]
    let note: String?
    let status: String
    let summary: String?
    let topics: [String]
}

/// A candidate work item. Only `queued` reached the confirmation queue; the rest are kept so
/// the extraction's false-positive rate stays visible, with the reason each was set aside.
struct MeetingWorkItem: Codable, Identifiable, Hashable {
    let confirmationID: Int?
    let id: Int
    let owner: String?
    let quote: String?
    let task: String
    let verdict: String
    let verdictNote: String?

    enum CodingKeys: String, CodingKey {
        case id, owner, quote, task, verdict
        case confirmationID = "confirmation_id"
        case verdictNote = "verdict_note"
    }

    var wasQueued: Bool { verdict == "queued" }
    /// Added to Tasks: by you from "To-dos found", or, before 2026-11-27, straight onto a project's list.
    var wasFiled: Bool { verdict == "filed" }
    /// Waiting on the meeting's "To-dos found" list for you to add it or turn it down (section 15, R12).
    var awaitsReview: Bool { verdict == "review" }
}

/// What answering one to-do returns: the task it made, if any, and the meeting's list as it now is.
struct WorkItemAnswer: Codable {
    let taskId: Int?
    let workItems: [MeetingWorkItem]
}

/// A person in a finished meeting, as detected from the audio.
struct MeetingSpeaker: Codable, Hashable {
    let index: Int
    let name: String
    /// "Sounds like Priya": a known voice matching this unnamed speaker. Only while voiceprints are on.
    var suggestion: VoiceHint?
}

/// A voice you named before that matches a speaker here (docs/PLAN-open-work.md section 20). `score` is a similarity.
struct VoiceHint: Codable, Hashable {
    let name: String
    let score: Double
}

/// A voice learned from speakers you named, and how much it has to go on.
struct KnownVoice: Codable, Hashable, Identifiable {
    let meetings: Int
    let name: String
    let seconds: Double
    var id: String { name }
}

/// `/api/voice/plan` with `spoken`: the next pieces of a reply that may still be being written.
struct SpeechPlanNext: Codable {
    /// What was already said is not how this reply begins, so it is a different reply.
    let changed: Bool
    let chunks: [String]
    let spoken: String
}

struct KnownVoices: Codable {
    let enabled: Bool
    let voices: [KnownVoice]
}

/// Consecutive sentences by one speaker, shown as a paragraph under their name.
struct SpeakerTurn: Identifiable {
    let id: Int
    let speaker: Int?
    let speakerName: String?
    let segments: [MeetingSegment]

    var text: String { segments.map(\.text).joined(separator: " ") }

    static func group(_ segments: [MeetingSegment]) -> [SpeakerTurn] {
        var turns: [SpeakerTurn] = []
        for s in segments {
            if let last = turns.last, s.speaker != nil, last.speaker == s.speaker {
                turns[turns.count - 1] = SpeakerTurn(
                    id: last.id, speaker: last.speaker, speakerName: last.speakerName,
                    segments: last.segments + [s]
                )
            } else {
                turns.append(SpeakerTurn(id: s.id, speaker: s.speaker, speakerName: s.speakerName, segments: [s]))
            }
        }
        return turns
    }
}

struct MeetingDetail: Codable {
    let extraction: MeetingExtraction?
    let meeting: Meeting
    let segments: [MeetingSegment]
    /// Optional so an older server, which sends none, still decodes. Carries the voice suggestions (section 20).
    var speakers: [MeetingSpeaker]?
    let workItems: [MeetingWorkItem]
}

/// One line of the in-meeting chat (`ChatRow` in src/meetings/store.ts).
struct MeetingChatMessage: Codable, Identifiable, Hashable {
    let created: String
    /// How long the answer took; nil on your own questions.
    let elapsedMs: Int?
    /// An answer that could not be produced: shown, never fed back into a prompt.
    let failed: Bool
    let id: Int
    /// "user" or "assistant".
    let role: String
    let text: String

    enum CodingKeys: String, CodingKey {
        case created, failed, id, role, text
        case elapsedMs = "elapsed_ms"
    }

    var isYours: Bool { role == "user" }
}

/// The answer to importing a recording: the meeting it became.
struct MeetingImported: Codable, Hashable {
    let meetingId: Int
}

struct MeetingLiveStatus: Codable, Hashable {
    let device: String?
    let elapsedMs: Int
    let meetingID: Int?
    /// The next chunk number a client-sourced meeting wants; nil for a meeting the server
    /// records itself, and for a server that predates the ingest route.
    let nextSeq: Int?
    let pendingChunks: Int
    let recording: Bool

    enum CodingKeys: String, CodingKey {
        case device, recording
        case elapsedMs = "elapsedMs"
        case meetingID = "meetingId"
        case nextSeq
        case pendingChunks
    }
}

/// The answer to starting a meeting whose audio this client sends.
struct RemoteMeetingStart: Codable, Hashable {
    let meetingID: Int
    let nextSeq: Int

    enum CodingKeys: String, CodingKey {
        case meetingID = "meetingId"
        case nextSeq
    }
}

/// The server's answer to one audio chunk. `duplicate` means it had that one already.
struct AudioChunkAck: Codable, Hashable {
    let duplicate: Bool
    let next: Int
}

struct AudioDevices: Codable {
    struct Device: Codable, Hashable {
        let allowed: Bool
        let name: String
    }
    let devices: [Device]
    let enabled: Bool
}

struct ContextCard: Codable, Hashable {
    let score: Double
    let source: String
    let text: String
}

struct ContextCards: Codable {
    let documents: [ContextCard]
    let meetings: [ContextCard]
    let memories: [ContextCard]
    let query: String
}


// MARK: - Agents and coach

/// A Dispatch unit, parsed off `agents/*.md` by the server.
struct AgentUnit: Codable, Identifiable, Hashable {
    let description: String
    let maxSteps: Int
    let name: String
    let tier: String
    let tools: [String]

    var id: String { name }
}

struct CoachAnswer: Codable, Hashable {
    let notes: String
    let question: String
    let elapsedMs: Int
}

struct CoachState: Codable {
    let answer: CoachAnswer?
    let thinking: Bool
}


// MARK: - Knowledge Inbox

/// A source artifact in the Knowledge Inbox: something that arrived, and what happened to its text.
struct InboxItem: Codable, Identifiable, Hashable {
    let author: String?
    let docDate: String?
    let id: Int
    let ingested: String
    let kind: String
    let name: String
    let note: String?
    let projectID: Int?
    let speakers: [String]
    /// ready, needs_ocr (not read yet), ocr_failed, empty (no text) or failed.
    let status: String
    let suggestedProject: Int?
    let suggestedProjectName: String?
    // Optional so a phone updated before the server still decodes the whole list.
    let suggestedPeople: [String]?
    let suggestedTags: [String]?
    let tags: [String]?
    let via: String?

    enum CodingKeys: String, CodingKey {
        case author, id, ingested, kind, name, note, speakers, status, tags, via
        case docDate = "doc_date"
        case projectID = "project_id"
        case suggestedPeople = "suggested_people"
        case suggestedProject = "suggested_project"
        case suggestedProjectName
        case suggestedTags = "suggested_tags"
    }

    /// Tags already in use whose words appear in this item and that it does not carry yet.
    var tagsToOffer: [String] {
        let have = tags ?? []
        return (suggestedTags ?? []).filter { !have.contains($0) }
    }

    /// What the status means, in words. An item that was not read is never described as empty.
    var statusText: String {
        switch status {
        case "ready": return "Read and searchable"
        case "needs_ocr": return "Not read yet: needs OCR"
        case "ocr_failed": return "OCR found no text"
        case "empty": return "No text in it"
        default: return "Could not read it"
        }
    }

    var isReady: Bool { status == "ready" }
    /// Worth offering "read again": it failed or was never read.
    var canRetry: Bool { status == "needs_ocr" || status == "ocr_failed" || status == "failed" }
}

struct InboxStatus: Codable, Hashable {
    let ocr: Bool
    let watchFolder: String?
}

struct InboxAddResult: Codable, Hashable {
    let duplicate: Bool
    let item: InboxItem
}


// MARK: - Knowledge store

/// A cited decision, commitment, risk, question or fact. `reviewState` is "proposed" until a person accepts it.
struct KnowledgeClaim: Codable, Identifiable, Hashable {
    let due: String?
    /// reviewed, machine-extracted, inferred, conflicting, superseded or retracted.
    let evidence: String
    let id: Int
    let kind: String
    let ownerName: String?
    let passage: String
    let projectID: Int?
    let reviewState: String
    let saidOn: String?
    /// 1 when a person marked it sensitive: left out of briefs and answers, never deleted.
    let sensitive: Int?
    let sourceKind: String
    let sourceRef: String
    let sourceState: String
    let speaker: String?
    let status: String
    let text: String
    let topic: String?

    enum CodingKeys: String, CodingKey {
        case due, evidence, id, kind, ownerName, passage, sensitive, speaker, status, text, topic
        case projectID = "project_id"
        case reviewState = "review_state"
        case saidOn = "said_on"
        case sourceKind = "source_kind"
        case sourceRef = "source_ref"
        case sourceState = "source_state"
    }

    /// Where it came from, in words. An expired source says its evidence has aged out.
    var sourceText: String { "\(sourceKind) \(sourceRef)" + (sourceState == "expired" ? " (the source has aged out)" : "") }
}

struct KnowledgeConflict: Codable, Hashable {
    let claims: [KnowledgeClaim]
    let kind: String
    let topic: String
}

struct KnowledgeBrief: Codable, Hashable {
    let markdown: String
}

/// An earlier reviewed claim that a claim in a meeting close-out could replace.
struct CloseoutOption: Codable, Identifiable, Hashable {
    let id: Int
    let saidOn: String?
    let text: String
}

/// One extracted item waiting for review in a meeting close-out.
struct CloseoutClaim: Codable, Identifiable, Hashable {
    /// Where in the meeting it was said, for the transcript around it (section 15, R4).
    let atMs: Int?
    let canReplace: [CloseoutOption]
    /// A commitment that has no task yet, so "Add as a task" can be offered. Absent from an older server.
    let canTask: Bool?
    /// The day the commitment is due, when one was recorded.
    let due: String?
    let id: Int
    let kind: String
    let ownerName: String?
    let passage: String
    /// Who said it, once a person confirmed it (K5). Nil until then, and from an older server.
    let speaker: String?
    /// The speaker index detection heard at that moment, to confirm or ignore. Nil when there is none.
    let suggestedSpeaker: Int?
    let text: String
    let topic: String?
}

struct CloseoutMeeting: Codable, Hashable {
    let id: Int
    let keepTranscript: Int?
    let projectId: Int?
    let status: String
    let title: String?
}

/// GET /api/meetings/:id/closeout.
struct CloseoutState: Codable, Hashable {
    let claims: [CloseoutClaim]
    let meeting: CloseoutMeeting
    let speakers: [MeetingSpeaker]
}

struct CloseoutLine: Codable, Hashable {
    let evidence: String
    let section: String
    let text: String
}

struct CloseoutBriefChange: Codable, Hashable {
    let added: [CloseoutLine]
    let removed: [CloseoutLine]
    let subject: String
    let waitingAfter: Int
    let waitingBefore: Int
}

/// How the briefs would change. Nothing has been saved when this arrives.
struct CloseoutPreview: Codable, Hashable {
    let accepted: Int
    let briefs: [CloseoutBriefChange]
    let left: Int
    let rejected: Int
    let replaced: Int
    /// The tasks that would be made from accepted commitments. Absent from an older server.
    let tasks: [CommitmentTask]?
}

/// `filingError` means the close-out saved but the project index was not updated.
struct CloseoutSaved: Codable, Hashable {
    let accepted: Int
    let filingError: String?
    let left: Int
    let rejected: Int
    let replaced: Int
    /// The tasks made from accepted commitments. Absent from an older server.
    let tasks: [CommitmentTask]?
}

/// A task made from a reviewed commitment (PLAN-open-work section 14, U6).
struct CommitmentTask: Codable, Hashable {
    let claimId: Int
    let clientName: String?
    let due: String?
    let id: Int
    let kind: String
    let status: String
    let title: String
    let waitingOn: String?

    /// What, for whom, by when. `day` turns the ISO due time into the day to show, so this file stays Foundation-only
    /// and the caller decides the format.
    func line(day: (String) -> String) -> String {
        var parts: [String] = []
        if kind == "followup", let waitingOn, !waitingOn.isEmpty { parts.append("Waiting on \(waitingOn): \(title)") } else { parts.append(title) }
        if let due { parts.append("due \(day(due))") }
        if let clientName { parts.append("for \(clientName)") }
        return parts.joined(separator: ", ")
    }
}

/// One reviewed commitment in a client's project, with the task made from it.
struct ClientCommitment: Codable, Identifiable, Hashable {
    let claimId: Int
    let due: String?
    let overdue: Bool
    let ownerName: String?
    let saidOn: String?
    let task: CommitmentTask?
    let text: String

    var id: Int { claimId }

    /// "Sam Rivera: Send the export (due 2026-12-01, overdue)".
    var line: String {
        var out = (ownerName.map { "\($0): " } ?? "") + text
        if let due { out += " (due \(due)\(overdue ? ", overdue" : ""))" }
        return out
    }
}

/// GET /api/clients/:id/commitments.
struct ClientCommitments: Codable, Hashable {
    struct Owner: Codable, Hashable {
        let id: Int
        let name: String
        let projectId: Int?
    }

    let client: Owner
    let commitments: [ClientCommitment]
    let waitingForReview: Int
}

/// POST /api/meetings/:id/runbook: the draft that was written (PLAN-open-work section 14, U5).
struct RunbookSaved: Codable, Hashable {
    let dropped: Int
    let path: String
    let steps: Int
    let title: String
    let truncated: Bool
}

/// The sentence shown after a runbook is written. The same words as `runbookSavedLine` in web/src/lib/runbook.ts,
/// and test/runbook-words.test.mjs runs one set of cases through both.
enum RunbookWords {
    static func savedLine(_ r: RunbookSaved) -> String {
        let name = r.path.split(separator: "/").last.map(String.init) ?? r.path
        let steps = "\(r.steps) \(r.steps == 1 ? "step" : "steps")"
        let dropped = r.dropped > 0
            ? " \(r.dropped) proposed \(r.dropped == 1 ? "step was" : "steps were") left out because the quote was not in the transcript."
            : ""
        let short = r.truncated ? " The recording is longer than what was read, so the steps stop before its end." : ""
        return "Draft saved to Files as \(name): \(steps), each quoting the recording.\(dropped)\(short) Check it before relying on it."
    }
}

/// A person, team or topic in the knowledge store, with the other names it is known by.
struct KnowledgeEntity: Codable, Identifiable, Hashable {
    let aliases: [String]
    let id: Int
    let kind: String
    let name: String
}

/// The answer to teaching a name. `clash` means it belongs to someone else and nothing changed.
struct KnowledgeAliasResult: Codable, Hashable {
    let clash: KnowledgeEntity?
    let entity: KnowledgeEntity
    let taught: Bool
}

/// What model extraction found in an inbox item. `kept` can include claims already in the store.
struct InboxExtractResult: Codable, Hashable {
    let dropped: Int
    let kept: Int

    var summary: String {
        var text = kept == 0 ? "Nothing to review was found." : "Found \(kept). Anything new is waiting in Knowledge."
        if dropped > 0 { text += " \(dropped) left out because the quoted words were not in the text." }
        return text
    }
}

/// One result of GET /api/knowledge/search. `via` says which paths found it (`fts`, `vector`).
/// `projectId`, `mtime` and `evidence` are optional so an older server still decodes.
struct KnowledgeHit: Codable, Identifiable, Hashable {
    let id: Int
    let path: String
    let text: String
    let via: [String]
    let projectId: Int?
    let mtime: String?
    let evidence: KnowledgeHitEvidence?
}

/// What a search hit's source is backed by (src/knowledge/retrieval.ts on the server).
struct KnowledgeHitEvidence: Codable, Hashable {
    let level: String
    let claims: Int
    let reviewed: Int
    let unreviewed: Int

    /// The same words the web Drop zone uses.
    var words: String {
        switch level {
        case "conflicting": return "reviewed claims that disagree"
        case "inferred": return "reviewed, inferred claims"
        case "machine-extracted": return "extracted claims nobody has reviewed"
        case "reviewed": return "reviewed claims"
        default: return "nothing analysed from it yet"
        }
    }
}

/// Narrowing for a knowledge search. Nil fields are left off the request. `nonisolated` because
/// the project defaults types to the main actor and `APIClient` builds one as a default argument.
nonisolated struct KnowledgeSearchFilters: Hashable {
    var projectID: Int?
    var personID: Int?
    var teamID: Int?
    /// `reviewed`, `extracted` or `none`: what backs the source.
    var evidence: String?
    var since: Date?
    var until: Date?

    var isEmpty: Bool { self == KnowledgeSearchFilters() }
}

/// A search's hits, plus the server's word on a filter it could only partly apply (a team with no members).
struct KnowledgeSearchResult: Hashable {
    let hits: [KnowledgeHit]
    let note: String?
}

// MARK: - Today

/// One approval on the Today screen (`GET /api/today`, PLAN-open-work section 14, U1). `text` is
/// the whole proposed action: Approve is live only once it is on screen.
struct TodayApproval: Codable, Hashable, Identifiable {
    /// The call's arguments as stored, for the card's Details.
    let args: String
    let conversationId: Int?
    let expiresAt: String?
    let expiringSoon: Bool
    /// The scheduled job that asked, or nil for a chat turn's question or an older server (A6).
    let from: TodayApprovalFrom?
    let id: Int
    let summary: String
    let text: String
    let tool: String
    let ts: String
    /// Why it had to ask, the broker's sentence (A6). Nil on older rows and older servers.
    let why: String?
}

struct TodayApprovalFrom: Codable, Hashable {
    let runId: Int
    let scheduleId: Int?
    let title: String
}

struct TodayTask: Codable, Hashable, Identifiable {
    let due: String
    let id: Int
    let overdue: Bool
    let title: String
    let waitingOn: String?
}

/// A scheduled run that needs a look: it failed, stalled, was stopped or skipped, left an approval
/// waiting, told you something, or (kind "overdue") has not started. A clean run with nothing to
/// say has no row; `TodayBrief.Done.quiet` counts those.
struct TodaySince: Codable, Hashable, Identifiable {
    let at: String
    let detail: String
    /// What the run told you (its last `notify`), or empty. Nil from an older server.
    let finding: String?
    let key: String
    /// "ok", "failed", "stalled", "stopped", "skipped" or "overdue".
    let kind: String
    let runId: Int?
    let scheduleId: Int?
    let title: String
    /// Approvals this run left waiting, still pending (A6). Nil from an older server.
    let waiting: Int?
    var id: String { key }
}

struct TodayThread: Codable, Hashable, Identifiable {
    let id: Int
    let title: String
    let updated: String
}

/// Mail from people with its inbox bucket (section 14, U7). Empty until that is built.
struct TodayMail: Codable, Hashable, Identifiable {
    /// "urgent", "reply-today" or "fyi".
    let bucket: String
    let key: String
    let sender: String
    let subject: String
    var id: String { key }
}

/// The three-line brief as counts and a choice (section 14, U2). The server decides; `TodayWords` says it.
struct TodayBrief: Codable, Hashable {
    struct Done: Codable, Hashable {
        let failed: Int
        /// Runs that told you something, jobs past their slot, and clean runs with no row. Nil from an older server.
        var found: Int? = nil
        let ok: Int
        var overdue: Int? = nil
        var quiet: Int? = nil
        let skipped: Int
        let stalled: Int
    }
    struct First: Codable, Hashable {
        let id: Int?
        /// "approval", "task", "headsup" or "none".
        let kind: String
        /// "expiring", "overdue", "due-today", "waiting" or "none".
        let reason: String
        let title: String
    }
    struct Waiting: Codable, Hashable {
        let approvals: Int
        let headsups: Int
        let tasks: Int
        let threads: Int
    }
    let done: Done
    let first: First
    let waiting: Waiting
}

/// The Today screen's sentences, as pure functions.
///
/// Here, and Foundation-only, for the reason `CheckinWords` is: the iPhone and Mac screens are
/// separate files and must say the same thing, and `test/today-screen.test.mjs` compiles this
/// and compares every sentence with the web's (`web/src/lib/today.ts`). No sentence formats a
/// date or a time, because a browser and Foundation word those differently.
enum TodayWords {
    private static func count(_ n: Int, _ one: String, _ many: String? = nil) -> String {
        "\(n) \(n == 1 ? one : (many ?? one + "s"))"
    }


    /// Under an approval: which job asked, and why (A6). Mirrors `todayAskedLine` in `web/src/lib/today.ts`.
    static func askedLine(from: String?, why: String?) -> String {
        let job = (from ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let reason = (why ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if job.isEmpty { return reason }
        return reason.isEmpty ? "\(job) asked." : "\(job) asked. \(reason)"
    }

    /// On a job's row, when it left approvals waiting (A6).
    static func sinceWaiting(_ n: Int) -> String {
        n > 0 ? "\(count(n, "approval")) waiting on you" : ""
    }

    /// What the scheduled jobs did that is worth saying. Mirrors `jobParts` in `web/src/lib/today.ts`:
    /// a job that ran clean and had nothing for you is not in it.
    private static func jobParts(_ done: TodayBrief.Done) -> [String] {
        let found = done.found ?? 0
        let overdue = done.overdue ?? 0
        return [
            found > 0 ? "\(found) found something" : "",
            done.failed > 0 ? "\(done.failed) failed" : "",
            done.stalled > 0 ? "\(done.stalled) stalled" : "",
            overdue > 0 ? "\(overdue) overdue" : "",
            done.skipped > 0 ? "\(done.skipped) skipped" : "",
        ].filter { !$0.isEmpty }
    }

    /// Line one of the brief: what happened while you were away.
    static func doneLine(_ done: TodayBrief.Done) -> String {
        let parts = jobParts(done)
        if !parts.isEmpty { return "Scheduled jobs: \(parts.joined(separator: ", "))." }
        return done.ok > 0 ? "Every scheduled job ran clean." : "No scheduled job has run since you last looked."
    }

    /// The one-line summary under the greeting. Mirrors `todaySummaryLine` on the web.
    static func summaryLine(done: TodayBrief.Done, waiting: TodayBrief.Waiting) -> String {
        let need = waiting.approvals + waiting.tasks + waiting.headsups + waiting.threads
        let parts = jobParts(done)
        let needs = need == 0 ? "Nothing needs you." : "\(need) \(need == 1 ? "thing needs" : "things need") you."
        return parts.isEmpty ? needs : "\(needs) Scheduled jobs: \(parts.joined(separator: ", "))."
    }

    /// Behind's quiet line: the runs that have no row because they had nothing for you.
    static func quietLine(_ quiet: Int) -> String {
        quiet > 0 ? "\(count(quiet, "job")) ran clean." : ""
    }

    /// Line two: what is waiting.
    static func waitingLine(_ waiting: TodayBrief.Waiting) -> String {
        let parts = [
            waiting.approvals > 0 ? count(waiting.approvals, "approval") : "",
            waiting.tasks > 0 ? "\(count(waiting.tasks, "task")) due" : "",
            waiting.headsups > 0 ? count(waiting.headsups, "heads-up") : "",
            waiting.threads > 0 ? count(waiting.threads, "unread reply", "unread replies") : "",
        ].filter { !$0.isEmpty }
        return parts.isEmpty ? "Nothing is waiting on you." : "Waiting on you: \(parts.joined(separator: ", "))."
    }

    /// Line three: what to do first. The server chose it; this only words the reason.
    static func firstLine(_ first: TodayBrief.First) -> String {
        if first.kind == "none" { return "Nothing needs doing first." }
        if first.kind == "headsup" { return "Do first: answer the heads-up about \(first.title)." }
        switch first.reason {
        case "expiring": return "Do first: answer \"\(first.title)\" before it expires."
        case "overdue": return "Do first: \"\(first.title)\", which is overdue."
        case "due-today": return "Do first: \"\(first.title)\", due today."
        default: return "Do first: answer \"\(first.title)\"."
        }
    }

    /// The three lines together, for reading aloud.
    static func briefText(_ brief: TodayBrief) -> String {
        [doneLine(brief.done), waitingLine(brief.waiting), firstLine(brief.first)].joined(separator: " ")
    }

    /// How long an approval has left. `hoursLeft` is whole hours; nil when it does not expire.
    static func expiryLine(_ hoursLeft: Int?) -> String {
        guard let hoursLeft else { return "" }
        if hoursLeft <= 0 { return "expires within the hour" }
        if hoursLeft < 48 { return "expires in \(count(hoursLeft, "hour"))" }
        return "expires in \(count(hoursLeft / 24, "day"))"
    }

    /// Whole hours from `now` until `expiresAt`, or nil when it does not expire or does not parse.
    static func hoursUntil(_ expiresAt: String?, now: Date) -> Int? {
        guard let expiresAt, let date = parse(expiresAt) else { return nil }
        return max(0, Int((date.timeIntervalSince(now) / 3600).rounded(.down)))
    }

    /// The server's timestamps carry milliseconds; older rows may not.
    static func parse(_ iso: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: iso) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: iso)
    }

    /// The line under a task.
    static func taskLine(overdue: Bool, waitingOn: String?) -> String {
        [overdue ? "overdue" : "due today", (waitingOn ?? "").isEmpty ? "" : "waiting on \(waitingOn ?? "")"]
            .filter { !$0.isEmpty }
            .joined(separator: " · ")
    }

    /// One word for what a scheduled run did.
    static func sinceLabel(_ kind: String) -> String {
        switch kind {
        case "failed": return "failed"
        case "overdue": return "overdue"
        case "skipped": return "skipped"
        case "stalled": return "stalled"
        case "stopped": return "stopped"
        default: return "finished"
        }
    }

    /// Under the list, when something has been put off.
    static func laterLine(_ later: Int) -> String {
        later > 0 ? "\(count(later, "item")) put off until the morning." : ""
    }

    /// A meeting's card on Today (section 15, R12): "2 to-dos found", to review before they go on Tasks.
    static func todosLine(_ n: Int) -> String {
        "\(count(n, "to-do")) found"
    }

    /// The Drop zone row on Today (K3): "3 items to file: Q3 plan.pdf, IMG_0002.JPG, +1". The web's
    /// `todayDropZoneLine`, held equal by test/today-screen.test.mjs.
    static func dropZoneLine(_ n: Int, _ names: [String]) -> String {
        let shown = Array(names.prefix(max(n, 0)))
        let rest = n - shown.count
        let list = shown.isEmpty ? "" : ": " + shown.joined(separator: ", ")
        let more = rest > 0 && !shown.isEmpty ? ", +\(rest)" : ""
        return "\(count(n, "item")) to file\(list)\(more)"
    }

    /// A schedule's last skipped run (section 13, H6). `slot` is the time the run was due, already
    /// formatted by the client, or empty. The reason is the server's sentence.
    static func scheduleSkipLine(slot: String, reason: String?) -> String {
        let head = slot.isEmpty ? "Skipped a run." : "Skipped the \(slot) run."
        let why = (reason ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return why.isEmpty ? head : "\(head) \(why)"
    }
}

// MARK: - Today screen

/// Everything `GET /api/today` returns. Apart from `TodayWords` above because it holds
/// heads-ups, whose model lives with the rest of Heads-up.
/// One meeting with to-dos waiting for review: a card on Today.
struct TodayMeetingTodos: Codable, Hashable, Identifiable {
    let count: Int
    let meetingId: Int
    let started: String
    let title: String?

    var id: Int { meetingId }
}

struct TodayDropZone: Codable, Hashable {
    let count: Int
    /// The newest few names, clipped by the server.
    let names: [String]
}

struct FocusBoard: Codable {
    struct Idea: Codable, Identifiable {
        let id, title, why, draft, source: String
        let prepared: Bool
        let project: Int?
    }
    struct Goal: Codable, Identifiable {
        let id, title, next, kind, check, status: String
        let version, priority, days: Int
    }
    let ideas: [Idea]
    let goals: [Goal]
    let prepare: Bool
    let feedback: Int
}

struct TodayScreen: Codable {
    let focus: FocusBoard?
    let approvals: [TodayApproval]
    let brief: TodayBrief
    /// "Waiting on you": the number behind the icon badge and the Dock badge.
    let count: Int
    let headsups: [Headsup]
    let later: Int
    let mail: [TodayMail]
    let now: String
    let since: [TodaySince]
    let sinceFrom: String
    let tasks: [TodayTask]
    let threads: [TodayThread]
    /// The spine's Ahead (section 15, R1). Present from `/api/spine`; absent from the Later and
    /// Seen answers, which are Today alone, so the store keeps the last list it had.
    let ahead: [SpineAhead]?
    let calendarAsOf: String?
    /// True only until a model has answered this install once: Today then offers the provider test.
    let firstRun: Bool?
    /// Meetings whose to-dos wait on "To-dos found" (section 15, R12). Absent from an older server.
    let meetingTodos: [TodayMeetingTodos]?
    /// Drop zone items with no project yet (K3). Nil when none, and from an older server.
    let dropZone: TodayDropZone?
    /// A meeting recording now, which the line opens (section 15, R4).
    let live: SpineLive?
    /// Reversible actions from the last few minutes that can be taken back (section 15, R10).
    let undo: [UndoOffer]?
}

struct UndoOffer: Codable, Hashable, Identifiable {
    let actionId: Int
    let at: String
    let line: String
    let undoLine: String
    var id: Int { actionId }
}

struct UndoResult: Codable, Hashable {
    let message: String
    let ok: Bool
}

struct SpineLive: Codable, Hashable {
    let elapsedMs: Int
    let meetingId: Int
    let title: String
}

/// One row of the spine's Ahead: a schedule's next run today, or a calendar event as it was last
/// read. An event's title is someone else's text, so it is shown and never sent anywhere.
struct SpineAhead: Codable, Hashable, Identifiable {
    let allDay: Bool
    let at: String
    let detail: String
    let key: String
    let kind: String
    /// A 1:1 with someone the store knows (section 15, R9), and what is open each way.
    let personId: Int?
    let prep: Prep?
    let scheduleId: Int?
    let title: String
    let untrusted: Bool

    struct Prep: Codable, Hashable {
        let theyOwe: Int
        let youOwe: Int
    }

    var id: String { key }
}

extension TodayApproval {
    /// The same question in the shape the approval cards take, so Today answers through the card
    /// a thread uses and there is one place the Approve button lives per client.
    var confirmation: Confirmation {
        Confirmation(args: args, conversationID: conversationId, id: id, result: nil, runID: nil, state: "pending", summary: text, tool: tool, ts: ts)
    }
}

// MARK: - Trust dials

/// `GET /api/modes`: Off, Watch or On per feature (PLAN-open-work section 15, R3). The server says
/// which levels a screen may choose: `.env` is a feature's ceiling and a guard's floor (src/modes.ts).
struct Dial: Codable, Hashable, Identifiable {
    let agreement: DialAgreement?
    let allowed: [String]
    let env: String
    let envName: String
    /// How `.env` spells each level ("log", "push", "true"). Nil from a server older than 2026-11-27.
    let envValues: [String: String]?
    let feature: String
    let guard_: Bool
    let hint: String
    let label: String
    let levels: [String]
    let mode: String

    var id: String { feature }

    enum CodingKeys: String, CodingKey {
        case agreement, allowed, env, envName, envValues, feature, hint, label, levels, mode
        case guard_ = "guard"
    }
}

/// How often you agreed with a feature in Watch: arithmetic on the server, worded by `DialWords`.
struct DialAgreement: Codable, Hashable {
    let agreed: Int
    let days: Int
    let of: Int
}

/// One thing a feature in Watch would have done. `subject` is other people's text: shown only.
struct WouldHave: Codable, Hashable, Identifiable {
    let action: String
    let at: String
    let detail: String
    let feature: String
    let key: String
    let subject: String
    var thumbsDown: Bool

    var id: String { key }
}

/// The dial screen's sentences. Mirrors `web/src/lib/dials.ts`; test/dials-screen.test.mjs runs
/// one list of cases through both and compares every line. Pure string work, so `nonisolated`:
/// passing `levelLabel` to `map` otherwise warned about a main-actor call.
nonisolated enum DialWords {
    static func levelLabel(_ level: String) -> String {
        level == "off" ? "Off" : level == "watch" ? "Watch" : "On"
    }

    private static func days(_ n: Int) -> String { n == 1 ? "today" : "the last \(n) days" }

    static func agreementLine(_ a: DialAgreement) -> String {
        a.of == 0 ? "Nothing to judge from \(days(a.days))." : "You agreed with \(a.agreed) of \(a.of), \(days(a.days))."
    }

    /// The levels `.env` keeps this dial from taking: above a feature's ceiling, below a guard's floor.
    static func lockedLevels(allowed: [String], levels: [String]) -> [String] {
        levels.filter { !allowed.contains($0) }
    }

    private static func list(_ words: [String]) -> String {
        words.count < 2 ? words.joined() : words.dropLast().joined(separator: ", ") + " and " + words[words.count - 1]
    }

    /// What `.env` allows. A locked level names the exact line that would unlock it (2026-11-27):
    /// the ceiling is on purpose (R3), so the screen says where the switch really is.
    static func envLine(allowed: [String], env: String, envName: String, envValues: [String: String]?,
                        guard isGuard: Bool, levels: [String]) -> String {
        let at = levelLabel(env)
        let locked = lockedLevels(allowed: allowed, levels: levels)
        if !locked.isEmpty, let spell = envValues {
            let now = spell[env].map { "\(envName)=\($0)" } ?? envName
            let which = list(locked.map(levelLabel))
            let verb = locked.count == 1 ? "is" : "are"
            let pairs = locked.map { "\(envName)=\(spell[$0] ?? "?") for \(levelLabel($0))" }.joined(separator: " or ")
            let fix = "To allow \(locked.count == 1 ? "it" : "them"), set \(pairs) in .env on the server and restart."
            return isGuard
                ? "\(at) is the least .env allows (\(now)), so \(which) \(verb) locked: a guard cannot be loosened from here. \(fix)"
                : "\(at) is the most .env allows (\(now)), so \(which) \(verb) locked. \(fix)"
        }
        if isGuard {
            return allowed.count == 1
                ? "\(at) in .env (\(envName)). A guard cannot be loosened from here."
                : ".env (\(envName)) keeps it at least \(at). You can tighten it here."
        }
        return allowed.count == 1
            ? "\(at) in .env (\(envName)). To turn it up, change it there and restart."
            : ".env (\(envName)) allows up to \(at)."
    }

    /// The accessibility hint on a locked level's button.
    static func lockedHint(envName: String, envValues: [String: String]?, level: String) -> String {
        if let value = envValues?[level] { return "Locked by .env. Set \(envName)=\(value) on the server and restart." }
        return "Locked by \(envName) in .env."
    }
}

// MARK: - Decision card

/// `GET /api/confirmations/:id`: one queued action and its four facts, worked out in code on the
/// server (src/decision-card.ts, section 15 R2). The facts' sentences come from the server, so the
/// three clients cannot word them differently; `DecisionWords` is the little the client says itself.
struct DecisionCard: Codable, Hashable {
    struct Facts: Codable, Hashable {
        let leaves: [String]?
        let leavesLine: String
        let origin: String
        let readOutside: Bool
        let undo: String
        let undoLine: String
        let where_: String
        let whereLine: String
        let whyLine: String

        enum CodingKeys: String, CodingKey {
            case leaves, leavesLine, origin, readOutside, undo, undoLine, whereLine, whyLine
            case where_ = "where"
        }
    }

    struct AlwaysAllow: Codable, Hashable {
        let approvals: Int
        let target: String
        let tool: String
    }

    struct Position: Codable, Hashable {
        let index: Int
        let of: Int
    }

    /// One row of a batch card (A3): an item of the call, from its own args, with a label when one was found.
    struct BatchRow: Codable, Hashable, Identifiable {
        let key: String
        let label: String?
        var id: String { key }
    }

    struct Batch: Codable, Hashable {
        let rows: [BatchRow]
    }

    let alwaysAllow: AlwaysAllow?
    let args: String
    /// Nil for a call that is not a batch, and from an older server.
    let batch: Batch?
    let conversationId: Int?
    let expiresAt: String?
    let facts: Facts
    let id: Int
    let nextId: Int?
    let pinned: Bool
    let position: Position
    let state: String
    let summary: String
    let tool: String
    let ts: String
}

/// Mirrors `web/src/lib/decision.ts`; test/decision-screen.test.mjs holds the two equal.
enum DecisionWords {
    /// How long Approve must be held, in seconds. The web's HOLD_MS.
    static let holdSeconds = 0.8

    static func positionLine(_ p: DecisionCard.Position) -> String {
        p.of > 1 && p.index > 0 ? "\(p.index) of \(p.of) waiting" : ""
    }

    static func alwaysAllowLine(_ a: DecisionCard.AlwaysAllow) -> String {
        "You have approved this \(a.approvals) times and never said no. Always allow \(a.tool)\(a.target.isEmpty ? "" : " on \(a.target)")?"
    }

    /// A batch card's answer (A3): every row, as kept or taken off. The web's `batchAnswer`.
    static func batchAnswer(_ rows: [DecisionCard.BatchRow], dropped: Set<String>) -> (keep: [String], drop: [String]) {
        (rows.filter { !dropped.contains($0.key) }.map(\.key), rows.filter { dropped.contains($0.key) }.map(\.key))
    }

    /// The line under a batch card's rows. The web's `batchLine`.
    static func batchLine(kept: Int, of: Int) -> String {
        if kept == 0 { return "Nothing is left on the card. Put one back, or reject it." }
        if kept == of { return "All \(of) are on the card. Take off any you want left as they are." }
        if of - kept == 1 { return "\(kept) of \(of) will be changed. The other one stays as it is." }
        return "\(kept) of \(of) will be changed. The other \(of - kept) stay as they are."
    }
}

// MARK: - People

/// `GET /api/people`: everyone the knowledge store names, your team first (section 15, R7).
struct PersonRow: Codable, Hashable, Identifiable {
    let aliases: [String]
    let daysSince: Int?
    let id: Int
    let name: String
    let onTeam: Bool
    let theyOwe: Int
    let youOwe: Int
}

/// A point in a meeting a claim came from. The quote is someone's words: shown, never sent anywhere.
struct PersonMoment: Codable, Hashable {
    let at: String?
    let atMs: Int?
    let audio: Bool
    let meetingId: Int
    let meetingTitle: String
    let quote: String
    let speaker: String?
}

struct PersonOpenItem: Codable, Hashable, Identifiable {
    let claimId: Int
    let direction: String
    let due: String?
    let inferred: Bool
    let late: Bool
    let moment: PersonMoment?
    let text: String

    var id: Int { claimId }
}

/// One row of "Due" (section 15, R12): an open commitment, with whose it is.
struct DueItem: Codable, Hashable, Identifiable {
    let claimId: Int
    let direction: String
    let due: String?
    let late: Bool
    let personId: Int
    let personName: String
    let text: String

    var id: Int { claimId }
}

/// `GET /api/people/due`: late, this week, later, and no date said.
struct DueGroups: Codable, Hashable {
    let late: [DueItem]
    let soon: [DueItem]
    let later: [DueItem]
    let undated: [DueItem]

    static let empty = DueGroups(late: [], soon: [], later: [], undated: [])

    /// In the order the screen shows them, with their headings.
    var sections: [(label: String, items: [DueItem])] {
        [("Late", late), ("This week", soon), ("Later", later), ("No date said", undated)]
    }
}

/// `GET /api/people/unplaced` (section 15, R7): something you said you would do, owed to nobody yet.
struct UnplacedItem: Codable, Hashable, Identifiable {
    let claimId: Int
    let due: String?
    let late: Bool
    let moment: PersonMoment?
    let text: String

    var id: Int { claimId }
}

struct PersonHeardItem: Codable, Hashable, Identifiable {
    let claimId: Int
    let kind: String
    let moment: PersonMoment?
    let reviewed: String?
    let text: String

    var id: Int { claimId }
}

/// `GET /api/people/:id`: one person's page, built in code from reviewed claims.
struct Person: Codable, Hashable {
    struct Last: Codable, Hashable {
        let at: String
        let meetingId: Int
        let title: String
    }

    struct Next: Codable, Hashable {
        let at: String
        let title: String
    }

    let aliases: [String]
    let daysSince: Int?
    /// "For today" (section 15, R9): what to bring to a 1:1, built in code. Optional for an older server.
    let forToday: [ForTodayItem]?
    let heard: [PersonHeardItem]
    let id: Int
    let lastOneToOne: Last?
    let name: String
    let nextOneToOne: Next?
    let onTeam: Bool
    let open: [PersonOpenItem]
}

struct ForTodayItem: Codable, Hashable, Identifiable {
    let claimId: Int
    let kind: String
    let late: Bool
    let moment: PersonMoment?
    let text: String
    var id: String { "\(kind)-\(claimId)" }
}

/// Mirrors `web/src/lib/people.ts`; test/people-screen.test.mjs holds the two equal.
enum PeopleWords {
    private static func first(_ name: String) -> String {
        name.trimmingCharacters(in: .whitespaces).split(separator: " ").first.map(String.init) ?? name
    }

    static func directionLabel(_ direction: String, name: String) -> String {
        direction == "you-owe" ? "You owe" : "\(first(name)) owes"
    }

    static func oneToOneLine(_ daysSince: Int?) -> String {
        guard let d = daysSince else { return "No 1:1 recorded" }
        return d == 0 ? "Last 1:1 today" : d == 1 ? "Last 1:1 yesterday" : "Last 1:1 \(d) days ago"
    }

    static func forTodayLabel(_ kind: String, name: String) -> String {
        kind == "you-owe" ? "You owe" : kind == "waiting" ? "Waiting to hear" : "\(first(name)) owes you"
    }

    static func prepLine(youOwe: Int, theyOwe: Int) -> String {
        youOwe + theyOwe == 0 ? "Prep: nothing open" : "Prep: \(youOwe) you owe · \(theyOwe) they owe"
    }

    static func openCountLine(youOwe: Int, theyOwe: Int) -> String {
        youOwe + theyOwe == 0 ? "Nothing open" : "You owe \(youOwe) · they owe \(theyOwe)"
    }

    /// Whose it is, on a "Due" row (section 15, R12): "You owe Lee" or "Lee owes you".
    static func dueOwnerLine(_ direction: String, name: String) -> String {
        direction == "you-owe" ? "You owe \(first(name))" : "\(first(name)) owes you"
    }

    static let unplacedTitle = "Owed to nobody yet"
    static let unplacedNote = "You said you would do these, and nothing says who for. Choose who each one is owed to and it moves to their page. Nothing is guessed."
    static let unplacedPick = "Who is it owed to?"

    private static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    /// "due 24 Nov" from the claim's date as written; a date it cannot read is shown as said.
    static func dueWhenLine(_ due: String?) -> String {
        guard let due, !due.isEmpty else { return "" }
        let parts = due.prefix(10).split(separator: "-")
        if parts.count == 3, parts[0].count == 4, let mo = Int(parts[1]), let day = Int(parts[2]), (1...12).contains(mo), parts[1].count == 2, parts[2].count == 2 {
            return "due \(day) \(months[mo - 1])"
        }
        return "due \(due)"
    }

    static func atLine(_ atMs: Int?) -> String {
        guard let atMs, atMs >= 0 else { return "" }
        let s = atMs / 1000
        let h = s / 3600
        let m = (s % 3600) / 60
        let sec = String(format: "%02d", s % 60)
        return "\(h > 0 ? "\(h):\(String(format: "%02d", m))" : "\(m)"):\(sec) into the meeting"
    }
}

// MARK: - Meeting moments

/// A mark: a time in a meeting and nothing else (section 15, R4).
struct MeetingMark: Codable, Hashable, Identifiable {
    let atMs: Int
    let created: String
    let id: Int
}

/// The transcript a minute either side of a moment. Someone's words: shown, never sent anywhere.
struct AroundLine: Codable, Hashable {
    let endMs: Int
    let here: Bool
    let speaker: String?
    let startMs: Int
    let text: String
}

/// What you still owe someone in the room, from reviewed claims. Code, not the coach.
struct HistoryLine: Codable, Hashable, Identifiable {
    let claimId: Int
    let late: Bool
    let line: String
    let moment: MomentRef?
    let personId: Int
    let personName: String

    var id: Int { claimId }
}

/// Where in a meeting something was said. The same shape as `PersonMoment`, kept apart so this section
/// compiles alone in test/moments-screen.test.mjs.
struct MomentRef: Codable, Hashable {
    let at: String?
    let atMs: Int?
    let audio: Bool
    let meetingId: Int
    let meetingTitle: String
    let quote: String
    let speaker: String?
}

struct SourceClaim: Codable, Hashable, Identifiable {
    let claimId: Int
    let kind: String
    let moment: MomentRef?
    let reviewed: Bool
    let text: String

    var id: Int { claimId }
}

struct TurnSources: Codable, Hashable {
    let claims: [SourceClaim]
    let notFound: [String]
}

/// Mirrors `web/src/lib/moments.ts`; test/moments-screen.test.mjs holds the two equal.
enum MomentWords {
    static func notFoundLine(_ words: [String]) -> String {
        words.isEmpty ? "" : "Not recorded anywhere: \(words.joined(separator: ", "))."
    }

    static func liveLine(_ elapsedMs: Int) -> String {
        let min = max(0, elapsedMs) / 60_000
        return min < 1 ? "Recording now · just started" : "Recording now · \(min) min"
    }

    /// "14:22 into the meeting", the same as `PeopleWords.atLine`, here so this section stands alone.
    static func atLine(_ atMs: Int?) -> String {
        guard let atMs, atMs >= 0 else { return "" }
        let s = atMs / 1000
        let h = s / 3600
        let m = (s % 3600) / 60
        let sec = String(format: "%02d", s % 60)
        return "\(h > 0 ? "\(h):\(String(format: "%02d", m))" : "\(m)"):\(sec) into the meeting"
    }

    /// "Marked at 14:02", in the transcript's own stamps (minutes do not roll over into hours there).
    static func markLine(_ atMs: Int) -> String {
        let s = max(0, atMs) / 1000
        return "Marked at \(s / 60):\(String(format: "%02d", s % 60))"
    }

    /// Which line of the transcript each mark goes in front of: the one being said at the mark, or the next
    /// one when nobody was speaking. `ends.count` means after the last line (or that no transcript is kept).
    static func placeMarks(_ ends: [Int], _ marks: [Int]) -> [Int] {
        marks.map { atMs in ends.firstIndex { $0 >= atMs } ?? ends.count }
    }
}

// MARK: - Project page

/// `GET /api/projects/:id/page` (section 15, R8): built in code from reviewed claims. Who agreed to a
/// decision is not recorded, so nothing here says anyone agreed.
struct ProjectPage: Codable, Hashable {
    struct Decided: Codable, Hashable, Identifiable {
        let claimId: Int
        let moment: PageMoment?
        let present: [String]
        let saidBy: String?
        let text: String
        var id: Int { claimId }
    }

    struct Open: Codable, Hashable, Identifiable {
        let claimId: Int
        let last: PageMoment?
        let raisedIn: Int
        let text: String
        let topic: String?
        var id: Int { claimId }
    }

    struct Risk: Codable, Hashable, Identifiable {
        let claimId: Int
        let namedBy: [String]
        let text: String
        let times: Int
        var id: Int { claimId }
    }

    struct Waiting: Codable, Hashable, Identifiable {
        let claimId: Int
        let direction: String
        let due: String?
        let late: Bool
        let text: String
        let who: String?
        var id: Int { claimId }
    }

    let decided: [Decided]
    let meetings: Int
    let open: [Open]
    let projectId: Int
    let risks: [Risk]
    let waiting: [Waiting]
}

/// Where a claim was said. The same shape as `MomentRef`, kept apart so this section compiles alone.
struct PageMoment: Codable, Hashable {
    let at: String?
    let atMs: Int?
    let audio: Bool
    let meetingId: Int
    let meetingTitle: String
    let quote: String
    let speaker: String?
}

/// Mirrors `web/src/lib/project-page.ts`; test/project-screen.test.mjs holds the two equal.
enum ProjectWords {
    private static func list(_ names: [String]) -> String {
        names.count <= 1 ? (names.first ?? "") : "\(names.dropLast().joined(separator: ", ")) and \(names.last!)"
    }

    private static func times(_ n: Int) -> String { n == 1 ? "once" : n == 2 ? "twice" : "\(n) times" }

    static func saidLine(_ saidBy: String?, present: [String]) -> String {
        let who = saidBy.map { "Said by \($0)" } ?? "Speaker not recorded"
        return present.isEmpty ? "\(who)." : "\(who), with \(list(present)) there."
    }

    static func raisedLine(_ n: Int) -> String { n == 1 ? "Raised once, not settled." : "Raised in \(n) meetings, not settled." }

    static func riskLine(_ n: Int, namedBy: [String]) -> String { "Named \(times(n))\(namedBy.isEmpty ? "" : ", by \(list(namedBy))")." }

    static func waitingLine(_ direction: String, who: String?) -> String {
        switch direction {
        case "you-owe": return who.map { "You owe \($0)" } ?? "You owe"
        case "they-owe": return "\(who ?? "Someone") owes you"
        default: return "\(who ?? "Someone") owes someone"
        }
    }
}

// MARK: - Memory words

/// Mirrors `web/src/lib/memory.ts` (section 15, R6); test/memory-screen.test.mjs holds the two equal.
enum MemoryWords {
    static func usesLine(_ uses: Int) -> String { uses <= 0 ? "Not used yet" : uses == 1 ? "Used once" : "Used \(uses) times" }
    static func cloudLine(_ cloudSafe: Bool) -> String { cloudSafe ? "May reach the cloud" : "Local only" }
    static func guessLine(_ guess: Bool) -> String { guess ? "Guess: nobody has confirmed this" : "" }
}

// MARK: - Privacy rail

/// Where a thread or a turn ran (section 15, R10), from what the server recorded. Mirrors
/// `web/src/lib/privacy.ts`; test/privacy-rail.test.mjs holds the two equal.
enum PrivacyWords {
    static func threadWhere(localOnly: Int?, projectID: Int?, ranCloud: Int?) -> String {
        localOnly == 1 || projectID != nil ? "Local only" : ranCloud == 1 ? "Cloud used" : "Local so far"
    }

    /// The quiet line when a turn's first-choice model did not answer; "" when it did. Mirrors `turnDetour`.
    static func turnDetour(reason: String?) -> String {
        switch reason {
        case nil: return ""
        case "cooling": return "first choice at its limit"
        case "broken": return "first choice not working"
        case "failed": return "first choice did not answer"
        default: return "stayed where this run moved"
        }
    }

    /// The kind of model a turn asked for, in the words Settings, Models uses.
    static func roleWords(_ tier: String) -> String {
        switch tier {
        case "deep": return "hard questions"
        case "fast": return "quick steps"
        case "standard": return "most work"
        case "vision": return "pictures"
        default: return tier
        }
    }

    /// "12s", "1m 05s", "1h 02m": the running clock on a live turn, and how long a finished one took.
    static func elapsedWords(_ seconds: Double) -> String {
        let s = max(0, Int(seconds.rounded(.down)))
        func pad(_ n: Int) -> String { n < 10 ? "0\(n)" : "\(n)" }
        if s < 60 { return "\(s)s" }
        if s < 3600 { return "\(s / 60)m \(pad(s % 60))s" }
        return "\(s / 3600)h \(pad(s % 3600 / 60))m"
    }

    /// A helper's row: where it ran, or "" when that was not recorded.
    static func servedWhere(cloud: Bool?, via: String?) -> String {
        guard let cloud, let via else { return "" }
        return via == "cloud" ? "ran in the cloud" : cloud ? "ran locally, cloud used" : "ran locally"
    }

    /// The one line under a reply: where it ran, never the role asked for beside it. Cloud use is never dropped.
    static func replyLine(_ f: ReplyFacts) -> String {
        let did = f.answered ? "Answered" : "Ran"
        let cloud = f.usedCloud ? ", cloud used" : ""
        let place: String
        if let served = f.served {
            place = served.via == "cloud" ? "\(did) in the cloud" : "\(did) locally\(cloud)"
        } else {
            place = "Where it ran was not recorded\(cloud)"
        }
        let sources = f.citations > 0 ? count(f.citations, "source") : ""
        return [place, turnDetour(reason: f.served?.firstChoice?.reason), sources].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// What opens under the line. A fact that was not recorded is left out or said to be missing, never guessed.
    static func replyDetails(_ f: ReplyFacts) -> [ReplyDetail] {
        var rows: [ReplyDetail] = []
        func add(_ label: String, _ value: String) { rows.append(ReplyDetail(label: label, value: value)) }
        if f.citations > 0 { add("Sources", "\(count(f.citations, "passage")), shown with the reply") }
        if !f.context.isEmpty { add("Also in front of it", f.context.joined(separator: "; ")) }
        if let tier = f.tier, !tier.isEmpty { add("Asked for", "a model for \(roleWords(tier))") }
        if let served = f.served {
            add("Last model to run", "\(served.model), \(served.via == "cloud" ? "in the cloud" : "on your own hardware")")
            if let first = served.firstChoice {
                let why = first.why.map { $0.isEmpty ? "" : " (\($0))" } ?? ""
                add("First choice", "\(first.provider): \(turnDetour(reason: first.reason))\(why)")
            }
        }
        let unknown = f.helpers.filter { $0 == nil }.count
        if f.usedCloud {
            add("Cloud model", "Used for at least one step")
        } else if f.served == nil {
            add("Cloud model", "Not recorded for this turn")
        } else if unknown > 0 {
            add("Cloud model", "Not used by this turn, and not recorded for \(count(unknown, "helper"))")
        } else {
            add("Cloud model", "Not used")
        }
        if let seconds = f.seconds { add("Time", elapsedWords(seconds)) }
        if let t = f.tokens {
            add("Tokens", "\(t.unreported > 0 ? "at least " : "")\(grouped(t.input)) in, \(grouped(t.output)) out")
        }
        if f.tools > 0 {
            add("Tools", "\(count(f.tools, "call")). This line is about the model: a tool, such as web search, can send something out by itself")
        }
        return rows
    }

    private static func count(_ n: Int, _ one: String) -> String { "\(n) \(one)\(n == 1 ? "" : "s")" }

    /// 12345 as "12,345", the same on every device whatever its region.
    private static func grouped(_ n: Int) -> String {
        var out = ""
        for (i, digit) in String(n).reversed().enumerated() {
            if i > 0, i % 3 == 0 { out.append(",") }
            out.append(digit)
        }
        return String(out.reversed())
    }
}

struct ReplyDetail: Codable, Hashable, Identifiable {
    let label: String
    let value: String
    var id: String { label }
}

/// What the ledger holds about one finished turn, for the line under its reply. The same fields as the web's
/// `ReplyFacts`; the test decodes one set of them on both sides. `Turn.replyFacts` fills it in.
struct ReplyFacts: Codable {
    struct First: Codable {
        let provider: String
        let reason: String
        let why: String?
    }

    struct Served: Codable {
        let cloud: Bool
        let firstChoice: First?
        let model: String
        let via: String
    }

    struct Tokens: Codable {
        let input: Int
        let output: Int
        let unreported: Int
    }

    /// False for a turn that failed or ended with no reply: it ran, but nothing was "answered".
    let answered: Bool
    let citations: Int
    let context: [String]
    /// One per helper it delegated to: whether that helper used the cloud, nil when not recorded.
    let helpers: [Bool?]
    let seconds: Double?
    /// Nil for a turn from before the server recorded what answered.
    let served: Served?
    /// The role asked for, which is not where it ran.
    let tier: String?
    let tokens: Tokens?
    let tools: Int

    var usedCloud: Bool { served?.cloud == true || served?.via == "cloud" || helpers.contains(true) }
}

// MARK: - Reply facts from a turn

extension Turn {
    /// The same reading of a turn as the web's `replyFacts`.
    var replyFacts: ReplyFacts {
        var took: Double?
        if let end = SpineDate.parse(finished), let start = SpineDate.parse(started), end >= start {
            took = end.timeIntervalSince(start)
        }
        return ReplyFacts(
            answered: status != "failed" && !(summary ?? "").isEmpty,
            citations: sources?.claims.count ?? 0,
            context: contextUsed ?? [],
            helpers: children.map { child in child.served.map { $0.cloud || $0.via == "cloud" } },
            seconds: took,
            served: served.map { s in
                ReplyFacts.Served(
                    cloud: s.cloud,
                    firstChoice: s.firstChoice.map { ReplyFacts.First(provider: $0.provider, reason: $0.reason, why: $0.why) },
                    model: s.model,
                    via: s.via
                )
            },
            tier: tier,
            // No tokens at all means nothing was reported, which is not the same as none spent.
            tokens: usage.flatMap { u in
                u.promptTokens + u.completionTokens > 0
                    ? ReplyFacts.Tokens(input: u.promptTokens, output: u.completionTokens, unreported: u.unreported)
                    : nil
            },
            tools: actions.count
        )
    }
}

// MARK: - What can leave (Settings → What can leave)

/// One way something can leave the server's machine, as `GET /api/ways-out` reports it (src/ways-out.ts).
struct WayRow: Codable, Hashable, Identifiable {
    struct Accepted: Codable, Hashable {
        let at: String?
        let kind: String
        let label: String
    }

    /// A cloud model only: the kinds of private material a person accepted it for.
    let accepted: [Accepted]?
    let change: String
    /// "set" or "not set"; nil when it needs none.
    let credential: String?
    let id: String
    let name: String
    let on: Bool
    /// "outside" or "yours".
    let place: String
    let sends: String
    let stops: String
    let to: String
    let why: String?

    var isOutside: Bool { place == "outside" }
}

struct WaysOut: Codable, Hashable {
    struct Group: Codable, Hashable {
        let label: String
        let rows: [WayRow]
    }

    let generated: String
    let groups: [Group]
    let limits: [String]
    /// Rows that are on and go outside.
    let open: Int
}

// MARK: - Model providers (Settings → Models)

/// One model provider as `GET /api/providers` reports it. Never carries a key, only the host.
struct ProviderRow: Codable, Hashable, Identifiable {
    let id: String
    /// "local" or "cloud".
    let `class`: String
    let model: String
    let host: String
    let declaredBy: String
    /// "ready", "cooling" or "broken".
    let state: String
    /// Cooling: when it is tried again. Broken: since when. ISO time.
    let at: String?
    let why: String?
    /// The shared model slot this provider's runs queue for; absent from older servers and for a provider with none.
    let lease: ProviderLease?
    /// The last test a person ran since the server started, or the one going now; absent from an older server.
    let test: ProviderTestResult?

    var isLocal: Bool { `class` == "local" }

    /// The same sentences as the web panel's `stateLine`.
    var stateLine: String {
        // Not "Answering": this state only means nothing has refused it, and an address nobody listens at read as working.
        if state == "ready" { return "In use" }
        let when = SpineDate.timeOfDay(at)
        if state == "cooling" { return "At its limit, tried again at \(when)" }
        return "Not working since \(when): it will not be tried again until you say it is fixed"
    }
}

struct ProviderLease: Codable, Hashable {
    let held: Bool
    let pool: String
    let slots: Int
}

/// One step of a provider test. The server writes `label`, `says` and `remedy` (src/provider-test.ts).
struct ProviderTestStep: Codable, Hashable, Identifiable {
    /// "host", "model" or "answer".
    let key: String
    let label: String
    let says: String
    /// "ok", "failed", "running", "waiting", "todo" or "unknown".
    let state: String
    let remedy: String?

    var id: String { key }
}

struct ProviderTestResult: Codable, Hashable {
    let at: String
    let provider: String
    /// "running", "waiting", "passed", "failed" or "cancelled".
    let state: String
    let steps: [ProviderTestStep]
    /// What the model said, clipped. Shown as plain text.
    let reply: String?
    let note: String?

    var isLive: Bool { state == "running" || state == "waiting" }
}

/// `GET /api/providers/:id/test`, and what starting or cancelling one answers with. Null when none has run.
struct ProviderTestAnswer: Codable, Hashable {
    let test: ProviderTestResult?
}

/// The words round a provider test that the server does not write. Mirrors `web/src/lib/provider-test.ts`;
/// test/ios-models.test.mjs holds the two equal.
enum ProviderTestWords {
    /// Never "local" for a cloud provider: that button spends tokens on somebody else's machine.
    static func label(isLocal: Bool) -> String { isLocal ? "Test local answer" : "Test cloud answer" }

    static func note(isLocal: Bool) -> String {
        isLocal
            ? "Asks this model one made-up question. Nothing of yours is sent, and no other model is tried."
            : "Asks this model one made-up question, which spends a few tokens. Nothing of yours is sent, and no other model is tried."
    }

    static func step(_ state: String) -> String {
        switch state {
        case "ok": return "Passed"
        case "failed": return "Failed"
        case "running": return "Checking"
        case "waiting": return "Waiting"
        case "unknown": return "Could not tell"
        default: return "Not checked"
        }
    }
}

/// One kind of private material a cloud provider may see, and since when (`at` is nil while off).
struct AcceptanceKind: Codable, Hashable, Identifiable {
    let kind: String
    let label: String
    let on: Bool
    let at: String?

    var id: String { kind }
}

/// `GET /api/providers/:id/acceptance`, and what the POST answers with: six kinds, in a fixed order.
struct ProviderAcceptance: Codable, Hashable {
    let provider: String
    let kinds: [AcceptanceKind]
}

/// One role's list, first choice first, for ordinary and for private content.
struct ProviderOrder: Codable, Hashable {
    let normal: [String]
    let `private`: [String]
}

/// `GET /api/providers`, and what `POST /api/providers/:id/clear` answers with.
struct ProvidersView: Codable, Hashable {
    let order: [String: ProviderOrder]
    let providers: [ProviderRow]

    /// The roles in the order the screen lists them, with the web panel's labels.
    static let roles: [(key: String, label: String)] = [
        ("fast", "Quick steps"), ("standard", "Most work"), ("deep", "Hard questions"), ("vision", "Pictures"),
    ]

    /// A provider's name in the order table: its model, and where it runs.
    func name(_ id: String) -> String {
        guard let p = providers.first(where: { $0.id == id }) else { return id }
        return "\(p.model) (\(p.isLocal ? "your machine" : p.host))"
    }

    func list(_ ids: [String], none: String) -> String {
        ids.isEmpty ? none : ids.map(name).joined(separator: " → ")
    }
}

// MARK: - Review cards

/// The weekly review as five cards (section 15, R10). Mirrors `web/src/lib/review-cards.ts`;
/// test/review-cards.test.mjs holds the two equal. Counts are arithmetic on what the review returned.
enum ReviewWords {
    static let cards: [(key: String, title: String)] = [
        ("sent", "What I sent you"), ("quiet", "What to quiet"), ("learned", "What I learned"),
        ("changes", "What I would change"), ("missed", "What I missed"),
    ]

    private static func n(_ count: Int, _ one: String, _ many: String) -> String { "\(count) \(count == 1 ? one : many)" }

    static func line(_ key: String, unrated: Int, quiet: Int, learned: Int, changes: Int) -> String {
        switch key {
        case "sent": return unrated == 0 ? "All rated" : "\(n(unrated, "message", "messages")) to rate"
        case "quiet": return quiet == 0 ? "Nothing to quiet" : "\(n(quiet, "kind", "kinds")) you mostly skip"
        case "learned": return learned == 0 ? "Nothing waiting" : "\(n(learned, "note", "notes")) to keep or drop"
        case "changes": return changes == 0 ? "No changes proposed" : "\(n(changes, "change", "changes")) proposed"
        default: return "Anything you wish you had been told?"
        }
    }

    static func firstOpen(unrated: Int, quiet: Int, learned: Int, changes: Int) -> String {
        unrated > 0 ? "sent" : quiet > 0 ? "quiet" : learned > 0 ? "learned" : changes > 0 ? "changes" : "sent"
    }
}

// MARK: - Refused calls and run notes

/// A call refused whoever approves (`GET /api/refusals`, D2). No arguments: they can carry the refused text.
struct RefusedCall: Codable, Identifiable, Hashable {
    let id: Int
    let reason: String
    let runID: Int?
    let tool: String
    let ts: String

    enum CodingKeys: String, CodingKey {
        case id, reason, tool, ts
        case runID = "runId"
    }
}

/// Tells a refusal from an ordinary denial by the exact text the broker starts its audit row with
/// (REFUSED_PREFIX in src/broker.ts; test/ios-models.test.mjs pins the two).
nonisolated enum RefusalWords {
    static let prefix = "DENIED (refused, whoever approves):"

    static func isRefused(_ output: String?) -> Bool { output?.hasPrefix(prefix) ?? false }
}

/// The numbers a run note carries. Every kind fills in its own few, and each is read on its own, so one
/// that is missing or changes type never costs the run page or the live turn.
nonisolated struct RunNoteDetail: Codable, Hashable {
    let after: Double?
    let area: String?
    let before: Double?
    let elapsedMs: Double?
    let reason: String?
    let steps: Double?
    let stubs: Double?
    let text: String?
    let tokens: Double?
    let waitedMs: Double?

    enum CodingKeys: String, CodingKey { case after, area, before, elapsedMs, reason, steps, stubs, text, tokens, waitedMs }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        after = try? c.decode(Double.self, forKey: .after)
        area = try? c.decode(String.self, forKey: .area)
        before = try? c.decode(Double.self, forKey: .before)
        elapsedMs = try? c.decode(Double.self, forKey: .elapsedMs)
        reason = try? c.decode(String.self, forKey: .reason)
        steps = try? c.decode(Double.self, forKey: .steps)
        stubs = try? c.decode(Double.self, forKey: .stubs)
        text = try? c.decode(String.self, forKey: .text)
        tokens = try? c.decode(Double.self, forKey: .tokens)
        waitedMs = try? c.decode(Double.self, forKey: .waitedMs)
    }
}

/// What happened to a run along the way that is not a tool call (`GET /api/runs/:id` `notes`, LP3 and LP5).
nonisolated struct RunNote: Codable, Hashable {
    let detail: RunNoteDetail
    let kind: String
    let ts: String

    init(detail: RunNoteDetail, kind: String, ts: String) {
        self.detail = detail
        self.kind = kind
        self.ts = ts
    }

    /// The same note from a live event, whose own fields are the detail (the web's useRunStream does
    /// the same). Nil for any other event. Read from the raw line rather than through `RunEvent`, so
    /// these numbers cannot make an unrelated event fail to decode.
    init?(eventType: String, ts: String?, data: Data) {
        guard RunNoteWords.kinds.contains(eventType),
              let detail = try? JSONDecoder().decode(RunNoteDetail.self, from: data)
        else { return nil }
        self.init(detail: detail, kind: eventType, ts: ts ?? "")
    }
}

/// One sentence per run note. Mirrors `web/src/lib/runNotes.ts`; test/ios-models.test.mjs holds the two equal.
nonisolated enum RunNoteWords {
    static let kinds: Set<String> = ["budget", "compacted", "paused_for_person", "problem"]

    /// What a reported problem is about, as words after "a problem with". "other" has none.
    private static let problemAbout: [String: String] = [
        "credential": "a sign-in or key",
        "instructions": "its instructions",
        "missing": "something missing",
        "tool": "a tool",
    ]

    private static func seconds(_ ms: Double?) -> String {
        let s = max(1, Int(((ms ?? 0) / 1000).rounded()))
        if s < 60 { return "\(s) second\(s == 1 ? "" : "s")" }
        let m = Int((Double(s) / 60).rounded())
        return "\(m) minute\(m == 1 ? "" : "s")"
    }

    /// 31200 -> "31,000": a rough size is what is meant. Under a thousand it is shown as it is.
    private static func thousands(_ n: Double?) -> String {
        let v = (n ?? 0).rounded()
        if v < 1000 { return String(Int(v)) }
        let k = Int((v / 1000).rounded())
        return "\(k.formatted(.number.locale(Locale(identifier: "en_US")))),000"
    }

    /// Nil for a kind this build does not know (a newer server), which is then left out.
    static func describe(_ note: RunNote) -> String? {
        let d = note.detail
        switch note.kind {
        case "paused_for_person":
            return "Paused \(seconds(d.waitedMs)) so your chat could go first, then carried on."
        case "compacted":
            let n = Int(d.stubs ?? 0)
            return "Set aside \(n) earlier result\(n == 1 ? "" : "s") to make room "
                + "(about \(thousands(d.before)) to \(thousands(d.after)) tokens). They can still be read back."
        case "budget":
            return budget(d)
        case "problem":
            let about = problemAbout[d.area ?? ""].map { " with \($0)" } ?? ""
            let text = (d.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            return "Reported a problem\(about): \(text.isEmpty ? "no details given" : text)"
        default:
            return nil
        }
    }

    private static func budget(_ d: RunNoteDetail) -> String {
        switch d.reason {
        case "tokens":
            return "Stopped at its token budget, about \(thousands(d.tokens)) tokens, and answered with what it had."
        case "time":
            return "Stopped at its time budget, after \(seconds(d.elapsedMs)), and answered with what it had."
        default:
            let limit = d.steps.map { $0 == 0 ? "" : " of \(Int($0))" } ?? ""
            return "Stopped at its step limit\(limit), and answered with what it had."
        }
    }
}

// MARK: - Instagram queue

/// One post in the queue (`GET /api/instagram/queue`, src/instagram/queue.ts `rowForClient`). Every
/// field an approval rests on is required: a reply this build cannot read in full shows an error,
/// not a post.
struct InstagramPost: Codable, Identifiable, Hashable {
    let account: String
    let approved: Bool
    let approvedAt: String?
    let approvedBy: String?
    /// Approved once, but the content changed since, so the approval no longer counts.
    let approvedChanged: Bool
    /// Why it cannot be approved as it stands; empty when nothing is in the way.
    let blockers: [String]
    /// Exactly what will be posted. Empty for a Story, which takes no caption through the API.
    let caption: String
    /// The post as the CLI and the approval card print it.
    let card: String
    let condition: String?
    /// A Reel's chosen cover (2026-12-22): the kit file it came from, its fingerprint and its public
    /// address. Nil on any other post, on a Reel that shows its first frame, and from an older server.
    let coverFile: String?
    let coverSha256: String?
    let coverUrl: String?
    /// When it is due, written out in the row's own zone.
    let dueLabel: String
    /// Changed or made by hand on a queue screen, so a seed leaves it alone.
    let edited: Bool
    /// The content digest an approval must name.
    let hash: String
    let held: String?
    let id: String
    /// The kit file the image came from, or nil when it was set by address.
    let imageFile: String?
    let imageSha256: String?
    /// The public address Meta fetches the image from.
    let imageUrl: String?
    let kind: String
    let lastError: String?
    /// "image" or "video", read off the file's bytes. Optional so a build still reads an older server's rows, all images.
    let mediaType: String?
    let note: String?
    let permalink: String?
    let publishAt: String
    /// "YYYY-MM-DD HH:mm" in the row's zone: what the editor's time field holds.
    let publishLocal: String
    let requireLive: Bool
    let status: String
    let surface: String
    /// A private label, never posted. Read off the image's file name when nobody has set one.
    let title: String
    let titleSet: Bool
    let tz: String
    let untilLabel: String

    /// The web shows its buttons on the same terms.
    var canApprove: Bool { status == "pending" && !approved && blockers.isEmpty && !hash.isEmpty && !card.isEmpty }
    var canTakeBack: Bool { status == "pending" && approved }
    var canEdit: Bool { status == "pending" }
    var canDelete: Bool { status == "pending" || status == "skipped" || status == "failed" }
    /// Finished one way or the other. Kept out of the way unless asked for.
    var isClosed: Bool { status == "published" || status == "skipped" }
    var isStory: Bool { surface == "story" }
    /// A video (2026-12-22): a Story's, or on the feed a Reel.
    var isVideo: Bool { mediaType == "video" }
    var isReel: Bool { !isStory && isVideo }
    /// The picture, when its address is one the screen will load: https only, as on the web. Asked
    /// for by fingerprint, as the web's card does: a kit image is replaced in place at the same
    /// address and the old copy stays cached, so the screen showed a picture the queue no longer
    /// held. The query is for the screen only; what is posted is still `imageUrl` exactly.
    var imageLink: URL? {
        guard let address = imageUrl else { return nil }
        guard let sha = imageSha256, !sha.isEmpty else { return InstagramWords.pictureLink(address) }
        return InstagramWords.pictureLink("\(address)\(address.contains("?") ? "&" : "?")v=\(sha.prefix(12))")
    }
    /// The chosen cover, asked for by fingerprint for the same reason.
    var coverLink: URL? {
        guard let address = coverUrl else { return nil }
        guard let sha = coverSha256, !sha.isEmpty else { return InstagramWords.pictureLink(address) }
        return InstagramWords.pictureLink("\(address)\(address.contains("?") ? "&" : "?")v=\(sha.prefix(12))")
    }
}

struct InstagramQueue: Codable, Hashable {
    /// The server has somewhere to host a picture, so the editor can take a file as well as an address.
    let canUpload: Bool?
    /// One sentence from the server about the cleanup of hosted files (src/instagram/media.ts): what a
    /// dry run would remove, or what the last pass removed. Nil while the cleanup is off, and from an older server.
    let cleanup: String?
    let enabled: Bool
    let live: Bool
    let rows: [InstagramPost]
}

/// What `POST /api/instagram/upload` answers: where the picture now is, for the editor's address field.
struct InstagramUpload: Codable, Hashable {
    let sha256: String
    let url: String
}

/// What the editor holds, and what it sends (src/instagram/edit.ts). Only what changed goes up for an
/// edit, and the server decides the rest: the account, the zone and the window.
struct InstagramDraft: Hashable {
    var caption = ""
    /// A Reel's cover: a public https link to a JPEG, or empty for the video's first frame.
    var coverUrl = ""
    var imageUrl = ""
    /// "YYYY-MM-DDTHH:mm", wall-clock time in the queue's zone.
    var publishLocal = ""
    var requireLive = false
    var story = false
    var title = ""

    init() {}

    init(_ post: InstagramPost) {
        caption = post.caption
        coverUrl = post.coverUrl ?? ""
        imageUrl = post.imageUrl ?? ""
        publishLocal = post.publishLocal.replacingOccurrences(of: " ", with: "T")
        requireLive = post.requireLive
        story = post.isStory
        title = post.titleSet ? post.title : ""
    }

    private var image: String { imageUrl.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var cover: String { coverUrl.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Whether the file looks like a video, as the web's editor guesses it: by the address, or because
    /// it is still the video `post` had. The server reads the bytes and has the last word.
    func isVideo(was post: InstagramPost?) -> Bool {
        InstagramWords.looksLikeVideo(image) || (post?.isVideo == true && image == post?.imageUrl)
    }

    /// A video on the feed: the only post that takes a cover.
    func isReel(was post: InstagramPost?) -> Bool { !story && isVideo(was: post) }

    /// The web's Save is live on the same terms: a time and a picture address.
    var canSave: Bool { !publishLocal.isEmpty && !image.isEmpty }

    /// A new post. A Story takes no caption, so none is sent whatever was typed before the switch.
    var created: [String: Any] {
        var out: [String: Any] = [
            "caption": story ? "" : caption, "imageUrl": image, "publishLocal": publishLocal,
            "requireLive": requireLive, "surface": story ? "story" : "feed", "title": title,
        ]
        if isReel(was: nil) && !cover.isEmpty { out["coverUrl"] = cover }
        return out
    }

    /// What differs from `post`. Empty means there is nothing to save.
    func changes(from post: InstagramPost) -> [String: Any] {
        let was = InstagramDraft(post)
        var out: [String: Any] = [:]
        if title != was.title { out["title"] = title }
        if publishLocal != was.publishLocal { out["publishLocal"] = publishLocal }
        if !story && caption != was.caption { out["caption"] = caption }
        if image != was.image { out["imageUrl"] = image }
        // Only a Reel has a cover. When the post stops being one, the server drops the cover with the video.
        if isReel(was: post) && cover != was.cover { out["coverUrl"] = cover }
        if requireLive != was.requireLive { out["requireLive"] = requireLive }
        return out
    }
}

/// The web's words (`InstagramView.tsx`; test/ios-models.test.mjs checks they are still there).
nonisolated enum InstagramWords {
    static let off = "Instagram is off in policy.json, so nothing is published. You can still read and approve the queue."
    static let live = "Live: approved posts are published at their slot."
    static let dryRun = "Dry run: nothing is published until policy.json sets instagram.publish to true."
    static let approved = "approved"
    static let changed = "approval no longer matches: the post changed"
    static let notApproved = "not approved"
    static let preparing = "being prepared"
    static let failed = "failed"
    static let waiting = "waiting"
    static let posted = "posted"
    static let posting = "posting"
    static let skipped = "skipped"
    static let feed = "Feed post"
    static let story = "Story"
    static let waitsForStream = "waits for the stream"
    static let empty = "Nothing is waiting. Add a post here, or seed the queue with npm run instagram -- seed."
    static let noCaption = "(no caption)"
    static let noPicture = "No picture yet"
    static let storyAlone = "No caption: a Story is the picture alone."
    static let storyHint = "A Story is the image alone. Instagram's API takes no caption, link or sticker for one."
    static let titleLabel = "Title (for this page only, never posted)"
    static let imageLabel = "Image or video address (a public https link to a JPEG, or an MP4 or MOV)"
    static let storyVideoHint = "A Story's video must be an MP4 or MOV of 3 to 60 seconds, at most 100 MB."
    static let reelVideoHint = "A video on the feed goes out as a Reel: 3 seconds to 15 minutes, at most 300 MB, saved with “fast start” so its header is at the front."
    static let video = "Video"
    static let reel = "Reel"
    static let coverLabel = "Cover (optional: a public https link to a JPEG)"
    static let coverHint = "Without a cover, Instagram shows the video’s first frame. A 9:16 picture fits best; any other shape is cut to its middle. Leave this empty for the first frame."
    static let coverChosen = "Cover chosen"
    static let uploadHint = "It is uploaded to your image host and its address is filled in above. The file is public as soon as it uploads."
    static let holdForStream = "Hold it until the stream is live"
    static let approvedHint = "This post is approved. Changing anything but the title takes the approval away until you approve it again."
    static let deleteNote = "This deletes the queue entry only. Nothing on Instagram is touched."
    static let captionMax = 2200
    static let titleMax = 80

    static func mode(enabled: Bool, live isLive: Bool) -> String { !enabled ? off : isLive ? live : dryRun }

    static func status(_ status: String) -> String {
        switch status {
        case "container": return preparing
        case "failed": return failed
        case "pending": return waiting
        case "published": return posted
        case "publishing": return posting
        case "skipped": return skipped
        default: return status
        }
    }

    static func approval(approved isApproved: Bool, approvedChanged: Bool) -> String {
        isApproved ? approved : approvedChanged ? changed : notApproved
    }

    /// The approval is said only of a waiting post, as on the web: nothing else can be approved.
    static func statusLine(_ status: String, approved isApproved: Bool, approvedChanged: Bool) -> String {
        status == "pending" ? "\(self.status(status)) · \(approval(approved: isApproved, approvedChanged: approvedChanged))" : self.status(status)
    }

    /// An address that names an MP4 or MOV: what an upload or the kit gives a Story's video. For the editor's preview only.
    static func looksLikeVideo(_ text: String) -> Bool {
        text.trimmingCharacters(in: .whitespacesAndNewlines).range(of: #"\.(mp4|mov)($|[?#])"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// An address a screen may load a picture from: https, as the server requires of one.
    static func pictureLink(_ text: String) -> URL? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.lowercased().hasPrefix("https://") else { return nil }
        return URL(string: t)
    }
}


// MARK: - Social queues (Bluesky, Threads)

/// The two channels beside Instagram on the Social Media screen (docs/SOCIAL.md).
nonisolated enum SocialPlatform: String, Codable, CaseIterable, Hashable {
    case bluesky, threads

    var label: String { self == .bluesky ? SocialWords.bluesky : SocialWords.threads }
    /// The platform's limit on a post's text (src/social/rules.ts `TEXT_MAX`).
    var textMax: Int { self == .bluesky ? SocialWords.blueskyMax : SocialWords.threadsMax }

    /// The largest picture it takes (src/social/rules.ts `IMAGE_MAX_BYTES`): a bigger one is redrawn before it is sent.
    var imageMax: Int { self == .bluesky ? SocialWords.blueskyImageMax : SocialWords.threadsImageMax }
    var fileHint: String { self == .bluesky ? SocialWords.blueskyFileHint : SocialWords.threadsFileHint }

    /// A text's length counted the platform's way (src/social/text.ts): Bluesky in graphemes, Threads
    /// with an emoji as its UTF-8 bytes. Close enough to warn before saving; the server counts again
    /// and is the one that refuses.
    func length(_ text: String) -> Int {
        if self == .bluesky { return text.count }
        return text.unicodeScalars.reduce(0) { $0 + (Self.isPictograph($1) ? String($1).utf8.count : 1) }
    }

    /// Swift has no Extended_Pictographic property. This is Emoji without the characters that are
    /// emoji only by presentation: digits, # and *, flag letters and skin tones.
    private static func isPictograph(_ c: Unicode.Scalar) -> Bool {
        c.properties.isEmoji && c.value > 0x39 && !c.properties.isEmojiModifier && !(0x1F1E6...0x1F1FF).contains(c.value)
    }
}

/// One post in a Bluesky or Threads queue (`GET /api/social/<platform>/queue`, src/social/queue.ts
/// `rowForClient`). As with Instagram, every field an approval rests on is required.
struct SocialPost: Codable, Identifiable, Hashable {
    let account: String
    let altText: String
    let approved: Bool
    let blockers: [String]
    let dueLabel: String
    /// The post was changed on a queue screen, so a seed from the kit leaves it alone.
    let edited: Bool
    let expiresLabel: String
    /// The content digest an approval must name.
    let hash: String
    let holdReason: String?
    let id: String
    let imageSha256: String?
    let imageUrl: String?
    let lastError: String?
    /// Where the post's links go (Bluesky tags each with ?src=bluesky).
    let links: [String]
    /// What the file at `imageUrl` is: "image" or "video". Missing from a server older than video posts.
    let mediaType: String?
    let note: String?
    let permalink: String?
    let platform: SocialPlatform
    let postId: String
    let publishAt: String
    /// What the stream must be playing for this post to go out: "live", "replay", or nil for any time.
    let requireLive: String?
    /// Approved once, but the content changed since, so the approval no longer counts.
    let staleApproval: Bool
    let status: String
    /// Exactly what will be posted.
    let text: String

    /// The web shows its buttons on the same terms.
    var canApprove: Bool { status == "pending" && !approved && blockers.isEmpty && !hash.isEmpty }
    /// Also while it is being prepared: a video waits there ten minutes, and taking it back returns it to waiting.
    var canTakeBack: Bool { (status == "pending" || status == "container") && approved }
    var canEdit: Bool { status == "pending" }
    var canDelete: Bool { status == "pending" || status == "container" }
    var isClosed: Bool { status == "published" || status == "skipped" }
    var isVideo: Bool { mediaType == "video" }
    /// The picture or video, asked for by fingerprint as an Instagram post's is.
    var imageLink: URL? {
        guard let address = imageUrl else { return nil }
        guard let sha = imageSha256, !sha.isEmpty else { return InstagramWords.pictureLink(address) }
        return InstagramWords.pictureLink("\(address)\(address.contains("?") ? "&" : "?")v=\(sha.prefix(12))")
    }
}

struct SocialQueue: Codable, Hashable {
    let account: String
    /// The server can host a file, so the editor offers a picker. Missing from a server that cannot change a post's
    /// file at all (before 2026-12-25), which would drop a new address without a word: the editor then shows no field.
    let canUpload: Bool?
    /// The stored credentials in one line, never the secret.
    let credential: String
    let enabled: Bool
    let live: Bool
    let rows: [SocialPost]
}

/// The web's words (`SocialChannelView.tsx`; test/ios-models.test.mjs checks they are still there, and
/// that the limits are the ones in src/social/rules.ts).
nonisolated enum SocialWords {
    static let bluesky = "Bluesky"
    static let threads = "Threads"
    static let blueskyMax = 300
    static let threadsMax = 500
    static let altMax = 1000
    static let blueskyImageMax = 1_000_000
    static let threadsImageMax = 8_388_608
    static let preparing = "being prepared"
    static let failed = "failed"
    static let waiting = "waiting for its slot"
    static let posted = "posted"
    static let posting = "posting, outcome being checked"
    static let skipped = "skipped"
    static let editedHere = "edited here"
    static let video = "Video"
    static let waitsForLive = "waits for the live show, not a replay"
    static let waitsForReplay = "waits for the replay to start"
    static let noText = "(no text)"
    static let offTail = "is off in policy.json, so nothing is posted. You can still read and approve the queue."
    static let liveHead = "Live: approved posts go out at their slot as @"
    static let dryHead = "Dry run: nothing is posted until policy.json sets "
    static let emptyHead = "Nothing is waiting. Seed the queue from the marketing kit with npm run "
    static let textLabel = "Text, exactly as it will be posted"
    static let altLabel = "Alt text, read aloud to people who cannot see the picture or video"
    static let fileLabel = "Picture or video address (a public https link)"
    static let blueskyFileHint = "Bluesky takes a JPEG of at most 1 MB, or an MP4 of at most 10 minutes and 286 MB."
    static let threadsFileHint = "Threads takes a JPEG of at most 8 MB, or an MP4 or MOV of at most 5 minutes and 300 MB, saved with “fast start” so its header is at the front."
    static let uploadHint = "It is uploaded to your image host and its address is filled in above. The file is public as soon as it uploads."
    static let newFileHint = "The file is new, so check that this still describes it."
    static let approvedHint = "Saving takes the approval back, so you approve the post as it now stands. "
    static let seedHint = "After this, seeding from the marketing kit leaves this post as you wrote it."
    static let skipNote = "It is marked skipped, so seeding from the kit will not bring it back. Nothing on "

    static func status(_ status: String) -> String {
        switch status {
        case "container": return preparing
        case "failed": return failed
        case "pending": return waiting
        case "published": return posted
        case "publishing": return posting
        case "skipped": return skipped
        default: return status
        }
    }

    static func approval(approved: Bool, stale: Bool) -> String {
        approved ? InstagramWords.approved : stale ? InstagramWords.changed : InstagramWords.notApproved
    }

    static func statusLine(_ post: SocialPost) -> String {
        post.status == "pending" ? "\(status(post.status)) · \(approval(approved: post.approved, stale: post.staleApproval))" : status(post.status)
    }

    /// Off, dry run or live, then how the server is signed in.
    static func mode(_ platform: SocialPlatform, queue: SocialQueue) -> String {
        let state = !queue.enabled ? "\(platform.label) \(offTail)"
            : queue.live ? "\(liveHead)\(queue.account)."
            : "\(dryHead)\(platform.rawValue).publish to true."
        return "\(state) Sign-in: \(queue.credential.isEmpty ? "unknown" : queue.credential)."
    }

    static func empty(_ platform: SocialPlatform) -> String { "\(emptyHead)\(platform.rawValue) -- seed." }

    static func deleteMessage(_ platform: SocialPlatform, post: SocialPost) -> String {
        "Take \(post.postId) (\(post.dueLabel)) off the \(platform.label) queue? \(skipNote)\(platform.label) is touched."
    }
}

// MARK: - Social calendar (every channel, by day)

/// One post on the Social Media calendar (`GET /api/social/calendar`, src/social/planned.ts). The words for how it
/// stands are the server's, so the web, the apps and the Google calendar never disagree about a post.
struct PlannedPost: Codable, Hashable, Identifiable {
    /// "instagram", "bluesky" or "threads".
    let channel: String
    /// "2027-01-04", in the post's own zone, as `time` is.
    let day: String
    let dueLabel: String
    /// The row's id in its own queue: two queues can use the same one, so `id` below adds the channel.
    let postID: String
    /// "Instagram Story", "Bluesky".
    let label: String
    /// What else it waits for at its slot.
    let onlyIf: String?
    let permalink: String?
    let standing: String
    let state: String
    /// The start of what will be posted. The whole of it is on the post's page.
    let text: String
    /// "9:00 AM"
    let time: String
    let title: String
    let word: String

    var id: String { "\(channel):\(postID)" }
    var isSkipped: Bool { state == "skipped" }
    /// The channel's own name, without "Story" or "Reel": what fits in a square.
    var channelName: String { SocialPlatform(rawValue: channel)?.label ?? "Instagram" }

    enum CodingKeys: String, CodingKey {
        case channel, day, dueLabel, label, onlyIf, permalink, standing, state, text, time, title, word
        case postID = "id"
    }
}

struct Planned: Codable, Hashable {
    let from: String
    let posts: [PlannedPost]
    let to: String
    /// Posts left out because their time zone could not be read.
    let unplaced: Int
}

/// A month of the calendar, counted in text as the web does it (web/src/lib/socialCalendar.ts): the server has already
/// put each post on its day, and reading that day back through this device's zone would move it.
nonisolated struct SocialMonth: Hashable {
    /// "2027-01"
    let key: String

    private static let calendar: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        c.locale = Locale(identifier: "en_US")
        return c
    }()

    init(key: String) { self.key = key }
    /// The month a day is in.
    init(day: String) { key = String(day.prefix(7)) }

    /// The day on this device's clock, which is what "today" means to the person holding it.
    static func today(_ now: Date = Date(), in zone: TimeZone = .current) -> String {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = zone
        return text(c.dateComponents([.year, .month, .day], from: now))
    }

    private static func text(_ p: DateComponents) -> String {
        String(format: "%04d-%02d-%02d", p.year ?? 0, p.month ?? 0, p.day ?? 0)
    }

    private static func date(_ day: String) -> Date {
        let p = day.split(separator: "-").compactMap { Int($0) }
        guard p.count == 3 else { return Date(timeIntervalSince1970: 0) }
        return calendar.date(from: DateComponents(year: p[0], month: p[1], day: p[2])) ?? Date(timeIntervalSince1970: 0)
    }

    private static func text(_ date: Date) -> String { text(calendar.dateComponents([.year, .month, .day], from: date)) }

    private var first: Date { Self.date("\(key)-01") }

    func shifted(by months: Int) -> SocialMonth {
        SocialMonth(day: Self.text(Self.calendar.date(byAdding: .month, value: months, to: first) ?? first))
    }

    func contains(_ day: String) -> Bool { day.hasPrefix(key) }

    /// Whole weeks, Sunday first, that cover the month: four to six of them.
    var days: [String] {
        let lead = Self.calendar.component(.weekday, from: first) - 1
        let length = Self.calendar.range(of: .day, in: .month, for: first)?.count ?? 31
        let squares = (lead + length + 6) / 7 * 7
        return (0..<squares).map { Self.text(Self.calendar.date(byAdding: .day, value: $0 - lead, to: first) ?? first) }
    }

    private static func format(_ date: Date, _ pattern: String) -> String {
        let f = DateFormatter()
        f.calendar = calendar
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = calendar.timeZone
        f.dateFormat = pattern
        return f.string(from: date)
    }

    /// "January 2027"
    var label: String { Self.format(first, "MMMM yyyy") }
    /// "Monday, January 4"
    static func dayLabel(_ day: String) -> String { format(date(day), "EEEE, MMMM d") }

    /// "9:00 AM" is "9a" and "12:30 PM" is "12:30p".
    static func shortTime(_ time: String) -> String {
        time.replacingOccurrences(of: ":00", with: "")
            .replacingOccurrences(of: #"\s*AM$"#, with: "a", options: .regularExpression)
            .replacingOccurrences(of: #"\s*PM$"#, with: "p", options: .regularExpression)
    }

    /// The day whose posts are listed: the one picked, else today when it is in the month, else the first with a post.
    func shownDay(picked: String?, today: String, posts: [PlannedPost]) -> String? {
        picked ?? (contains(today) ? today : posts.first { contains($0.day) }?.day)
    }

    /// The month in a sentence, what needs a person first.
    func summary(_ posts: [PlannedPost]) -> String {
        let mine = posts.filter { contains($0.day) }
        guard !mine.isEmpty else { return "No posts this month" }
        let words = [("needs-approval", "to approve"), ("scheduled", "scheduled"), ("dry-run", "dry run"), ("off", "switched off"), ("failed", "failed"), ("posted", "posted")]
        let said = words.compactMap { state, word -> String? in
            let n = mine.filter { $0.state == state }.count
            return n > 0 ? "\(n) \(word)" : nil
        }
        return "\(mine.count) \(mine.count == 1 ? "post" : "posts"): \(said.joined(separator: ", "))"
    }
}

// MARK: - Meeting whispers (PLAN-open-work section 18)

/// A line the meeting sidecar offered without being asked: a connection to something in your records, or a
/// move from your own list. Model text about other people's words: shown here, never sent anywhere.
struct MeetingWhisper: Codable, Hashable, Identifiable {
    /// Where in the meeting it was written, ms from the start.
    let atMs: Int
    let id: Int
    /// "connection" or "move".
    let kind: String
    /// Shown during the meeting, or only kept (Watch).
    let live: Bool
    /// Your verdict: "useful", "not", or none yet.
    let mark: String?
    /// Why code raised it, in code's words: "circling 9 min".
    let reason: String
    /// What a connection points at, as you would name it.
    let source: String?
    /// The sentence. Empty once the transcript was pruned, because it paraphrased it.
    let text: String

    enum CodingKeys: String, CodingKey {
        case atMs = "at_ms"
        case id, kind, live, mark, reason, source, text
    }
}

struct WhisperStatus: Codable, Hashable {
    struct Counts: Codable, Hashable {
        let lines: Int
        let meetings: Int
    }

    let counts: Counts
    /// Lines are shown during meetings. On is not enough for this: the count comes first, and the server decides.
    let live: Bool
    /// "off", "watch" or "on".
    let mode: String
    let need: Counts
}

struct MeetingWhispers: Codable, Hashable {
    let status: WhisperStatus
    let whispers: [MeetingWhisper]
}

/// The words for whispers, in one place so the iPhone and the Mac say the same thing.
enum WhisperWords {
    /// The line to show during a meeting: the newest one meant to be seen live, unless you dismissed it.
    static func current(_ list: MeetingWhispers?, dismissed: Int?) -> MeetingWhisper? {
        guard let w = list?.whispers.last(where: { $0.live && !$0.text.isEmpty }), w.id != dismissed else { return nil }
        return w
    }

    /// Nothing to show: no lines, and the feature is off.
    static func hidden(_ list: MeetingWhispers?) -> Bool {
        guard let list else { return true }
        return list.whispers.isEmpty && list.status.mode == "off"
    }

    static func statusLine(_ s: WhisperStatus) -> String {
        let progress = "\(min(s.counts.meetings, s.need.meetings)) of \(s.need.meetings) meetings, \(min(s.counts.lines, s.need.lines)) of \(s.need.lines) lines"
        if s.live { return "Whispers are shown during meetings. Mark each one so the count stays honest." }
        switch s.mode {
        case "off": return "Whispers are off. These were kept while they were on."
        case "on": return "Set to On, but not shown during meetings until enough have been kept: \(progress)."
        default: return "Kept here and not shown during meetings. So far: \(progress)."
        }
    }

    static func minute(_ atMs: Int) -> String { "\(max(0, atMs) / 60_000) min in" }

    static let pruned = "Its words went with the transcript."
}

// MARK: - Feature settings (the Features screen)

/// One JSON value, because a feature's setting is a string, a number, a switch, a list or a map and
/// the same field names carry all five (`GET /api/settings`, src/settings.ts).
nonisolated enum SettingValue: Codable, Hashable {
    case array([SettingValue])
    case bool(Bool)
    case number(Double)
    case object([String: SettingValue])
    case string(String)

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let b = try? c.decode(Bool.self) { self = .bool(b); return }
        if let n = try? c.decode(Double.self) { self = .number(n); return }
        if let s = try? c.decode(String.self) { self = .string(s); return }
        if let a = try? c.decode([SettingValue].self) { self = .array(a); return }
        self = .object(try c.decode([String: SettingValue].self))
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .array(let a): try c.encode(a)
        case .bool(let b): try c.encode(b)
        case .number(let n): try c.encode(n)
        case .object(let o): try c.encode(o)
        case .string(let s): try c.encode(s)
        }
    }

    /// What `JSONSerialization` takes, for a request body.
    var json: Any {
        switch self {
        case .array(let a): return a.map(\.json)
        case .bool(let b): return b
        case .number(let n): return n
        case .object(let o): return o.mapValues(\.json)
        case .string(let s): return s
        }
    }
}

/// One setting of a feature. `saved` is exactly what the file holds (nil when the key is absent),
/// `next` is what a restart would use and `running` what is in force now.
struct FeatureField: Codable, Hashable, Identifiable {
    let key: String
    let describe: String
    let type: String
    let source: String
    let env: String?
    let choices: [String]?
    let min: Double?
    let max: Double?
    let defaultValue: SettingValue?
    let running: SettingValue?
    let next: SettingValue?
    let saved: SettingValue?

    var id: String { key }

    enum CodingKeys: String, CodingKey {
        case key, describe, type, source, env, choices, min, max, running, next, saved
        case defaultValue = "default"
    }
}

/// A typed value that does not suit its field, in a sentence for the person.
struct FeatureInputError: Error, Hashable {
    let message: String
}

extension FeatureField {
    /// Where a form starts: what the file holds, else what a restart would use.
    var baseline: SettingValue? { saved ?? next }

    var baselineText: String { Self.editText(baseline) }

    /// The words under a field for where its value comes from.
    var sourceLine: String {
        switch source {
        case "file": return "Saved here"
        case "env": return "From .env (\(env ?? "?"))"
        default: return "Default"
        }
    }

    /// A value as it is typed into a field: a list one item per line, a map one `heard = meant` per line.
    static func editText(_ value: SettingValue?) -> String {
        switch value {
        case .none: return ""
        case .some(.string(let s)): return s
        case .some(.bool(let b)): return b ? "true" : "false"
        case .some(.number(let n)): return numberText(n)
        case .some(.array(let a)): return a.map { editText($0) }.joined(separator: "\n")
        case .some(.object(let o)): return o.keys.sorted().map { "\($0) = \(editText(o[$0]))" }.joined(separator: "\n")
        }
    }

    /// A value as one line of prose, for "In force until restart".
    static func display(_ value: SettingValue?) -> String {
        switch value {
        case .none: return "nothing set"
        case .some(.string(let s)): return s.isEmpty ? "empty" : s
        case .some(.bool(let b)): return b ? "on" : "off"
        case .some(.number(let n)): return numberText(n)
        case .some(.array(let a)): return a.isEmpty ? "empty" : a.map { display($0) }.joined(separator: ", ")
        case .some(.object(let o)): return o.isEmpty ? "empty" : o.keys.sorted().map { "\($0) = \(display(o[$0]))" }.joined(separator: ", ")
        }
    }

    private static func numberText(_ n: Double) -> String {
        n == n.rounded() && abs(n) < 1e15 ? String(Int64(n)) : String(n)
    }

    /// What was typed, as the value the server takes. A number outside min and max is refused here, so
    /// nothing is sent that the server would refuse; the server still checks it.
    func parse(_ text: String) throws -> SettingValue {
        switch type {
        case "boolean":
            return .bool(text == "true")
        case "number":
            let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let n = Double(t), n.isFinite else { throw FeatureInputError(message: "That is not a number.") }
            if let lo = min, n < lo { throw FeatureInputError(message: "The lowest it can be is \(Self.numberText(lo)).") }
            if let hi = max, n > hi { throw FeatureInputError(message: "The highest it can be is \(Self.numberText(hi)).") }
            return .number(n)
        case "list":
            let items = text.split(whereSeparator: \.isNewline)
                .map { $0.trimmingCharacters(in: .whitespaces) }
                .filter { !$0.isEmpty }
            return .array(items.map { .string($0) })
        case "map":
            var out: [String: SettingValue] = [:]
            for (i, raw) in text.split(whereSeparator: \.isNewline).enumerated() {
                let line = raw.trimmingCharacters(in: .whitespaces)
                if line.isEmpty { continue }
                guard let eq = line.firstIndex(of: "=") else {
                    throw FeatureInputError(message: "Line \(i + 1) needs an equals sign: heard = meant.")
                }
                let heard = line[..<eq].trimmingCharacters(in: .whitespaces)
                let meant = line[line.index(after: eq)...].trimmingCharacters(in: .whitespaces)
                if heard.isEmpty { throw FeatureInputError(message: "Line \(i + 1) has nothing before the equals sign.") }
                out[heard] = .string(meant)
            }
            return .object(out)
        default:
            return .string(text)
        }
    }

    /// Has the field been changed from where it started? Text that does not parse counts as changed.
    func isChanged(_ text: String) -> Bool {
        if text == baselineText { return false }
        guard let now = try? parse(text), let before = try? parse(baselineText) else { return true }
        return now != before
    }
}

/// `GET /api/settings`: one feature's per-person settings. `error` is set when the file could not be
/// read (it must be fixed by hand); `unknownKeys` are kept from a newer version.
struct FeatureForm: Codable, Hashable, Identifiable {
    let id: String
    let label: String
    let about: String
    let restartPending: Bool
    let error: String?
    let unknownKeys: [String]
    let fields: [FeatureField]
    var secrets: FeatureSecrets?
}

/// A feature's keys and tokens: never a value, only whether one is set and where from.
struct FeatureSecrets: Codable, Hashable {
    let restartPending: Bool
    let error: String?
    let fields: [FeatureSecret]
}

struct FeatureSecret: Codable, Hashable, Identifiable {
    let key: String
    let describe: String
    let env: String?
    let running: Bool
    let next: Bool
    let source: String

    var id: String { key }

    var statusLine: String {
        switch source {
        case "file": return "Set, saved here"
        case "env": return "Set, from .env (\(env ?? "?"))"
        default: return "Not set"
        }
    }
}
