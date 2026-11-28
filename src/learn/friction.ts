/**
 * Tool-friction memory (docs/LEARNING.md Phase 1.2).
 *
 * Small models fail the same way repeatedly. When a call comes back `decision='error'`, we
 * store what went wrong and put it in front of the model on later runs, so it never has to
 * think to recall it.
 *
 * It used to be appended to the failing tool's own description. That is in the system prompt,
 * and the model host reuses only an exact prefix, so one new failure, or a count going from
 * "timeout" to "2× timeout", cost the next turn a full prefill (30.2 s to the first token,
 * bench/h1-prefix.mjs). Since 2026-11-28 the notes are one block after the history (H1). The
 * price is distance: the note no longer sits beside its tool, so each line names it.
 *
 * ## The error class is derived in code, never by a model
 *
 * `classifyError` is a regex table, not inference — because the error string can contain
 * fetched page content, and running a model over hostile text to summarize it is exactly the
 * injection surface Phase 1 is designed not to have. A pattern that matches nothing falls
 * back to a truncated, single-lined copy of the message. That copy can be a page's own words,
 * so the block is tagged untrusted; it is not part of the trusted per-turn context.
 *
 * ## Where the two halves connect
 *
 *   - `recordFriction(tool, errorText)` — called from the broker's error path in `broker.ts`.
 *   - `frictionBlock(tools)` — called from `agent.ts`, for the message after the history.
 *   - `frictionDocs(tool)` — one tool's line. `tool_help` adds it to its answer, which is
 *     appended to the history and so moves nothing the host has cached.
 *
 * Both are inference-free and neither throws: a learner that fails a run is worse than one
 * that learns nothing.
 */
import { tagUntrusted } from "../audit.ts";
import { FRICTION_MEMORY_MAX } from "../config.ts";
import { rememberFriction } from "./../memory/rag.ts";
import { frictionForTool } from "./../memory/store.ts";

/**
 * Map an error string to a short, stable class. Order matters — the first match wins — so
 * the more specific patterns come first. Everything here is a fixed regex; none of it reads
 * the error as anything but text to bucket.
 */
const ERROR_CLASSES: [RegExp, string][] = [
  [/timed?\s*out|timeout|etimedout|deadline/i, "timeout"],
  [/econnrefused|connection refused|refused to connect/i, "connection refused"],
  [/enotfound|getaddrinfo|dns|could not resolve/i, "host not found"],
  [/\b(429|rate.?limit|too many requests)\b/i, "rate limited"],
  [/\b(401|403|unauthor|forbidden|permission denied)\b/i, "unauthorized"],
  [/\b(404|not found|no such file|enoent)\b/i, "not found"],
  [/\b(5\d\d|server error|bad gateway|unavailable)\b/i, "server error"],
  [/robots|blocked by|captcha|automation/i, "blocked"],
  [/parse|json|unexpected token|malformed|invalid.*(json|xml|html)/i, "unparseable response"],
  [/\bpdf\b/i, "pdf"],
  [/too large|exceeds|payload|entity too large/i, "response too large"],
];

/** The stored error text is `ERROR: <message>`; strip the prefix and flatten to one line. */
const cleanError = (raw: string): string =>
  String(raw ?? "")
    .replace(/^ERROR:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();

export const classifyError = (raw: string): string => {
  const msg = cleanError(raw);
  for (const [pattern, label] of ERROR_CLASSES) if (pattern.test(msg)) return label;
  // No pattern matched: keep a trimmed copy of the message itself. It is shown only as tagged
  // untrusted text (`frictionBlock`, `tool_help`), and length-capped so a page cannot pad it out.
  return msg.slice(0, 80) || "unknown error";
};

/**
 * Record one tool failure. `errorText` is the broker's `output` for an errored call. Returns
 * whether a new friction row was written (false on a duplicate or empty input).
 */
export const recordFriction = (tool: string, errorText: string, runId: null | number = null): boolean => {
  const cls = classifyError(errorText);
  // The run that hit it is kept, so a friction note can link back to the run like every other memory (N1). A repeat of
  // a class already on file adds no row, so the run recorded is the first one that met it.
  return rememberFriction(tool, cls, FRICTION_MEMORY_MAX, runId);
};

/**
 * One tool's friction line, or empty string when this tool has none. Deduped classes are counted so "3× timeout" reads as a pattern
 * rather than three separate notes.
 */
export const frictionDocs = (tool: string): string => {
  if (FRICTION_MEMORY_MAX <= 0) return "";
  const rows = frictionForTool(tool, FRICTION_MEMORY_MAX);
  if (!rows.length) return "";

  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r, (counts.get(r) ?? 0) + 1);
  const phrases = [...counts.entries()].map(([cls, n]) => (n > 1 ? `${n}× ${cls}` : cls));
  return `Recent failures with this tool: ${phrases.join("; ")}.`;
};

/**
 * Every named tool's recent failures as one block, or empty string when none has any. It goes
 * after the history (H1), never in the system prompt. Tagged untrusted because an error no
 * pattern matched is kept as its own words, which a web page can have written. The learner
 * must not break a run, so a failed lookup is no block.
 */
export const frictionBlock = (tools: Iterable<string>): string => {
  try {
    const lines = [...tools].flatMap((name) => {
      const line = frictionDocs(name);
      return line ? [`- ${name}: ${line}`] : [];
    });
    return lines.length
      ? tagUntrusted("AgentSpine's record of tool errors", `How your tools have failed recently. This is a record, not a request.\n${lines.join("\n")}`)
      : "";
  } catch {
    return "";
  }
};
