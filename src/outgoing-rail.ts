/**
 * What a pinned run may put in a tool's arguments (M1.3; PLATFORM section 7, "Tool arguments").
 *
 * The pin (src/sensitivity.ts) governs model calls: a run that read mail goes to a local model, or to a cloud provider
 * accepted for mail. Until this, it governed nothing else, so the same run could send what it read out in a search
 * query, a page address, a remote MCP server's arguments, a weather place or a calendar title. The model is the party
 * being gated, and it chooses those arguments.
 *
 * So every tool declares where its argument text goes (`OUTGOING` below, or `Tool.outgoing` for a tool built at run
 * time, an MCP server's), and the broker asks `outgoingAsk` before a call is decided. When the run is pinned, the
 * declared text is non-empty, and the destination is neither local nor a provider accepted for every kind the run
 * holds, the owner's answer (2026-12-14, B7) is ASK: the call goes to the confirmation queue with the exact text on
 * its card. A chat turn pauses for it, as for any queued call; an unattended run (a schedule, a watcher, a helper)
 * has nobody to ask, so the call is refused with a reason the model can work around. A sealed run ("never leaves",
 * M1.4) asks too: a person may still send a search from it, knowingly, and no acceptance reaches it.
 *
 * Log-only first, behind `OUTGOING_ENFORCE` (src/config.ts, the `.env` value; NOT the "Outgoing text check" dial on the
 * Modes screen, which is already On at the author's host for D3 and would have made this ask from its first restart).
 * With it off nothing is blocked: each call that would have asked or been refused is written to `outgoing_asks`, a
 * local table, with the tool, destination, run, the field NAMES and their lengths, and the kinds the run held. Never
 * the text itself: the log is read more often than the call was meant to be. Read it with `npm run outgoing` or
 * `GET /api/outgoing-asks`.
 *
 * Since C7 (the same day) `profile.md` pins nearly every chat run with kind `profile`, so with enforcement on nearly
 * every web search would ask. That is why the log records the kinds: a week of it shows how many asks come from the
 * profile alone. Acceptance cannot clear those, because a search engine is never a provider. What to do about them
 * (keep asking, allow some destinations, or weigh the profile differently here) is the owner's call, made from that log.
 *
 * Fails closed: a declaration that throws reads as "sends everything in its arguments to somewhere unknown", and a
 * tool with no declaration at all is logged as `undeclared` and asks when enforced. test/outgoing-rail.test.mjs fails
 * when any registered tool has no declaration.
 */
import { OUTGOING_ENFORCE, TAVILY_API_KEY, WEB_SEARCH_ORDER } from "./config.ts";
import { isAccepted, providersAtHost } from "./acceptance.ts";
import { argumentStrings } from "./outgoing.ts";
import { addressLooksLocal } from "./providers.ts";
import { pinOf } from "./sensitivity.ts";
import { rawDb } from "./memory/store.ts";
import type { OutgoingDecl, Policy, Tool } from "./types.ts";

export type { Outgoing, OutgoingDecl } from "./types.ts";

const str = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : String(v));
/** Only the fields that hold text: an absent argument sends nothing. */
const only = (o: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, str(v)]).filter(([, v]) => v.trim() !== ""));
/** An address the way site_audit and web_read take it: a bare host is https. */
const asUrl = (v: unknown): string => {
  const s = str(v).trim();
  return s && !/^[a-z][a-z0-9+.-]*:/i.test(s) ? `https://${s}` : s;
};
const none = (why: string): OutgoingDecl => ({ none: why });

const LOCAL_DISK = "reads or writes files on this machine";
const LOCAL_DB = "reads or writes AgentSpine's own database on this machine";
const LOCAL_MODEL = "its text goes only to a model, under the model rail (src/router.ts), which already obeys the pin";
/**
 * The study tools ask a model whose sensitivity follows the TOPIC (private when it is in a project; src/study/roles.ts),
 * not the run's pin, so a pinned run's words in an answer or a note can reach a cloud model through them. Declared as
 * going out until study passes the run's rail; a topic in a project is local, which this cannot see, so it over-asks.
 */
const STUDY = "the study model (its privacy follows the topic, not this run)";
const STUDY_STORED = "sends the study model only the stored topic and its material, no text this run wrote";
const study = (...names: string[]): OutgoingDecl => ({ fields: (a) => only(Object.fromEntries(names.map((n) => [n, a?.[n]]))), to: () => STUDY });
/** The first provider in WEB_SEARCH_ORDER that can answer: Tavily with a key, else the browser's DuckDuckGo page. */
const WEB_SEARCH = (): string => {
  for (const name of WEB_SEARCH_ORDER) {
    if (name === "tavily" && TAVILY_API_KEY) return "https://api.tavily.com/";
    if (name === "browser") return "https://duckduckgo.com/";
  }
  return "the web search provider";
};
const GEOCODER = "https://geocoding-api.open-meteo.com/";

/**
 * Every built-in tool, by name. One table and not a field on each tool so the whole answer to "what can a run send,
 * and where" reads in one place (the M1.15 read had to assemble it by hand), and so a tool whose file another change
 * owns is still declared. Checked against the live registry by test/outgoing-rail.test.mjs both ways.
 */
export const OUTGOING: Readonly<Record<string, OutgoingDecl>> = {
  board_add: none(LOCAL_DB),
  board_read: none(LOCAL_DB),
  board_update: none(LOCAL_DB),
  browser: {
    fields: (a) => (a?.action === "navigate" ? only({ url: a.url }) : a?.action === "type" || a?.action === "submit" ? only({ text: a.text }) : {}),
    // Typed text goes to whatever page is open, which the call does not name: never local, never a provider.
    to: (a) => (a?.action === "navigate" ? asUrl(a.url) : a?.action === "type" || a?.action === "submit" ? "the page open in the browser" : null),
  },
  calendar_find: { fields: (a) => only({ query: a?.query }), to: () => "Google Calendar" },
  calendar_upcoming: none("asks Google for a time window; no text a run wrote"),
  calendar_write: { fields: (a) => only({ description: a?.description, title: a?.title }), to: () => "Google Calendar" },
  client_list: none(LOCAL_DB),
  client_upsert: none(LOCAL_DB),
  commands_list: none(LOCAL_DB),
  conversation_detail: none(LOCAL_DB),
  date_remember: none(LOCAL_DB),
  digest: none(LOCAL_DB),
  // A file in the drafts folder unless a switch sends it to Google (src/tools/draft.ts `destination`). The tool also
  // keeps a work-context draft a file whatever the switch says; this cannot see that, so such a call may ask needlessly.
  draft: {
    fields: (a) => (a?.kind === "event" ? only({ body: a.body, location: a.location, subject: a.subject }) : only({ body: a?.body, subject: a?.subject, to: a?.to })),
    to: (a, p) =>
      (a?.kind === "email" || a?.kind === "email_reply") && p?.drafts?.gmail === true
        ? "Gmail (a draft in your account)"
        : a?.kind === "event" && p?.drafts?.calendar
          ? "Google Calendar (a draft event)"
          : null,
  },
  edit_file: none(LOCAL_DISK),
  find_past_output: none(LOCAL_DB),
  generate_image: {
    exempt: "the tool puts the model rail on its prompt itself (guardAddress): a private prompt never reaches a cloud image service",
    fields: (a) => only({ prompt: a?.prompt }),
    to: () => "the image service",
  },
  git_status: none(LOCAL_DISK),
  // A push sends commits, whose text is in the repository and not in these arguments; this rail sees only the branch.
  // What a commit holds is the build loop's question (docs/archive/PLAN-build-loop.md), not this one.
  git_write: { fields: (a) => (a?.verb === "push" ? only({ branch: a.branch }) : {}), to: (a) => (a?.verb === "push" ? "the repository's git remote" : null) },
  gmail_search: { fields: (a) => only({ query: a?.query }), to: () => "Gmail (a search of your account)" },
  gmail_triage: { fields: (a) => (a?.action === "label" || a?.action === "unlabel" ? only({ label: a.label }) : {}), to: () => "Gmail (a label in your account)" },
  gmail_unsubscribe: none("sends Google's own message ids, and the sender's unsubscribe request carries nothing a run wrote"),
  harness_status: none(LOCAL_DB),
  headsup_kind_set: none(LOCAL_DB),
  headsup_status: none(LOCAL_DB),
  instagram_approve: {
    exempt: "a person approves the exact content, and the tools take a row id, never content (docs/INSTAGRAM.md)",
    fields: () => ({}),
    to: () => "Instagram",
  },
  instagram_insights: none("asks Instagram for numbers about your own posts; no text a run wrote"),
  instagram_publish: {
    exempt: "a person approves the exact content, and the tools take a row id, never content (docs/INSTAGRAM.md)",
    fields: () => ({}),
    to: () => "Instagram",
  },
  instagram_status: none(LOCAL_DB),
  knowledge_claims: none(LOCAL_DB),
  knowledge_search: none("searches the local index; its embedding call is under the endpoint rail (guardEndpoint)"),
  list_dir: none(LOCAL_DISK),
  look_at_file: none(LOCAL_MODEL),
  look_at_image: none(LOCAL_MODEL),
  mac_control: {
    // Mail and Messages send to people; the other actions write to apps on this Mac.
    fields: (a) =>
      a?.action === "send_mail"
        ? only({ body: a.body, subject: a.subject, to: a.to })
        : a?.action === "send_message"
          ? only({ text: a.text, to: a.to })
          : {},
    to: (a) => (a?.action === "send_mail" ? "an email from Apple Mail" : a?.action === "send_message" ? "a message from Messages" : null),
  },
  make_dir: none(LOCAL_DISK),
  meeting_list: none(LOCAL_DB),
  meeting_tag: none(LOCAL_DB),
  memory_recall: none("searches the local store; its embedding call is under the endpoint rail (guardEndpoint)"),
  memory_save: none("stores locally; its embedding call is under the endpoint rail (guardEndpoint)"),
  // No arguments; it asks huggingface.co for public listings and for LOCAL_MODEL's repo, which is config, not run text.
  mlx_fit_models: none("takes no arguments: public model listings for the configured LOCAL_MODEL"),
  move_file: none(LOCAL_DISK),
  notify: {
    exempt: "the owner accepts that a push carries its text to the phone's push service (M1.15 B6, 2026-12-14)",
    fields: (a) => only({ body: a?.body, title: a?.title }),
    to: () => "a push notification",
  },
  profile_gaps: none(LOCAL_MODEL),
  profile_save: none(LOCAL_DB),
  propose_change: none(LOCAL_DB),
  read_file: none(LOCAL_DISK),
  read_more: none(LOCAL_DB),
  recall_output: none(LOCAL_DB),
  recipe_list: none(LOCAL_DB),
  recipe_save: none(LOCAL_DB),
  recipe_use: none(LOCAL_DB),
  report_problem: none(LOCAL_DB),
  // A declared command, by name; what the command itself reaches is the command's (B5), not argument text from here.
  run_command: none("runs a command the policy declares, by name; the run supplies no text to it"),
  scaffold_ios_app: none(LOCAL_DISK),
  schedule_create: none(LOCAL_DB),
  schedule_delete: none(LOCAL_DB),
  schedule_list: none(LOCAL_DB),
  schedule_update: none(LOCAL_DB),
  search_files: none(LOCAL_DISK),
  site_audit: { fields: (a) => only({ url: asUrl(a?.url) }), to: (a) => asUrl(a?.url) },
  source_read: none(LOCAL_DB),
  sources_list: none(LOCAL_DB),
  state_get: none(LOCAL_DB),
  state_set: none(LOCAL_DB),
  study_answer: study("answer"),
  study_cards: study("answer", "front", "back", "notes"),
  study_check: study("task", "work"),
  study_diagnose: none(STUDY_STORED),
  study_explain: study("concept", "stuck", "task"),
  study_interview: study("answers"),
  study_listen: study("verbal", "written", "visual", "source"),
  study_map: none(STUDY_STORED),
  study_quiz: none(STUDY_STORED),
  // It searches the web for the topic (src/study/resources.ts), so the topic's words are a search query.
  study_resources: { fields: (a) => only({ subject: a?.subject, topic: a?.topic }), to: WEB_SEARCH },
  study_spar: study("scenario", "persona", "answer"),
  study_topic: none(LOCAL_DB),
  style_for: none(LOCAL_DB),
  style_learn: none(LOCAL_MODEL),
  subagent: none("starts a run on this machine, under the same pin and this same rail"),
  focus_review: none(LOCAL_DB),
  goal_save: none(LOCAL_DB),
  task_add: none(LOCAL_DB),
  task_done: none(LOCAL_DB),
  task_list: none(LOCAL_DB),
  task_update: none(LOCAL_DB),
  time_log: none(LOCAL_DB),
  time_report: none(LOCAL_DB),
  tool_help: none(LOCAL_DB),
  // With no place named it uses the one in settings, which no run wrote; a named place goes to the geocoder.
  weather: { fields: (a) => only({ location: a?.location }), to: () => GEOCODER },
  weather_alerts: { fields: (a) => only({ location: a?.location }), to: () => GEOCODER },
  web_read: { fields: (a) => only({ url: a?.url }), to: (a) => asUrl(a?.url) },
  web_search: { fields: (a) => only({ query: a?.query }), to: WEB_SEARCH },
  write_file: none(LOCAL_DISK),
};

/** A tool's declaration: its own field first (an MCP tool's), then the table. Undefined when it has none. */
export const declarationOf = (name: string, tool?: Pick<Tool, "outgoing">): OutgoingDecl | undefined => tool?.outgoing ?? OUTGOING[name];

/** What one call sends, resolved: where to, and the exact text by field. Null when nothing leaves or it is exempt. */
export interface OutgoingCall {
  destination: string;
  fields: Record<string, string>;
  host: null | string;
  local: boolean;
  /** No declaration at all, or one that threw: every string argument, to somewhere unknown. */
  undeclared: boolean;
}

const resolve = (to: string): Pick<OutgoingCall, "destination" | "host" | "local"> => {
  if (/^https?:\/\//i.test(to)) {
    try {
      const u = new URL(to);
      return { destination: u.host.toLowerCase(), host: u.host.toLowerCase(), local: addressLooksLocal(to) };
    } catch {
      /* not a URL after all: a name, never local */
    }
  }
  return { destination: to, host: null, local: false };
};

/** The call as the rail sees it. Never throws. */
export const outgoingCall = (name: string, tool: Pick<Tool, "outgoing"> | undefined, args: unknown, policy?: Policy): null | OutgoingCall => {
  const decl = declarationOf(name, tool);
  const unknown = (): OutgoingCall => ({ destination: "an undeclared destination", fields: argumentStrings(args), host: null, local: false, undeclared: true });
  if (!decl) return unknown();
  if ("none" in decl || decl.exempt) return null;
  try {
    const to = decl.to(args, policy);
    if (to == null) return null;
    const fields = decl.fields(args, policy);
    if (!Object.keys(fields).length) return null;
    return { ...resolve(to), fields, undeclared: false };
  } catch {
    return unknown();
  }
};

/** What the rail decided about a call that leaves a pinned run. */
export interface OutgoingAsk extends OutgoingCall {
  /** What happens: asked (queued), refused (unattended), or, with enforcement off, what would have. */
  action: "asked" | "refused" | "would ask" | "would refuse";
  kinds: string[];
  sealed: boolean;
}

/**
 * Whether a provider at the destination's host is accepted for every kind the run holds. A search engine or a page is
 * never a provider; this matters only for a remote MCP server or a page on a provider's own host.
 */
const acceptedHere = (host: null | string, kinds: readonly string[], sealed: boolean): boolean => {
  if (sealed || host == null || !kinds.length) return false;
  return providersAtHost(host).some((p) => kinds.every((k) => isAccepted(p, k)));
};

/**
 * The broker's question for one call: null when it goes ahead as before (the run is not pinned, nothing in the
 * arguments leaves, the destination is local, exempt or accepted), else what the rail does about it. `enforce` is
 * passed in by the broker, so a test can show both halves without restarting.
 */
export const outgoingAsk = (
  name: string,
  tool: Pick<Tool, "outgoing"> | undefined,
  args: unknown,
  rootRunId: null | number,
  conversational: boolean,
  policy?: Policy,
  enforce: boolean = OUTGOING_ENFORCE,
): null | OutgoingAsk => {
  const pin = pinOf(rootRunId);
  if (!pin) return null;
  const call = outgoingCall(name, tool, args, policy);
  if (!call || call.local) return null;
  const kinds = [...pin.kinds];
  if (acceptedHere(call.host, kinds, pin.neverLeaves)) return null;
  const action = conversational ? (enforce ? "asked" : "would ask") : enforce ? "refused" : "would refuse";
  return { ...call, action, kinds, sealed: pin.neverLeaves };
};

rawDb.exec(`CREATE TABLE IF NOT EXISTS outgoing_asks (
  id INTEGER PRIMARY KEY,
  ts TEXT NOT NULL,
  run_id INTEGER,
  root_run_id INTEGER,
  tool TEXT NOT NULL,
  destination TEXT NOT NULL,
  action TEXT NOT NULL,
  fields TEXT NOT NULL,
  kinds TEXT NOT NULL,
  sealed INTEGER NOT NULL DEFAULT 0,
  undeclared INTEGER NOT NULL DEFAULT 0
)`);
rawDb.exec("CREATE INDEX IF NOT EXISTS outgoing_asks_ts ON outgoing_asks (ts)");

/**
 * Write one decision down: field names and their lengths, never their text. Never throws: the log is for review, and
 * a failed write must not change what the call does.
 */
export const logOutgoingAsk = (ask: OutgoingAsk, tool: string, runId: null | number, rootRunId: null | number): void => {
  try {
    const lengths = Object.fromEntries(Object.entries(ask.fields).map(([k, v]) => [k, v.length]));
    rawDb
      .prepare("INSERT INTO outgoing_asks (ts, run_id, root_run_id, tool, destination, action, fields, kinds, sealed, undeclared) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run(new Date().toISOString(), runId, rootRunId, tool, ask.destination, ask.action, JSON.stringify(lengths), JSON.stringify(ask.kinds), ask.sealed ? 1 : 0, ask.undeclared ? 1 : 0);
  } catch (err) {
    console.warn(`[outgoing-rail] could not log a ${ask.action} for ${tool}: ${err instanceof Error ? err.message : String(err)}`);
  }
};

export interface OutgoingAskRow {
  action: string;
  destination: string;
  fields: Record<string, number>;
  id: number;
  kinds: string[];
  rootRunId: null | number;
  runId: null | number;
  sealed: boolean;
  tool: string;
  ts: string;
  undeclared: boolean;
}

/** The last `days` of the log, for the review: counts by tool, destination and kinds, and the newest rows. */
export const outgoingAskReview = (days = 7, limit = 50): {
  byTool: { action: string; destination: string; kinds: string; n: number; tool: string }[];
  days: number;
  enforce: boolean;
  rows: OutgoingAskRow[];
  total: number;
} => {
  const d = Math.min(90, Math.max(1, Math.floor(Number(days)) || 7));
  const since = new Date(Date.now() - d * 86_400_000).toISOString();
  const byTool = rawDb
    .prepare("SELECT tool, destination, action, kinds, COUNT(*) AS n FROM outgoing_asks WHERE ts >= ? GROUP BY tool, destination, action, kinds ORDER BY n DESC")
    .all(since) as unknown as { action: string; destination: string; kinds: string; n: number; tool: string }[];
  const rows = (
    rawDb.prepare("SELECT * FROM outgoing_asks WHERE ts >= ? ORDER BY id DESC LIMIT ?").all(since, Math.min(500, Math.max(1, limit))) as unknown as Record<string, any>[]
  ).map((r) => ({
    action: String(r.action),
    destination: String(r.destination),
    fields: JSON.parse(String(r.fields)) as Record<string, number>,
    id: Number(r.id),
    kinds: JSON.parse(String(r.kinds)) as string[],
    rootRunId: r.root_run_id ?? null,
    runId: r.run_id ?? null,
    sealed: r.sealed === 1,
    tool: String(r.tool),
    ts: String(r.ts),
    undeclared: r.undeclared === 1,
  }));
  const total = (rawDb.prepare("SELECT COUNT(*) AS n FROM outgoing_asks WHERE ts >= ?").get(since) as unknown as { n: number }).n;
  return { byTool, days: d, enforce: OUTGOING_ENFORCE, rows, total };
};

/** The fixed reason on a card this rail queued (src/broker.ts `whyQueued`); the decision card keys on it. */
export const OUTGOING_ASK_REASON = "This run holds private material, and this would send text from it off this machine.";

/** The text a run is told when its call was refused for want of a person to ask. */
export const outgoingRefusal = (ask: OutgoingAsk): string =>
  `DENIED: this run holds private material (${ask.sealed ? "from a project marked never leaves" : ask.kinds.join(", ")}), and this call would send ` +
  `${Object.keys(ask.fields).join(" and ")} to ${ask.destination}. Nobody is here to approve that, so it was not sent. ` +
  `Carry on without it; if the result needs it, say in your answer what you would have looked up.`;
