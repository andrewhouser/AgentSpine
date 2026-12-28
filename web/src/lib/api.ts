import type { DecisionCard } from "./decision.ts";
import type { Dial, DialAgreement, DialLevel, WouldHave } from "./dials.ts";
import type { FeatureForm, FieldValue, SecretsView } from "./featureSettings.ts";
import type { AroundLine, HistoryLine, MeetingMark } from "./moments.ts";
import type { DueGroups, Person, PersonRow, UnplacedItem } from "./people.ts";
import type { ProjectPage } from "./project-page.ts";
import type { FinishedRun } from "./spokenAlerts.ts";
/**
 * The API client.
 *
 * A dashboard token is only needed when the server is bound past localhost (see
 * server.ts). It is kept in localStorage and sent as a header on fetches — except on the
 * event stream, where `EventSource` cannot set headers and the server accepts `?token=`
 * instead. That is the only reason the token ever appears in a URL, and it is the same
 * localhost-to-localhost hop either way.
 */
import type {
  Agent,
  Attachment,
  AudioDevices,
  Board,
  BoardNote,
  BoardPage,
  Build,
  BuildDiff,
  ChatMessage,
  CheckinPreview,
  CheckinReply,
  CheckinResult,
  CheckinSource,
  CheckinStatus,
  Client,
  ClientCommitments,
  CloseoutPlan,
  CloseoutPreview,
  CloseoutSaved,
  CloseoutState,
  CloudUsage,
  CommitmentTask,
  Confirmation,
  Conversation,
  DictationStatus,
  FollowUp,
  Headsup,
  HeadsupDateEdit,
  HeadsupDates,
  HeadsupPrefs,
  HeadsupPreview,
  HeadsupRun,
  InboxItem,
  InboxStatus,
  IngestResult,
  InstagramPostFields,
  InstagramQueue,
  InstagramQueueRow,
  KnowledgeAliasResult,
  KnowledgeClaim,
  KnowledgeConflict,
  KnowledgeEntity,
  KnowledgeHit,
  KnowledgeSearchFilters,
  KnownVoice,
  LiveStatus,
  Meeting,
  MeetingExtraction,
  MeetingQuestion,
  MeetingSegment,
  MeetingSpeaker,
  MeetingWorkItem,
  Memory,
  OutboxReview,
  Overview,
  Planned,
  Project,
  ProjectSource,
  PromotionProposal,
  ProspectPaste,
  ProviderAcceptance,
  ProvidersView,
  ProviderTestResult,
  Recipe,
  Refusal,
  RetentionRule,
  Run,
  RunbookSaved,
  RunNote,
  SavedFile,
  Schedule,
  ScheduleVersion,
  SearchHit,
  SocialPlatform,
  SocialQueue,
  SocialQueueRow,
  Spine,
  StudyDueCard,
  StudyOverview,
  StudyReview,
  StyleAppliesTo,
  StylesState,
  Task,
  Thread,
  TimeSummary,
  Today,
  VisionStatus,
  VoiceStatus,
  WakeResult,
  WaysOut,
  WritingStyle,
} from "./types.ts";
import type { WhisperList, WhisperMark } from "./whispers.ts";

import { newClientMessageId, sendWithRetry } from "./clientMessage.ts";

const TOKEN_KEY = "as_token";

export const getToken = (): string => localStorage.getItem(TOKEN_KEY) ?? "";
export const setToken = (token: string): void => localStorage.setItem(TOKEN_KEY, token);

export class UnauthorizedError extends Error {}

const request = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
  const token = getToken();
  const res = await fetch(path, {
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { "X-Dashboard-Token": token } : {}),
      ...init.headers,
    },
  });
  if (res.status === 401) throw new UnauthorizedError("dashboard token required");
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
  return body as T;
};

const voiceListenPath = (mode: "turn" | "wake", wake: string, aliases: string[], sounds: boolean): string =>
  `/api/voice/listen?${new URLSearchParams({ aliases: aliases.join(","), mode, sounds: sounds ? "1" : "0", wake })}`;

const post = <T>(path: string, body?: unknown): Promise<T> =>
  request<T>(path, { body: body === undefined ? undefined : JSON.stringify(body), method: "POST" });

/** A same-origin path that an <img> can load: it cannot send our token header, so the token rides along as a query parameter. */
export const authedPath = (path: string): string => {
  const token = getToken();
  return token ? `${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}` : path;
};

/** The URL an EventSource opens to follow a run. See the note about `?token=` above. */
export const runStreamUrl = (runId: number, after: number): string => {
  const params = new URLSearchParams({ after: String(after) });
  const token = getToken();
  if (token) params.set("token", token);
  return `/api/runs/${runId}/stream?${params}`;
};

/**
 * Where an image lives, for an `<img src>`.
 *
 * Carries `?token=` for exactly the reason the two streams above do: the browser issues this
 * request itself, so nothing can attach the `X-Dashboard-Token` header to it. Without the
 * query parameter every image in a thread 401s the moment the dashboard is bound past
 * localhost — which is precisely the deployment that requires a token in the first place.
 *
 * The token does end up in the DOM. That is a smaller exposure than it first appears, since
 * it already lives in `localStorage` where any script on the page can read it, and this is
 * the same-origin hop every other API call makes. It is still worth knowing about before
 * copying an image URL out of the page and sending it to someone.
 */
/** A meeting's kept recording, for an <audio> element, which cannot send the token header either (section 15, R4). */
export const meetingAudioUrl = (id: number): string => {
  const token = getToken();
  return token ? `/api/meetings/${id}/audio?token=${encodeURIComponent(token)}` : `/api/meetings/${id}/audio`;
};

export const attachmentUrl = (id: number): string => {
  const token = getToken();
  return token ? `/api/attachments/${id}?token=${encodeURIComponent(token)}` : `/api/attachments/${id}`;
};

/**
 * The live meeting stream. Takes no meeting id on purpose — there is one microphone, so
 * there is one stream, and it stays open across the gap between meetings.
 */
export const meetingStreamUrl = (after: number): string => {
  const params = new URLSearchParams({ after: String(after) });
  const token = getToken();
  if (token) params.set("token", token);
  return `/api/meetings/stream?${params}`;
};

const patch = <T>(path: string, body: unknown): Promise<T> =>
  request<T>(path, { body: JSON.stringify(body), method: "PATCH" });

export const api = {
  /** Turn a meeting question into a study card, with your edits if you made any. */
  acceptMeetingQuestion: (id: number, edits: { answer?: string; question?: string }) =>
    post<{ cardId: null | number; topic: string }>(`/api/study/questions/${id}/accept`, edits),
  acceptStyleProposal: (name: string) => request<{ ok: WritingStyle; replaced: boolean }>(`/api/style-proposals/${encodeURIComponent(name)}/accept`, { method: "POST" }),
  /** Boards are the sticky-note whiteboards (src/boards). */
  addBoard: (name: string) => post<Board>("/api/boards", { name }),
  /** Without x and y the server puts the note in the board's next free spot. */
  addBoardNote: (boardId: number, fields: { color?: string; text: string; x?: number; y?: number }) =>
    post<BoardNote>(`/api/boards/${boardId}/notes`, fields),
  /** "Mark this moment": a time and nothing else (section 15, R4). */
  addMeetingMark: (id: number, atMs: number) => post<MeetingMark>(`/api/meetings/${id}/marks`, { atMs }),
  addProjectSource: (projectId: number, path: string) =>
    post<{ result: IngestResult; source: ProjectSource }>(
      `/api/projects/${projectId}/sources`,
      { path },
    ),
  // --- tasks, files, clients, search (the personal-assistant surface) ---
  /** Paste a list of prospects, one "name, site" a line. Lines it could not read come back with the reason. */
  addProspects: (text: string) => post<ProspectPaste>("/api/clients/prospects", { text }),
  addTask: (fields: { due?: string; kind?: "followup" | "task"; notes?: string; projectId?: number; title: string; waitingOn?: string }) =>
    post<Task>("/api/tasks", fields),
  /** Keep a job's change, or queue its earlier text for approval. */
  answerAfterCheck: (id: number, answer: "keep" | "revert") =>
    post<{ message: string; queued: null | number }>(`/api/outbox/after-checks/${id}`, { answer }),
  answerHeadsup: (id: number, answer: "later" | "never" | "yes") =>
    post<Headsup>(`/api/headsups/${id}/answer`, { answer }),
  /** Keep or dismiss a lesson. Keeping it is the only way it reaches a later run. */
  answerLesson: (id: number, answer: "accept" | "reject") => post<{ message: string }>(`/api/outbox/lessons/${id}`, { answer }),
  /** Your answer to one message in the weekly review. "skip" files a dismissal memory for its topic. */
  answerOutbox: (id: number, answer: "skip" | "useful") =>
    post<{ remembered: boolean; topic: string }>(`/api/outbox/${id}/feedback`, { answer }),
  /** Keep or dismiss a retrospective card. Accepting a routine only queues it for approval. */
  answerRetro: (id: number, answer: "accept" | "reject") =>
    post<{ message: string; queued: null | number }>(`/api/outbox/retro/${id}`, { answer }),
  /** Everyone the knowledge store names, your team first (section 15, R7). */
  /** Answer one to-do on a meeting's "To-dos found" list (section 15, R12): the only way one reaches Tasks. */
  answerWorkItem: (meetingId: number, itemId: number, body: { action: "add" | "dismiss"; owner?: null | string; reason?: string; task?: string }) =>
    post<{ taskId: null | number; workItems: MeetingWorkItem[] }>(`/api/meetings/${meetingId}/work-items/${itemId}`, body),
  /**
   * Accept one auto-approval proposal.
   *
   * The only call in this client that widens what the assistant may do without asking, and
   * the server side of it (`applyProposal`) is the only function anywhere that writes an
   * `autoApprove` entry. Deliberately not reachable from any tool the model can invoke —
   * see docs/LEARNING.md invariant 1 — which is why it lives here and not in the agent's API.
   * Idempotent: re-applying a rule that already exists answers `ok` and changes nothing.
   */
  applyProposal: (tool: string, target: string) =>
    post<{ message: string; ok: boolean }>("/api/proposals", { target, tool }),
  /** `answer`: a batch card's rows, kept and taken off (A3). Without it the call runs as queued. */
  approveConfirmation: (id: number, answer?: { drop: string[]; keep: string[] }) =>
    post<{ message: string; ok: boolean }>(`/api/confirmations/${id}/approve`, answer),
  /** Approve one queued post, naming the content hash that was on screen; a changed post is refused (409). */
  approveInstagram: (id: string, hash: string) => post<InstagramQueueRow>(`/api/instagram/queue/${encodeURIComponent(id)}/approve`, { hash }),
  /** Approve a Bluesky or Threads post, naming the content hash the page showed (docs/SOCIAL.md). */
  approveSocial: (platform: SocialPlatform, id: string, hash: string) =>
    post<SocialQueueRow>(`/api/social/${platform}/queue/${encodeURIComponent(id)}/approve`, { hash }),
  archiveConversation: (id: number) =>
    request<Conversation>(`/api/conversations/${id}`, {
      body: JSON.stringify({ archived: true }),
      method: "PATCH",
    }),
  askMeetingChat: (id: number, question: string) =>
    post<ChatMessage>(`/api/meetings/${id}/chat`, { question }),
  /** Audit one prospect's website and keep the summary. Answers when the audit is done, which takes a few seconds. */
  auditClient: (id: number) => post<{ client: Client; file: string }>(`/api/clients/${id}/audit`, {}),
  /**
   * Ask for notes on what was just said. Returns as soon as generation starts — the answer
   * lands on the meeting stream about five seconds later.
   */
  /** The diff for one build — see src/builds.ts. */
  buildDiff: (runId: number) => request<BuildDiff>(`/api/builds/${runId}/diff`),
  /** Take a waiting provider test out of the model host's line. */
  cancelProviderTest: (id: string) => post<{ test: null | ProviderTestResult }>(`/api/providers/${encodeURIComponent(id)}/test/cancel`),
  checkinStatus: () => request<CheckinStatus>("/api/checkin"),
  /** A person says a broken model provider is fixed (M1.11). */
  clearProvider: (id: string) => post<ProvidersView>(`/api/providers/${encodeURIComponent(id)}/clear`),
  /** The reviewed commitments in a client's project, each with the task made from it. */
  clientCommitments: (id: number) => request<ClientCommitments>(`/api/clients/${id}/commitments`),
  /** Cloud tokens against the caps (src/cloud-cap.ts). Read-only. */
  cloudUsage: () => request<CloudUsage>("/api/cloud-usage"),
  coachMeeting: (id: number) => post<{ started: boolean }>(`/api/meetings/${id}/coach`),
  /** Memory you can read (section 15, R6): confirm, fix, and take cloud-safe away. There is no call that sets it. */
  confirmMemory: (id: number) => post<{ id: number }>(`/api/memories/${id}/confirm`),
  createConversation: (projectId?: number) => post<Conversation>("/api/conversations", { projectId }),
  /** A conversation about one finished run (src/followup.ts). The server refuses a run that cannot be asked about. */
  createFollowUp: (aboutRunId: number) => post<Conversation>("/api/conversations", { aboutRunId }),
  /** Write, change or remove a queued post by hand. An edit ends the post's approval (src/instagram/edit.ts). */
  createInstagram: (fields: InstagramPostFields) => post<InstagramQueueRow>("/api/instagram/queue", fields),
  createProject: (name: string, instructions = "") =>
    post<Project>("/api/projects", { instructions, name }),
  createSchedule: (name: string, schedule: string, task: string) =>
    post<Schedule>("/api/schedules", { name, schedule, task }),

  /** The decision card: one queued action and its four facts from code (section 15, R2). */
  decisionCard: (id: number) => request<DecisionCard>(`/api/confirmations/${id}`),

  deleteBoard: (id: number) => request<{ ok: boolean }>(`/api/boards/${id}`, { method: "DELETE" }),
  deleteBoardNote: (id: number) => request<{ ok: boolean }>(`/api/boards/notes/${id}`, { method: "DELETE" }),
  deleteClient: (id: number) => request<{ ok: boolean }>(`/api/clients/${id}`, { method: "DELETE" }),
  deleteConversation: (id: number) => request<{ ok: boolean }>(`/api/conversations/${id}`, { method: "DELETE" }),
  deleteHeadsupDate: (id: number) => request<{ ok: boolean }>(`/api/headsups/dates/${id}`, { method: "DELETE" }),
  /** Delete a meeting and everything derived from it. 409 while it is still recording or processing. */
  deleteMeeting: (id: number) => request<{ deleted: boolean; rejectedItems: number }>(`/api/meetings/${id}`, { method: "DELETE" }),
  /** Delete a meeting's kept recording now. */
  deleteMeetingAudio: (id: number) => request<{ deleted: boolean }>(`/api/meetings/${id}/audio`, { method: "DELETE" }),
  deleteMemory: (id: number) => request<{ id: number; removed: boolean }>(`/api/memories/${id}`, { method: "DELETE" }),
  deleteProject: (id: number) => request<{ ok: boolean }>(`/api/projects/${id}`, { method: "DELETE" }),
  deleteRecipe: (id: number) => request<{ id: number; removed: boolean }>(`/api/recipes/${id}`, { method: "DELETE" }),
  deleteSchedule: (id: number) => request<{ ok: boolean }>(`/api/schedules/${id}`, { method: "DELETE" }),
  deleteStyle: (name: string) => request<{ name: string; removed: boolean }>(`/api/styles/${encodeURIComponent(name)}`, { method: "DELETE" }),
  deleteTask: (id: number) => request<{ ok: boolean }>(`/api/tasks/${id}`, { method: "DELETE" }),
  /** Forget a learned voice (every sample of it). The names in transcripts stay. */
  deleteVoice: (name: string) => request<{ deleted: number }>("/api/meetings/voices", { body: JSON.stringify({ name }), method: "DELETE" }),
  /** The trust dials (src/modes.ts). Moving one is refused past what .env allows; the error says why. */
  dials: () => request<Dial[]>("/api/modes"),

  /**
   * Upload a recording made in the browser and get the words back.
   *
   * Sends the blob as the raw body with its own content type, rather than multipart — there
   * is exactly one field, and the server hands the bytes straight to ffmpeg.
   */
  dictate: (audio: Blob) =>
    request<{ text: string }>("/api/dictate", {
      body: audio,
      headers: { "Content-Type": audio.type || "application/octet-stream" },
      method: "POST",
    }),
  dictationStatus: () => request<DictationStatus>("/api/dictate"),
  dismissMeetingQuestion: (id: number) => post<{ ok: boolean }>(`/api/study/questions/${id}/dismiss`),

  /** "Not them": stop suggesting this voice for this speaker. */
  dismissVoiceSuggestion: (id: number, index: number, name: string) =>
    post<MeetingSpeaker[]>(`/api/meetings/${id}/speakers/${index}/dismiss`, { name }),
  // "Draft a reply" on one unread mail (section 14, U7). Queues a draft to read; sends nothing.
  draftCheckinReply: (messageId: string) => post<CheckinReply>(`/api/checkin/mail/${encodeURIComponent(messageId)}/reply`),

  /** Ask for a draft of first outreach to one prospect. It arrives in a new thread as an approval; nothing is sent. */
  draftOutreach: (id: number) => post<{ conversationId: number; runId: number }>(`/api/clients/${id}/outreach`, {}),
  editInstagram: (id: string, fields: InstagramPostFields) => post<InstagramQueueRow>(`/api/instagram/queue/${encodeURIComponent(id)}/edit`, fields),
  /** Change a waiting Bluesky or Threads post's text; refused (409) if it changed since the page loaded. */
  editSocial: (platform: SocialPlatform, id: string, fields: { altText: string; hash: string; imageUrl?: string; text: string }) =>
    post<SocialQueueRow>(`/api/social/${platform}/queue/${encodeURIComponent(id)}/edit`, fields),

  /** Re-run extraction. Returns as soon as it has started; the event stream reports the end. */
  extractMeeting: (id: number) => post<{ meetingId: number; started: boolean }>(`/api/meetings/${id}/extract`),
  /** Every feature's per-person settings (Settings → Features). Secrets come as set or not, never their values. */
  featureSettings: () => request<FeatureForm[]>("/api/settings"),
  fileContent: (path: string) =>
    request<{ path: string; text: string; truncated: boolean }>(`/api/files/content?path=${encodeURIComponent(path)}`),
  fixMemory: (id: number, text: string) => request<{ id: number }>(`/api/memories/${id}`, { body: JSON.stringify({ text }), method: "PATCH" }),

  focus: (body: Record<string, unknown>) => post<Today>("/api/focus", body),
  formats: () => request<{ pdf: boolean; rich: boolean }>("/api/formats"),

  getBoard: (id: number) => request<BoardPage>(`/api/boards/${id}`),
  headsupPrefs: () => request<HeadsupPrefs>("/api/headsups/prefs"),

  importMeeting: (file: Blob, opts: { name: string; projectId: null | number; started?: string; title?: string }) => {
    const params = new URLSearchParams({ name: opts.name });
    if (opts.projectId) params.set("project", String(opts.projectId));
    if (opts.started) params.set("started", opts.started);
    if (opts.title) params.set("title", opts.title);
    return request<{ meetingId: number; started: boolean }>(`/api/meetings/import?${params}`, {
      body: file,
      headers: { "Content-Type": file.type || "application/octet-stream" },
      method: "POST",
    });
  },

  /** Add a file, screenshot or scan to the Knowledge Inbox. The same bytes again return the existing item. */
  inboxAddFile: (file: Blob, name: string) =>
    request<{ duplicate: boolean; item: InboxItem }>(`/api/inbox/files?${new URLSearchParams({ name })}`, {
      body: file,
      headers: { "Content-Type": file.type || "application/octet-stream" },
      method: "POST",
    }),

  inboxDelete: (id: number) => request<{ deleted: boolean }>(`/api/inbox/${id}`, { method: "DELETE" }),

  /** Ask the local model for cited claims. `kept` can include claims already in the store. */
  inboxExtract: (id: number) => request<{ dropped: number; kept: number }>(`/api/inbox/${id}/extract`, { method: "POST" }),

  inboxFile: (id: number, project: null | number) =>
    request<InboxItem>(`/api/inbox/${id}`, { body: JSON.stringify({ project }), method: "PATCH" }),

  inboxList: () => request<InboxItem[]>("/api/inbox"),

  inboxPaste: (text: string, opts: { kind?: "note" | "paste"; name?: string; via?: "dictation" } = {}) =>
    request<{ duplicate: boolean; item: InboxItem }>("/api/inbox/paste", { body: JSON.stringify({ text, ...opts }), method: "POST" }),

  inboxReprocess: (id: number) => request<InboxItem>(`/api/inbox/${id}/reprocess`, { method: "POST" }),

  inboxStatus: () => request<InboxStatus>("/api/inbox/status"),

  inboxTags: (id: number, tags: string[]) =>
    request<InboxItem>(`/api/inbox/${id}`, { body: JSON.stringify({ tags }), method: "PATCH" }),
  instagramQueue: () => request<InstagramQueue>("/api/instagram/queue"),
  keepMemoryLocal: (id: number) => post<{ id: number }>(`/api/memories/${id}/local-only`),
  /**
   * Upload a recording made elsewhere (Voice Memos, say) as a new meeting. The raw file is the
   * body, as with dictation. 202 means decoded and queued; the meeting stream reports the rest.
   */
  /** A brief assembled from reviewed claims, as Markdown with each citation. kind: project | person | topic | op | trace. */
  knowledgeBrief: (kind: "one-on-one" | "op" | "person" | "project" | "topic" | "trace", subject: string, params: Record<string, string> = {}) =>
    request<{ markdown: string }>(`/api/knowledge/briefs/${kind}/${encodeURIComponent(subject)}?${new URLSearchParams({ ...params, format: "md" })}`),

  knowledgeClaims: (params: Record<string, string> = {}) => request<KnowledgeClaim[]>(`/api/knowledge/claims?${new URLSearchParams(params)}`),

  knowledgeConflicts: () => request<KnowledgeConflict[]>("/api/knowledge/conflicts"),

  /** People, teams and topics the knowledge layer has resolved; the person picker reads this. */
  knowledgeEntities: () => request<KnowledgeEntity[]>("/api/knowledge/entities"),
  /** A written plan against what the meetings recorded, as Markdown. Matching words is not agreement; it says so. */
  knowledgePlanBrief: (plan: string, project: null | number) =>
    request<{ markdown: string }>("/api/knowledge/briefs/plan?format=md", { body: JSON.stringify({ plan, project }), method: "POST" }),

  /** Accept (optionally corrected) or reject a proposed claim, or change its status. */
  knowledgeReview: (id: number, body: { due?: null | string; owedTo?: null | string; owner?: null | string; review?: "accept" | "reject"; sensitive?: boolean; status?: string; text?: string }) =>
    request<KnowledgeClaim>(`/api/knowledge/claims/${id}`, { body: JSON.stringify(body), method: "PATCH" }),

  /** The newer claim replaces the older one. Only a person does this. */
  knowledgeSupersede: (older: number, newer: number) =>
    request<KnowledgeClaim>(`/api/knowledge/claims/${older}/supersede`, { body: JSON.stringify({ by: newer }), method: "POST" }),

  /** Teach another name. Someone else's name comes back as `clash` unless `merge` is true. */
  knowledgeTeachAlias: (id: number, alias: string, merge = false) =>
    request<KnowledgeAliasResult>(`/api/knowledge/entities/${id}/aliases`, { body: JSON.stringify({ alias, merge }), method: "POST" }),

  listAgents: () => request<Agent[]>("/api/agents"),

  listBoards: () => request<Board[]>("/api/boards"),

  /** Runs that built or tested something, newest first. */
  listBuilds: (limit = 40) => request<Build[]>(`/api/builds?limit=${limit}`),

  listClients: () => request<Client[]>("/api/clients"),

  /**
   * The approval queue. With no `state` the server answers the hundred most recent of any
   * state, which is what the Approvals view wants; `"done"` asks for every resolved
   * approval with no cap, which is what reading a proposal's evidence needs — a shape
   * proposed on a long track record can cite a confirmation older than that hundred.
   */
  listConfirmations: (state?: string) =>
    request<Confirmation[]>(`/api/confirmations${state ? `?state=${encodeURIComponent(state)}` : ""}`),

  listConversations: () => request<Conversation[]>("/api/conversations"),

  listenForTurn: (audio: Blob, wake: string, aliases: string[], sounds: boolean) =>
    request<{ text: string }>(voiceListenPath("turn", wake, aliases, sounds), {
      body: audio,
      headers: { "Content-Type": audio.type || "audio/wav" },
      method: "POST",
    }),
  /**
   * One stretch of speech heard while idle: was it the wake word, and what followed?
   * Audio goes as the raw body, like `dictate`; the wake word and its spellings ride in the
   * query so changing them in Settings applies to the very next utterance.
   */
  listenForWake: (audio: Blob, wake: string, aliases: string[], sounds: boolean) =>
    request<WakeResult>(voiceListenPath("wake", wake, aliases, sounds), {
      body: audio,
      headers: { "Content-Type": audio.type || "audio/wav" },
      method: "POST",
    }),

  listFiles: () => request<SavedFile[]>("/api/files"),
  listHeadsupDates: () => request<HeadsupDates>("/api/headsups/dates"),

  listHeadsups: (state: "all" | "open" = "open") => request<Headsup[]>(`/api/headsups?state=${state}`),

  listMeetings: (limit = 50, tags: string[] = []) =>
    request<Meeting[]>(`/api/meetings?limit=${limit}${tags.length ? `&tag=${encodeURIComponent(tags.join(","))}` : ""}`),
  listMemories: (query?: string, unusedDays?: number) =>
    request<Memory[]>(`/api/memories?${new URLSearchParams({ ...(query ? { query } : {}), ...(unusedDays ? { unusedDays: String(unusedDays) } : {}) })}`),

  listProjects: () => request<Project[]>("/api/projects"),

  /** Shapes that have earned an auto-approval rule. Recomputed server-side on every call. */
  listProposals: () => request<PromotionProposal[]>("/api/proposals"),

  /** Prospects only, in the order to look at them (ranked by the server over each one's site audit). */
  listProspects: () => request<Client[]>("/api/clients/prospects"),
  listRecipes: () => request<Recipe[]>("/api/recipes"),
  listRefusals: (limit = 20) => request<Refusal[]>(`/api/refusals?limit=${limit}`),
  listRuns: (limit = 100) => request<Run[]>(`/api/runs?limit=${limit}`),

  listSchedules: () => request<Schedule[]>("/api/schedules"),
  listStudyDue: (topic?: number) => request<StudyDueCard[]>(`/api/study/due${topic ? `?topic=${topic}` : ""}`),
  /** One utterance said to an assistant that is already listening. */
  listStyles: () => request<StylesState>("/api/styles"),

  listTasks: (status: "all" | "done" | "open" = "open", projectId?: number) =>
    request<Task[]>(`/api/tasks?status=${status}${projectId ? `&projectId=${projectId}` : ""}`),
  listTime: (days = 30) => request<TimeSummary>(`/api/time?days=${days}`),

  /** You are looking at this thread: its finished replies are read (clears the unread dot). */
  markConversationRead: (id: number) => post<{ ok: boolean }>(`/api/conversations/${id}/read`),

  /** Your verdict on one whisper; null takes it back. */
  markWhisper: (meetingId: number, whisperId: number, mark: null | WhisperMark) =>
    post<{ ok: boolean }>(`/api/meetings/${meetingId}/whispers/${whisperId}/mark`, { mark }),
  meeting: (id: number, pass: "final" | "live" = "final") =>
    request<{
      chat?: ChatMessage[];
      extraction: MeetingExtraction | null;
      meeting: Meeting;
      questions?: MeetingQuestion[];
      segments: MeetingSegment[];
      speakers: MeetingSpeaker[];
      workItems: MeetingWorkItem[];
    }>(`/api/meetings/${id}?pass=${pass}`),
  meetingAround: (id: number, atMs: number) => request<AroundLine[]>(`/api/meetings/${id}/around?atMs=${Math.max(0, Math.floor(atMs))}`),

  /** The saved in-meeting chat, oldest first. */
  meetingChat: (id: number) => request<ChatMessage[]>(`/api/meetings/${id}/chat`),
  /** What a close-out needs. `project` asks which earlier claims could be replaced if it were filed there. */
  meetingCloseout: (id: number, project: null | number) =>
    request<CloseoutState>(`/api/meetings/${id}/closeout?project=${project ?? ""}`),

  meetingDevices: () => request<AudioDevices>("/api/meetings/devices"),
  /** What you still owe the people in this meeting, from reviewed claims. Code, not the coach. */
  meetingHistory: (id: number) => request<HistoryLine[]>(`/api/meetings/${id}/history`),

  meetingLive: () => request<LiveStatus>("/api/meetings/live"),
  meetingMarks: (id: number) => request<MeetingMark[]>(`/api/meetings/${id}/marks`),
  /**
   * Look (again) for questions put to you in a meeting. A 409 carries the reason it can't
   * (no project, nobody named "me"), worth showing as is.
   */
  meetingQuestions: (id: number) =>
    post<{ pairs: number; questions: MeetingQuestion[]; saved: number }>(`/api/meetings/${id}/questions`),
  /** Write a draft runbook from the recording. A 409 carries the reason nothing was written. */
  meetingRunbook: (id: number) => post<RunbookSaved>(`/api/meetings/${id}/runbook`),

  /** Every meeting tag in use, with counts. */
  meetingTags: () => request<{ count: number; tag: string }[]>("/api/meetings/tags"),
  /** The lines offered unasked in this meeting, and whether they are shown live yet (section 18). */
  meetingWhispers: (id: number) => request<WhisperList>(`/api/meetings/${id}/whispers`),
  /** The last 7 days of messages you can vote on. Opening it marks what it lists as seen. */
  outboxReview: () => request<OutboxReview>("/api/outbox/review"),

  /** Everything installed, read-only, with the prune list. */
  overview: () => request<Overview>("/api/overview"),

  people: () => request<PersonRow[]>("/api/people"),

  /** Every open commitment, grouped late, this week, later, undated (section 15, R12). */
  peopleDue: () => request<DueGroups>("/api/people/due"),

  /** Your open commitments owed to nobody yet (section 15, R7). Set one with `knowledgeReview`'s `owedTo`. */
  peopleUnplaced: () => request<UnplacedItem[]>("/api/people/unplaced"),

  person: (id: number) => request<Person>(`/api/people/${id}`),
  /**
   * What to say aloud for a reply: cleaned of markup and cut into pieces to synthesise in turn,
   * so the first sentence can start playing while the rest are still being made. Empty when
   * there is nothing a voice can read.
   */
  planSpeech: (text: string) => post<{ chunks: string[] }>("/api/voice/plan", { text }),
  /** What to say next of a reply that may still be being written. `spoken` is what the last call returned. */
  planSpeechNext: (text: string, spoken: string, done: boolean) =>
    post<{ changed: boolean; chunks: string[]; spoken: string }>("/api/voice/plan", { done, spoken, text }),
  policy: () => request<Record<string, unknown>>("/api/policy"),
  previewCheckin: () => request<CheckinPreview>("/api/checkin/preview"),
  previewHeadsups: () => request<HeadsupPreview>("/api/headsups/preview"),

  /** How the briefs would change. Writes nothing. */
  previewMeetingCloseout: (id: number, plan: CloseoutPlan) =>
    request<CloseoutPreview>(`/api/meetings/${id}/closeout/preview`, { body: JSON.stringify(plan), method: "POST" }),

  project: (id: number) =>
    request<{ chunks: number; conversations: Conversation[]; project: Project; sources: ProjectSource[] }>(
      `/api/projects/${id}`,
    ),

  projectPage: (id: number) => request<ProjectPage>(`/api/projects/${id}/page`),

  /** Which kinds of private material a cloud provider is accepted for (M1.10). */
  providerAcceptance: (id: string) => request<ProviderAcceptance>(`/api/providers/${encodeURIComponent(id)}/acceptance`),
  /** A project's decision log, open questions, risks and who is waiting, from reviewed claims (section 15, R8). */
  /** Settings → Models: each model provider and its state, and each role's order (M1.11). */
  providers: () => request<ProvidersView>("/api/providers"),
  /** The last test of one provider, or the one going now. */
  providerTest: (id: string) => request<{ test: null | ProviderTestResult }>(`/api/providers/${encodeURIComponent(id)}/test`),

  reindexProject: (id: number, force = false) =>
    post<{ result: IngestResult }>(`/api/projects/${id}/sources/reindex`, { force }),

  reindexSource: (projectId: number, sourceId: number) =>
    post<{ result: IngestResult }>(`/api/projects/${projectId}/sources/${sourceId}`, {}),
  rejectConfirmation: (id: number, reason: string) =>
    post<{ message: string; ok: boolean }>(`/api/confirmations/${id}/reject`, { reason }),
  rejectStyleProposal: (name: string) => request<{ name: string; removed: boolean }>(`/api/style-proposals/${encodeURIComponent(name)}`, { method: "DELETE" }),
  removeInstagram: (id: string) => post<{ ok: boolean }>(`/api/instagram/queue/${encodeURIComponent(id)}/remove`),

  removeProjectSource: (projectId: number, sourceId: number) =>
    request<{ ok: boolean }>(`/api/projects/${projectId}/sources/${sourceId}`, { method: "DELETE" }),
  renameBoard: (id: number, name: string) => patch<Board>(`/api/boards/${id}`, { name }),

  renameConversation: (id: number, title: string) =>
    request<Conversation>(`/api/conversations/${id}`, { body: JSON.stringify({ title }), method: "PATCH" }),

  /** Re-make the final transcript from kept audio; `speakers` pins the head count (omit to detect). */
  reprocessMeeting: (id: number, speakers?: number) =>
    post<{ started: boolean }>(`/api/meetings/${id}/reprocess`, speakers ? { speakers } : {}),
  researchHeadsup: (id: number) => post<{ cards: number; error?: string; status: string }>(`/api/headsups/${id}/research`),
  /** Queue a job's earlier text for approval. It changes nothing by itself. */
  restoreScheduleVersion: (id: number, versionId: number) =>
    post<{ confirmationId: number; message: string }>(`/api/schedules/${id}/versions/${versionId}/restore`),

  retention: () => request<RetentionRule[]>("/api/retention"),

  /**
   * Grade a recall and reschedule the card, exactly as `study_cards review` does in chat. An
   * empty answer counts as forgotten. A 503 means the model gave no usable grade; the card is
   * untouched and retrying is safe.
   */
  reviewStudyCard: (id: number, answer: string) => post<StudyReview>(`/api/study/cards/${id}/review`, { answer }),
  revokeInstagram: (id: string) => post<InstagramQueueRow>(`/api/instagram/queue/${encodeURIComponent(id)}/revoke`),
  revokeSocial: (platform: SocialPlatform, id: string) => post<SocialQueueRow>(`/api/social/${platform}/queue/${encodeURIComponent(id)}/revoke`),
  run: (id: number) => request<{ actions: unknown[]; followUp?: FollowUp; notes?: RunNote[]; run: Run; trace: unknown[] }>(`/api/runs/${id}`),

  runCheckin: () => post<CheckinResult>("/api/checkin/run"),
  runHeadsups: () => post<HeadsupRun>("/api/headsups/run"),

  runSchedule: (id: number) => post<unknown>(`/api/schedules/${id}/run`),
  /** Set a feature's secrets; null removes one. The response says only whether each is set. */
  saveFeatureSecrets: (id: string, values: Record<string, null | string>) =>
    post<SecretsView>(`/api/settings/${encodeURIComponent(id)}/secrets`, { values }),
  /** Set keys in a feature's settings file; null removes one. Applies when the dashboard restarts. */
  saveFeatureSettings: (id: string, values: Record<string, FieldValue | null>) =>
    post<FeatureForm>(`/api/settings/${encodeURIComponent(id)}`, { values }),
  /** Save the close-out, all of it or none. */
  saveMeetingCloseout: (id: number, plan: CloseoutPlan & { keepTranscript: boolean }) =>
    request<CloseoutSaved>(`/api/meetings/${id}/closeout`, { body: JSON.stringify(plan), method: "POST" }),

  saveReplyAsFile: (runId: number, name: string, projectId?: null | number) =>
    post<{ message: string; path: string }>("/api/files/save", { name, projectId, runId }),

  saveStyle: (name: string, body: { appliesTo: StyleAppliesTo; note: string }) =>
    request<WritingStyle>(`/api/styles/${encodeURIComponent(name)}`, { body: JSON.stringify(body), method: "PUT" }),
  /** A job's task changes, newest first. */
  scheduleVersions: (id: number) => request<{ versions: ScheduleVersion[] }>(`/api/schedules/${id}/versions`),
  search: (q: string) => request<SearchHit[]>(`/api/search?q=${encodeURIComponent(q)}`),

  /**
   * Search everything indexed, by exact words and by meaning. Omit the project to search the whole base. `note` is the
   * server's word on a filter it could only partly apply (a team with no recorded members), sent as a header so the
   * body stays the plain list other clients read. An unknown person or team comes back as an error.
   */
  searchKnowledge: async (q: string, opts: KnowledgeSearchFilters & { kind?: string } = {}): Promise<{ hits: KnowledgeHit[]; note: string }> => {
    const params = new URLSearchParams({ q });
    if (opts.project) params.set("project", String(opts.project));
    if (opts.kind) params.set("kind", opts.kind);
    if (opts.person) params.set("person", String(opts.person));
    if (opts.team) params.set("team", String(opts.team));
    if (opts.evidence) params.set("evidence", opts.evidence);
    if (opts.since) params.set("since", opts.since);
    // A passage is dated by its day, so "until" a day means through the end of it.
    if (opts.until) params.set("until", `${opts.until}T23:59:59`);
    const token = getToken();
    const res = await fetch(`/api/knowledge/search?${params}`, { headers: token ? { "X-Dashboard-Token": token } : {} });
    if (res.status === 401) throw new UnauthorizedError("dashboard token required");
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
    return { hits: body as KnowledgeHit[], note: res.headers.get("X-Search-Note") ?? "" };
  },

  /**
   * One message, so one `clientMessageId` for it and its retries (M0.11): a resend after a lost reply comes back with
   * the first run rather than starting a second. Each call is a new message, so "Retry" on an earlier turn asks again.
   */
  sendMessage: (conversationId: number, task: string, attachmentIds: number[] = []) => {
    const body = { attachmentIds, clientMessageId: newClientMessageId(), task };
    return sendWithRetry(() =>
      post<{ conversationId: number; runId: number }>(`/api/conversations/${conversationId}/messages`, body),
    );
  },

  /** "Something I wish I'd been told", stored as a preference memory. */
  sendOutboxWish: (text: string) => post<{ remembered: boolean }>("/api/outbox/wish", { text }),
  /** Switch check-in sources on or off; the server keeps the rest as they were and returns all of them. */
  setCheckinSources: (change: Partial<Record<CheckinSource, boolean>>) => post<Record<CheckinSource, boolean>>("/api/checkin/sources", change),
  /** Put a client in a project, or take it out with null. The server refuses a project that does not exist. */
  setClientProject: (id: number, projectId: null | number) => post<Client>(`/api/clients/${id}/project`, { projectId }),

  setConversationTier: (id: number, tier: null | string) =>
    request<Conversation>(`/api/conversations/${id}`, { body: JSON.stringify({ tier }), method: "PATCH" }),

  setDefaultStyle: (name: string) => request<{ defaultStyle: string }>("/api/style-default", { body: JSON.stringify({ name }), method: "PUT" }),
  setDial: (feature: string, mode: DialLevel) => post<Dial>(`/api/modes/${encodeURIComponent(feature)}`, { mode }),

  setHeadsupPrefs: (patch: Record<string, unknown>) => post<HeadsupPrefs>("/api/headsups/prefs", patch),

  /** Change what a filed meeting keeps in its project: the full transcript, or only the summary. */
  setMeetingKeep: (id: number, keepTranscript: boolean) =>
    request<Meeting>(`/api/meetings/${id}`, { body: JSON.stringify({ keepTranscript }), method: "PATCH" }),
  /** File a finished meeting under a project, and say whether its full transcript stays searchable there. */
  setMeetingProject: (id: number, projectId: null | number, keepTranscript?: boolean) =>
    request<Meeting>(`/api/meetings/${id}`, { body: JSON.stringify({ keepTranscript, projectId }), method: "PATCH" }),

  /** Replace a meeting's tags. */
  setMeetingTags: (id: number, tags: string[]) =>
    request<Meeting>(`/api/meetings/${id}`, { body: JSON.stringify({ tags }), method: "PATCH" }),

  setMeetingTitle: (id: number, title: string) =>
    request<Meeting>(`/api/meetings/${id}`, { body: JSON.stringify({ title }), method: "PATCH" }),

  setOnTeam: (id: number, on: boolean) => post<Person>(`/api/people/${id}/team`, { on }),

  /** The project's "never leaves" mark. A person's click only: no tool can change it (M1.4). */
  setProjectNeverLeaves: (id: number, on: boolean) => post<{ id: number; neverLeaves: boolean }>(`/api/projects/${id}/never-leaves`, { on }),
  /** A person accepts a cloud provider for one kind of private material, or takes it back (M1.10). */
  setProviderAcceptance: (id: string, kind: string, on: boolean) =>
    post<ProviderAcceptance>(`/api/providers/${encodeURIComponent(id)}/acceptance`, { kind, on }),
  /** Name a speaker in a finished meeting; an empty name goes back to "Speaker N". */
  setSpeakerName: (id: number, index: number, name: string) =>
    request<MeetingSpeaker[]>(`/api/meetings/${id}/speakers`, { body: JSON.stringify({ index, name }), method: "PATCH" }),
  /** Take a waiting Bluesky or Threads post off the queue (skipped, so a seed does not bring it back). */
  skipSocial: (platform: SocialPlatform, id: string) => post<SocialQueueRow>(`/api/social/${platform}/queue/${encodeURIComponent(id)}/skip`),
  /** Every channel's posts on those days, both included (docs/SOCIAL.md, "The calendar on the screen"). */
  socialCalendar: (from: string, to: string) => request<Planned>(`/api/social/calendar?from=${from}&to=${to}`),
  socialQueue: (platform: SocialPlatform) => request<SocialQueue>(`/api/social/${platform}/queue`),

  /** Synthesise `text`. Resolves to WAV audio; rejects with the service's own reason. */
  speak: async (text: string): Promise<Blob> => {
    const token = getToken();
    const res = await fetch("/api/voice/speak", {
      body: JSON.stringify({ text }),
      headers: { "Content-Type": "application/json", ...(token ? { "X-Dashboard-Token": token } : {}) },
      method: "POST",
    });
    if (res.status === 401) throw new UnauthorizedError("dashboard token required");
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? `HTTP ${res.status}`);
    }
    return res.blob();
  },
  /** Today plus what is ahead (section 15, R1). Seen and Later stay on the Today routes. */
  spine: () => request<Spine>("/api/spine"),

  starRun: (runId: number, starred: boolean) => post<{ ok: boolean }>(`/api/runs/${runId}/star`, { starred }),

  startDictation: () => post<{ device: string }>("/api/dictate/start"),
  startMeeting: (device: string, projectId: null | number, title?: string) =>
    post<{ meetingId: number }>("/api/meetings", { device, projectId, title }),

  /** Ask one provider one made-up question (src/provider-test.ts). Returns at once; read `providerTest` until it ends. */
  startProviderTest: (id: string) => post<{ test: null | ProviderTestResult }>(`/api/providers/${encodeURIComponent(id)}/test`),
  status: () =>
    request<{ cloud?: { configured: boolean; host: null | string; model: null | string }; inbox?: null | number; lastRun?: FinishedRun | null; queue: { depth: number; running: boolean }; quiet?: boolean; schedules: number }>("/api/status"),
  stopDictation: () => post<{ text: string }>("/api/dictate/stop"),
  stopMeeting: () => post<{ meetingId: number }>("/api/meetings/stop"),

  /** Stop a running turn. It ends at its next safe point; the stream's run_end says "stopped". */
  stopRun: (runId: number) => post<{ ok: boolean }>(`/api/runs/${runId}/stop`),

  /** Cards due now, question only. `topic` narrows to one topic. */
  studyOverview: () => request<StudyOverview>("/api/study"),

  /** Make a task from a commitment that was accepted earlier. Refused when it already has one. */
  taskFromCommitment: (clientId: number, claimId: number) => post<CommitmentTask>(`/api/clients/${clientId}/commitments/${claimId}/task`),

  thread: (id: number) => request<Thread>(`/api/conversations/${id}`),

  thumbsDown: (feature: string, key: string, down: boolean) =>
    post<DialAgreement>(`/api/modes/${encodeURIComponent(feature)}/would-have/thumbs-down`, { down, key }),

  today: () => request<Today>("/api/today"),

  todayLater: (key: string, undo = false) => post<Today>("/api/today/later", { key, undo }),
  todayLaterClear: () => post<Today>("/api/today/later", { all: true, undo: true }),

  todaySeen: () => post<Today>("/api/today/seen"),

  toggleSchedule: (id: number, enabled: boolean) =>
    request<Schedule>(`/api/schedules/${id}`, { body: JSON.stringify({ enabled }), method: "PATCH" }),

  /** Take back a reversible action from the last few minutes (section 15, R10). */
  undoAction: (actionId: number) => post<{ message: string; ok: boolean }>(`/api/undo/${actionId}`),

  updateBoardNote: (id: number, fields: { boardId?: number; color?: string; text?: string; x?: number; y?: number }) =>
    patch<BoardNote>(`/api/boards/notes/${id}`, fields),

  updateHeadsupDate: (id: number, edit: HeadsupDateEdit) => patch<HeadsupDates & { withdrawn: number }>(`/api/headsups/dates/${id}`, edit),
  updateProject: (id: number, fields: { instructions?: string; instructionsFile?: null | string; name?: string; transcriptRetentionDays?: null | number }) =>
    request<Project>(`/api/projects/${id}`, { body: JSON.stringify(fields), method: "PATCH" }),
  /**
   * Change any of a schedule's name, task, schedule spec or enabled flag. Editing in place
   * keeps `last_run`, which delete-and-recreate would lose.
   */
  /** Edit a named recipe. A 400 carries a message saying what to fix (too few steps, a name clash). */
  updateRecipe: (id: number, fields: { name?: string; steps?: string[]; when?: string }) =>
    patch<Recipe>(`/api/recipes/${id}`, fields),
  updateSchedule: (id: number, fields: { enabled?: boolean; name?: string; schedule?: string; task?: string }) =>
    request<Schedule>(`/api/schedules/${id}`, { body: JSON.stringify(fields), method: "PATCH" }),
  updateTask: (id: number, fields: { due?: null | string; notes?: string; projectId?: null | number; status?: "done" | "dropped" | "open"; title?: string }) =>
    patch<Task>(`/api/tasks/${id}`, fields),
  /**
   * Send one image up and get its id back.
   *
   * Raw bytes as the body rather than multipart, matching `dictate` above: there is exactly
   * one field, and the server hands the bytes straight to a sniffer. The filename rides in
   * the query string because it is a label, not data — the server sanitises it and names the
   * file on disk from a random id regardless.
   *
   * Uploading happens as soon as a file is chosen, not on send, so that attaching three
   * photos and then writing a question does not end in a wait.
   */
  uploadAttachment: (conversationId: number, file: Blob, name?: string) => {
    const params = new URLSearchParams({ conversationId: String(conversationId) });
    if (name) params.set("name", name);
    return request<Attachment>(`/api/attachments?${params}`, {
      body: file,
      headers: { "Content-Type": file.type || "application/octet-stream" },
      method: "POST",
    });
  },
  /**
   * Host a JPEG, or an MP4 or MOV, chosen in the post editor and get back its public address (src/instagram/media.ts).
   * "cover" is a Reel's cover, which has its own check: a JPEG of any shape.
   */
  uploadInstagramImage: (file: Blob, surface: "cover" | "feed" | "story") =>
    request<{ sha256: string; url: string }>(`/api/instagram/upload?${new URLSearchParams({ surface })}`, {
      body: file,
      // The server reads what the file is off its bytes; the type is only a label here.
      headers: { "Content-Type": file.type || "application/octet-stream" },
      method: "POST",
    }),
  /** The same for a Bluesky or Threads post: the file is checked against that platform's own limits (docs/SOCIAL.md). */
  uploadSocialMedia: (platform: SocialPlatform, file: Blob) =>
    request<{ sha256: string; url: string }>(`/api/social/${platform}/upload`, {
      body: file,
      headers: { "Content-Type": file.type || "application/octet-stream" },
      method: "POST",
    }),
  upsertClient: (fields: {
    email?: string;
    name: string;
    nextAction?: string;
    nextActionDue?: string;
    note?: string;
    site?: string;
    status?: string;
  }) => post<Client>("/api/clients", fields),

  visionStatus: () => request<VisionStatus>("/api/vision"),

  /** The voices learned from speakers you named, and whether voiceprints are on. */
  voices: () => request<{ enabled: boolean; voices: KnownVoice[] }>("/api/meetings/voices"),

  voiceStatus: () => request<VoiceStatus>("/api/voice"),
  /** One spoken reply's time to its first sound (src/senses/voice-timings.ts). */
  voiceTiming: (t: { client: "web"; ms: number; streamed: boolean; typed: boolean }) => post<{ ok: boolean }>("/api/voice/timing", t),
  /** Every way something can leave this machine, under the settings as they are now (src/ways-out.ts). */
  waysOut: () => request<WaysOut>("/api/ways-out"),
  wouldHave: (feature: string, days = 7) => request<WouldHave[]>(`/api/modes/${encodeURIComponent(feature)}/would-have?days=${days}`),
};
