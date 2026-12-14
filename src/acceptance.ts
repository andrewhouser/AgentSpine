/**
 * Accepting a cloud provider for kinds of private content (D3, M1.10; PLATFORM section 7).
 *
 * The record lives in the home's policy, under one key, `acceptance`:
 *
 *     "acceptance": { "cloud": { "mail": { "at": "2026-12-13T21:04:00.000Z", "host": "api.openai.com" } } }
 *
 * provider id -> source kind -> the date a person turned it on, and the host the provider pointed at then. The host is
 * what was accepted (M1.15): a provider id is only a slot in `.env`, and pointing `CLOUD_LLM_URL` at another company
 * must not carry "mail accepted" over to it. An entry whose host is not the provider's host now, or that has none (one
 * written before the host was recorded), reads as not accepted until a person turns it on again. Turning one off removes it (the data log
 * keeps that it was ever on). Off by default: no key, nothing accepted, and today's behaviour exactly.
 *
 * Two halves with different rules:
 *
 * - `isAccepted` is the reader the rail asks (`acceptedFor` in src/providers.ts). It runs on the send path,
 *   so it never throws: a missing, unreadable or broken policy, a provider id that is not a plain name, a
 *   kind outside the list (src/source-kinds.ts), or an entry without a real date all read as no.
 * - `setAcceptance` is the writer. It is the second code writer of policy.json beside `applyProposal`
 *   (src/learn/promote.ts), and like it is reached only from one dashboard route behind the token, from a
 *   person's click; no tool names this file (test/architecture.test.mjs pins both). It writes the way
 *   `writeWhole` (src/settings.ts) does: owner-only, through a fresh name renamed into place, never over a
 *   file that does not parse or a symlink, and every key it does not own kept as it was.
 *
 * What acceptance never reaches, by the order of `mayCarry` and not by anything here: a project marked
 * "never leaves" (M1.4), and reflection and the learners (LEARNING invariant 4), which are sealed.
 */
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { POLICY_PATH } from "./config.ts";
import { liveFileWritten } from "./protected-paths.ts";
import { isSourceKind, KIND_LABELS, SOURCE_KINDS } from "./source-kinds.ts";
import type { SourceKind } from "./source-kinds.ts";

export type AcceptanceEntry = { at: string; host?: string };
export type AcceptanceRecord = Record<string, Partial<Record<SourceKind, AcceptanceEntry>>>;

/** `host:port` of an address, lower-cased, or null when it does not parse. */
export const hostOfUrl = (url: string): null | string => {
  try {
    return new URL(url).host.toLowerCase() || null;
  } catch {
    return null;
  }
};

/**
 * Where each provider points now, as `.env` declared it. Told by src/tiers.ts when it builds the provider list; a
 * provider nobody registered has no host, and nothing is accepted for it.
 */
const hosts = new Map<string, string>();
export const registerProviderHosts = (list: readonly { baseUrl: string; id: string }[]): void => {
  hosts.clear();
  for (const p of list) {
    const h = hostOfUrl(p.baseUrl);
    if (h) hosts.set(p.id, h);
  }
};
export const providerHost = (provider: string): null | string => hosts.get(provider) ?? null;
/** The providers that point at `host` now, for a tool call whose destination is a provider's own host (M1.3). */
export const providersAtHost = (host: string): string[] => [...hosts].filter(([, h]) => h === host.toLowerCase()).map(([id]) => id);

const validHost = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 255;

/** A provider id as `.env` and the provider list spell it. A service name ("meeting extraction", "endpoint:embeddings") never is. */
const PROVIDER_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

const validDate = (v: unknown): v is string => typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v));

/** Only the well-formed entries of whatever `acceptance` holds. */
const clean = (raw: unknown): AcceptanceRecord => {
  const out: AcceptanceRecord = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [provider, kinds] of Object.entries(raw as Record<string, unknown>)) {
    if (!PROVIDER_ID.test(provider) || !kinds || typeof kinds !== "object" || Array.isArray(kinds)) continue;
    const row: Partial<Record<SourceKind, AcceptanceEntry>> = {};
    for (const [kind, entry] of Object.entries(kinds as Record<string, unknown>)) {
      const { at, host } = (entry as { at?: unknown; host?: unknown } | null) ?? {};
      if (isSourceKind(kind) && validDate(at)) row[kind] = validHost(host) ? { at, host } : { at };
    }
    if (Object.keys(row).length) out[provider] = row;
  }
  return out;
};

// Read again only when the file changes: the rail may ask several times per model call.
let cache: { key: string; record: AcceptanceRecord } | null = null;

/** The record as it stands, well-formed entries only. Never throws: anything wrong reads as nothing accepted. */
export const readAcceptance = (): AcceptanceRecord => {
  try {
    const st = fs.statSync(POLICY_PATH);
    const key = `${st.ino}:${st.size}:${st.mtimeMs}`;
    if (cache?.key === key) return cache.record;
    const record = clean((JSON.parse(fs.readFileSync(POLICY_PATH, "utf8")) as { acceptance?: unknown })?.acceptance);
    cache = { key, record };
    return record;
  } catch {
    return {};
  }
};

/** Has this home accepted `provider` for private content of `kind`? The rail's question; see the header. */
export const isAccepted = (provider: string, kind: string | undefined): boolean => {
  if (!isSourceKind(kind) || !PROVIDER_ID.test(provider)) return false;
  const host = providerHost(provider);
  return host !== null && readAcceptance()[provider]?.[kind]?.host === host;
};

export type SetAcceptanceResult = { ok: true; record: Partial<Record<SourceKind, AcceptanceEntry>> } | { error: string; ok: false };

/**
 * Turn one kind on or off for one provider, and write the policy. The caller (the dashboard route) has
 * already checked that `provider` is a declared cloud provider; this checks the shape again so that a
 * call from anywhere else cannot write anything odd. Returns that provider's record after the write.
 */
export const setAcceptance = (provider: string, kind: string, on: boolean, when: Date = new Date()): SetAcceptanceResult => {
  if (!PROVIDER_ID.test(provider)) return { error: "not a provider id", ok: false };
  if (!isSourceKind(kind)) return { error: `kind must be one of ${SOURCE_KINDS.join(", ")}`, ok: false };
  const host = providerHost(provider);
  if (on && host === null) return { error: "that provider has no address to accept", ok: false };
  let policy: Record<string, unknown>;
  try {
    // A symlink is refused, as settings files are: the rename below would replace the link, not its target,
    // and quietly fork the policy from wherever the link pointed.
    if (fs.lstatSync(POLICY_PATH).isSymbolicLink()) return { error: `${POLICY_PATH} is a symlink; not written`, ok: false };
    const parsed: unknown = JSON.parse(fs.readFileSync(POLICY_PATH, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { error: "policy.json is not an object; not written", ok: false };
    policy = parsed as Record<string, unknown>;
  } catch (err) {
    // Missing or broken: never written over. A broken policy is the person's to fix, and a missing one is `npm run setup`.
    return { error: `could not read policy: ${err instanceof Error ? err.message : String(err)}; not written`, ok: false };
  }
  const record = clean(policy.acceptance);
  const row = { ...record[provider] };
  // Turning on again keeps the first date, unless the provider now points somewhere else: that is a new acceptance.
  if (on) row[kind] = row[kind]?.host === host ? row[kind] : { at: when.toISOString(), host: host! };
  else delete row[kind];
  if (Object.keys(row).length) record[provider] = row;
  else delete record[provider];
  if (Object.keys(record).length) policy.acceptance = record;
  else delete policy.acceptance;

  const dir = path.dirname(POLICY_PATH);
  const tmp = path.join(dir, `.${path.basename(POLICY_PATH)}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`);
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(policy, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    fs.renameSync(tmp, POLICY_PATH);
    // A person's change, so a command running now must not put the old record back (B5): a revocation stays revoked.
    liveFileWritten(POLICY_PATH);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    return { error: `could not write policy: ${err instanceof Error ? err.message : String(err)}`, ok: false };
  }
  cache = null;
  return { ok: true, record: record[provider] ?? {} };
};

/** One provider's acceptance as a screen shows it: every kind, in order, on or off, with the date it was turned on. */
export const acceptanceView = (
  provider: string,
): { acceptedHost: null | string; at: null | string; kind: SourceKind; label: string; on: boolean }[] => {
  const row = readAcceptance()[provider] ?? {};
  // `on` is what the rail does now; `acceptedHost` is where a person accepted it, so a screen can say "accepted for
  // api.example.com, which this provider no longer points at" (M1.15).
  return SOURCE_KINDS.map((kind) => ({
    acceptedHost: row[kind] ? (row[kind]!.host ?? null) : null,
    at: row[kind]?.at ?? null,
    kind,
    label: KIND_LABELS[kind],
    on: isAccepted(provider, kind),
  }));
};
