/**
 * agentspine dashboard backend: a zero-dependency JSON API + the job scheduler, in one
 * long-lived Node process. Binds to 127.0.0.1 only.
 *
 *   npm run dashboard
 *
 * Responsibilities:
 *   - Serve /api/* (runs, traces, audit, confirmations, RAG memory, policy, schedules).
 *   - Run the scheduler: every 60s, run any enabled schedule that is due, serialized
 *     through the shared queue so cycles never overlap on the local model.
 *   - Optionally serve a static frontend from ./public (for the no-build UI option). A
 *     separate frontend (e.g. Next.js on :3000) can call this API cross-origin instead;
 *     CORS is allowed for localhost.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadAgents } from "./agents.ts";
import { buildDiff, listBuilds } from "./builds.ts";
import { capsProblem, cloudUsage } from "./cloud-cap.ts";
import { loadPolicy } from "./config.ts";
import { syncMcpTools } from "./mcp/register.ts";
import { probeModelHost } from "./model-probe.ts";
import { audioPath, deleteAudio, pruneAudio } from "./meetings/audio.ts";
import { answerWorkItem, fileQueuedItems } from "./meetings/extract.ts";
import { cardsFor } from "./meetings/context.ts";
import * as meetings from "./meetings/session.ts";
import * as meetingStore from "./meetings/store.ts";
import {
  cancelDictation,
  dictationStatus,
  startDictation,
  stopDictation,
  transcribeUpload,
} from "./senses/dictate.ts";
import { listDevices } from "./senses/listen.ts";
import { parseTiming, recordTiming, summarizeTimings } from "./senses/voice-timings.ts";
import { listenForTurn, listenForWake, planSpeech, planSpeechNext, speak, voiceStatus } from "./senses/voice.ts";
import { whisperStatus } from "./meetings/whisper.ts";
import { converterStatus } from "./projects/extract.ts";
import { indexProject, indexSource } from "./projects/ingest.ts";
import * as projects from "./projects/store.ts";
import { checkWorkspaceFile } from "./projects/workspace.ts";
import { deleteItem as deleteInboxItem, fileItem as fileInboxItem, ingestFile, fileVia, ingestPaste, pasteVia, reprocess as reprocessInboxItem, scanWatchDir } from "./inbox/intake.ts";
import * as inboxStore from "./inbox/store.ts";
import * as briefs from "./knowledge/briefs.ts";
import { clientCommitments, closeMeeting, closeoutState, parsePlan, previewCloseout, taskForReviewedCommitment } from "./knowledge/closeout.ts";
import { saveRunbook } from "./knowledge/runbook.ts";
import * as knowledge from "./knowledge/store.ts";
import { retentionRules } from "./knowledge/retention.ts";
import { coverageView, sourcesWithHealth } from "./projects/coverage.ts";
import type { CoverageRecord } from "./projects/coverage.ts";
import { EVIDENCE_FILTERS, searchFiltered } from "./knowledge/retrieval.ts";
import type { EvidenceFilter } from "./knowledge/retrieval.ts";
import { extractClaims, inboxItemText, normalizeMeeting } from "./knowledge/extract.ts";
import { ocrAvailable } from "./inbox/ocr.ts";
import {
  readAttachment,
  removeAttachment,
  storeImage,
  sweepOrphanedAttachments,
  sweepUnsentAttachments,
  UnsupportedImageError,
} from "./attachments.ts";
import { runTask, startTask } from "./runner.ts";
import { focusAction, focusView } from "./focus.ts";
import { prepareNext } from "./focus-prep.ts";
import { tickSchedules } from "./scheduler.ts";
import { requestStop } from "./stop.ts";
import {
  AUDIT_RETENTION_DAYS,
  CONFIRM_EXPIRE_AFTER_MIN,
  CONFIRM_SWEEP_MS,
  DICTATION_ENABLED,
  DICTATION_MAX_BYTES,
  MEETING_IMPORT_MAX_BYTES,
  IMAGES_DIR,
  MEETING_COACH_ENABLED,
  NOTE_MEMORY_MAX,
  RUN_RETENTION_DAYS,
  TRACE_RETENTION_DAYS,
  TRANSCRIPT_RETENTION_DAYS,
} from "./config.ts";
import { describeTiers, PROVIDERS, tierConfig, visionConfigured } from "./tiers.ts";
import { clearProvider } from "./provider-state.ts";
import { cancelTest, lastTest, neverAnswered, startTest } from "./provider-test.ts";
import { providersView } from "./provider-view.ts";
import { waysOut } from "./ways-out.ts";
import type { Tier } from "./tiers.ts";
import { hasEnded, replay, subscribe } from "./events.ts";
import type { RunEvent } from "./events.ts";
import { queueStatus } from "./queue.ts";
import { approveConfirmation, rejectConfirmation, sweepConfirmations } from "./confirmations.ts";
import { applyProposal, promotionProposals, proposalDiff } from "./learn/promote.ts";
import { acceptanceView, providerHost, setAcceptance } from "./acceptance.ts";
import { notify, pushConfigured, remoteApprovalConfigured } from "./notify.ts";
import { clearLater, markLooked, readToday, setLater } from "./today.ts";
import { readSpine } from "./day-line.ts";
import { decisionCard } from "./decision-card.ts";
import { undoAction, undoOffers } from "./undo.ts";
import { listDue, listPeople, listUnplaced, readPerson } from "./knowledge/people.ts";
import { readProjectPage } from "./knowledge/project-page.ts";
import { sourcesForRuns } from "./knowledge/sources.ts";
import { addMark, around, deleteMark, historyFor, listMarks } from "./meetings/moments.ts";
import { bannersAfter, latestOutboxId, markOutcome, pruneOutbox, releaseHeld } from "./outbox.ts";
import { proposeSchedulesOff } from "./outbox-learn.ts";
import { answerMessage, buildReview, recordWish, sendWeeklyReview } from "./outbox-review.ts";
import { outgoingAskReview } from "./outgoing-rail.ts";
import { answerLesson, openLessons } from "./learn/lessons.ts";
import { answerRetro, openRetroProposals, runRetro } from "./learn/retro.ts";
import { runWeeklyLearners } from "./learn/weekly.ts";
import { deleteVoice, dismissSuggestion, listVoices } from "./meetings/voiceprints.ts";
import { VOICEPRINTS_ENABLED } from "./config.ts";
import { answerAfterCheck, openAfterChecks, queueRestore, scheduleHistory } from "./learn/versions.ts";
import { hasToken as instagramHasToken, tick as instagramTick } from "./instagram/index.ts";
import { credentialLine as socialCredentialLine, hasCredential as socialHasCredential, tick as socialTick } from "./social/index.ts";
import { editPost as editSocialPost, maxFileBytes as socialMaxFileBytes } from "./social/edit.ts";
import { plannedPosts } from "./social/planned.ts";
import * as socialQueue from "./social/queue.ts";
import { CALENDAR_SYNC, CLOSED_ON_SCREEN, PLATFORMS as SOCIAL_PLATFORMS } from "./social/rules.ts";
import type { Platform as SocialPlatform } from "./social/rules.ts";
import { modeOf as socialModeOf } from "./social/runner.ts";
import { createCalendarSync, googleWriteSignedIn, reportLine as socialCalendarLine, configOf as socialCalendarConfig } from "./social/calendar.ts";
import * as igEdit from "./instagram/edit.ts";
import * as igMedia from "./instagram/media.ts";
import { COVER_MAX_BYTES as IG_COVER_MAX_BYTES, MAX_BYTES_BY_SURFACE as IG_MAX_BYTES, MEDIA_SWEEP_EVERY_MS, MEDIA_SWEEP_FIRST_MS } from "./instagram/rules.ts";
import * as igQueue from "./instagram/queue.ts";
import { INTERVAL_HOURS as CHECKIN_INTERVAL_HOURS } from "./checkin/rules.ts";
import { shownLabels, sortInbox, sweepInboxSort } from "./checkin/buckets.ts";
import { queueReply, realSortDeps } from "./checkin/buckets-deps.ts";
import { previewCheckin, runCheckin, sweepCheckin } from "./checkin/run.ts";
import * as checkinStore from "./checkin/store.ts";
import { pruneHeadsup } from "./headsup/prune.ts";
import { asBundleId, defaultApnsEnv, sendPush } from "./push/apns.ts";
import { APNS_ENABLED, DASHBOARD_PORT, DASHBOARD_PUBLIC_URL, MAC_BANNER } from "./config.ts";
import { pushDetail as checkinPushDetail } from "./checkin/settings.ts";
import { listFeatureForms, saveFeatureSecrets, saveFeatureSettings } from "./feature-settings.ts";
import { checkinMode, inboxSortMode, listDials, setMode } from "./modes.ts";
import { agreement, clampDays, isWatched, setThumbsDown, wouldHave } from "./modes-watch.ts";
import { INBOX_MAX_BYTES, INBOX_WATCH_DIR } from "./config.ts";
import { BASE, CLOUD_BASE_URL, LOCAL_BASE_URL, VISION_MAX_BYTES, VISION_MAX_IMAGES, VISION_MODEL } from "./config.ts";
import * as store from "./memory/store.ts";
import { aboutRun, followUpFor, startFollowUp } from "./followup.ts";
import { planFromActions } from "./plan.ts";
import { isDeliverable, listDeliverables } from "./deliverables.ts";
import { projectWriteDir, writeFile, WRITE_EXTENSIONS } from "./tools/write-file.ts";
import { addTask, deleteTask, getTask, listTasks, updateTask } from "./tasks/store.ts";
import { sweepDueTasks } from "./tasks/sweep.ts";
import * as boards from "./boards/store.ts";
import * as headsupDates from "./headsup/dates.ts";
import * as headsupLedger from "./headsup/ledger.ts";
import { planMorning } from "./headsup/index.ts";
import { readImage } from "./headsup/research/cards.ts";
import { RESEARCH_KINDS, researchHeadsup, startResearch } from "./headsup/research/run.ts";
import { runMorningHeadsup, sweepHeadsup } from "./headsup/morning.ts";
import { sweepWatches } from "./headsup/watch/loop.ts";
import { isQuietNow, updatePrefs } from "./headsup/prefs.ts";
import { prefsForClient } from "./headsup/prefs-view.ts";
import { enableWatch } from "./headsup/watch/enable.ts";
import { withdrawReminders } from "./headsup/reminders-store.ts";
import { startSequence } from "./headsup/sequence.ts";
import { createDeviceThreads, deviceRoute, deviceTokenProblem } from "./device-door.ts";
import { crossSiteRefusal, isOwnOrigin } from "./http-guard.ts";
import { sweepDueCards } from "./study/sweep.ts";
import { clientView, outreachTask, parsePastedList, rankProspects } from "./clients/prospects.ts";
import { deleteClient, findClient, fmtMinutes, listClients, listTime, setClientAudit, setClientProject, timeReport, upsertClient } from "./clients/store.ts";
import { runSiteAudit } from "./tools/site-audit.ts";
import { ensureMorningBrief } from "./briefing.ts";
import { pruneSources } from "./research/sources.ts";
import { parseWhen } from "./tasks/when.ts";
import { rawDb } from "./memory/store.ts";
import { confirmMemory, dedupeMemories, deleteMemory, fixMemory, keepMemoryLocal, listMemories, pruneMemories } from "./memory/rag.ts"; // also ensures the memories table exists
import { summarizeConversation, summarizeIdleConversations } from "./memory/summarize.ts";
import { deleteRecipe, listRecipes, updateRecipe } from "./recipes/store.ts";
import * as styleStore from "./styles/store.ts";
import { overview } from "./overview.ts";
import { acceptQuestion, dismissQuestion, findMeetingQuestions, listQuestions } from "./study/meeting-questions.ts";
import { dueForScreen, reviewWithRecall, studyOverview } from "./study/review.ts";

const PORT = DASHBOARD_PORT;
// Default binds localhost only. Set DASHBOARD_HOST=0.0.0.0 to reach it from other machines
// on the LAN — but only with a DASHBOARD_TOKEN set (enforced below), because the API can run
// the agent, approve actions, and read your mail/calendar traces.
const HOST = process.env.DASHBOARD_HOST ?? "127.0.0.1";
const TOKEN = process.env.DASHBOARD_TOKEN ?? "";
// Compared as SHA-256 digests so both sides are 32 bytes: timingSafeEqual needs equal lengths, and a
// length check before it would say how long the token is. Hashed once here, the offered one per request.
const TOKEN_DIGEST = createHash("sha256").update(TOKEN).digest();
const tokenMatches = (offered: string): boolean => timingSafeEqual(createHash("sha256").update(offered).digest(), TOKEN_DIGEST);
// The narrow key a voice device carries, and the loopback port that takes nothing else (src/device-door.ts).
const DEVICE_TOKEN_RAW = process.env.DEVICE_TOKEN ?? "";
const DEVICE_TOKEN_PROBLEM = deviceTokenProblem(DEVICE_TOKEN_RAW, TOKEN);
const DEVICE_TOKEN = DEVICE_TOKEN_PROBLEM ? "" : DEVICE_TOKEN_RAW;
const DEVICE_TOKEN_DIGEST = createHash("sha256").update(DEVICE_TOKEN).digest();
const deviceTokenMatches = (offered: string): boolean =>
  DEVICE_TOKEN !== "" && timingSafeEqual(createHash("sha256").update(offered).digest(), DEVICE_TOKEN_DIGEST);
const DEVICE_PORT = Number(process.env.DEVICE_PORT ?? 0);
const deviceThreads = createDeviceThreads();

/**
 * The GET routes that take the token as `?token=` (M0.3). Each is one the browser fetches by itself,
 * where nothing can attach the header: the two EventSource streams, the meeting recording's <audio>,
 * and the <img> of an attachment or a heads-up's product photo (web/src/lib/api.ts: runStreamUrl,
 * meetingStreamUrl, meetingAudioUrl, attachmentUrl, authedPath). Everything else wants the header,
 * so a token copied out of an image URL, or a tool that opened the dashboard with one in the address,
 * cannot POST to the approval queue or read the settings. A new route the web client loads by URL
 * goes here and in test/dashboard-auth.test.mjs, or it 401s once the token is set. The apps always
 * send the header.
 */
const queryTokenAllowed = (method: string, seg: string[]): boolean =>
  method === "GET" &&
  ((seg[1] === "runs" && seg.length === 4 && seg[3] === "stream") ||
    (seg[1] === "meetings" && seg.length === 3 && seg[2] === "stream") ||
    (seg[1] === "meetings" && seg.length === 4 && seg[3] === "audio") ||
    (seg[1] === "attachments" && seg.length === 3) ||
    (seg[1] === "headsups" && seg.length === 4 && seg[2] === "images"));
const IS_LOCAL = HOST === "127.0.0.1" || HOST === "localhost";
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");

// --- tiny http helpers ---
type Res = http.ServerResponse;

/**
 * Rate limiting — SPEC §3 requires it before the API is reachable beyond localhost.
 *
 * Fixed windows in memory, keyed by client IP. Two buckets with very different jobs:
 * the general one stops a broken client or a scan from hammering the API, while the
 * approval one is the real security control — it's what keeps a leaked-topic attacker
 * from brute-forcing a 24-byte approval token. (At 20 guesses a minute that search is
 * hopeless, which is the point.) In-memory is the right scope: this state is worthless
 * across restarts, and persisting it would just add a write per request.
 */
const RATE_LIMITS = {
  api: { max: 240, windowMs: 60_000 },
  // Everything that offers a device token or comes in by the device door. Its own bucket because behind
  // Funnel every caller arrives from 127.0.0.1: sharing "api" would let a stranger's flood lock the
  // dashboard on this machine out. A voice turn is about six requests.
  device: { max: 120, windowMs: 60_000 },
  approval: { max: 20, windowMs: 60_000 },
};
const buckets = new Map<string, { count: number; resetAt: number }>();

const rateOk = (ip: string, kind: keyof typeof RATE_LIMITS): boolean => {
  const { max, windowMs } = RATE_LIMITS[kind];
  const key = `${kind}:${ip}`;
  const nowMs = Date.now();
  const b = buckets.get(key);
  if (!b || nowMs > b.resetAt) {
    buckets.set(key, { count: 1, resetAt: nowMs + windowMs });
    return true;
  }
  b.count++;
  return b.count <= max;
};

// Keep the map from growing without bound on a long-lived process.
setInterval(() => {
  const nowMs = Date.now();
  for (const [k, v] of buckets) if (nowMs > v.resetAt) buckets.delete(k);
}, 300_000).unref();

const clientIp = (req: http.IncomingMessage): string => req.socket.remoteAddress ?? "unknown";

const cors = (req: http.IncomingMessage, res: Res) => {
  const origin = req.headers.origin ?? "";
  // Only this server's own origin (M1.15). Any localhost port used to be let in, which let any page served from
  // this machine read the API's answers (traces, mail) as well as send to it. The Vite dev client is proxied.
  if (isOwnOrigin(origin, PORT)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Dashboard-Token, X-Approval-Token");
  }
};

/**
 * Whether the Cloud tier exists, and where it points, for the thread inspector. When it is not
 * configured a thread pinned to Cloud quietly runs on the local model (see `resolveTier`), so
 * the app needs this to say so. Model and host are not secrets; the key never leaves config.
 */
const cloudStatus = (): { configured: boolean; host: null | string; model: null | string } => {
  const deep = tierConfig("deep");
  if (!deep.configured) return { configured: false, host: null, model: null };
  let host: null | string = null;
  try {
    host = new URL(CLOUD_BASE_URL).hostname;
  } catch {
    /* an unparseable URL just has no host to show */
  }
  return { configured: true, host, model: deep.model };
};

// A message's client id (M0.11): a UUID in either case from every client today, with room for another token of
// the same shape. Capped because it is a stored, indexed column.
const CLIENT_MESSAGE_ID = /^[A-Za-z0-9_-]{8,64}$/;

const sendJson = (res: Res, status: number, body: unknown) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

const readBody = (req: http.IncomingMessage): Promise<any> =>
  new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    });
  });

/**
 * Read a request body as bytes, refusing anything over `limit`.
 *
 * `readBody` above accumulates into a string with no ceiling, which is survivable for JSON
 * typed by a human and not for an audio upload. This destroys the request as soon as the cap
 * is passed rather than buffering the whole thing and complaining afterwards.
 */
export class TooLargeError extends Error {}

const readBinary = (req: http.IncomingMessage, limit: number): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    let chunks: Buffer[] = [];
    let size = 0;
    let drained = 0;
    let over = false;

    req.on("data", (c: Buffer) => {
      if (over) {
        // Keep reading, discard, and only give up if the sender is clearly not stopping.
        //
        // Two wrong versions of this came first. Destroying the socket on the first
        // oversized byte means the client sees a dropped connection instead of the sentence
        // explaining what happened — a response cannot travel down a socket already torn
        // down. Rejecting immediately but *not* draining is no better: Node will not flush
        // the response while the request body is still arriving, so the client gets a reset.
        // Reading the rest to nowhere costs bandwidth on a LAN and buys a legible 413.
        drained += c.length;
        if (drained > limit) req.destroy();
        return;
      }
      size += c.length;
      if (size > limit) {
        over = true;
        chunks = [];
        return;
      }
      chunks.push(c);
    });

    req.on("end", () => {
      if (over) reject(new TooLargeError(`upload exceeds ${Math.round(limit / 1024 / 1024)} MB`));
      else resolve(Buffer.concat(chunks));
    });
    req.on("error", reject);
  });

const MIME: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html",
  ".ico": "image/x-icon",
  ".js": "text/javascript",
  ".json": "application/json",
  ".map": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

/**
 * Serve the built frontend. Hashed asset filenames get a long cache; index.html never
 * does, or a deploy would leave browsers pinned to the old asset manifest.
 */
const sendFile = (res: Res, file: string, immutable: boolean): boolean => {
  const ext = path.extname(file);
  res.writeHead(200, {
    "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    "Content-Type": MIME[ext] ?? "text/plain",
  });
  res.end(fs.readFileSync(file));
  return true;
};

/**
 * Static files, with an SPA fallback.
 *
 * The client routes on the path (/c/12, /activity, /settings), so a reload or a pasted
 * link asks this server for a path that has no file behind it. Anything without a file
 * extension falls back to index.html and lets the client router sort it out; a request
 * for a missing *asset* still 404s, because silently answering `main.js` with HTML turns
 * a bad build into a baffling syntax error in the console.
 */
const serveStatic = (res: Res, urlPath: string): boolean => {
  if (!fs.existsSync(PUBLIC_DIR)) return false;
  const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
  const file = path.resolve(PUBLIC_DIR, rel);
  if (file === PUBLIC_DIR || file.startsWith(PUBLIC_DIR + path.sep)) {
    if (fs.existsSync(file) && !fs.statSync(file).isDirectory())
      return sendFile(res, file, rel.startsWith("assets/"));
  }

  const index = path.join(PUBLIC_DIR, "index.html");
  if (!path.extname(rel) && fs.existsSync(index)) return sendFile(res, index, false);
  return false;
};

/**
 * Serve a generated image from IMAGES_DIR under /images/.
 *
 * These are written by the generate_image tool, NOT part of the built frontend, so they
 * live outside PUBLIC_DIR (which is replaced wholesale on every rebuild) and get their own
 * route. The filename in the URL originates from a tool whose arguments come from the model,
 * so the same path-traversal guard serveStatic uses is a real boundary here, not a
 * formality: resolve the path, then confirm it is still inside IMAGES_DIR before reading it.
 * A `/images/../server.ts` or an absolute path must not escape. No SPA fallback — a missing
 * image is a 404, never index.html.
 */
const serveImage = (res: Res, urlPath: string): boolean => {
  if (!fs.existsSync(IMAGES_DIR)) return false;
  const rel = urlPath.replace(/^\/images\/+/, "");
  if (!rel) return false;
  const file = path.resolve(IMAGES_DIR, rel);
  if (!file.startsWith(IMAGES_DIR + path.sep)) return false; // escaped the directory
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return false;
  // Generated PNGs are immutable — the filename carries a uuid, so it never changes content.
  return sendFile(res, file, true);
};

/**
 * Server-sent events for one run: the tool calls, the broker's decision on each, anything
 * that landed in the confirm queue, and the final summary — as they happen.
 *
 * Two details that are easy to get wrong and both produce a thread with a hole in it:
 *
 *   - **Subscribe before replaying.** An event published between reading the buffer and
 *     attaching the listener would otherwise vanish. So the listener goes on first and its
 *     events are held; the backlog is written; then the held ones are flushed, with `seq`
 *     dropping anything the backlog already covered.
 *   - **`?after=` resumes.** A browser that reloads mid-run reconnects with the last `seq`
 *     it saw and gets only what it missed.
 *
 * A run that has already ended is served entirely from the replay buffer and the stream is
 * closed immediately, so a client that connects late still renders the full turn.
 */
const SSE_KEEPALIVE_MS = 20_000;

const streamRun = (req: http.IncomingMessage, res: Res, runId: number, after: number): void => {
  res.writeHead(200, {
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "Content-Type": "text/event-stream",
    // Tells a reverse proxy (should one ever sit in front of this) not to buffer.
    "X-Accel-Buffering": "no",
  });

  const write = (event: RunEvent): void => {
    res.write(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`);
  };

  let held: RunEvent[] | null = [];
  const onEvent = (event: RunEvent): void => {
    if (held) held.push(event);
    else write(event);
  };
  const unsubscribe = subscribe(runId, onEvent);

  const backlog = replay(runId, after);
  for (const e of backlog) write(e);

  const highest = backlog.length ? backlog[backlog.length - 1].seq : after;
  for (const e of held) if (e.seq > highest) write(e);
  held = null;

  const finish = (): void => {
    unsubscribe();
    clearInterval(keepalive);
    res.end();
  };

  // A comment line keeps the connection warm without being delivered as an event.
  const keepalive = setInterval(() => res.write(": keepalive\n\n"), SSE_KEEPALIVE_MS);
  req.on("close", finish);

  // Close rather than hang for a run that is already over. The buffer answers for a run
  // that finished moments ago; the run row answers for one whose buffer has been swept, or
  // that belongs to a previous process — otherwise a client asking about an old run would
  // hold an open connection waiting for events that can never arrive.
  const row = store.getRun(runId);
  if (hasEnded(runId) || !row || (row.status !== "running" && row.status !== "queued")) finish();
};

/**
 * The live meeting stream. Same shape as `streamRun` above but keyed on nothing — there is
 * one microphone, so there is one stream, and a client that connects mid-meeting gets the
 * recent buffer rather than starting from silence.
 *
 * Unlike a run, this never closes itself: the browser holds it open across the gap between
 * one meeting ending and the next beginning, so the Record button stays live without polling.
 */
const streamMeetings = (req: http.IncomingMessage, res: Res, after: number): void => {
  res.writeHead(200, {
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "Content-Type": "text/event-stream",
    "X-Accel-Buffering": "no",
  });

  const write = (event: meetings.MeetingEvent): void => {
    res.write(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`);
  };
  for (const e of meetings.replay(after)) write(e);

  const onEvent = (event: meetings.MeetingEvent): void => write(event);
  meetings.bus.on("event", onEvent);

  const keepalive = setInterval(() => res.write(": keepalive\n\n"), SSE_KEEPALIVE_MS);
  req.on("close", () => {
    meetings.bus.off("event", onEvent);
    clearInterval(keepalive);
    res.end();
  });
};

// --- router ---
const handle = async (req: http.IncomingMessage, res: Res, door: "device" | "main" = "main"): Promise<void> => {
  cors(req, res);
  if (req.method === "OPTIONS") return void res.writeHead(204).end();

  const url = new URL(req.url ?? "/", `http://${HOST}`);
  const p = url.pathname;
  const seg = p.split("/").filter(Boolean); // e.g. ["api","runs","3"]
  const m = req.method ?? "GET";

  // The device token (src/device-door.ts). Offering one, or arriving by the device door, means being
  // held to its routes: a dashboard token sent alongside does not widen it, and the door takes no other key.
  const deviceHeader = req.headers["x-device-token"];
  const viaDevice = door === "device" || deviceHeader !== undefined;
  if (viaDevice) {
    if (!rateOk(clientIp(req), "device")) return sendJson(res, 429, { error: "rate limited" });
    if (typeof deviceHeader !== "string" || !deviceTokenMatches(deviceHeader))
      return sendJson(res, 401, { error: "unauthorized: missing or invalid device token" });
    const kind = deviceRoute(m, seg);
    if (!kind) return sendJson(res, 403, { error: "the device token opens the voice routes only" });
    // Another thread or run answers exactly as a missing one does.
    if (kind === "message" && !deviceThreads.has(Number(seg[2]))) return sendJson(res, 404, { error: "no such conversation" });
    if (kind === "run" && !deviceThreads.has(store.getRun(Number(seg[2]))?.conversation_id))
      return sendJson(res, 404, { error: "no such run" });
  }

  // Generated images, served from IMAGES_DIR (outside PUBLIC_DIR). No token: same posture
  // as the static shell, and the guard inside serveImage is what keeps this to real files
  // under that one directory. Checked before serveStatic so an /images path is never handed
  // the SPA index fallback.
  // Who reads /images/* (recorded for M0.3; the guard comes in M2.6, PLAN-open-work section 22):
  // the web client's markdown <img> (web/src/lib/markdown.ts, a same-origin /images/<uuid>.png
  // only), the iPhone/Mac app's MarkdownText and APIClient image fetch, and generate_image's
  // source_image, which reads the file from disk, not over HTTP. Anyone who can reach the port
  // and knows (or guesses) a uuid file name can read the picture.
  if (seg[0] === "images") {
    if (serveImage(res, p)) return;
    return sendJson(res, 404, { error: "image not found" });
  }

  // Non-API paths: serve the static frontend (no token needed — it's just the shell that
  // then prompts for and sends the token on its API calls).
  if (seg[0] !== "api") {
    if (serveStatic(res, p)) return;
    return sendJson(res, 404, { error: "not found (no ./public frontend built; use the Next.js app or API directly)" });
  }

  const ip = clientIp(req);
  if (!viaDevice && !rateOk(ip, "api")) return sendJson(res, 429, { error: "rate limited" });

  // With no token, a browser page on another site must not reach the API (src/http-guard.ts says why).
  // Not for a device: it has already shown a key no web page can know, and behind Funnel its Host is a public name.
  const refusal = viaDevice ? null : crossSiteRefusal({
    host: req.headers.host,
    method: m,
    origin: req.headers.origin,
    ownPort: PORT,
    // Accepting a cloud provider for private content is a person's click in the dashboard, never a program's (M1.15).
    requireOrigin: seg[1] === "providers" && seg[3] === "acceptance",
    secFetchSite: req.headers["sec-fetch-site"] as string | undefined,
    tokenSet: TOKEN !== "",
  });
  if (refusal) return sendJson(res, 403, { error: refusal });

  /**
   * Auth, in two forms.
   *
   * The dashboard token is the general key: it opens everything, so it stays on the box
   * and only ever travels between your browser and the API.
   *
   * An approval token is the narrow one, and exists because the iPhone's Approve/Reject
   * buttons carry their credential through Apple's push servers (ntfy carried it too, until
   * it was removed on 2026-11-26). So the thing they carry is scoped to a single pending confirmation, one
   * use, no other route. Worst case for a leaked approval token is that someone
   * approves or rejects one action you were already being asked about; worst case for a
   * leaked dashboard token is they run the agent and read your mail. Hence two tokens.
   */
  const isConfirmAction =
    m === "POST" &&
    seg[1] === "confirmations" &&
    seg.length === 4 &&
    (seg[3] === "approve" || seg[3] === "reject");
  const approvalToken =
    (req.headers["x-approval-token"] as string | undefined) ?? url.searchParams.get("t") ?? "";

  let authedByApproval = false;
  if (isConfirmAction && approvalToken) {
    if (!rateOk(ip, "approval")) return sendJson(res, 429, { error: "rate limited" });
    authedByApproval = store.checkApprovalToken(Number(seg[2]), approvalToken);
    if (!authedByApproval)
      return sendJson(res, 401, { error: "invalid, already-used, or expired approval token" });
  }

  // The same idea for a heads-up: a push can carry a token that answers THAT ONE item, once.
  const isHeadsupAnswer = m === "POST" && seg[1] === "headsups" && seg.length === 4 && seg[3] === "answer";
  if (isHeadsupAnswer && approvalToken) {
    if (!rateOk(ip, "approval")) return sendJson(res, 429, { error: "rate limited" });
    authedByApproval = headsupLedger.checkAnswerToken(Number(seg[2]), approvalToken);
    if (!authedByApproval) return sendJson(res, 401, { error: "invalid, already-used, or expired answer token" });
  }

  if (TOKEN && !authedByApproval && !viaDevice) {
    // The header when there is one (a wrong header is not rescued by a right query); the query only where allowed.
    const header = req.headers["x-dashboard-token"];
    const provided = typeof header === "string" ? header : queryTokenAllowed(m, seg) ? url.searchParams.get("token") : null;
    if (provided === null || !tokenMatches(provided))
      return sendJson(res, 401, { error: "unauthorized: missing or invalid dashboard token" });
  }

  try {
    // /api/status
    if (m === "GET" && seg[1] === "status" && seg.length === 2) {
      return sendJson(res, 200, {
        // The thread where questions nobody's chat raised are asked, once one has been.
        inbox: store.inboxId(),
        // Whether the local model host answers, and how fast (cached ten seconds).
        model: await probeModelHost(LOCAL_BASE_URL),
        queue: queueStatus(),
        // Whether the Cloud tier exists at all, so a thread pinned to it can say why it ran
        // local. The model name is not a secret; the key never leaves config.
        cloud: cloudStatus(),
        schedules: store.listSchedules().length,
        // The newest finished run someone waits on (a chat turn, the builder): id, kind, seconds and thread only, for
        // the dashboard's optional spoken alert (A8). Never its task or answer.
        lastRun: store.lastFinishedRun(),
        // Whether it is quiet hours now (the outbox's and Heads-up's preference), so the spoken alert stays silent too.
        quiet: (() => {
          try {
            return isQuietNow(new Date());
          } catch {
            return false;
          }
        })(),
        // Open tasks, for the Mac sidebar's badge. Same cap as GET /api/tasks, so a count of 300
        // means "at least 300"; nobody needs that precision on a badge.
        tasks: listTasks({ limit: 300, status: "open" }).length,
        time: new Date().toISOString(),
      });
    }

    // /api/runs , /api/runs/:id , /api/runs/:id/stream
    if (m === "GET" && seg[1] === "runs") {
      if (seg.length === 2) return sendJson(res, 200, store.listRuns(Number(url.searchParams.get("limit") ?? 50)));
      const id = Number(seg[2]);
      if (seg.length === 4 && seg[3] === "stream") return streamRun(req, res, id, Number(url.searchParams.get("after") ?? -1));
      const run = store.getRun(id);
      if (!run) return sendJson(res, 404, { error: "no such run" });
      // `notes`: what happened along the way that is not a tool call (paused, compacted, budget; LP3 and LP5).
      return sendJson(res, 200, { run, trace: store.getTrace(id), actions: store.listActions(id), followUp: followUpFor(run), notes: store.runNotes(id) });
    }

    // /api/builds , /api/builds/:runId/diff — a view over the actions log, not a table of
    // its own. See src/builds.ts for why, and for the second authorisation on the diff.
    if (m === "GET" && seg[1] === "builds") {
      if (seg.length === 2) return sendJson(res, 200, listBuilds(Number(url.searchParams.get("limit") ?? 40)));
      if (seg.length === 4 && seg[3] === "diff") {
        const out = await buildDiff(Number(seg[2]));
        return sendJson(res, "error" in out ? 404 : 200, out);
      }
    }

    // /api/conversations ...
    if (seg[1] === "conversations") {
      if (m === "GET" && seg.length === 2)
        return sendJson(res, 200, store.listConversations(Number(url.searchParams.get("limit") ?? 100)));

      if (m === "POST" && seg.length === 2) {
        const b = await readBody(req);
        // {aboutRunId}: a thread that asks about a finished run (src/followup.ts). Not for a device, which may not
        // read any run but its own; its field is ignored like the two below.
        if (b.aboutRunId != null && !viaDevice) {
          const made = startFollowUp(Number(b.aboutRunId));
          return "error" in made ? sendJson(res, 409, made) : sendJson(res, 200, store.getConversation(made.id));
        }
        // A device's thread is never inside a project: a project opens that project's sources to the run.
        const id = store.createConversation(viaDevice ? null : (b.title ?? null), viaDevice ? null : (b.projectId ?? null));
        if (viaDevice) deviceThreads.add(id);
        return sendJson(res, 200, store.getConversation(id));
      }

      const id = Number(seg[2]);
      if (seg.length >= 3 && !store.getConversation(id)) return sendJson(res, 404, { error: "no such conversation" });

      // The whole thread, ready to render: one turn per run, each with the tool calls that
      // happened during it. This is what a browser reload rebuilds the page from.
      if (m === "GET" && seg.length === 3) {
        // Every open question in this thread, each placed under the turn that raised it (a
        // subagent's under the turn that delegated to it). Whatever no turn claims — the
        // inbox's questions, a CLI run's — is returned on its own and drawn at the end.
        const runs = store.runsForConversation(id);
        const open = store.pendingConfirmationsForConversation(id);
        const claimed = new Set<number>();
        const openFor = (turnId: number, childIds: number[]): store.ConfirmationRow[] => {
          const mine = open.filter((c) => c.run_id === turnId || (c.run_id != null && childIds.includes(c.run_id)));
          for (const c of mine) claimed.add(c.id);
          return mine;
        };
        const turns = runs.map((r: any) => {
          const actions = store.listActions(r.id);
          return {
          actions,
          // The step checklist the chat draws under each turn (src/plan.ts), folded from the
          // same rows the Trace tab lists call by call.
          plan: planFromActions(actions, r.status),
          // Images the user sent with this turn. Metadata only — the bytes come from
          // /api/attachments/:id, so a thread of twenty photographs is still one small JSON
          // response and the browser caches each image once.
          attachments: store.attachmentsForRun(r.id).map((a) => ({
            bytes: a.bytes,
            // Whether the perception pass actually read this one. A reloaded thread has no
            // event stream to replay, so without this it could only guess — and guessing
            // "read" from the mere presence of an image would quietly claim the assistant
            // looked at a picture that the vision endpoint was down for.
            described: a.description !== null,
            id: a.id,
            mime: a.mime,
            name: a.name,
          })),
          // Units this turn delegated to, each with its own trace — rendered nested under
          // the turn rather than as separate rows in the thread.
          children: store.childRuns(r.id).map((c: any) => ({
            actions: store.listActions(c.id),
            agent: c.agent,
            id: c.id,
            // Where the helper's own model calls ran: a reply answered here can still have used the cloud through one.
            served: (() => {
              try {
                return c.served ? JSON.parse(c.served) : null;
              } catch {
                return null;
              }
            })(),
            status: c.status,
            summary: c.note,
            task: c.task,
            tier: c.tier,
          })),
          tier: r.tier,
          // What actually answered (null for turns before this was recorded); see noteServed.
          served: (() => {
            try {
              return r.served ? JSON.parse(r.served) : null;
            } catch {
              return null;
            }
          })(),
          // What the assistant had in front of it, and whether this reply is starred.
          contextUsed: (() => {
            try {
              return r.context_used ? JSON.parse(r.context_used) : [];
            } catch {
              return [];
            }
          })(),
          starred: !!r.starred,
          // What a knowledge answer rested on (section 15, R5): claims with their moments, and what was not found.
          sources: sourcesForRuns([r.id, ...store.childRuns(r.id).map((c: any) => c.id)]),
          // How sound the files behind it were when they were searched, and what was searched when nothing answered.
          coverage: coverageView([r.id, ...store.childRuns(r.id).map((c: any) => c.id)].flatMap((run) => store.runCoverage(run)) as CoverageRecord[]),
          // Model calls and tokens for this turn and the child runs it started (the thread inspector).
          usage: store.usageForRuns([r.id, ...store.childRuns(r.id).map((c: any) => c.id)]),
          // Still-open approvals belong with the turn that raised them, so they survive a
          // reload and don't strand the user in a separate queue to answer them.
          confirmations: openFor(
            r.id,
            store.childRuns(r.id).map((c: any) => c.id),
          ),
          finished: r.finished,
          id: r.id,
          // "chat" for the user's own message; "approval" for the turn that picked the
          // thread back up after they answered its buttons — drawn as a decision, not a
          // message they typed.
          kind: r.kind,
          started: r.started,
          status: r.status,
          summary: r.note,
          task: r.task,
          };
        });
        const conversation = store.getConversation(id);
        return sendJson(res, 200, {
          aboutRun: aboutRun(conversation?.about_run),
          confirmations: open.filter((c) => !claimed.has(c.id)),
          conversation,
          inbox: store.isInbox(id),
          turns,
        });
      }

      // The user is looking at this thread: its finished replies are read (the unread dot).
      if (m === "POST" && seg.length === 4 && seg[3] === "read") {
        store.markConversationRead(id);
        return sendJson(res, 200, { ok: true });
      }

      if (m === "PATCH" && seg.length === 3) {
        const b = await readBody(req);
        const patch: store.ConversationFields = {};
        if (typeof b.title === "string") patch.title = b.title;
        if ("archived" in b) patch.archived = !!b.archived;
        if ("projectId" in b) patch.projectId = b.projectId ?? null;
        // null pins nothing and hands the thread back to the dispatcher.
        if ("tier" in b) patch.tier = b.tier ?? null;
        store.updateConversation(id, patch);
        // Archiving is an explicit "I'm done with this" — the moment to fold the thread into
        // cross-conversation memory, even if short (force). Fire-and-forget so the PATCH still
        // answers immediately; the summariser is private-pinned and never throws. No-op unless
        // CONVERSATION_SUMMARY_ENABLED. Done after the update so the archived flag is set, but
        // it reads the thread's runs, which the flag doesn't touch.
        if (patch.archived === true) void summarizeConversation(id, { force: true });
        return sendJson(res, 200, store.getConversation(id));
      }

      if (m === "DELETE" && seg.length === 3) {
        // The files too, not just the rows. An image is the most personal thing this system
        // stores, and "I deleted that conversation" has to mean the photograph is gone from
        // the disk as well — otherwise the attachments directory becomes a private archive
        // of every thread the user thought they had removed.
        for (const a of store.attachmentsForConversation(id, 1000)) removeAttachment(a);
        store.deleteConversation(id);
        return sendJson(res, 200, { ok: true });
      }

      /**
       * Send a message. Returns the run id IMMEDIATELY rather than holding the socket for
       * the length of a cycle — the client then watches /api/runs/:id/stream. That split is
       * what makes the interface a conversation instead of a form submission: a cycle can
       * take minutes on the local model, and the tool calls are the interesting part.
       */
      if (m === "POST" && seg.length === 4 && seg[3] === "messages") {
        const b = await readBody(req);
        const task = String(b.task ?? "").trim();
        // A device sends words only: an attachment id could name a picture from someone else's thread.
        const attachmentIds = Array.isArray(b.attachmentIds) && !viaDevice
          ? b.attachmentIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
          : [];
        // A message may be an image with no words — "what is this?" is often the picture
        // itself — so text is required only when nothing was attached.
        if (!task && !attachmentIds.length) return sendJson(res, 400, { error: "task required" });
        // The client's own id for this message, kept through its retries (M0.11), so a resend after a lost reply
        // answers with the first run instead of starting a second. Optional: without it a send is what it always
        // was. It is stored and indexed, so it is held to a UUID-sized token rather than taken as any string.
        const clientMessageId = b.clientMessageId;
        if (clientMessageId !== undefined && (typeof clientMessageId !== "string" || !CLIENT_MESSAGE_ID.test(clientMessageId)))
          return sendJson(res, 400, { error: "clientMessageId must be 8 to 64 letters, digits, '-' or '_'" });
        // A thread pinned to a tier overrides the dispatcher for every turn in it — the
        // escape hatch for "I know this one is hard, use the good model".
        const pinned = store.getConversation(id)?.tier;
        const { done, runId } = startTask(task || "What is this?", {
          attachmentIds,
          clientMessageId,
          conversationId: id,
          kind: "chat",
          // The phone sets this and then locks itself. The dashboard never does — it is
          // holding the event stream open. See RunOpts.notifyOnFinish.
          notifyOnFinish: !!b.notify,
          tier: (pinned as Tier | undefined) ?? undefined,
        });
        // The failure is already recorded on the run row and published to the stream; this
        // handler exists so an unattended rejection doesn't crash the process.
        done.catch((e) => console.error(`[chat] run ${runId} failed: ${e instanceof Error ? e.message : e}`));
        return sendJson(res, 202, { conversationId: id, runId });
      }
    }

    /**
     * /api/attachments — images sent with a message.
     *
     * Upload is its own route rather than part of the message body, for the same reason
     * dictation's is: the bytes are binary and potentially megabytes, and JSON would mean
     * base64 in a string with no ceiling. The browser uploads while the user is still
     * typing, gets an id back, and sends that id with the message — so a photograph that
     * takes a moment to travel does not hold up the composer.
     *
     * The upload is bound to a conversation at this point but to no run: the run does not
     * exist until send is pressed, and an upload nobody sends is swept by `prune` below.
     */
    if (seg[1] === "attachments") {
      // POST /api/attachments?conversationId=&name= — raw image bytes as the body.
      if (m === "POST" && seg.length === 2) {
        try {
          const bytes = await readBinary(req, VISION_MAX_BYTES);
          const raw = url.searchParams.get("conversationId");
          const conversationId = raw ? Number(raw) : null;
          // An upload naming a conversation that does not exist is refused rather than
          // stored loose: every legitimate upload comes from an open thread, and a row with
          // a dangling conversation id would never be swept by thread deletion.
          if (conversationId != null && (!Number.isInteger(conversationId) || !store.getConversation(conversationId))) {
            return sendJson(res, 404, { error: "no such conversation" });
          }
          const stored = await storeImage(bytes, { conversationId, name: url.searchParams.get("name") });
          return sendJson(res, 200, stored);
        } catch (err) {
          if (err instanceof TooLargeError) return sendJson(res, 413, { error: (err as Error).message });
          if (err instanceof UnsupportedImageError) return sendJson(res, 415, { error: err.message });
          return sendJson(res, 400, { error: (err as Error).message });
        }
      }

      /**
       * GET /api/attachments/:id — the image itself, for the thread to render.
       *
       * Served with `nosniff` and a `default-src 'none'` policy. The sniffer in
       * attachments.ts already refuses anything that is not one of four raster formats — SVG
       * in particular never reaches disk, because an SVG is a document that can carry script
       * — so these headers are the second lock rather than the first. The long cache is safe
       * because the file is immutable: an id names one set of bytes forever.
       */
      if (m === "GET" && seg.length === 3) {
        const row = store.getAttachment(Number(seg[2]));
        if (!row) return sendJson(res, 404, { error: "no such attachment" });
        const bytes = readAttachment(row);
        if (!bytes) return sendJson(res, 410, { error: "the file for this attachment is gone" });
        res.writeHead(200, {
          "Cache-Control": "private, max-age=31536000, immutable",
          "Content-Length": String(bytes.length),
          "Content-Security-Policy": "default-src 'none'; sandbox",
          "Content-Type": row.mime,
          "X-Content-Type-Options": "nosniff",
        });
        res.end(bytes);
        return;
      }
    }

    /**
     * /api/vision — whether images can be read at all, and by what.
     *
     * The composer asks this once on load so it can say "no vision endpoint configured"
     * before someone attaches a photograph and waits for an answer, rather than after.
     */
    if (m === "GET" && seg[1] === "vision" && seg.length === 2) {
      return sendJson(res, 200, {
        configured: visionConfigured(),
        maxBytes: VISION_MAX_BYTES,
        maxImages: VISION_MAX_IMAGES,
        model: visionConfigured() ? VISION_MODEL : null,
      });
    }

    // /api/confirmations , approve, reject
    /*
     * /api/people (section 15, R7): everyone the knowledge store names, your team first, and one person's page.
     * Built in code from reviewed claims (src/knowledge/people.ts); work material, served to your screens only.
     *   GET  /api/people              the list, with what is open each way
     *   GET  /api/people/due          every open commitment, grouped late, this week, later, undated (R12)
     *   GET  /api/people/unplaced     your open commitments owed to nobody yet; set by the claims PATCH (owedTo)
     *   GET  /api/people/:id          one person
     *   POST /api/people/:id/team     {on}: put them on your team or take them off; a person's click only
     */
    if (seg[1] === "people") {
      if (m === "GET" && seg.length === 2) return sendJson(res, 200, listPeople());
      if (m === "GET" && seg.length === 3 && seg[2] === "due") return sendJson(res, 200, listDue());
      if (m === "GET" && seg.length === 3 && seg[2] === "unplaced") return sendJson(res, 200, listUnplaced());
      const personId = Number(seg[2]);
      if (seg.length >= 3 && Number.isInteger(personId)) {
        if (m === "GET" && seg.length === 3) {
          const person = readPerson(personId);
          return person ? sendJson(res, 200, person) : sendJson(res, 404, { error: "no such person" });
        }
        if (m === "POST" && seg.length === 4 && seg[3] === "team") {
          const b = await readBody(req);
          return knowledge.setMyTeam(personId, b?.on === true) ? sendJson(res, 200, readPerson(personId)) : sendJson(res, 404, { error: "no such person" });
        }
      }
    }

    if (seg[1] === "confirmations") {
      if (m === "GET" && seg.length === 2)
        return sendJson(res, 200, store.listConfirmations(url.searchParams.get("state") ?? undefined));
      // GET /api/confirmations/:id: the decision card, with its four facts from code (src/decision-card.ts,
      // section 15 R2). Read-only; approving stays on the POST routes below, which re-check policy.
      if (m === "GET" && seg.length === 3 && /^\d+$/.test(seg[2])) {
        const card = decisionCard(Number(seg[2]));
        return card ? sendJson(res, 200, card) : sendJson(res, 404, { error: "no such confirmation" });
      }
      // Answering resumes the conversation that asked (see resumeConversation). A lock-screen
      // button (approval token) or a client that says { notify: true } is not going to watch
      // that turn happen, so it finishes with a push.
      if (m === "POST" && seg.length === 4 && seg[3] === "approve") {
        const b = await readBody(req);
        return sendJson(
          res,
          200,
          // { keep, drop }: a batch card's answer (A3), checked against the call in narrowBatch.
          await approveConfirmation(Number(seg[2]), { drop: b?.drop, keep: b?.keep, notifyOnFinish: authedByApproval || !!b?.notify }),
        );
      }
      if (m === "POST" && seg.length === 4 && seg[3] === "reject") {
        // Optional { reason } — stored as a preference so it stops proposing this.
        // The phone's Reject button sends none, which is fine.
        const b = await readBody(req);
        return sendJson(
          res,
          200,
          await rejectConfirmation(Number(seg[2]), String(b.reason ?? ""), {
            notifyOnFinish: authedByApproval || !!b.notify,
          }),
        );
      }
    }

    /**
     * /api/devices — the phones that get pushed to.
     *
     * Registration is an upsert the app repeats on every launch, because an APNs device
     * token is not stable (reinstall, restore from backup, or iOS simply deciding). A client
     * that tried to remember whether it had already registered would eventually be wrong in
     * the one direction that matters, so it does not try.
     *
     * Behind the dashboard token like every other mutating route. The agent has no tool that
     * reaches this: nothing the model does can add a destination for your notifications,
     * which is the same posture as /api/proposals and for the same reason.
     */
    if (seg[1] === "devices") {
      if (m === "GET" && seg.length === 2) {
        // The token is a credential for pushing to your phone, so it is shown the way a card
        // number is: enough to tell two devices apart, not enough to be useful if this
        // response is read by someone else.
        return sendJson(
          res,
          200,
          store.listDevices().map((d) => ({
            bundleId: d.bundle_id ?? null,
            created: d.created,
            detail: d.detail,
            disabled: d.disabled,
            environment: d.environment,
            failures: d.failures,
            id: d.id,
            name: d.name,
            seen: d.seen,
            token: `…${d.token.slice(-8)}`,
          })),
        );
      }

      if (m === "POST" && seg.length === 2) {
        const b = await readBody(req);
        // Hex, 64 characters today, but Apple has lengthened it before and may again — so
        // this checks the alphabet and a sane range rather than an exact length, which would
        // turn a future iOS release into a silent registration failure.
        const token = String(b.token ?? "").trim().toLowerCase();
        if (!/^[0-9a-f]{32,200}$/.test(token))
          return sendJson(res, 400, { error: "token must be a hex APNs device token" });
        const environment = b.environment === "production" ? "production" : defaultApnsEnv();
        const name = typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 80) : null;
        // Which app this is, so its pushes carry that app's topic. An app that does not say (an
        // older build) keeps whatever was stored, else the configured APNS_BUNDLE_ID is used.
        const row = store.upsertDevice(token, environment, name, asBundleId(b.bundleId));
        console.log(`[devices] registered ${row.name ?? "device"} ${row.id} (${environment})`);
        return sendJson(res, 200, { bundleId: row.bundle_id ?? null, environment: row.environment, id: row.id, name: row.name });
      }

      if (m === "DELETE" && seg.length === 3) {
        const removed = store.deleteDevice(Number(seg[2]));
        return sendJson(res, removed ? 200 : 404, { id: Number(seg[2]), removed });
      }
    }

    /**
     * GET /api/outbox/banners?after=N: what the server left for the Mac app to show (MAC_BANNER=app).
     * Without `after` it returns no banners, just `latest`, so an app that has just opened starts
     * from now. `mode` says whether the app should show anything: with MAC_BANNER=osascript the
     * server already showed them, and the app must not repeat them.
     */
    if (m === "GET" && seg[1] === "outbox" && seg[2] === "banners" && seg.length === 3) {
      const raw = url.searchParams.get("after");
      const after = raw === null ? null : Number(raw);
      if (after !== null && (!Number.isInteger(after) || after < 0)) return sendJson(res, 400, { error: "after must be a non-negative integer" });
      return sendJson(res, 200, {
        banners: after === null || MAC_BANNER !== "app" ? [] : bannersAfter(after),
        latest: latestOutboxId(),
        mode: MAC_BANNER,
      });
    }

    /**
     * POST /api/outbox/:id/opened and /dismissed: the phone reporting what happened to a push
     * (docs/archive/PLAN-outbox.md, Phase 2). Only an APNs delivery can say this; the id rides in
     * the push payload. Idempotent, first report wins. Behind the dashboard token, and it records
     * a timestamp and nothing else, so a wrong call can at worst skew a count.
     */
    if (m === "POST" && seg[1] === "outbox" && seg.length === 4 && (seg[3] === "opened" || seg[3] === "dismissed")) {
      const id = Number(seg[2]);
      if (!Number.isInteger(id) || id <= 0) return sendJson(res, 400, { error: "id must be a positive integer" });
      const recorded = markOutcome(id, seg[3]);
      return sendJson(res, recorded ? 200 : 404, { id, recorded });
    }

    /**
     * The weekly review (docs/archive/PLAN-outbox.md, Phase 3), for web, Mac and iPhone alike.
     *   GET  /api/outbox/review          the last 7 days of messages you can vote on, plus the counts.
     *                                    Opening it stamps `seen_at` on what it lists; that is its one side effect.
     *   POST /api/outbox/:id/feedback    {answer: "useful" | "skip"}. "skip" files a dismissal memory under
     *                                    the message's topic. Memory only: nothing here edits profile.md,
     *                                    goals.md, policy.json, agents/*.md or a schedule.
     *   POST /api/outbox/wish            {text}: something you wish you had been told, stored as a preference memory.
     */
    // GET /api/outgoing-asks?days=7: the pinned-run rail's log (M1.3, src/outgoing-rail.ts), counted by tool,
    // destination and the kinds the run held, with the newest rows. Field names and lengths only, never the text.
    if (m === "GET" && seg[1] === "outgoing-asks" && seg.length === 2) {
      return sendJson(res, 200, outgoingAskReview(Number(url.searchParams.get("days") ?? 7)));
    }
    if (m === "GET" && seg[1] === "outbox" && seg[2] === "review" && seg.length === 3) {
      // Composed here so outbox-review.ts stays free of anything that imports the model router.
      return sendJson(res, 200, { ...buildReview(), afterChecks: openAfterChecks(), lessons: openLessons(), retro: openRetroProposals() });
    }
    // POST /api/outbox/after-checks/:id {answer: "keep" | "revert"}: a finished check on a job's change (SL8).
    // Reverting only queues the earlier text for approval.
    if (m === "POST" && seg[1] === "outbox" && seg[2] === "after-checks" && seg.length === 4) {
      const id = Number(seg[3]);
      if (!Number.isInteger(id) || id <= 0) return sendJson(res, 400, { error: "id must be a positive integer" });
      const b = await readBody(req);
      if (b?.answer !== "keep" && b?.answer !== "revert") return sendJson(res, 400, { error: 'answer must be "keep" or "revert"' });
      const result = answerAfterCheck(id, b.answer);
      return result ? sendJson(res, 200, result) : sendJson(res, 404, { error: "not an open after-check" });
    }
    // POST /api/outbox/lessons/:id {answer: "accept" | "reject"}: keeping a lesson is the only way one reaches a later
    // run, because the critique that wrote it may have read untrusted content (learn/lessons.ts).
    if (m === "POST" && seg[1] === "outbox" && seg[2] === "lessons" && seg.length === 4) {
      const id = Number(seg[3]);
      if (!Number.isInteger(id) || id <= 0) return sendJson(res, 400, { error: "id must be a positive integer" });
      const b = await readBody(req);
      if (b?.answer !== "accept" && b?.answer !== "reject") return sendJson(res, 400, { error: 'answer must be "accept" or "reject"' });
      const result = await answerLesson(id, b.answer);
      return result ? sendJson(res, 200, result) : sendJson(res, 404, { error: "not an open lesson" });
    }
    // POST /api/outbox/retro/:id {answer: "accept" | "reject"}: one retrospective card (SL2). Accepting a
    // routine queues a disabled job for approval. No other answer changes anything but the card's record.
    if (m === "POST" && seg[1] === "outbox" && seg[2] === "retro" && seg.length === 4) {
      const id = Number(seg[3]);
      if (!Number.isInteger(id) || id <= 0) return sendJson(res, 400, { error: "id must be a positive integer" });
      const b = await readBody(req);
      if (b?.answer !== "accept" && b?.answer !== "reject") return sendJson(res, 400, { error: 'answer must be "accept" or "reject"' });
      const result = answerRetro(id, b.answer);
      return result ? sendJson(res, 200, result) : sendJson(res, 404, { error: "not an open card" });
    }
    if (m === "POST" && seg[1] === "outbox" && seg[2] === "wish" && seg.length === 3) {
      const b = await readBody(req);
      if (!String(b?.text ?? "").trim()) return sendJson(res, 400, { error: "text is required" });
      return sendJson(res, 200, { remembered: await recordWish(b.text) });
    }
    if (m === "POST" && seg[1] === "outbox" && seg.length === 4 && seg[3] === "feedback") {
      const id = Number(seg[2]);
      if (!Number.isInteger(id) || id <= 0) return sendJson(res, 400, { error: "id must be a positive integer" });
      const b = await readBody(req);
      if (b?.answer !== "useful" && b?.answer !== "skip") return sendJson(res, 400, { error: 'answer must be "useful" or "skip"' });
      const result = await answerMessage(id, b.answer);
      return result ? sendJson(res, 200, result) : sendJson(res, 404, { error: "not a message the review lists" });
    }

    /**
     * POST /api/push/test — send a notification to every registered phone, right now.
     *
     * This earns its place because the APNs failure modes are all silent from the phone's
     * side: a wrong key id, the wrong environment, a Time Sensitive permission you never
     * granted, and a working setup are indistinguishable from the sofa. The response is the
     * verbatim APNs verdict per device, which turns "it didn't buzz" into a reason.
     */
    if (m === "POST" && seg[1] === "push" && seg[2] === "test" && seg.length === 3) {
      const b = await readBody(req);
      const r = await sendPush(
        String(b.title ?? "AgentSpine"),
        String(b.body ?? "Test push. If you can read this, the APNs path works."),
        { category: "RUN", priority: Number(b.priority ?? 3) },
      );
      return sendJson(res, r.ok ? 200 : 502, r);
    }

    // /api/memories?query=
    if (m === "GET" && seg[1] === "memories" && seg.length === 2) {
      const q = url.searchParams.get("query");
      // ?unusedDays=90: what recall has not put into a run for that long (section 15, R6).
      const unused = Number(url.searchParams.get("unusedDays") ?? 0);
      return sendJson(res, 200, listMemories(unused > 0 ? 500 : 100, q || undefined, { unusedDays: unused > 0 ? Math.min(3650, unused) : undefined }));
    }

    /*
     * Memory you can read (section 15, R6). A person's corrections, behind the dashboard token like Forget; no tool
     * reaches them. There is no route that marks a memory cloud-safe: only code that saw its writer stay off private
     * material may set that, so a screen can only take it away.
     *   POST  /api/memories/:id/confirm      it is right: no longer a guess
     *   POST  /api/memories/:id/local-only   never use it for the cloud
     *   PATCH /api/memories/:id {text}       fix its words (confirmed, embedded again)
     */
    if (seg[1] === "memories" && seg.length >= 3) {
      const memId = Number(seg[2]);
      if (Number.isInteger(memId) && memId > 0) {
        if (m === "POST" && seg.length === 4 && seg[3] === "confirm") return sendJson(res, confirmMemory(memId) ? 200 : 404, { id: memId });
        if (m === "POST" && seg.length === 4 && seg[3] === "local-only") return sendJson(res, keepMemoryLocal(memId) ? 200 : 404, { id: memId });
        if (m === "PATCH" && seg.length === 3) {
          const ok = await fixMemory(memId, String((await readBody(req))?.text ?? ""));
          return ok ? sendJson(res, 200, { id: memId }) : sendJson(res, 400, { error: "text is required, and the memory must exist" });
        }
      }
    }

    // /api/memories/:id  — retract a single learned memory. The human-facing correction for
    // a wrong or stale fact, behind the dashboard token like every other mutating route; the
    // agent has no tool that reaches it. 404 when the id is unknown so a stale UI double-click
    // reads honestly rather than pretending it deleted something.
    if (m === "DELETE" && seg[1] === "memories" && seg.length === 3) {
      const removed = deleteMemory(Number(seg[2]));
      return sendJson(res, removed ? 200 : 404, { id: Number(seg[2]), removed });
    }

    /**
     * /api/inbox: the Knowledge Inbox (src/inbox/). Files, screenshots, scans, pasted threads and notes become
     * source artifacts before they have a project. Local only; nothing here calls out.
     */
    if (seg[1] === "inbox") {
      // The server's file paths stay on the server: a client sees the item, never where its original sits.
      const withProject = (it: inboxStore.ItemRow | undefined) =>
        it
          ? { ...it, stored_path: undefined, suggestedProjectName: it.suggested_project != null ? (projects.getProject(it.suggested_project)?.name ?? null) : null }
          : undefined;
      try {
        // GET /api/inbox/status: what this machine can do with an item.
        if (m === "GET" && seg[2] === "status" && seg.length === 3) {
          return sendJson(res, 200, { maxBytes: INBOX_MAX_BYTES, ocr: await ocrAvailable(), watchFolder: INBOX_WATCH_DIR || null });
        }
        // GET /api/inbox?status=&unfiled=1
        if (m === "GET" && seg.length === 2) {
          const status = url.searchParams.get("status") as inboxStore.ItemStatus | null;
          return sendJson(res, 200, inboxStore.listItems({ status: status ?? undefined, unfiled: url.searchParams.get("unfiled") === "1" }).map(withProject));
        }
        // POST /api/inbox/files?name=&project=&via=share (raw bytes). The same bytes again return the existing item.
        if (m === "POST" && seg[2] === "files" && seg.length === 3) {
          const bytes = await readBinary(req, INBOX_MAX_BYTES);
          const project = url.searchParams.get("project");
          const r = await ingestFile(bytes, { name: url.searchParams.get("name") ?? undefined, projectId: project ? Number(project) : undefined, via: fileVia(url.searchParams.get("via")) });
          return sendJson(res, r.duplicate ? 200 : 201, { duplicate: r.duplicate, item: withProject(r.item) });
        }
        // POST /api/inbox/paste { text, name?, kind?: "note"|"paste", via?: "dictation"|"share", project?, thread? }
        if (m === "POST" && seg[2] === "paste" && seg.length === 3) {
          const b = await readBody(req);
          const r = await ingestPaste(String(b?.text ?? ""), {
            kind: b?.kind === "note" ? "note" : "paste",
            name: typeof b?.name === "string" ? b.name : undefined,
            projectId: b?.project != null ? Number(b.project) : undefined,
            thread: b?.thread === false ? false : undefined,
            via: pasteVia(b),
          });
          return sendJson(res, r.duplicate ? 200 : 201, { duplicate: r.duplicate, item: withProject(r.item) });
        }
        const itemId = Number(seg[2]);
        if (Number.isInteger(itemId) && seg.length >= 3) {
          const item = inboxStore.getItem(itemId);
          if (!item) return sendJson(res, 404, { error: "no such inbox item" });
          if (m === "GET" && seg.length === 3) return sendJson(res, 200, withProject(item));
          // POST /api/inbox/:id/extract: ask the local model for cited claims. They arrive `proposed`.
          if (m === "POST" && seg[3] === "extract") {
            const text = inboxItemText(itemId);
            if (!text) return sendJson(res, 409, { error: "this item has no readable text to extract from" });
            const r = await extractClaims({ projectId: item.project_id, saidOn: item.doc_date, sourceKind: "inbox", sourceRef: `inbox:${itemId}`, text });
            return sendJson(res, 200, r);
          }
          if (m === "POST" && seg[3] === "reprocess") return sendJson(res, 200, withProject(await reprocessInboxItem(itemId)));
          if (m === "DELETE" && seg.length === 3) return sendJson(res, 200, { deleted: deleteInboxItem(itemId) });
          if (m === "PATCH" && seg.length === 3) {
            const b = await readBody(req);
            if ("project" in b) {
              const target = b.project == null ? null : Number(b.project);
              if (target != null && !projects.getProject(target)) return sendJson(res, 404, { error: "no such project" });
              await fileInboxItem(itemId, target);
            }
            inboxStore.updateItem(itemId, {
              docDate: typeof b.docDate === "string" ? b.docDate : undefined,
              private: typeof b.private === "boolean" ? b.private : undefined,
              tags: Array.isArray(b.tags) ? b.tags.map(String).slice(0, 20) : undefined,
            });
            return sendJson(res, 200, withProject(inboxStore.getItem(itemId)));
          }
        }
      } catch (err) {
        if (err instanceof TooLargeError) return sendJson(res, 413, { error: (err as Error).message });
        return sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
      }
    }

    /**
     * /api/knowledge/claims and friends: the knowledge store (src/knowledge/). Cited decisions, commitments, risks and
     * facts, `proposed` until a person reviews them. Supersession is only ever marked here, by a person.
     */
    if (seg[1] === "knowledge" && seg[2] !== "search") {
      try {
        const num = (k: string): number | undefined => (url.searchParams.get(k) ? Number(url.searchParams.get(k)) : undefined);
        const str = (k: string): string | undefined => url.searchParams.get(k) ?? undefined;
        if (m === "GET" && seg[2] === "entities" && seg.length === 3) return sendJson(res, 200, knowledge.listEntities());
        // POST /api/knowledge/entities/:id/aliases {alias, merge?}: a name that is someone else's returns `clash` and
        // changes nothing unless `merge` is exactly true, because a merge cannot be undone.
        if (m === "POST" && seg[2] === "entities" && seg[4] === "aliases" && seg.length === 5) {
          const b = await readBody(req);
          return sendJson(res, 200, knowledge.teachAlias(Number(seg[3]), String(b.alias ?? ""), { merge: b.merge === true }));
        }
        // Relationships between people and teams. A person enters them; nothing infers them.
        if (seg[2] === "relations" && seg.length === 3) {
          if (m === "GET") {
            const id = num("entity");
            if (id === undefined) return sendJson(res, 400, { error: "entity is required" });
            return sendJson(res, 200, knowledge.relationsOf(id));
          }
          if (m === "POST" || m === "DELETE") {
            const b = await readBody(req);
            (m === "POST" ? knowledge.relate : knowledge.unrelate)(Number(b.from), Number(b.to), b.rel);
            return sendJson(res, 200, knowledge.relationsOf(Number(b.from)));
          }
        }
        if (m === "GET" && seg[2] === "conflicts" && seg.length === 3) return sendJson(res, 200, knowledge.findConflicts());
        if (m === "GET" && seg[2] === "summary" && seg.length === 3) return sendJson(res, 200, knowledge.counts());
        if (seg[2] === "claims") {
          const present = (c: knowledge.Claim) => ({ ...c, evidence: knowledge.evidenceLevel(c) });
          if (m === "GET" && seg.length === 3) {
            return sendJson(res, 200, knowledge.listClaims({
              asOf: str("asOf"), kind: str("kind") as knowledge.ClaimKind | undefined, limit: num("limit"), ownerId: num("owner"),
              projectId: num("project"), reviewState: str("review") as knowledge.ReviewState | undefined, since: str("since"),
              sourceKind: str("sourceKind"), sourceRef: str("sourceRef"), status: str("status") as knowledge.ClaimStatus | undefined,
              topicId: num("topic"),
            }).map(present));
          }
          // POST /api/knowledge/claims: a claim entered by hand. A person entering it is the review.
          if (m === "POST" && seg.length === 3) {
            const b = await readBody(req);
            const id = knowledge.addClaim({
              due: b.due, kind: b.kind, method: "manual", owner: b.owner, passage: String(b.passage ?? ""), projectId: b.project ?? null,
              reviewState: "reviewed", saidOn: b.saidOn, sourceKind: String(b.sourceKind ?? "note"), sourceRef: String(b.sourceRef ?? "typed"),
              speaker: b.speaker, text: String(b.text ?? ""), topic: b.topic,
            });
            return sendJson(res, 201, present(knowledge.getClaim(id) as knowledge.Claim));
          }
          const claimId = Number(seg[3]);
          if (Number.isInteger(claimId) && seg.length >= 4) {
            const claim = knowledge.getClaim(claimId);
            if (!claim) return sendJson(res, 404, { error: "no such claim" });
            if (m === "GET" && seg.length === 4) return sendJson(res, 200, { ...present(claim), chain: knowledge.chain(claimId), links: knowledge.linksOf(claimId) });
            if (m === "POST" && seg[4] === "supersede") {
              const b = await readBody(req);
              knowledge.supersede(claimId, Number(b.by));
              return sendJson(res, 200, present(knowledge.getClaim(claimId) as knowledge.Claim));
            }
            if (m === "PATCH" && seg.length === 4) {
              const b = await readBody(req);
              if (typeof b.sensitive === "boolean") knowledge.setClaimSensitive(claimId, b.sensitive);
              if (b.review === "accept" || b.review === "reject")
                knowledge.reviewClaim(claimId, b.review, { due: b.due, owedTo: b.owedTo === undefined ? undefined : b.owedTo === null ? null : String(b.owedTo), owner: b.owner, text: b.text, topic: b.topic });
              if (b.status) knowledge.setClaimStatus(claimId, b.status);
              return sendJson(res, 200, present(knowledge.getClaim(claimId) as knowledge.Claim));
            }
          }
        }
        // GET /api/knowledge/briefs/{project|person|topic|op|trace}/...: assembled from reviewed claims, never free text.
        // ?format=md returns Markdown with each line's citation; ?refresh=1 rebuilds a stored brief.
        if (m === "GET" && seg[2] === "briefs" && seg.length >= 5) {
          const asOf = str("asOf");
          const fresh = url.searchParams.get("refresh") === "1";
          const maxAge = fresh ? 0 : 60;
          let brief: briefs.Brief;
          if (seg[3] === "project") {
            const pid = Number(seg[4]);
            const project = projects.getProject(pid);
            if (!project) return sendJson(res, 404, { error: "no such project" });
            brief = asOf ? briefs.projectBrief(pid, project.name, { asOf }) : briefs.materialize({ kind: "project", subject: String(pid) }, () => briefs.projectBrief(pid, project.name), maxAge);
          } else if (seg[3] === "person") {
            const eid = Number(seg[4]);
            brief = asOf ? briefs.personBrief(eid, { asOf }) : briefs.materialize({ kind: "person", subject: String(eid) }, () => briefs.personBrief(eid), maxAge);
          } else if (seg[3] === "topic") {
            const eid = Number(seg[4]);
            if (knowledge.getEntity(eid)?.kind !== "topic") return sendJson(res, 404, { error: "no such topic" });
            brief = asOf ? briefs.topicBrief(eid, { asOf }) : briefs.materialize({ kind: "topic", subject: String(eid) }, () => briefs.topicBrief(eid), maxAge);
          } else if (seg[3] === "op") {
            const name = seg[4] as briefs.Operation;
            if (!briefs.OPERATIONS.includes(name)) return sendJson(res, 404, { error: `unknown operation; one of ${briefs.OPERATIONS.join(", ")}` });
            const pid = num("project");
            brief = briefs.operation(name, { asOf, days: num("days"), ownerId: num("owner"), projectId: pid, projectName: pid ? projects.getProject(pid)?.name : undefined });
          } else if (seg[3] === "one-on-one") {
            brief = briefs.oneOnOne(Number(seg[4]), { asOf });
          } else if (seg[3] === "trace") {
            brief = briefs.decisionTrace(Number(seg[4]));
          } else return sendJson(res, 404, { error: "unknown brief" });
          if (str("format") === "md") return sendJson(res, 200, { markdown: briefs.renderBrief(brief) });
          return sendJson(res, 200, brief);
        }
        // POST /api/knowledge/briefs/plan {plan, project?}: a written plan against what the meetings recorded.
        if (m === "POST" && seg[2] === "briefs" && seg[3] === "plan" && seg.length === 4) {
          const b = await readBody(req);
          const plan = String(b.plan ?? "");
          if (!plan.trim()) return sendJson(res, 400, { error: "plan is required" });
          const pid = b.project != null ? Number(b.project) : undefined;
          const brief = briefs.comparePlan(plan, { projectId: pid, projectName: pid ? projects.getProject(pid)?.name : undefined });
          return sendJson(res, 200, str("format") === "md" ? { markdown: briefs.renderBrief(brief) } : brief);
        }
        // POST /api/knowledge/meetings/:id: carry a meeting's extraction into the store (idempotent).
        if (m === "POST" && seg[2] === "meetings" && seg.length === 4) return sendJson(res, 200, { claims: normalizeMeeting(Number(seg[3])) });
      } catch (err) {
        return sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
      }
    }

    // /api/retention: what is kept, and for how long, per kind of thing. Read-only; the numbers are config.
    if (m === "GET" && seg[1] === "retention" && seg.length === 2) return sendJson(res, 200, retentionRules());

    // /api/knowledge/search?q=&project=&kind=&since=&until=&asOf=&person=&team=&evidence=&k= — hybrid full-text and
    // vector search over every indexed document and filed meeting (src/projects/search.ts). Omit project to search the
    // whole base. asOf is until by another name (a passage is as of the day it is dated). person or team keeps passages
    // that name them; evidence (reviewed, extracted, none, comma-separated) keeps sources by what backs them. An
    // unknown person or team, or a bad evidence value, is a 400 so a screen never shows "no results" for a typo.
    if (m === "GET" && seg[1] === "knowledge" && seg[2] === "search" && seg.length === 3) {
      const query = (url.searchParams.get("q") ?? "").trim();
      if (!query) return sendJson(res, 400, { error: "q is required" });
      const project = url.searchParams.get("project");
      const kinds = (url.searchParams.get("kind") ?? "").split(",").filter(Boolean);
      const evidence = (url.searchParams.get("evidence") ?? "").split(",").filter(Boolean);
      if (evidence.some((e) => !(EVIDENCE_FILTERS as readonly string[]).includes(e))) return sendJson(res, 400, { error: `evidence must be any of ${EVIDENCE_FILTERS.join(", ")}` });
      const person = url.searchParams.get("person") || undefined;
      const team = url.searchParams.get("team") || undefined;
      if (person && team) return sendJson(res, 400, { error: "give person or team, not both" });
      const found = await searchFiltered(query, {
        evidence: evidence.length ? (evidence as EvidenceFilter[]) : undefined,
        k: Math.min(50, Math.max(1, Number(url.searchParams.get("k") ?? 10) || 10)),
        kinds: kinds.length ? kinds : undefined,
        person,
        projectId: project ? Number(project) : undefined,
        since: url.searchParams.get("since") ?? undefined,
        team,
        until: url.searchParams.get("until") ?? url.searchParams.get("asOf") ?? undefined,
      });
      if ((person || team) && !found.who) return sendJson(res, 400, { error: found.note });
      // Each hit says what its source is backed by (src/knowledge/retrieval.ts); ranking is unchanged. Still a plain
      // array, which every client reads; a note about a filter goes in a header so the shape does not change.
      if (found.note) res.setHeader("X-Search-Note", found.note);
      return sendJson(res, 200, found.hits);
    }

    // /api/instagram/queue — the posting queue, for the dashboard screen (docs/INSTAGRAM.md). Approval is of the exact
    // content: the screen sends the content hash it showed, and a row that changed since is refused. Row ids contain
    // slashes, so the client encodes them and they are decoded here.
    // POST /api/instagram/upload?surface=feed|story — the editor's file picker (src/instagram/media.ts). The body is
    // the JPEG itself, or an MP4 or MOV: up to 100 MB for a Story's video and 300 MB for a Reel. It is checked as the queue checks an image, hosted under a name made from its content, and
    // the public address comes back for the editor to put in the post. Nothing is queued or approved here.
    // `surface=cover` is a Reel's cover (2026-12-22): a JPEG of at most 8 MB, read with that cap and not a video's.
    if (seg[1] === "instagram" && seg[2] === "upload" && m === "POST" && seg.length === 3) {
      try {
        const asked = url.searchParams.get("surface");
        const surface = asked === "story" || asked === "cover" ? asked : "feed";
        const bytes = await readBinary(req, surface === "cover" ? IG_COVER_MAX_BYTES : IG_MAX_BYTES[surface]);
        const r = await igMedia.uploadImage(bytes, surface);
        return r.ok ? sendJson(res, 200, { sha256: r.sha256, url: r.url }) : sendJson(res, 409, { error: r.reason });
      } catch (err) {
        return sendJson(res, err instanceof TooLargeError ? 413 : 400, { error: (err as Error).message });
      }
    }

    // GET /api/instagram/uploads — the cleanup's last pass in full: every hosted file and what was decided about it
    // (src/instagram/media.ts). Read-only, and it makes no request to the host: a pass happens on the server's own
    // timer, never because a page was opened.
    if (seg[1] === "instagram" && seg[2] === "uploads" && m === "GET" && seg.length === 3) {
      const mode = igMedia.cleanupMode(loadPolicy());
      return sendJson(res, 200, { mode, report: mode === "off" ? null : igMedia.lastCleanup() });
    }

    if (seg[1] === "instagram" && seg[2] === "queue") {
      if (m === "GET" && seg.length === 3) {
        const rows = igQueue.rowsForScreen(CLOSED_ON_SCREEN);
        const policy = loadPolicy();
        return sendJson(res, 200, {
          canUpload: igMedia.mediaReady(),
          // One sentence about the cleanup of hosted files, or null while it is off or has not run yet.
          cleanup: igMedia.cleanupMode(policy) === "off" ? null : igMedia.cleanupLine(igMedia.lastCleanup()),
          enabled: policy.instagram?.enabled === true,
          live: policy.instagram?.enabled === true && policy.instagram.publish === true,
          rows: rows.map(igQueue.rowForClient),
        });
      }
      if (m === "POST" && seg.length === 5 && (seg[4] === "approve" || seg[4] === "revoke")) {
        const id = decodeURIComponent(seg[3]);
        const b = seg[4] === "approve" ? await readBody(req) : {};
        const r = seg[4] === "approve" ? igQueue.approveIfUnchanged(id, String(b?.hash ?? ""), "dashboard") : igQueue.revoke(id);
        return r.ok ? sendJson(res, 200, igQueue.rowForClient(r.row)) : sendJson(res, 409, { error: r.reason });
      }
      // Writing, changing and removing a post by hand (src/instagram/edit.ts, decision of 2026-12-11). These are for
      // the person at the dashboard: no tool reaches them. An edit ends the row's approval, the account is the
      // policy's, and only the fields named here are read from the body.
      const fields = (b: any): igEdit.Changes => ({
        ...(typeof b?.caption === "string" ? { caption: b.caption } : {}),
        ...(typeof b?.coverUrl === "string" ? { coverUrl: b.coverUrl } : {}),
        ...(typeof b?.imageUrl === "string" ? { imageUrl: b.imageUrl } : {}),
        ...(typeof b?.publishLocal === "string" ? { publishLocal: b.publishLocal } : {}),
        ...(typeof b?.requireLive === "boolean" ? { requireLive: b.requireLive } : {}),
        ...(typeof b?.title === "string" ? { title: b.title } : {}),
      });
      if (m === "POST" && seg.length === 3) {
        const b = await readBody(req);
        const r = await igEdit.createRow({ ...fields(b), surface: b?.surface === "story" ? "story" : "feed" }, loadPolicy().instagram?.account ?? "");
        return r.ok ? sendJson(res, 200, igQueue.rowForClient(r.row)) : sendJson(res, 409, { error: r.reason });
      }
      if (m === "POST" && seg.length === 5 && seg[4] === "edit") {
        const r = await igEdit.editRow(decodeURIComponent(seg[3]), fields(await readBody(req)));
        return r.ok ? sendJson(res, 200, igQueue.rowForClient(r.row)) : sendJson(res, 409, { error: r.reason });
      }
      if (m === "POST" && seg.length === 5 && seg[4] === "remove") {
        const r = igEdit.removeRow(decodeURIComponent(seg[3]));
        return r.ok ? sendJson(res, 200, { ok: true }) : sendJson(res, 409, { error: r.reason });
      }
    }

    // GET /api/social/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD — every channel's posts on those days, for the calendar on
    // the Social Media screen (src/social/planned.ts). Read-only: a post is approved and changed on its own queue card.
    if (seg[1] === "social" && seg[2] === "calendar" && m === "GET" && seg.length === 3) {
      try {
        return sendJson(res, 200, plannedPosts(loadPolicy(), url.searchParams.get("from") ?? "", url.searchParams.get("to") ?? ""));
      } catch (err) {
        return sendJson(res, 400, { error: (err as Error).message });
      }
    }

    // POST /api/social/<bluesky|threads>/upload — the file picker of those two editors (2026-12-25). The body is a JPEG
    // or a video, checked against that platform's limits before it is hosted, as Instagram's upload is.
    if (seg[1] === "social" && SOCIAL_PLATFORMS.includes(seg[2] as SocialPlatform) && seg[3] === "upload" && m === "POST" && seg.length === 4) {
      const platform = seg[2] as SocialPlatform;
      try {
        const r = await igMedia.uploadImage(await readBinary(req, socialMaxFileBytes(platform)), platform);
        return r.ok ? sendJson(res, 200, { sha256: r.sha256, url: r.url }) : sendJson(res, 409, { error: r.reason });
      } catch (err) {
        return sendJson(res, err instanceof TooLargeError ? 413 : 400, { error: (err as Error).message });
      }
    }

    // /api/social/<bluesky|threads>/queue — the Bluesky and Threads queues for the Social Media screen
    // (docs/SOCIAL.md). The same rule as Instagram: approval is of the exact content the page loaded (the hash).
    if (seg[1] === "social" && SOCIAL_PLATFORMS.includes(seg[2] as SocialPlatform) && seg[3] === "queue") {
      const platform = seg[2] as SocialPlatform;
      if (m === "GET" && seg.length === 4) {
        const policy = loadPolicy();
        const rows = socialQueue.rowsForScreen(platform, CLOSED_ON_SCREEN);
        return sendJson(res, 200, {
          account: policy[platform]?.account ?? "",
          // Also how an app knows this server can change a post's file at all: one from before 2026-12-25 leaves it out.
          canUpload: igMedia.mediaReady(),
          credential: socialCredentialLine(platform),
          enabled: policy[platform]?.enabled === true,
          live: socialModeOf(policy, platform) === "live",
          rows: rows.map(socialQueue.rowForClient),
        });
      }
      if (m === "POST" && seg.length === 6 && (seg[5] === "approve" || seg[5] === "revoke")) {
        const id = decodeURIComponent(seg[4]);
        const row = socialQueue.getRow(id);
        if (!row || row.platform !== platform) return sendJson(res, 404, { error: `no ${platform} row "${id}"` });
        const b = seg[5] === "approve" ? await readBody(req) : {};
        const r = seg[5] === "approve" ? socialQueue.approveIfUnchanged(id, String(b?.hash ?? ""), "dashboard") : socialQueue.revoke(id);
        return r.ok ? sendJson(res, 200, socialQueue.rowForClient(r.row)) : sendJson(res, 409, { error: r.reason });
      }
      // Take a waiting post off the queue. It is skipped rather than erased, so a later seed cannot bring it back.
      if (m === "POST" && seg.length === 6 && seg[5] === "skip") {
        const id = decodeURIComponent(seg[4]);
        const row = socialQueue.getRow(id);
        if (!row || row.platform !== platform) return sendJson(res, 404, { error: `no ${platform} row "${id}"` });
        const r = socialQueue.skipRow(id, "removed on the dashboard");
        return r.ok ? sendJson(res, 200, socialQueue.rowForClient(r.row)) : sendJson(res, 409, { error: r.reason });
      }
      // Edit a waiting post's text, alt text and picture or video; the approval goes, and a later seed leaves it alone.
      if (m === "POST" && seg.length === 6 && seg[5] === "edit") {
        const id = decodeURIComponent(seg[4]);
        const row = socialQueue.getRow(id);
        if (!row || row.platform !== platform) return sendJson(res, 404, { error: `no ${platform} row "${id}"` });
        const b = await readBody(req);
        const r = await editSocialPost(id, {
          altText: String(b?.altText ?? ""),
          hash: String(b?.hash ?? ""),
          text: String(b?.text ?? ""),
          ...(typeof b?.imageUrl === "string" ? { imageUrl: b.imageUrl } : {}),
        });
        return r.ok ? sendJson(res, 200, socialQueue.rowForClient(r.row)) : sendJson(res, 409, { error: r.reason });
      }
    }

    // /api/refusals — calls refused whoever approves (D2), newest first, without their arguments.
    if (m === "GET" && seg[1] === "refusals" && seg.length === 2) {
      return sendJson(res, 200, store.listRefusals(Number(url.searchParams.get("limit") ?? 50) || 50));
    }

    // /api/data-events — the deletion and retention audit trail (ids, names and counts, never content).
    if (m === "GET" && seg[1] === "data-events" && seg.length === 2) {
      return sendJson(res, 200, store.listDataEvents(Math.min(500, Math.max(1, Number(url.searchParams.get("limit") ?? 100) || 100)), url.searchParams.get("kind") ?? undefined));
    }

    // /api/overview — everything installed, read-only, with the prune list (src/overview.ts).
    if (m === "GET" && seg[1] === "overview" && seg.length === 2) return sendJson(res, 200, overview());

    // /api/study — the Study screen (src/study/review.ts). Topics with their due counts and
    // curriculum, the due cards (question only: the answer is never sent before a recall),
    // and a review that grades the typed recall exactly as `study_cards review` does in chat.
    if (seg[1] === "study") {
      if (m === "GET" && seg.length === 2) return sendJson(res, 200, studyOverview());
      if (m === "GET" && seg.length === 3 && seg[2] === "due") {
        const topic = url.searchParams.get("topic");
        const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 50) || 50));
        return sendJson(res, 200, dueForScreen(topic ? Number(topic) : undefined, limit));
      }
      // Meeting question candidates: accept (with optional edits) into a card, or dismiss.
      if (m === "POST" && seg.length === 5 && seg[2] === "questions" && (seg[4] === "accept" || seg[4] === "dismiss")) {
        const qid = Number(seg[3]);
        if (seg[4] === "dismiss") {
          const ok = dismissQuestion(qid);
          return sendJson(res, ok ? 200 : 404, { ok });
        }
        const b = await readBody(req);
        try {
          return sendJson(res, 200, acceptQuestion(qid, {
            answer: typeof b.answer === "string" ? b.answer : undefined,
            question: typeof b.question === "string" ? b.question : undefined,
          }));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return sendJson(res, msg.startsWith("no question") ? 404 : 400, { error: msg });
        }
      }
      if (m === "POST" && seg.length === 5 && seg[2] === "cards" && seg[4] === "review") {
        const b = await readBody(req);
        try {
          return sendJson(res, 200, await reviewWithRecall(Number(seg[3]), b.answer));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          // A model that gave no usable grade is transient. The card is untouched, so retrying is safe.
          return sendJson(res, msg.startsWith("no such card") ? 404 : 503, { error: msg });
        }
      }
    }

    // /api/recipes — named recipes (src/recipes). List, edit and delete, from the dashboard
    // only. There's no POST: a recipe is created by recipe_save in a chat, where its whole
    // text goes through the approval card. Editing one here is a person at the keyboard,
    // which is the same trust.
    if (seg[1] === "recipes") {
      if (m === "GET" && seg.length === 2) return sendJson(res, 200, listRecipes());
      if (m === "PATCH" && seg.length === 3) {
        const b = await readBody(req);
        try {
          return sendJson(res, 200, updateRecipe(Number(seg[2]), { name: b.name, steps: b.steps, when: b.when }));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return sendJson(res, msg.startsWith("no recipe") ? 404 : 400, { error: msg });
        }
      }
      if (m === "DELETE" && seg.length === 3) {
        const removed = deleteRecipe(Number(seg[2]));
        return sendJson(res, removed ? 200 : 404, { id: Number(seg[2]), removed });
      }
    }

    // /api/styles — writing styles (src/styles). A style is written here by a person (a hand edit, or
    // Accept on a proposal the learner built from sent mail). No tool reaches any of this: style_learn
    // can only park a proposal, and never sees or returns the note.
    if (seg[1] === "styles" && seg.length === 2 && m === "GET")
      return sendJson(res, 200, {
        defaultStyle: styleStore.getDefaultStyle(),
        proposals: styleStore.listProposals().map((p) => ({ ...p, replaces: !!styleStore.getStyle(p.name) })),
        styles: styleStore.listStyles(),
      });
    if (seg[1] === "styles" && seg.length === 3) {
      if (m === "PUT") {
        const b = await readBody(req);
        const r = styleStore.saveStyle(seg[2], String(b?.note ?? ""), styleStore.normaliseAppliesTo(b?.appliesTo), Number(b?.sampled ?? 0));
        return "error" in r ? sendJson(res, 400, r) : sendJson(res, 200, r.ok);
      }
      if (m === "DELETE") {
        const removed = styleStore.deleteStyle(seg[2]);
        return sendJson(res, removed ? 200 : 404, { name: seg[2], removed });
      }
    }
    if (seg[1] === "style-default" && seg.length === 2 && m === "PUT") {
      const r = styleStore.setDefaultStyle(String((await readBody(req))?.name ?? ""));
      return "error" in r ? sendJson(res, 400, r) : sendJson(res, 200, { defaultStyle: r.ok });
    }
    if (seg[1] === "style-proposals" && seg.length >= 3) {
      if (m === "POST" && seg[3] === "accept") {
        const r = styleStore.acceptProposal(seg[2]);
        return "error" in r ? sendJson(res, 404, r) : sendJson(res, 200, r);
      }
      if (m === "DELETE" && seg.length === 3) {
        const removed = styleStore.rejectProposal(seg[2]);
        return sendJson(res, removed ? 200 : 404, { name: seg[2], removed });
      }
    }

    // /api/policy
    if (m === "GET" && seg[1] === "policy" && seg.length === 2) return sendJson(res, 200, loadPolicy());

    // GET /api/cloud-usage — cloud tokens against the caps (src/cloud-cap.ts). Read-only on
    // purpose: the caps are numbers in `.env`, so no screen can raise the limit it is showing.
    if (m === "GET" && seg[1] === "cloud-usage" && seg.length === 2) return sendJson(res, 200, cloudUsage());

    /**
     * /api/proposals — auto-approval proposals from the ledger (LEARNING Phase 2).
     *
     * A GET lists them; a POST applies one, which is the ONLY path that writes an
     * autoApprove entry to policy.json. Both sit behind the dashboard token like every
     * other /api route. The agent cannot reach this — promotionProposals reads the ledger
     * and no tool exposes it, which is invariant 1: the model never widens its own grants.
     */
    if (seg[1] === "proposals" && seg.length === 2) {
      if (m === "GET") {
        return sendJson(
          res,
          200,
          promotionProposals().map((p) => ({ ...p, diff: proposalDiff(p) })),
        );
      }
      if (m === "POST") {
        const b = await readBody(req);
        if (!b?.tool) return sendJson(res, 400, { error: "tool is required" });
        const result = applyProposal(String(b.tool), String(b.target ?? ""));
        return sendJson(res, result.ok ? 200 : 409, result);
      }
    }

    /**
     * /api/dictate — voice into the composer.
     *
     * Two microphones because the dashboard is opened from more than one machine: the browser
     * records where you are sitting, the server's own mic works however you are browsing. See
     * `senses/dictate.ts` for why the browser path never consults `policy.audio` and the
     * server path always does.
     */
    if (seg[1] === "dictate") {
      if (!DICTATION_ENABLED) return sendJson(res, 403, { error: "DICTATION_ENABLED is false" });

      if (m === "GET" && seg.length === 2) return sendJson(res, 200, dictationStatus(loadPolicy()));

      // POST /api/dictate — a recording made in the browser, transcribed here.
      if (m === "POST" && seg.length === 2) {
        try {
          const audio = await readBinary(req, DICTATION_MAX_BYTES);
          if (!audio.length) return sendJson(res, 400, { error: "no audio received" });
          const text = await transcribeUpload(audio, String(req.headers["content-type"] ?? ""));
          return sendJson(res, 200, { text });
        } catch (err) {
          return sendJson(res, err instanceof TooLargeError ? 413 : 400, { error: (err as Error).message });
        }
      }

      // POST /api/dictate/start | /stop | /cancel — the server's own microphone.
      if (m === "POST" && seg.length === 3) {
        try {
          if (seg[2] === "start") return sendJson(res, 200, await startDictation(loadPolicy()));
          if (seg[2] === "stop") return sendJson(res, 200, await stopDictation());
          if (seg[2] === "cancel") {
            await cancelDictation();
            return sendJson(res, 200, { cancelled: true });
          }
        } catch (err) {
          const message = (err as Error).message;
          return sendJson(res, message.startsWith("denied:") ? 403 : 409, { error: message });
        }
      }
    }

    /**
     * /api/voice — hands-free: wake word in, spoken reply out.
     *
     * The session logic lives in the browser (see web/src/hooks/useVoiceSession.ts); these are
     * the three things it needs from here. The wake word and its aliases arrive per request,
     * from the browser's own saved settings, so changing them in Settings takes effect on the
     * next utterance with nothing to restart.
     */
    if (seg[1] === "voice") {
      if (m === "GET" && seg.length === 2) return sendJson(res, 200, await voiceStatus());

      // POST /api/voice/listen?mode=wake|turn&wake=Gianna&aliases=Jana,Joanna — raw audio body.
      if (m === "POST" && seg.length === 3 && seg[2] === "listen") {
        if (!DICTATION_ENABLED) return sendJson(res, 403, { error: "DICTATION_ENABLED is false" });
        const wake = (url.searchParams.get("wake") ?? "").trim();
        if (!wake) return sendJson(res, 400, { error: "no wake word given" });
        const aliases = (url.searchParams.get("aliases") ?? "").split(",").map((a) => a.trim()).filter(Boolean);
        try {
          const audio = await readBinary(req, DICTATION_MAX_BYTES);
          if (!audio.length) return sendJson(res, 400, { error: "no audio received" });
          const type = String(req.headers["content-type"] ?? "");
          const sounds = url.searchParams.get("sounds") === "1";
          return sendJson(
            res,
            200,
            url.searchParams.get("mode") === "turn"
              ? await listenForTurn(audio, type, wake, aliases, sounds)
              : await listenForWake(audio, type, wake, aliases, sounds),
          );
        } catch (err) {
          return sendJson(res, err instanceof TooLargeError ? 413 : 400, { error: (err as Error).message });
        }
      }

      // POST /api/voice/timing {client, ms, streamed, typed} — one reply's time to its first sound, from any client.
      // GET /api/voice/timings — the same, summarised per client over the last 14 days.
      if (m === "POST" && seg.length === 3 && seg[2] === "timing") {
        const timing = parseTiming(await readBody(req));
        if (!timing) return sendJson(res, 400, { error: "client (web, iphone or mac) and ms required" });
        recordTiming(timing);
        return sendJson(res, 200, { ok: true });
      }
      if (m === "GET" && seg.length === 3 && seg[2] === "timings") return sendJson(res, 200, summarizeTimings());

      // POST /api/voice/plan {text} — what to say, cleaned and cut into pieces to synthesise in turn.
      if (m === "POST" && seg.length === 3 && seg[2] === "plan") {
        const body = (await readBody(req)) as { done?: boolean; spoken?: string; text?: string };
        // With `spoken`, the next pieces of a reply that may still be being written (V3). Without it, the whole reply.
        if (typeof body.spoken === "string") return sendJson(res, 200, planSpeechNext(body.text ?? "", body.spoken, body.done === true));
        return sendJson(res, 200, { chunks: planSpeech(body.text ?? "") });
      }

      // POST /api/voice/speak {text, voice?} — WAV bytes back, for one piece from /plan.
      if (m === "POST" && seg.length === 3 && seg[2] === "speak") {
        try {
          const body = (await readBody(req)) as { text?: string; voice?: string };
          if (!body.text?.trim()) return sendJson(res, 400, { error: "text required" });
          const wav = await speak(body.text, body.voice);
          res.writeHead(200, { "Cache-Control": "no-store", "Content-Length": wav.length, "Content-Type": "audio/wav" });
          return void res.end(wav);
        } catch (err) {
          const message = (err as Error).message;
          return sendJson(res, message === "nothing to read aloud" ? 422 : 502, { error: message });
        }
      }
    }

    /**
     * /api/meetings ...
     *
     * Note what is NOT here: no confirmation queue on start. The queue exists for actions
     * the *model* initiates, where a human never saw the decision. A person clicking Record
     * in their own dashboard has already given the only consent that mechanism collects, and
     * routing it through an approval they then have to go and grant would be theatre. The
     * `meeting_start` tool is the path that gets queued, because that one has no human in it.
     */
    if (seg[1] === "meetings") {
      // /api/meetings/devices — what ffmpeg can see, and which are allowlisted
      if (m === "GET" && seg.length === 3 && seg[2] === "devices") {
        const policy = loadPolicy();
        const found = await listDevices();
        return sendJson(res, 200, {
          allowed: policy.audio?.devices ?? [],
          devices: found.map((name) => ({ allowed: (policy.audio?.devices ?? []).includes(name), name })),
          enabled: policy.audio?.enabled === true,
        });
      }

      // /api/meetings/live — is anything recording right now
      if (m === "GET" && seg.length === 3 && seg[2] === "live") return sendJson(res, 200, meetings.liveStatus());

      // GET /api/meetings/voices — the voices learned from speakers you named (section 20). Names and counts only.
      if (m === "GET" && seg.length === 3 && seg[2] === "voices") return sendJson(res, 200, { enabled: VOICEPRINTS_ENABLED, voices: listVoices() });
      // DELETE /api/meetings/voices {name} — forget a person's voice. The names in transcripts stay. The name is in the
      // body, not the path, so a name with a slash in it needs no escaping on any client.
      if (m === "DELETE" && seg.length === 3 && seg[2] === "voices") {
        const b = await readBody(req);
        if (typeof b?.name !== "string" || !b.name.trim()) return sendJson(res, 400, { error: "name required" });
        return sendJson(res, 200, { deleted: deleteVoice(b.name) });
      }

      /**
       * POST /api/meetings/import?name=&title=&project=&started=&speakers= — a recording made
       * elsewhere (Voice Memos on the phone), as the raw request body. Any format ffmpeg reads.
       * Answers 202 once it's decoded and the meeting exists. Transcription is queued, and its
       * progress arrives on the meeting stream like a live meeting's final pass.
       */
      if (m === "POST" && seg.length === 3 && seg[2] === "import") {
        let bytes: Buffer;
        try {
          bytes = await readBinary(req, MEETING_IMPORT_MAX_BYTES);
        } catch (err) {
          return sendJson(res, err instanceof TooLargeError ? 413 : 400, { error: (err as Error).message });
        }
        if (!bytes.length) return sendJson(res, 400, { error: "send the recording as the request body" });
        const project = Number(url.searchParams.get("project"));
        const speakers = Number(url.searchParams.get("speakers"));
        try {
          const { meetingId } = await meetings.importRecording(bytes, {
            name: url.searchParams.get("name") ?? "recording",
            projectId: Number.isInteger(project) && project > 0 ? project : null,
            speakers: Number.isInteger(speakers) && speakers > 0 && speakers <= 20 ? speakers : undefined,
            started: url.searchParams.get("started") ?? undefined,
            title: url.searchParams.get("title") ?? undefined,
          });
          return sendJson(res, 202, { meetingId, started: true });
        } catch (err) {
          const msg = (err as Error).message;
          return sendJson(res, msg.startsWith("a meeting is recording") ? 409 : 400, { error: msg });
        }
      }

      /**
       * POST /api/meetings/remote {source, projectId?, title?} — start a meeting whose audio a
       * client sends itself (the Mac app's microphone). `source` must be in
       * policy.audio.remoteSources. Answers 201 {meetingId, nextSeq: 0}; send chunks next.
       */
      if (m === "POST" && seg.length === 3 && seg[2] === "remote") {
        const b = await readBody(req);
        if (!b?.source) return sendJson(res, 400, { error: "source is required" });
        try {
          const started = await meetings.startRemoteMeeting(loadPolicy(), {
            projectId: b.projectId == null ? null : Number(b.projectId),
            source: String(b.source),
            title: b.title ? String(b.title) : undefined,
          });
          return sendJson(res, 201, started);
        } catch (err) {
          const message = (err as Error).message;
          return sendJson(res, message.startsWith("denied:") ? 403 : 409, { error: message });
        }
      }

      /**
       * POST /api/meetings/:id/chunks?seq=N — the next piece of a remote meeting's audio, as the
       * raw request body: 16 kHz mono signed 16-bit little-endian PCM, a few seconds at a time.
       * Numbered from 0 and applied strictly in order; a repeat is acknowledged and ignored, a
       * gap is refused with the number wanted. Every answer carries `next`, so a client that
       * lost its place (dropped connection, lost response) resumes from there.
       */
      if (m === "POST" && seg.length === 4 && seg[3] === "chunks") {
        let pcm: Buffer;
        try {
          pcm = await readBinary(req, meetings.REMOTE_CHUNK_MAX_BYTES);
        } catch (err) {
          return sendJson(res, err instanceof TooLargeError ? 413 : 400, { error: (err as Error).message });
        }
        try {
          return sendJson(res, 200, meetings.ingestChunk(Number(seg[2]), Number(url.searchParams.get("seq")), pcm));
        } catch (err) {
          if (err instanceof meetings.ChunkSequenceError) return sendJson(res, 409, { error: err.message, next: err.next });
          const message = (err as Error).message;
          return sendJson(res, message.startsWith("that meeting is not recording") ? 409 : 400, { error: message });
        }
      }

      /**
       * GET /api/meetings/:id/context — the context cards for a meeting, computed now.
       *
       * The stream pushes these on a timer, so the dashboard rarely needs this. It exists for
       * the first render before the first tick, and because a retrieval lane you cannot ask a
       * direct question is one you cannot debug when the cards come back empty.
       */
      if (m === "GET" && seg.length === 4 && seg[3] === "context") {
        const id = Number(seg[2]);
        if (!meetingStore.getMeeting(id)) return sendJson(res, 404, { error: "no such meeting" });
        return sendJson(res, 200, await cardsFor(id));
      }

      // /api/meetings/stream — SSE of segments and status changes
      if (m === "GET" && seg.length === 3 && seg[2] === "stream")
        return streamMeetings(req, res, Number(url.searchParams.get("after") ?? -1));

      // /api/meetings/tags — every tag in use, with counts
      if (m === "GET" && seg.length === 3 && seg[2] === "tags") return sendJson(res, 200, meetingStore.allTags());

      // GET /api/meetings?tag=a,b&since=ISO — `tag` takes a comma list; a meeting must have all
      if (m === "GET" && seg.length === 2) {
        const projectId = url.searchParams.get("project");
        const tag = url.searchParams.get("tag");
        return sendJson(
          res,
          200,
          meetingStore.findMeetings({
            limit: Number(url.searchParams.get("limit") ?? 50),
            projectId: projectId === null ? undefined : Number(projectId),
            since: url.searchParams.get("since") ?? undefined,
            tags: tag ? tag.split(",") : [],
          }),
        );
      }

      // POST /api/meetings — start recording
      if (m === "POST" && seg.length === 2) {
        const b = await readBody(req);
        if (!b?.device) return sendJson(res, 400, { error: "device is required" });
        try {
          const started = await meetings.startMeeting(loadPolicy(), {
            device: String(b.device),
            projectId: b.projectId == null ? null : Number(b.projectId),
            title: b.title ? String(b.title) : undefined,
          });
          return sendJson(res, 201, started);
        } catch (err) {
          // A policy denial is the caller's problem to fix, not a server fault.
          const message = (err as Error).message;
          return sendJson(res, message.startsWith("denied:") ? 403 : 409, { error: message });
        }
      }

      // POST /api/meetings/stop — stop whatever is recording
      if (m === "POST" && seg.length === 3 && seg[2] === "stop") {
        try {
          return sendJson(res, 200, await meetings.stopMeeting());
        } catch (err) {
          return sendJson(res, 409, { error: (err as Error).message });
        }
      }

      const id = Number(seg[2]);
      if (m === "GET" && seg.length === 3) {
        const meeting = meetingStore.getMeeting(id);
        if (!meeting) return sendJson(res, 404, { error: "no such meeting" });
        const pass = url.searchParams.get("pass") === "live" ? "live" : "final";
        return sendJson(res, 200, {
          extraction: meetingStore.getExtraction(id) ?? null,
          meeting,
          chat: meetingStore.listChat(id),
          segments: meetingStore.segments(id, pass),
          speakers: meetingStore.speakers(id),
          workItems: meetingStore.workItems(id),
          // Questions you were asked, as study candidates awaiting review (src/study/meeting-questions.ts).
          questions: listQuestions(id),
        });
      }

      /**
       * POST /api/meetings/:id/work-items/:itemId {action: "add" | "dismiss", task?, owner?, reason?} — answer one
       * to-do on the meeting's "To-dos found" list (section 15, R12). A person's click, from your own
       * screens: it is the only way a meeting's to-do reaches Tasks. `reason` is for a dismiss, optional, and
       * kept on the meeting's row only: it never becomes a memory.
       */
      if (m === "POST" && seg.length === 5 && seg[3] === "work-items" && /^\d+$/.test(seg[4])) {
        const b = await readBody(req);
        const action = b?.action === "add" || b?.action === "dismiss" ? b.action : null;
        if (!action) return sendJson(res, 400, { error: "action must be add or dismiss" });
        const edits: { owner?: null | string; reason?: string; task?: string } = {};
        if (typeof b?.task === "string") edits.task = b.task.slice(0, 500);
        if (typeof b?.owner === "string" || b?.owner === null) edits.owner = b.owner === null ? null : String(b.owner).slice(0, 120);
        if (typeof b?.reason === "string") edits.reason = b.reason;
        const result = answerWorkItem(id, Number(seg[4]), action, edits);
        if ("error" in result) return sendJson(res, result.error === "no such to-do" ? 404 : 409, result);
        return sendJson(res, 200, { ...result, workItems: meetingStore.workItems(id) });
      }

      /**
       * POST /api/meetings/:id/extract — run (or re-run) extraction.
       *
       * Returns immediately. A half-hour meeting takes about a minute to extract, and the
       * event stream reports progress, so holding the response open would only teach the
       * dashboard's fetch timeout to fire on exactly the meetings worth extracting.
       */
      /**
       * POST /api/meetings/:id/coach — notes on what was just said.
       *
       * Returns as soon as generation starts; the answer arrives on the event stream about
       * five seconds later. Holding the response open would tie the hotkey's feedback to a
       * fetch that outlives the moment it was pressed in.
       */
      /*
       * Moments (section 15, R4; src/meetings/moments.ts). Code only, no model.
       *   GET/POST /api/meetings/:id/marks {atMs}   a timestamp and nothing else; DELETE .../marks/:markId
       *   GET /api/meetings/:id/around?atMs=        the transcript a minute either side
       *   GET /api/meetings/:id/history             what you still owe the people in the room
       *   GET /api/meetings/:id/audio               the kept recording, with Range, while it is kept
       */
      if (seg.length >= 4 && ["marks", "around", "history", "audio"].includes(seg[3])) {
        const id = Number(seg[2]);
        if (!meetingStore.getMeeting(id)) return sendJson(res, 404, { error: "no such meeting" });
        if (seg[3] === "marks") {
          if (m === "GET" && seg.length === 4) return sendJson(res, 200, listMarks(id));
          if (m === "POST" && seg.length === 4) {
            const mark = addMark(id, (await readBody(req))?.atMs);
            return mark ? sendJson(res, 200, mark) : sendJson(res, 400, { error: "atMs must be a time in the meeting, and a meeting keeps at most 200 marks" });
          }
          if (m === "DELETE" && seg.length === 5) return sendJson(res, deleteMark(id, Number(seg[4])) ? 200 : 404, { deleted: true });
        }
        if (m === "GET" && seg[3] === "around" && seg.length === 4) return sendJson(res, 200, around(id, Number(url.searchParams.get("atMs") ?? 0)));
        if (m === "GET" && seg[3] === "history" && seg.length === 4) return sendJson(res, 200, historyFor(id));
        if (m === "GET" && seg[3] === "audio" && seg.length === 4) {
          // Only while it is kept (MEETING_KEEP_AUDIO_HOURS); after that the transcript around a moment is the answer.
          const file = audioPath(id);
          if (!fs.existsSync(file)) return sendJson(res, 404, { error: "the recording is not kept" });
          const size = fs.statSync(file).size;
          const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
          if (range) {
            const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
            const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
            if (!(start >= 0 && start <= end && end < size)) {
              res.writeHead(416, { "Content-Range": `bytes */${size}` });
              res.end();
              return;
            }
            res.writeHead(206, { "Accept-Ranges": "bytes", "Cache-Control": "no-store", "Content-Length": end - start + 1, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Type": "audio/flac" });
            fs.createReadStream(file, { end, start }).pipe(res);
            return;
          }
          // no-store: the browser must not keep the recording (or its ?token= URL) past MEETING_KEEP_AUDIO_HOURS.
          res.writeHead(200, { "Accept-Ranges": "bytes", "Cache-Control": "no-store", "Content-Length": size, "Content-Type": "audio/flac" });
          fs.createReadStream(file).pipe(res);
          return;
        }
      }

      // GET /api/meetings/:id/coach — the pollable half of the coach, for clients that cannot
      // hold the event stream. { thinking, answer } where answer is null until one arrives.
      if (m === "GET" && seg.length === 4 && seg[3] === "coach") {
        const id = Number(seg[2]);
        if (!meetingStore.getMeeting(id)) return sendJson(res, 404, { error: "no such meeting" });
        return sendJson(res, 200, meetings.coachState(id));
      }

      // GET /api/meetings/:id/whispers — the lines offered unasked in this meeting, and whether they are shown
      // live yet (section 18). In Watch this is the only way they are seen, afterwards.
      if (m === "GET" && seg.length === 4 && seg[3] === "whispers") {
        const id = Number(seg[2]);
        if (!meetingStore.getMeeting(id)) return sendJson(res, 404, { error: "no such meeting" });
        return sendJson(res, 200, { status: whisperStatus(), whispers: meetingStore.listWhispers(id) });
      }
      // POST /api/meetings/:id/whispers/:wid/mark {mark: "useful" | "not" | null} — your verdict on one line.
      if (m === "POST" && seg.length === 6 && seg[3] === "whispers" && seg[5] === "mark") {
        const body = (await readBody(req)) as { mark?: unknown };
        const mark = body.mark === "useful" || body.mark === "not" ? body.mark : body.mark === null ? null : undefined;
        if (mark === undefined) return sendJson(res, 400, { error: 'mark must be "useful", "not" or null' });
        if (!meetingStore.markWhisper(Number(seg[2]), Number(seg[4]), mark)) return sendJson(res, 404, { error: "no such line in this meeting" });
        return sendJson(res, 200, { ok: true });
      }

      // GET /api/meetings/:id/chat — the saved thread, oldest first
      if (m === "GET" && seg.length === 4 && seg[3] === "chat") {
        const id = Number(seg[2]);
        if (!meetingStore.getMeeting(id)) return sendJson(res, 404, { error: "no such meeting" });
        return sendJson(res, 200, meetingStore.listChat(id));
      }
      // POST /api/meetings/:id/chat {question} — ask the in-meeting assistant. Returns once the
      // question is stored; the answer arrives on the event stream like the coach's does.
      if (m === "POST" && seg.length === 4 && seg[3] === "chat") {
        const id = Number(seg[2]);
        if (!MEETING_COACH_ENABLED) return sendJson(res, 403, { error: "MEETING_COACH_ENABLED is false" });
        if (!meetingStore.getMeeting(id)) return sendJson(res, 404, { error: "no such meeting" });
        const b = await readBody(req);
        const question = typeof b.question === "string" ? b.question.trim() : "";
        if (!question) return sendJson(res, 400, { error: "question is required" });
        if (question.length > 500) return sendJson(res, 400, { error: "question is over 500 characters" });
        const result = meetings.askChat(id, question);
        return result.busy
          ? sendJson(res, 429, { error: "already working on the last one" })
          : sendJson(res, 202, result.message);
      }
      if (m === "POST" && seg.length === 4 && seg[3] === "coach") {
        const id = Number(seg[2]);
        if (!MEETING_COACH_ENABLED) return sendJson(res, 403, { error: "MEETING_COACH_ENABLED is false" });
        if (!meetingStore.getMeeting(id)) return sendJson(res, 404, { error: "no such meeting" });
        const { busy } = meetings.askCoach(id);
        return sendJson(res, busy ? 429 : 202, busy ? { error: "already working on the last one" } : { started: true });
      }

      if (m === "POST" && seg.length === 4 && seg[3] === "extract") {
        const meeting = meetingStore.getMeeting(id);
        if (!meeting) return sendJson(res, 404, { error: "no such meeting" });
        if (!meetingStore.segments(id).length)
          return sendJson(res, 409, { error: "no transcript to extract from" });
        void meetings.runExtraction(id);
        return sendJson(res, 202, { meetingId: id, started: true });
      }

      // POST /api/meetings/:id/reprocess — re-make the final transcript from kept audio.
      // Body: { speakers?: number } pins the head count. 404 when no audio is kept.
      if (m === "POST" && seg.length === 4 && seg[3] === "reprocess") {
        const b = await readBody(req);
        if (!meetingStore.getMeeting(id)) return sendJson(res, 404, { error: "no such meeting" });
        const n = Number(b?.speakers ?? 0);
        const r = await meetings.reprocessMeeting(id, { speakers: Number.isInteger(n) && n > 0 && n <= 20 ? n : 0 });
        return r.ok ? sendJson(res, 200, { started: true }) : sendJson(res, 409, { error: r.reason });
      }

      // POST /api/meetings/:id/questions — look (again) for questions put to you. Synchronous:
      // a few local calls, and the answer is the list the page shows. A gap (no project,
      // nobody named "me") comes back as 409 with the reason, which the page shows as is.
      if (m === "POST" && seg.length === 4 && seg[3] === "questions") {
        if (!meetingStore.getMeeting(id)) return sendJson(res, 404, { error: "no such meeting" });
        try {
          const r = await findMeetingQuestions(id);
          if (r.reason) return sendJson(res, 409, { error: r.reason });
          return sendJson(res, 200, { ...r, questions: listQuestions(id) });
        } catch (err) {
          return sendJson(res, 503, { error: err instanceof Error ? err.message : String(err) });
        }
      }

      // DELETE /api/meetings/:id — remove a meeting and everything derived from it (409 while
      // it is still being recorded or processed).
      if (m === "DELETE" && seg.length === 3) {
        const r = meetings.deleteMeeting(id);
        if (r.ok) return sendJson(res, 200, { deleted: true, rejectedItems: r.rejectedItems });
        return sendJson(res, r.reason === "no such meeting" ? 404 : 409, { error: r.reason });
      }

      // DELETE /api/meetings/:id/audio — delete the kept recording now.
      if (m === "DELETE" && seg.length === 4 && seg[3] === "audio") {
        if (!meetingStore.getMeeting(id)) return sendJson(res, 404, { error: "no such meeting" });
        const deleted = deleteAudio(id);
        if (deleted) store.logDataEvent("meeting_audio_deleted", `meeting #${id}`, "the kept recording was deleted on request");
        return sendJson(res, 200, { deleted });
      }

      // The one-step close-out (K5). GET reads it, .../preview shows how the briefs would change and writes nothing,
      // and POST saves it all or none. Filing into the project index runs after the save, because it cannot roll back.
      if (seg[3] === "closeout") {
        try {
          if (m === "GET" && seg.length === 4) {
            const raw = url.searchParams.get("project");
            const state = closeoutState(id, raw === null ? undefined : raw === "" ? null : Number(raw));
            return state ? sendJson(res, 200, state) : sendJson(res, 404, { error: "no such meeting" });
          }
          if (m === "POST" && seg.length === 5 && seg[4] === "preview") {
            return sendJson(res, 200, previewCloseout(id, parsePlan(await readBody(req))));
          }
          if (m === "POST" && seg.length === 4) {
            const b = await readBody(req);
            const saved = closeMeeting(id, parsePlan(b));
            let filingError: null | string = null;
            if (saved.projectChanged && saved.projectId) {
              try {
                await meetings.indexIntoProject(id, saved.projectId, typeof b.keepTranscript === "boolean" ? b.keepTranscript : undefined);
                fileQueuedItems(id, saved.projectId);
              } catch (err) {
                filingError = err instanceof Error ? err.message : String(err);
              }
            }
            return sendJson(res, 200, { ...saved, filingError });
          }
        } catch (err) {
          return sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
      }

      // POST /api/meetings/:id/runbook: write a draft runbook from the recording (PLAN-open-work section 14, U5).
      // A local model, pinned private, and every step must quote the transcript or it is dropped. Synchronous,
      // like questions: it returns the saved file's path, or 409 with the reason nothing was written.
      if (m === "POST" && seg.length === 4 && seg[3] === "runbook") {
        const saved = await saveRunbook(id);
        return sendJson(res, saved.ok ? 200 : saved.reason === "missing" ? 404 : 409, saved.ok ? saved : { dropped: saved.dropped, error: saved.message, reason: saved.reason });
      }

      // PATCH /api/meetings/:id/speakers — name a speaker ("Speaker 2" → "Priya"). An empty
      // name puts it back. Applies to the transcript view and to any later extraction.
      if (m === "PATCH" && seg.length === 4 && seg[3] === "speakers") {
        const b = await readBody(req);
        if (!meetingStore.getMeeting(id)) return sendJson(res, 404, { error: "no such meeting" });
        const index = Number(b?.index);
        if (!Number.isInteger(index) || index < 0 || typeof b?.name !== "string")
          return sendJson(res, 400, { error: "index and name required" });
        meetingStore.setSpeakerName(id, index, b.name);
        return sendJson(res, 200, meetingStore.speakers(id));
      }

      // POST /api/meetings/:id/speakers/:index/dismiss {name} — "not them": stop suggesting that voice for this speaker.
      if (m === "POST" && seg.length === 6 && seg[3] === "speakers" && seg[5] === "dismiss") {
        const b = await readBody(req);
        if (!meetingStore.getMeeting(id)) return sendJson(res, 404, { error: "no such meeting" });
        const index = Number(seg[4]);
        if (!Number.isInteger(index) || index < 0 || typeof b?.name !== "string" || !b.name.trim())
          return sendJson(res, 400, { error: "index and name required" });
        dismissSuggestion(id, index, b.name);
        return sendJson(res, 200, meetingStore.speakers(id));
      }

      // PATCH /api/meetings/:id — retitle, or file it under a project after the fact
      if (m === "PATCH" && seg.length === 3) {
        const b = await readBody(req);
        const meeting = meetingStore.getMeeting(id);
        if (!meeting) return sendJson(res, 404, { error: "no such meeting" });
        // Checked before anything changes: filing under a bad id would carry the index copies out of reach.
        if (b && "projectId" in b && b.projectId != null && !projects.getProject(Number(b.projectId)))
          return sendJson(res, 400, { error: "no such project" });
        if (typeof b?.title === "string") meetingStore.setTitle(id, b.title);
        if (Array.isArray(b?.tags)) meetingStore.setTags(id, b.tags.map(String));
        if (b && "projectId" in b) {
          const projectId = b.projectId == null ? null : Number(b.projectId);
          meetingStore.fileMeeting(id, projectId);
          knowledge.setSourceProject("meeting", `meeting:${id}`, projectId);
          // Assigning a project is what files the transcript into that project's index.
          // Doing it here rather than only at stop() is the whole point of assign-after —
          // you often don't know which project a meeting was about until it's over.
          if (projectId && meeting.status === "done")
            await meetings.indexIntoProject(id, projectId, typeof b.keepTranscript === "boolean" ? b.keepTranscript : undefined);
          // Items already waiting in Approvals move onto the project's task list.
          if (projectId) fileQueuedItems(id, projectId);
        } else if (typeof b?.keepTranscript === "boolean") {
          // Changing the choice for a meeting that is already filed replaces what the project holds.
          if (meeting.project_id != null && meeting.status === "done") await meetings.indexIntoProject(id, meeting.project_id, b.keepTranscript);
          else meetingStore.setKeepTranscript(id, b.keepTranscript);
        }
        return sendJson(res, 200, meetingStore.getMeeting(id));
      }
    }

    // /api/projects ...
    if (seg[1] === "projects") {
      // GET /api/projects/:id/page: the decision log, open questions, risks and who is waiting, from reviewed claims
      // (src/knowledge/project-page.ts, section 15 R8). Code only; work material, to your screens only.
      if (m === "GET" && seg.length === 4 && seg[3] === "page") {
        const pid = Number(seg[2]);
        if (!Number.isInteger(pid) || !projects.getProject(pid)) return sendJson(res, 404, { error: "no such project" });
        return sendJson(res, 200, readProjectPage(pid));
      }
      // POST /api/projects/:id/never-leaves {on: boolean}: the "never leaves" mark (M1.4). A person's click only,
      // behind the dashboard token like /api/settings; no tool can change it. A body without a boolean `on` is refused.
      if (m === "POST" && seg.length === 4 && seg[3] === "never-leaves") {
        const pid = Number(seg[2]);
        const on = (await readBody(req))?.on;
        if (typeof on !== "boolean") return sendJson(res, 400, { error: "on must be true or false" });
        if (!Number.isInteger(pid) || !projects.setProjectNeverLeaves(pid, on)) return sendJson(res, 404, { error: "no such project" });
        return sendJson(res, 200, { id: pid, neverLeaves: on });
      }
      if (m === "GET" && seg.length === 2)
        return sendJson(
          res,
          200,
          projects.listProjects().map((p) => ({ ...p, chunks: projects.countChunks(p.id) })),
        );

      if (m === "POST" && seg.length === 2) {
        const b = await readBody(req);
        if (!b.name) return sendJson(res, 400, { error: "name required" });
        const id = projects.createProject(String(b.name), String(b.instructions ?? ""));
        return sendJson(res, 200, projects.getProject(id));
      }

      const id = Number(seg[2]);
      const project = seg.length >= 3 ? projects.getProject(id) : undefined;
      if (seg.length >= 3 && !project) return sendJson(res, 404, { error: "no such project" });

      if (m === "GET" && seg.length === 3)
        return sendJson(res, 200, {
          chunks: projects.countChunks(id),
          conversations: store.listConversations(200).filter((c) => c.project_id === id),
          project,
          // Checked against the disk now, so a folder that changed or vanished since it was indexed says so here too.
          sources: await sourcesWithHealth(projects.listSources(id), loadPolicy()),
        });

      if (m === "PATCH" && seg.length === 3) {
        const b = await readBody(req);
        const patch: projects.ProjectFields = {};
        if (typeof b.name === "string" && b.name.trim()) patch.name = b.name.trim();
        if (typeof b.instructions === "string") patch.instructions = b.instructions;
        // Stored as given; `narrowPolicy` is what guarantees it can only ever restrict, so
        // there is nothing to validate away here — an overlay asking for more simply
        // doesn't get it at run time.
        if ("policyOverlay" in b) patch.policyOverlay = b.policyOverlay ?? null;
        // Trusting a file is a privilege (it joins the system context of every run in the project),
        // so it is checked here and again each time it is read. Clearing it needs no check.
        if ("instructionsFile" in b) {
          if (b.instructionsFile == null || b.instructionsFile === "") patch.instructionsFile = null;
          else {
            const check = checkWorkspaceFile(id, String(b.instructionsFile), loadPolicy());
            if (!check.ok) return sendJson(res, 400, { error: check.reason });
            patch.instructionsFile = check.real;
          }
        }
        // K7: this project's own raw-transcript window. null clears it; 0 keeps transcripts until the meeting
        // is deleted. A whole number of days, capped at ten years, so a typo cannot read as "forever".
        if ("transcriptRetentionDays" in b) {
          if (b.transcriptRetentionDays == null || b.transcriptRetentionDays === "") patch.transcriptRetentionDays = null;
          else {
            const d = Number(b.transcriptRetentionDays);
            if (!Number.isInteger(d) || d < 0 || d > 3650) return sendJson(res, 400, { error: "transcriptRetentionDays must be a whole number of days from 0 to 3650, or null" });
            patch.transcriptRetentionDays = d;
          }
        }
        projects.updateProject(id, patch);
        return sendJson(res, 200, projects.getProject(id));
      }

      if (m === "DELETE" && seg.length === 3) {
        projects.deleteProject(id);
        return sendJson(res, 200, { ok: true });
      }

      // Sources: add a path, re-index it, or remove it.
      if (m === "POST" && seg.length === 4 && seg[3] === "sources") {
        const b = await readBody(req);
        const ref = String(b.path ?? "").trim();
        if (!ref) return sendJson(res, 400, { error: "path required" });
        const sourceId = projects.addSource(id, ref);
        // Indexed inline: it is local file reading and embedding, and the caller wants to
        // know whether the path was even allowed.
        const result = await indexSource(sourceId, loadPolicy());
        return sendJson(res, 200, { result, source: projects.getSource(sourceId) });
      }

      if (m === "POST" && seg.length === 5 && seg[3] === "sources" && seg[4] === "reindex") {
        const b = await readBody(req);
        const result = await indexProject(id, loadPolicy(), { force: !!b.force });
        return sendJson(res, 200, { result, sources: await sourcesWithHealth(projects.listSources(id), loadPolicy()) });
      }

      if (m === "POST" && seg.length === 5 && seg[3] === "sources") {
        const b = await readBody(req);
        const result = await indexSource(Number(seg[4]), loadPolicy(), { force: !!b.force });
        return sendJson(res, 200, { result, source: projects.getSource(Number(seg[4])) });
      }

      if (m === "DELETE" && seg.length === 5 && seg[3] === "sources") {
        projects.removeSource(Number(seg[4]));
        return sendJson(res, 200, { ok: true });
      }
    }

    // /api/formats — which document converters this machine actually has
    if (m === "GET" && seg[1] === "formats" && seg.length === 2)
      return sendJson(res, 200, await converterStatus());

    // /api/agents — the Dispatch units, read-only (they are files on disk)
    if (m === "GET" && seg[1] === "agents" && seg.length === 2)
      return sendJson(res, 200, Object.values(loadAgents()));

    // /api/clients , /api/time — the light client list and time tracker (src/clients).
    if (seg[1] === "clients") {
      if (m === "GET" && seg.length === 2) return sendJson(res, 200, listClients(url.searchParams.get("status") ?? "all").map(clientView));
      // Prospects (PLAN-open-work section 14, U4): the same rows, ranked by code over each
      // one's site audit. Every sentence the screens show arrives made (src/clients/prospects.ts).
      if (m === "GET" && seg.length === 3 && seg[2] === "prospects") return sendJson(res, 200, rankProspects(listClients("all").map(clientView)));
      // A pasted list, one "name, site" a line. A name already on file keeps its status and
      // notes and gains the site; a new one starts as "new". Nothing is audited or drafted here.
      if (m === "POST" && seg.length === 3 && seg[2] === "prospects") {
        const b = await readBody(req);
        const parsed = parsePastedList(String(b.text ?? ""));
        const source = String(b.source ?? "").trim().slice(0, 120) || "pasted list";
        const added = parsed.rows.map((r) => {
          const known = findClient(r.name);
          return clientView(upsertClient(r.name, known ? { ...(r.site ? { site: r.site } : {}) } : { site: r.site, source, status: "new" }));
        });
        return sendJson(res, 200, { added, skipped: parsed.skipped });
      }
      // Audit one prospect's site (U3) and keep the summary: finding ids and numbers, never the
      // page's own words. The browser is launched here, so this answers when the audit is done.
      if (m === "POST" && seg.length === 4 && seg[3] === "audit") {
        const c = findClient(Number(seg[2]));
        if (!c) return sendJson(res, 404, { error: "no such client" });
        if (!c.site) return sendJson(res, 400, { error: "There is no website on file for this one." });
        const out = await runSiteAudit(c.site, loadPolicy());
        if (!out.ok) return sendJson(res, 422, { error: `The audit did not run: ${out.reason}` });
        return sendJson(res, 200, { client: clientView(setClientAudit(c.id, JSON.stringify(out.summary))!), file: out.file });
      }
      // Draft outreach to ONE prospect, when asked. It is an ordinary chat turn in a new
      // thread, so the text comes through the draft tool, the learned style and an approval
      // card. Nothing is sent, here or anywhere.
      if (m === "POST" && seg.length === 4 && seg[3] === "outreach") {
        const c = findClient(Number(seg[2]));
        if (!c) return sendJson(res, 404, { error: "no such client" });
        if (!loadPolicy().drafts?.enabled) return sendJson(res, 400, { error: "Drafts are switched off in policy.json, so there is nowhere to put one." });
        const conversationId = store.createConversation(`Outreach: ${c.name}`.slice(0, 80), c.project_id ?? null);
        const { done, runId } = startTask(outreachTask(c), { conversationId, kind: "chat", taskWrittenByCode: true });
        done.catch((e) => console.error(`[outreach] run ${runId} failed: ${e instanceof Error ? e.message : e}`));
        return sendJson(res, 202, { conversationId, runId });
      }
      if (m === "POST" && seg.length === 2) {
        const b = await readBody(req);
        if (!String(b.name ?? "").trim()) return sendJson(res, 400, { error: "name required" });
        let due: null | string | undefined;
        if (b.nextActionDue !== undefined) {
          due = b.nextActionDue ? parseWhen(b.nextActionDue) : null;
          if (b.nextActionDue && !due) return sendJson(res, 400, { error: "could not read that due time" });
        }
        return sendJson(
          res,
          200,
          clientView(upsertClient(String(b.name), { email: b.email, nextAction: b.nextAction, nextActionDue: due, note: b.note, site: b.site, source: b.source, status: b.status })),
        );
      }
      if (m === "DELETE" && seg.length === 3) return sendJson(res, 200, { ok: deleteClient(Number(seg[2])) });
      // POST /api/clients/:id/project { projectId }: put the client in a project, or null for none (U6).
      if (m === "POST" && seg.length === 4 && seg[3] === "project") {
        const r = setClientProject(Number(seg[2]), (await readBody(req))?.projectId);
        return r.ok ? sendJson(res, 200, clientView(r.row)) : sendJson(res, r.status, { error: r.error });
      }
      // GET /api/clients/:id/commitments: the reviewed commitments in the client's project, each with the task
      // made from it (PLAN-open-work section 14, U6). POST .../commitments/:claimId/task makes that task.
      if (seg[3] === "commitments") {
        if (m === "GET" && seg.length === 4) {
          const out = clientCommitments(Number(seg[2]));
          return out ? sendJson(res, 200, out) : sendJson(res, 404, { error: "no such client" });
        }
        if (m === "POST" && seg.length === 6 && seg[5] === "task") {
          try {
            return sendJson(res, 200, taskForReviewedCommitment(Number(seg[4])));
          } catch (err) {
            return sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
          }
        }
      }
    }
    if (m === "GET" && seg[1] === "time" && seg.length === 2) {
      const days = Number(url.searchParams.get("days") ?? 30) || 30;
      return sendJson(res, 200, {
        entries: listTime(days),
        totals: timeReport(days).map((t) => ({ ...t, label: fmtMinutes(t.minutes) })),
      });
    }

    // /api/search?q= — across every conversation: titles, questions, answers and what each turn
    // looked up (the run index, PLAN-open-work section 13 H4). This is the owner reading their own
    // ledger, so private runs are included; the agent's `find_past_output` is the one that withholds.
    // Threads only by default, because every client opens a hit as a thread; `scope=all` adds
    // scheduled jobs, which have none (`conversationId` is null and `scheduleName` says which job).
    if (m === "GET" && seg[1] === "search" && seg.length === 2) {
      const q = String(url.searchParams.get("q") ?? "").trim();
      if (q.length < 2) return sendJson(res, 200, []);
      const clip = (t: string, n: number) => t.replace(/\s+/g, " ").trim().slice(0, n);
      const all = url.searchParams.get("scope") === "all";
      const hits = store.searchRuns(q, { conversationsOnly: !all, limit: 40 }).map((r) => ({
        conversationId: r.conversationId,
        conversationTitle: r.conversationTitle,
        finished: r.finished,
        kind: r.kind,
        matched: r.matched,
        runId: r.id,
        scheduleName: r.scheduleName,
        snippet: clip(r.snippet, 220),
        task: clip(String(r.task ?? ""), 140),
      }));
      return sendJson(res, 200, hits);
    }

    /**
     * POST /api/runs/:id/stop — the user no longer wants this turn. 202, because the run ends
     * at its next safe point (src/stop.ts), not inside this request; the stream's run_end with
     * status "stopped" is what tells the client it is over. A run already finished is a 409,
     * so a late tap cannot relabel an answer that arrived first.
     */
    if (m === "POST" && seg[1] === "runs" && seg.length === 4 && seg[3] === "stop") {
      const run = store.getRun(Number(seg[2]));
      if (!run) return sendJson(res, 404, { error: "no such run" });
      if (run.finished) return sendJson(res, 409, { error: "that turn has already finished", status: run.status });
      requestStop(run.id);
      return sendJson(res, 202, { ok: true });
    }

    // /api/starred, POST /api/runs/:id/star {starred}
    if (m === "GET" && seg[1] === "starred" && seg.length === 2) return sendJson(res, 200, store.starredRuns(100));
    if (m === "POST" && seg[1] === "runs" && seg.length === 4 && seg[3] === "star") {
      const b = await readBody(req);
      const ok = store.setRunStarred(Number(seg[2]), b.starred !== false);
      return sendJson(res, ok ? 200 : 404, { ok, starred: b.starred !== false });
    }

    // /api/files — what the assistant has written for you (src/deliverables.ts).
    if (seg[1] === "files") {
      if (m === "GET" && seg.length === 2) return sendJson(res, 200, listDeliverables(500));

      // GET /api/files/content?path= — only paths in the ledger are served, whatever the policy
      // says about the folder around them.
      if (m === "GET" && seg.length === 3 && seg[2] === "content") {
        const file = String(url.searchParams.get("path") ?? "");
        if (!isDeliverable(file) || !fs.existsSync(file)) return sendJson(res, 404, { error: "no such file" });
        const raw = fs.readFileSync(file, "utf8");
        return sendJson(res, 200, { path: file, text: raw.slice(0, 200_000), truncated: raw.length > 200_000 });
      }

      // POST /api/files/save {runId, name, projectId?} — save one reply as a file, in the
      // project's folder or docs/. The "Save to file" button; same gates as write_file.
      if (m === "POST" && seg.length === 3 && seg[2] === "save") {
        const b = await readBody(req);
        const run = store.getRun(Number(b.runId));
        if (!run || !String(run.note ?? "").trim()) return sendJson(res, 404, { error: "that reply has no text to save" });
        let name = path.basename(String(b.name ?? "").trim() || `reply-${run.id}.md`);
        if (!WRITE_EXTENSIONS.includes(path.extname(name).toLowerCase())) name += ".md";
        const dir = projectWriteDir(b.projectId ?? null) ?? path.join(BASE, "docs");
        const args = { from_run: run.id, path: path.join(dir, name) };
        const policy = loadPolicy();
        const gate = writeFile.checkPolicy(policy, args);
        if (!gate.allowed) return sendJson(res, 403, { error: gate.reason });
        const out = await writeFile.run(args, { policy, runId: run.id });
        return sendJson(res, 200, { message: out, path: args.path });
      }
    }

    // /api/checkin — the check-in (src/checkin, PLAN-open-work section 12 D1). `preview` reads and
    // writes nothing, and works with the mode off. `run` is "Check now": it records and, in push
    // mode, sends, so it is a POST and is not the dry run.
    // /api/today: everything waiting, on one screen (PLAN-open-work section 14, U1 and U2).
    // Read-only apart from two things only the owner's own screen does: putting an item off
    // until the morning, and saying "I have seen these". No tool reaches either.
    // GET /api/spine: Today plus "Ahead" (src/day-line.ts, section 15 R1). Read-only, and it never calls
    // Google: the calendar part is the copy Heads-up and the check-in keep. Seen and Later stay on /api/today.
    // A meeting recording now is a moment on the line too (R4): the client opens it from there.
    if (m === "GET" && seg[1] === "spine" && seg.length === 2) {
      const live = meetings.liveStatus();
      const meeting = live.recording && live.meetingId != null ? meetingStore.getMeeting(live.meetingId) : undefined;
      return sendJson(res, 200, {
        ...readSpine(),
        // Only until a model has answered once: every client then offers the provider test on this screen.
        ...(neverAnswered() ? { firstRun: true } : {}),
        focus: focusView(),
        undo: undoOffers(),
        live: meeting ? { elapsedMs: live.elapsedMs, meetingId: meeting.id, title: meeting.title?.trim() || `Meeting #${meeting.id}` } : null,
      });
    }
    // POST /api/undo/:actionId: take back a reversible action from the last few minutes (src/undo.ts, section 15 R10).
    // A person's click only; no tool reaches it, and each action is undone at most once.
    if (m === "POST" && seg[1] === "undo" && seg.length === 3) {
      const r = undoAction(Number(seg[2]));
      return sendJson(res, r.ok ? 200 : 409, r);
    }
    if (m === "POST" && seg[1] === "focus" && seg.length === 2) {
      const body = await readBody(req);
      try {
        focusAction(body);
        return sendJson(res, 200, { ...readToday(), focus: focusView() });
      } catch (err) {
        return sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid focus update" });
      }
    }
    if (seg[1] === "today") {
      if (m === "GET" && seg.length === 2) return sendJson(res, 200, readToday());
      if (m === "POST" && seg.length === 3 && seg[2] === "seen") {
        markLooked();
        return sendJson(res, 200, readToday());
      }
      if (m === "POST" && seg.length === 3 && seg[2] === "later") {
        const b = await readBody(req);
        if (b?.all === true && b?.undo === true) clearLater();
        else if (!setLater(String(b?.key ?? ""), new Date(), b?.undo === true))
          return sendJson(res, 400, { error: "key must be approval:<id>, task:<id>, headsup:<id> or thread:<id>" });
        return sendJson(res, 200, readToday());
      }
    }

    /*
     * /api/modes: the trust dials (src/modes.ts, PLAN-open-work section 15, R3).
     *   GET  /api/modes                                   every dial, with what .env allows and, for a watched
     *                                                     feature, the last 7 days' agreement count
     *   POST /api/modes/:feature {mode}                   move one dial; refused past what .env allows
     *   GET  /api/modes/:feature/would-have?days=7        what it would have done, newest first
     *   POST /api/modes/:feature/would-have/thumbs-down {key, down}
     * These are the only writers of modes.json. They sit behind the dashboard token like every other
     * mutating route, and no tool reaches them: a mode is set by a person's click, as policy.json is.
     */
    if (seg[1] === "modes") {
      if (m === "GET" && seg.length === 2)
        return sendJson(
          res,
          200,
          listDials().map((d) => (isWatched(d.feature) ? { ...d, agreement: agreement(d.feature, 7) } : d)),
        );
      if (m === "POST" && seg.length === 3) {
        const out = setMode(seg[2], (await readBody(req))?.mode);
        return out.ok ? sendJson(res, 200, out.dial) : sendJson(res, 400, { error: out.error });
      }
      if (seg.length >= 4 && seg[3] === "would-have") {
        const feature = seg[2];
        if (!isWatched(feature)) return sendJson(res, 404, { error: `${feature} keeps no would-have log` });
        if (m === "GET" && seg.length === 4) return sendJson(res, 200, wouldHave(feature, clampDays(url.searchParams.get("days"))));
        if (m === "POST" && seg.length === 5 && seg[4] === "thumbs-down") {
          const b = await readBody(req);
          return setThumbsDown(feature, b?.key, b?.down !== false)
            ? sendJson(res, 200, agreement(feature, 7))
            : sendJson(res, 400, { error: "key must name a row in this feature's log" });
        }
      }
    }

    /*
     * /api/settings: what each feature knows about the person (src/settings.ts, src/secrets.ts, M3.9).
     *   GET  /api/settings                     every feature's form: each value in force, what its file holds,
     *                                          what a restart would use and where from; secrets only as set or not
     *   POST /api/settings/:feature {values}   set keys in settings/<feature>.json; null removes one
     *   POST /api/settings/:feature/secrets {values}   the same for the feature's secrets file
     * These are the only writers of those files. Like /api/modes they sit behind the dashboard token, and no tool
     * reaches them: a setting is changed by a person's click. A save applies at the next restart.
     */
    if (seg[1] === "settings") {
      if (m === "GET" && seg.length === 2) return sendJson(res, 200, listFeatureForms());
      if (m === "POST" && seg.length === 3) {
        const out = saveFeatureSettings(seg[2], (await readBody(req))?.values);
        return out.ok ? sendJson(res, 200, out.feature) : sendJson(res, 400, { error: out.error });
      }
      if (m === "POST" && seg.length === 4 && seg[3] === "secrets") {
        const out = saveFeatureSecrets(seg[2], (await readBody(req))?.values);
        return out.ok ? sendJson(res, 200, out.secrets) : sendJson(res, 400, { error: out.error });
      }
    }

    /*
     * /api/providers: the model providers and their state (src/provider-view.ts, M1.11).
     *   GET  /api/providers              each provider (class, model, host, never a key), whether it is answering,
     *                                    cooling down until a time, or broken; and each role's order
     *   POST /api/providers/:id/clear    a person says a broken provider is fixed; it is tried again on the next call
     */
    if (seg[1] === "providers") {
      if (m === "GET" && seg.length === 2) return sendJson(res, 200, providersView());
      if (m === "POST" && seg.length === 4 && seg[3] === "clear") {
        if (!PROVIDERS.some((p) => p.id === seg[2])) return sendJson(res, 404, { error: "no such provider" });
        clearProvider(seg[2]);
        return sendJson(res, 200, providersView());
      }
      /*
       * /api/providers/:id/test: does this one provider answer (src/provider-test.ts)?
       *   GET                the last test since the server started, or null
       *   POST               start one, or hand back the one already going; returns at once, and the client reads GET
       *   POST .../cancel    leave the line, while it is waiting for the model host
       */
      if (seg[3] === "test") {
        const p = PROVIDERS.find((x) => x.id === seg[2]);
        if (!p) return sendJson(res, 404, { error: "no such provider" });
        if (m === "GET" && seg.length === 4) return sendJson(res, 200, { test: lastTest(p.id) });
        if (m === "POST" && seg.length === 4) return sendJson(res, 200, { test: startTest(p) });
        if (m === "POST" && seg.length === 5 && seg[4] === "cancel") return sendJson(res, 200, { test: cancelTest(p.id) });
      }
    }

    // /api/ways-out: every way something can leave this machine, as the settings stand (src/ways-out.ts). Read-only, no key in it.
    if (m === "GET" && seg[1] === "ways-out" && seg.length === 2) {
      const calendar = socialCalendarConfig(loadPolicy());
      return sendJson(
        res,
        200,
        waysOut({
          blueskySession: socialHasCredential("bluesky"),
          calendar: "config" in calendar ? calendar.config.calendar : null,
          dashboard: { host: HOST, token: TOKEN !== "" },
          googleWrite: googleWriteSignedIn(),
          instagramToken: instagramHasToken(),
          mediaEndpoint: igMedia.readStore()?.endpoint ?? null,
          threadsToken: socialHasCredential("threads"),
        }),
      );
    }

    /*
     * /api/providers/:id/acceptance: accepting a cloud provider for kinds of private content (D3, M1.10; src/acceptance.ts).
     *   GET  /api/providers/:id/acceptance              every kind, each on or off, with the date it was turned on
     *   POST /api/providers/:id/acceptance {kind, on}    turn one kind on or off; answers with every kind again
     * The record is in policy.json, which no tool writes: this route is its only way in, behind the dashboard token,
     * from a person's click. Only a declared cloud provider can be accepted; a local one needs no acceptance. What it
     * never opens: a project marked "never leaves", and reflection and the learners (both sealed in code).
     */
    if (seg[1] === "providers" && seg.length === 4 && seg[3] === "acceptance") {
      const provider = PROVIDERS.find((p) => p.id === seg[2]);
      if (!provider) return sendJson(res, 404, { error: "no such provider" });
      if (provider.class !== "cloud") return sendJson(res, 400, { error: "a local provider needs no acceptance" });
      // `host` is where the provider points now; a kind accepted for another host reads off (M1.15).
      if (m === "GET") return sendJson(res, 200, { host: providerHost(provider.id), kinds: acceptanceView(provider.id), provider: provider.id });
      if (m === "POST") {
        const b = await readBody(req);
        if (typeof b?.on !== "boolean") return sendJson(res, 400, { error: "on must be true or false" });
        const out = setAcceptance(provider.id, String(b?.kind ?? ""), b.on);
        if (!out.ok) return sendJson(res, 400, { error: out.error });
        store.logDataEvent("provider_acceptance", `provider ${provider.id}`, `${String(b.kind)} ${b.on ? "accepted" : "no longer accepted"}`);
        return sendJson(res, 200, { host: providerHost(provider.id), kinds: acceptanceView(provider.id), provider: provider.id });
      }
    }

    if (seg[1] === "checkin") {
      if (m === "GET" && seg.length === 2)
        return sendJson(res, 200, {
          intervalHours: CHECKIN_INTERVAL_HOURS,
          lastError: checkinStore.lastError(),
          lastRun: checkinStore.lastRun(),
          mode: checkinMode(),
          pushDetail: checkinPushDetail(),
          // Which sources a check-in reads; each can be switched off from the screen (POST /api/checkin/sources).
          sources: checkinStore.sourcePrefs(),
          runs: checkinStore.listRuns(Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 20))),
          sortMode: inboxSortMode(),
        });
      if (m === "POST" && seg.length === 3 && seg[2] === "sources") return sendJson(res, 200, checkinStore.setSourcePrefs(await readBody(req)));
      // The preview itself stays model-free: `buckets` are labels a sorting pass already stored
      // (section 14, U7), joined by item key, and empty unless the inbox sort dial is On.
      if (m === "GET" && seg.length === 3 && seg[2] === "preview")
        return sendJson(res, 200, { ...(await previewCheckin()), buckets: shownLabels(inboxSortMode()) });
      if (m === "POST" && seg.length === 3 && seg[2] === "run") {
        const ran = await runCheckin(new Date(), { force: true });
        // "Check now" also sorts what is unsorted, afterwards and apart: the check's result is
        // already decided, so no label can have changed whether it sent anything.
        void sortInbox(new Date(), realSortDeps).catch(() => {});
        return sendJson(res, 200, ran);
      }
      // "Draft a reply" on one mail. Queues a draft for you to read; sends nothing.
      if (m === "POST" && seg.length === 5 && seg[2] === "mail" && seg[4] === "reply") {
        // Always 200: "no reply was drafted, and why" is an answer the screen shows, not a failed request.
        return sendJson(res, 200, await queueReply(seg[3]));
      }
    }

    // /api/headsups — proactive suggestions (src/headsup, docs/archive/PLAN-heads-up.md).
    if (seg[1] === "headsups") {
      if (m === "GET" && seg.length === 2)
        return sendJson(
          res,
          200,
          headsupLedger.listForClient(url.searchParams.get("state") === "all" ? "all" : "open"),
        );
      // Dates you told it about, and dates it noticed in chat and is waiting for you to confirm.
      if (m === "GET" && seg.length === 3 && seg[2] === "dates") return sendJson(res, 200, headsupDates.datesForClient());
      // Preferences: which kinds, the daily cap, quiet hours. Plus read-only facts about what cannot run yet.
      if (seg.length === 3 && seg[2] === "prefs") {
        if (m === "GET") return sendJson(res, 200, prefsForClient());
        if (m === "POST") {
          const r = updatePrefs(await readBody(req));
          return r.ok ? sendJson(res, 200, prefsForClient()) : sendJson(res, 400, { error: r.error });
        }
      }
      // Correct a remembered date from your own screen. Not queued: the queue guards what the
      // assistant proposes, and this is the owner editing their own list (section 3, H8).
      if (m === "PATCH" && seg.length === 4 && seg[2] === "dates") {
        const r = await headsupDates.updateDate(Number(seg[3]), await readBody(req));
        return r.ok
          ? sendJson(res, 200, { ...headsupDates.datesForClient(), withdrawn: r.withdrawn })
          : sendJson(res, r.status, { error: r.error });
      }
      if (m === "DELETE" && seg.length === 4 && seg[2] === "dates")
        return headsupDates.deleteDate(Number(seg[3]))
          ? sendJson(res, 200, { ok: true })
          : sendJson(res, 404, { error: "no such remembered date" });
      // What a run would offer right now. Reads the calendars, writes nothing.
      if (m === "GET" && seg.length === 3 && seg[2] === "preview") {
        const plan = await planMorning().catch((err) => ({
          deferred: 0,
          errors: [err instanceof Error ? err.message : String(err)],
          offers: [],
        }));
        return sendJson(res, 200, {
          deferred: plan.deferred,
          errors: plan.errors,
          offers: plan.offers.map((o) => ({
            daysUntil: o.candidate.daysUntil,
            kind: o.candidate.kind,
            reason: o.reason,
            subject: o.candidate.subject,
          })),
        });
      }
      // Run the morning job now, ignoring "already ran today". Still honors quiet hours.
      if (m === "POST" && seg.length === 3 && seg[2] === "run")
        return sendJson(res, 200, await runMorningHeadsup(new Date(), { force: true }));
      if (m === "POST" && seg.length === 4 && seg[3] === "answer") {
        const b = await readBody(req);
        const a = String(b?.answer ?? "");
        if (a !== "yes" && a !== "later" && a !== "never")
          return sendJson(res, 400, { error: 'answer must be "yes", "later" or "never"' });
        const row = headsupLedger.answer(Number(seg[2]), a, new Date());
        // Yes on a birthday or an anniversary is also "go and look": research runs in the background
        // and the result appears on the page. Anything else has nothing to look up.
        if (row && a === "yes") {
          const action = headsupLedger.toView(row).yesAction;
          if (action === "research") startResearch(row.id);
          // Yes on a flight, or on an appointment with a place, starts a watch. That press is the
          // consent: it is a person in the app, not a scan deciding to create standing work.
          else if (action === "watch") enableWatch(row);
          // Yes on a booking sets up its reminders and drafts the messages (section 14, U9). The
          // same press-is-the-consent rule; nothing is sent to anyone.
          else if (action === "remind") startSequence(row);
        }
        // Changing your mind about a booking takes back the reminders that have not gone out.
        if (row && a !== "yes") withdrawReminders(row.id, a === "never" ? "you said not to suggest this" : "you said not now", new Date());
        // Read again: starting a sequence writes its note onto the row.
        return row ? sendJson(res, 200, headsupLedger.toView(headsupLedger.getById(row.id) ?? row)) : sendJson(res, 404, { error: "no such heads-up" });
      }
      // Run the research again (it failed, or the prices are stale). Waits for it, so the page can show the result.
      if (m === "POST" && seg.length === 4 && seg[3] === "research") {
        const row = headsupLedger.getById(Number(seg[2]));
        if (!row) return sendJson(res, 404, { error: "no such heads-up" });
        if (!RESEARCH_KINDS.has(row.kind)) return sendJson(res, 400, { error: "nothing to research for this kind" });
        return sendJson(res, 200, await researchHeadsup(row.id));
      }
      // A cached product photo. Only ever bytes we sniffed as JPEG/PNG/GIF/WebP, served inert.
      if (m === "GET" && seg.length === 4 && seg[2] === "images") {
        const img = readImage(Number(seg[3]));
        if (!img) return sendJson(res, 404, { error: "no such image" });
        res.writeHead(200, {
          "Cache-Control": "private, max-age=86400",
          "Content-Length": img.bytes.length,
          "Content-Security-Policy": "default-src 'none'",
          "Content-Type": img.mime,
          "X-Content-Type-Options": "nosniff",
        });
        res.end(img.bytes);
        return;
      }
    }

    // /api/tasks ... — the assistant's own to-do list and follow-ups (src/tasks).
    if (seg[1] === "tasks") {
      if (m === "GET" && seg.length === 2) {
        const st = url.searchParams.get("status") ?? "open";
        const pid = Number(url.searchParams.get("projectId"));
        return sendJson(
          res,
          200,
          listTasks({
            limit: 300,
            projectId: Number.isInteger(pid) && pid > 0 ? pid : undefined,
            status: (["open", "done", "dropped", "all"].includes(st) ? st : "open") as any,
          }),
        );
      }
      if (m === "POST" && seg.length === 2) {
        const b = await readBody(req);
        if (!String(b.title ?? "").trim()) return sendJson(res, 400, { error: "title required" });
        let due: null | string = null;
        if (b.due) {
          due = parseWhen(b.due);
          if (!due) return sendJson(res, 400, { error: `could not read the due time ${JSON.stringify(b.due)}` });
        }
        const id = addTask({
          clientId: b.clientId ?? null,
          due,
          kind: b.kind === "followup" ? "followup" : "task",
          notes: b.notes ?? null,
          projectId: b.projectId ?? null,
          title: String(b.title),
          waitingOn: b.waitingOn ?? null,
        });
        return sendJson(res, 200, getTask(id));
      }
      if (m === "PATCH" && seg.length === 3) {
        const b = await readBody(req);
        const id = Number(seg[2]);
        if (!getTask(id)) return sendJson(res, 404, { error: "no such task" });
        const patch: any = {};
        for (const k of ["title", "notes", "status", "waitingOn"]) if (k in b) patch[k] = b[k];
        if ("projectId" in b) {
          const pid = b.projectId == null ? null : Number(b.projectId);
          if (pid !== null && !projects.getProject(pid)) return sendJson(res, 400, { error: "no such project" });
          patch.projectId = pid;
        }
        if ("due" in b) {
          if (!b.due) patch.due = null;
          else {
            patch.due = parseWhen(b.due);
            if (!patch.due) return sendJson(res, 400, { error: `could not read the due time ${JSON.stringify(b.due)}` });
          }
        }
        return sendJson(res, 200, updateTask(id, patch));
      }
      if (m === "DELETE" && seg.length === 3) return sendJson(res, 200, { ok: deleteTask(Number(seg[2])) });
    }

    // /api/boards ... — sticky-note boards (src/boards). Notes are addressed on their own
    // (/api/boards/notes/:id), because a drag only knows the note it is holding.
    if (seg[1] === "boards") {
      const fail = (e: unknown) => sendJson(res, 400, { error: e instanceof Error ? e.message : String(e) });
      const notePatch = (b: any): boards.NotePatch | string => {
        const p: boards.NotePatch = {};
        if ("text" in b) p.text = String(b.text ?? "");
        if ("color" in b) {
          const c = boards.colorOf(b.color);
          if (!c) return `no colour ${JSON.stringify(b.color)}`;
          p.color = c;
        }
        if ("x" in b || "y" in b) {
          p.x = Number(b.x);
          p.y = Number(b.y);
          if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return "x and y are both needed to move a note";
        }
        if ("boardId" in b) p.boardId = Number(b.boardId);
        return p;
      };
      if (seg[2] === "notes" && seg.length === 4) {
        const id = Number(seg[3]);
        if (m === "PATCH") {
          if (!boards.getNote(id)) return sendJson(res, 404, { error: "no such note" });
          const p = notePatch(await readBody(req));
          if (typeof p === "string") return sendJson(res, 400, { error: p });
          try {
            return sendJson(res, 200, boards.updateNote(id, p));
          } catch (e) {
            return fail(e);
          }
        }
        if (m === "DELETE") return sendJson(res, 200, { ok: boards.deleteNote(id) });
      }
      if (m === "GET" && seg.length === 2) return sendJson(res, 200, boards.listBoards());
      if (m === "POST" && seg.length === 2) {
        try {
          return sendJson(res, 200, boards.getBoard(boards.addBoard(String((await readBody(req)).name ?? ""))));
        } catch (e) {
          return fail(e);
        }
      }
      const boardId = Number(seg[2]);
      if (seg.length >= 3 && seg[2] !== "notes" && !boards.getBoard(boardId)) return sendJson(res, 404, { error: "no such board" });
      if (m === "GET" && seg.length === 3) {
        // The sizes and colours go with the board, so the page draws to the store's numbers and keeps none of its own.
        const canvas = { height: boards.BOARD_HEIGHT, note: boards.NOTE_SIZE, textMax: boards.NOTE_TEXT_MAX, width: boards.BOARD_WIDTH };
        return sendJson(res, 200, { board: boards.getBoard(boardId), canvas, colors: boards.NOTE_COLORS, notes: boards.listNotes(boardId) });
      }
      if (m === "PATCH" && seg.length === 3) {
        try {
          return sendJson(res, 200, boards.renameBoard(boardId, String((await readBody(req)).name ?? "")));
        } catch (e) {
          return fail(e);
        }
      }
      if (m === "DELETE" && seg.length === 3) return sendJson(res, 200, { ok: boards.deleteBoard(boardId) });
      if (m === "POST" && seg.length === 4 && seg[3] === "notes") {
        const b = await readBody(req);
        const p = notePatch(b);
        if (typeof p === "string") return sendJson(res, 400, { error: p });
        try {
          return sendJson(res, 200, boards.getNote(boards.addNote(boardId, { color: p.color, text: String(b.text ?? ""), x: p.x, y: p.y })));
        } catch (e) {
          return fail(e);
        }
      }
    }

    // /api/schedules ...
    if (seg[1] === "schedules") {
      if (m === "GET" && seg.length === 2) return sendJson(res, 200, store.listSchedules());
      if (m === "POST" && seg.length === 2) {
        const b = await readBody(req);
        // Human-readable spec (preferred), or legacy numeric interval_minutes.
        const spec = b.schedule ?? (b.interval_minutes ? `every ${Number(b.interval_minutes)} minutes` : null);
        if (!b.name || !b.task || !spec)
          return sendJson(res, 400, { error: "name, task, and schedule required" });
        try {
          const id = store.createSchedule(b.name, b.task, String(spec), b.enabled !== false);
          return sendJson(res, 200, store.getSchedule(id));
        } catch (e) {
          return sendJson(res, 400, { error: e instanceof Error ? e.message : String(e) });
        }
      }
      if (m === "PATCH" && seg.length === 3) {
        const b = await readBody(req);
        const patch: any = {};
        for (const k of ["name", "task", "enabled"]) if (k in b) patch[k] = b[k];
        if (b.schedule != null) patch.spec = String(b.schedule);
        // This job's own catch-up limit (section 13 H6): minutes, 0 for "always run", null for the default rule.
        if ("catchup_minutes" in b) patch.catchupMinutes = b.catchup_minutes === null ? null : Number(b.catchup_minutes);
        try {
          store.updateSchedule(Number(seg[2]), patch, "edit");
          return sendJson(res, 200, store.getSchedule(Number(seg[2])));
        } catch (e) {
          return sendJson(res, 400, { error: e instanceof Error ? e.message : String(e) });
        }
      }
      if (m === "DELETE" && seg.length === 3) {
        store.deleteSchedule(Number(seg[2]));
        return sendJson(res, 200, { ok: true });
      }
      // A job's task history and its after-check (SL8).
      if (m === "GET" && seg.length === 4 && seg[3] === "versions") {
        const history = scheduleHistory(Number(seg[2]));
        return history ? sendJson(res, 200, history) : sendJson(res, 404, { error: "no such schedule" });
      }
      // Queues the earlier text for approval. It never changes the job itself.
      if (m === "POST" && seg.length === 6 && seg[3] === "versions" && seg[5] === "restore") {
        const result = queueRestore(Number(seg[2]), Number(seg[4]));
        return "error" in result ? sendJson(res, 400, result) : sendJson(res, 200, result);
      }
      if (m === "POST" && seg.length === 4 && seg[3] === "run") {
        const s = store.getSchedule(Number(seg[2]));
        if (!s) return sendJson(res, 404, { error: "no such schedule" });
        const r = await runTask(s.task, { kind: "schedule", scheduleId: s.id });
        return sendJson(res, 200, r);
      }
    }


    return sendJson(res, 404, { error: `no route for ${m} ${p}` });
  } catch (err) {
    return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
};

/**
 * Trim the ledger. Run on boot and once a day thereafter, because the ledger otherwise only
 * ever grows and both the Activity list and the digest scan it. Never throws: a failed
 * prune is a tidy-up that didn't happen, not a reason to take the dashboard down with it.
 */
const PRUNE_INTERVAL_MS = 24 * 60 * 60_000;

const prune = async (): Promise<void> => {
  try {
    const r = store.pruneLedger({
      auditDays: AUDIT_RETENTION_DAYS,
      runDays: RUN_RETENTION_DAYS,
      traceDays: TRACE_RETENTION_DAYS,
    });
    const total = r.messages + r.actions + r.runs;
    if (total) {
      console.log(
        `pruned: ${r.messages} trace messages, ${r.actions} audit rows, ${r.runs} runs` +
          (r.conversations ? `, ${r.conversations} empty conversations` : "") +
          (r.withheld ? ` (${r.withheld} kept — pending or unfinished)` : ""),
      );
    }
    const hu = pruneHeadsup();
    if (hu.cardSets + hu.watches + hu.ledger + hu.orphanFiles + hu.orphanImageRows)
      console.log(`pruned: heads-up ${hu.cardSets} card sets, ${hu.watches} watches, ${hu.ledger} ledger rows, ${hu.orphanFiles + hu.orphanImageRows} orphan images`);
    const outbox = pruneOutbox();
    if (outbox) console.log(`pruned: ${outbox} outbox rows`);
    // Transcripts run on their own, shorter window — see TRANSCRIPT_RETENTION_DAYS.
    const dropped = pruneSources(60);
    if (dropped) console.log(`pruned: ${dropped} fetched sources older than 60 days`);
    const audio = pruneAudio();
    if (audio) console.log(`pruned: ${audio} kept meeting recording(s) past their time`);
    const words = meetingStore.pruneTranscripts(TRANSCRIPT_RETENTION_DAYS);
    if (words) console.log(`pruned: ${words} meeting transcript segments past the retention window`);

    // Memories are bounded by count rather than age: a fact does not stop being true. Notes
    // had no ceiling at all until 2026-07-30, which is how 20 copies of one sentence came to
    // occupy every recall slot. `remember` now refuses duplicates, so this is the backstop
    // for what predates it and for near-misses that clear the similarity threshold.
    // Uploads nobody ever sent: picked a file, changed their mind, closed the tab.
    const unsent = sweepUnsentAttachments();
    if (unsent) console.log(`pruned: ${unsent} unsent attachment(s)`);
    // And images whose run the prune above just removed. Runs first, then this, so a run
    // pruned on this pass takes its photographs with it on the same pass rather than the
    // next one.
    const orphaned = sweepOrphanedAttachments();
    if (orphaned) console.log(`pruned: ${orphaned} image(s) whose run passed the retention window`);

    const collapsed = dedupeMemories();
    if (collapsed) console.log(`pruned: ${collapsed} duplicate memories`);
    if (NOTE_MEMORY_MAX > 0) {
      const notes = pruneMemories("note", NOTE_MEMORY_MAX);
      if (notes) console.log(`pruned: ${notes} note memories past the ${NOTE_MEMORY_MAX} ceiling`);
    }
  } catch (err) {
    console.error("prune failed:", err instanceof Error ? err.message : err);
  }

  // Fold idle chat threads into cross-conversation memory (no-op unless enabled). Separate
  // try/catch: a summariser failure must not stop the ledger prune above from having run.
  try {
    const summarised = await summarizeIdleConversations();
    if (summarised.length) console.log(`summarised ${summarised.length} idle conversation(s) into memory`);
  } catch (err) {
    console.error("conversation summary failed:", err instanceof Error ? err.message : err);
  }
};

// --- scheduler ---
const SCHEDULER_TICK_MS = 60_000;
const runScheduler = async (): Promise<void> => {
  try {
    // Which due jobs run and which missed their moment is decided in src/scheduler.ts: each is
    // re-armed before it starts, and a slot the server slept through is skipped, not run late.
    tickSchedules((s) => {
      runTask(s.task, { kind: "schedule", scheduleId: s.id }).catch((e) =>
        console.error(`[schedule ${s.name}] failed: ${e instanceof Error ? e.message : e}`),
      );
    });
  } catch (err) {
    console.error("scheduler error:", err instanceof Error ? err.message : err);
  }
};

// --- the confirmation watchdog ---
/**
 * Nudge, escalate and expire questions nobody has answered. The logic is in
 * confirmations.ts; this is only the clock. Runs on boot as well as on the interval,
 * because the case it exists for — the Mini was asleep, or the process restarted
 * overnight — is exactly the one where the first sweep should not wait five minutes.
 */
const watchdog = async (): Promise<void> => {
  // The watched inbox folder rides the same clock: new files are taken in, and a failure to read it is logged.
  try {
    const added = await scanWatchDir();
    if (added) console.log(`inbox: took in ${added} file(s) from the watched folder`);
  } catch (err) {
    console.error("inbox scan error:", err instanceof Error ? err.message : err);
  }
  try {
    const r = await sweepConfirmations();
    if (r.reminded + r.escalated + r.expired > 0) {
      console.log(
        `watchdog: ${r.reminded} reminded, ${r.escalated} escalated, ${r.expired} expired`,
      );
    }
  } catch (err) {
    console.error("watchdog error:", err instanceof Error ? err.message : err);
  }
};

// --- boot ---
// Fail-safe: never expose the (data-bearing, action-capable) API to the network unauthenticated.
if (!IS_LOCAL && !TOKEN) {
  console.error(
    `Refusing to bind to ${HOST} without DASHBOARD_TOKEN set.\n` +
      "The API can run the agent, approve actions, and read your mail/calendar traces, and has no\n" +
      "other authentication. Set DASHBOARD_TOKEN in .env, or bind to 127.0.0.1 and use an SSH tunnel.",
  );
  process.exit(1);
}
// A cloud token cap that would silently count nothing (LLM_TIMING off, retention under a month,
// a typo read as unlimited) is worse than no cap, so refuse to start. See src/cloud-cap.ts.
const capProblem = capsProblem();
if (capProblem) {
  console.error(`Refusing to start: ${capProblem}`);
  process.exit(1);
}
const interrupted = store.markInterruptedRuns();
if (interrupted) console.log(`marked ${interrupted} interrupted run(s) as failed`);
// Runs from before the full-text index existed are indexed in the background, a small batch at a
// time, so a large ledger never holds up start-up (store.startRunIndexBackfill).
store.startRunIndexBackfill((n) => console.log(`[search] indexed ${n} earlier run(s) for full-text search`));
// An approval that was mid-run when the process died is ended as an error and never re-run:
// whether the irreversible tool finished is unknowable, and running it again could double it.
const stuckApprovals = store.recoverInterruptedConfirmations();
if (stuckApprovals) console.log(`marked ${stuckApprovals} interrupted approval(s) as error (not re-run)`);
// A `recording` row can outlive the process that owned it. Left alone it would block every
// future capture, because one already claims the microphone.
const orphaned = meetingStore.reapOrphans();
if (orphaned) console.log(`marked ${orphaned} interrupted meeting(s) as abandoned`);
// MCP tools are discovered over the network, so they join the registry here and again every
// hour (a server can add tools, and policy.json can change). A server that is down is logged
// and skipped; it must never stop the dashboard starting.
const refreshMcp = async (): Promise<string[]> => {
  try {
    return await syncMcpTools(loadPolicy());
  } catch (err) {
    return [`refresh failed (${err instanceof Error ? err.message : String(err)})`];
  }
};
const mcpStatus = await refreshMcp();
setInterval(() => void refreshMcp(), 3_600_000).unref();
if (DEVICE_TOKEN_PROBLEM) console.error(`  device token: ${DEVICE_TOKEN_PROBLEM}`);
if (DEVICE_TOKEN && DEVICE_PORT) {
  // Loopback always: the thing in front of this port (Tailscale Funnel) runs on this machine.
  http
    .createServer((req, res) => handle(req, res, "device"))
    // A taken port must not take the dashboard down with it.
    .on("error", (err) => console.error(`  device door: not open (${err.message})`))
    .listen(DEVICE_PORT, "127.0.0.1", () => console.log(`  device door: http://127.0.0.1:${DEVICE_PORT} (device token only, voice routes only)`));
}
http.createServer(handle).listen(PORT, HOST, () => {
  console.log(`agentspine dashboard API on http://${HOST}:${PORT}`);
  if (mcpStatus.length) console.log(`  mcp: ${mcpStatus.join("; ")}`);
  console.log(`  auth: ${TOKEN ? "token required on /api" : IS_LOCAL ? "none (localhost only)" : "NONE"}`);
  console.log(fs.existsSync(PUBLIC_DIR) ? "  serving static frontend from ./public" : "  API only (no ./public) — point your frontend here");
  console.log(`  scheduler: checking due jobs every ${SCHEDULER_TICK_MS / 1000}s`);
  console.log(
    `  watchdog: unanswered approvals re-pushed, then ${
      CONFIRM_EXPIRE_AFTER_MIN > 0 ? `expired after ${CONFIRM_EXPIRE_AFTER_MIN / 60}h` : "kept forever (expiry off)"
    }`,
  );
  console.log(`  tiers: ${describeTiers()}`);
  console.log(
    `  vision: ${
      visionConfigured()
        ? `${VISION_MODEL.replace(/^mlx-community\//, "")} — images attached to a message are read automatically`
        : "off (set VISION_LLM_URL to accept images)"
    }`,
  );
  // Which transports are actually live, and whether an approval can be answered from the
  // phone. Worth printing in full: every one of these failures is silent at the phone end.
  // ntfy was removed on 2026-11-26; the iPhone app is the only push.
  console.log(
    `  push: ${
      APNS_ENABLED
        ? `APNs (${store.activeDevices().length} device(s) registered)${remoteApprovalConfigured() ? ", Approve (Face ID) and Reject from the iPhone" : ""}`
        : "off (Mac banners only — see ios/README.md for the iPhone app)"
    }`,
  );
});
if (ensureMorningBrief()) console.log('  seeded a "Morning brief" schedule (weekdays 7:30am) — edit or delete it on the Schedules page');
runScheduler();
setInterval(runScheduler, SCHEDULER_TICK_MS);
const sweepFocus = (): void => {
  void prepareNext().catch(() => console.warn("[focus] Draft preparation unavailable. Showing source-based suggestions."));
};
setTimeout(sweepFocus, 30_000).unref();
setInterval(sweepFocus, 15 * 60_000).unref();
// Due tasks and follow-ups become notifications.
void sweepDueTasks();
setInterval(() => void sweepDueTasks(), 60_000).unref();
// Messages the outbox held (quiet hours, the daily cap) go out as one summary once it is allowed.
const sweepOutbox = (): Promise<number> => releaseHeld((t, b, o) => notify(t, b, o));
setInterval(() => void sweepOutbox(), 5 * 60_000).unref();
// Sunday evening: one push saying the week's review is ready (src/outbox-review.ts).
// The same tick queues (never applies) a proposal to switch off a schedule you almost always skip; it asks
// at most once per schedule per 90 days, so running it every few minutes costs one query.
const sweepReview = (): Promise<boolean> => {
  proposeSchedulesOff();
  // Not awaited: a slow local model must not delay the review's own push. A no-op unless RETRO_ENABLED.
  void runRetro((t, b, o) => notify(t, b, o));
  // The job proposer and the watcher rewriter, once a week at the same moment. Not awaited, for the same reason.
  // A no-op unless PROPOSE_WEEKLY; the rewriter also needs REWRITE_ENABLED (src/learn/weekly.ts).
  void runWeeklyLearners();
  return sendWeeklyReview((t, b, o) => notify(t, b, o));
};
setInterval(() => void sweepReview(), 5 * 60_000).unref();
// The morning heads-up: code-only, once a day, so a quiet morning costs one calendar read.
void sweepHeadsup();
setInterval(() => void sweepHeadsup(), 10 * 60_000).unref();
// The check-in: code-only too, and a no-op unless the check-in dial is Watch or On (src/modes.ts). The tick is
// short so a check lands soon after quiet hours end; the four-hour interval is its own gate.
void sweepCheckin();
setInterval(() => void sweepCheckin(), 10 * 60_000).unref();
// Inbox buckets (section 14, U7): its own timer, so the check-in's push never waits on a model.
setInterval(() => void sweepInboxSort(realSortDeps), 10 * 60_000).unref();
// Watched flights and drives. The tick is short; each watch has its own 30-minute floor, and outside
// its window a watch makes no call at all, so a quiet day costs nothing.
void sweepWatches();
setInterval(() => void sweepWatches(), 5 * 60_000).unref();
// The Instagram queue (docs/INSTAGRAM.md): code-only, and a no-op unless policy.json has an enabled
// `instagram` section. Even then it is a dry run that posts nothing until `publish` is exactly true.
// One minute, because a post's slot is a minute on a calendar and "one hour out" has a short window.
const sweepInstagram = async (): Promise<void> => {
  // loadPolicy is inside the try: a policy.json caught mid-edit must cost one tick, not the process.
  try {
    await instagramTick({ notify: (t, b, o) => notify(t, b, o), policy: loadPolicy() });
  } catch (err) {
    console.error("instagram sweep error:", err instanceof Error ? err.message : err);
  }
};
setInterval(() => void sweepInstagram(), 60_000).unref();
// Hosted post files nothing needs any more (src/instagram/media.ts, decision of 2026-12-23): code-only, and a no-op
// unless policy.json has an enabled `mediaCleanup` section. Even then it only lists until `delete` is exactly
// true. Its own timer and its own try, once a day, so a host that is down can never hold up a post.
let mediaCleanupSaid = "";
const sweepMedia = async (): Promise<void> => {
  try {
    const line = igMedia.cleanupLine(await igMedia.sweepUploads(loadPolicy())) ?? "";
    if (line && line !== mediaCleanupSaid) console.log(`  ${line}`);
    mediaCleanupSaid = line;
  } catch (err) {
    console.error("media cleanup error:", err instanceof Error ? err.message : err);
  }
};
setTimeout(() => void sweepMedia(), MEDIA_SWEEP_FIRST_MS).unref();
setInterval(() => void sweepMedia(), MEDIA_SWEEP_EVERY_MS).unref();
// Bluesky and Threads (docs/SOCIAL.md): the same rules, its own queue. A no-op unless policy.json has an enabled
// `bluesky` or `threads` section, and a dry run until that section's `publish` is exactly true.
const sweepSocial = async (): Promise<void> => {
  try {
    await socialTick({ notify: (t, b, o) => notify(t, b, o), policy: loadPolicy() });
  } catch (err) {
    console.error("social sweep error:", err instanceof Error ? err.message : err);
  }
};
setInterval(() => void sweepSocial(), 60_000).unref();
// Queued posts on a Google calendar (docs/SOCIAL.md): code-only, and a no-op unless policy.json has an enabled
// `socialCalendar` section that names one of google.write.calendars. Its own timer and its own try, so a
// calendar problem can never hold up a post, and a line is logged only when it differs from the last one.
const socialCalendar = createCalendarSync();
let socialCalendarSaid = "";
const sweepSocialCalendar = async (): Promise<void> => {
  try {
    const line = socialCalendarLine(await socialCalendar.pass(loadPolicy()));
    if (line && line !== socialCalendarSaid) console.log(`  ${line}`);
    socialCalendarSaid = line;
  } catch (err) {
    console.error("social calendar sweep error:", err instanceof Error ? err.message : err);
  }
};
void sweepSocialCalendar();
setInterval(() => void sweepSocialCalendar(), CALENDAR_SYNC.intervalMs).unref();
// Flash cards that have come due earn one nudge a day.
void sweepDueCards();
setInterval(() => void sweepDueCards(), 10 * 60_000).unref();
prune();
setInterval(prune, PRUNE_INTERVAL_MS).unref();
// Kept recordings are measured in hours, so they cannot wait for the daily prune.
pruneAudio();
setInterval(pruneAudio, 5 * 60_000).unref();
watchdog();
setInterval(watchdog, CONFIRM_SWEEP_MS).unref();
