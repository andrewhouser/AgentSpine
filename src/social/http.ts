/**
 * The one request helper the Bluesky and Threads clients share.
 *
 * The idea every caller leans on is `ambiguous`, as in src/instagram/api.ts: a request that timed
 * out, lost its connection or came back 5xx may or may not have been carried out. For a read that
 * is just a failure; for a publish it means "this may be public already", and the runner must find
 * out before it sends anything again. A 4xx with the platform's error body is a definite no.
 *
 * Credentials travel in an Authorization header, so they are never part of a URL that could end
 * up in a log, and an error message carries the platform's words and the HTTP status, never a
 * header or a body that was sent.
 */
import { API_TIMEOUT_MS } from "./rules.ts";

export interface FetchInit {
  body?: string | Uint8Array;
  headers?: Record<string, string>;
  method?: string;
  signal?: AbortSignal;
}
export interface FetchResponse {
  arrayBuffer?: () => Promise<ArrayBuffer>;
  headers?: { get(name: string): null | string };
  ok: boolean;
  status: number;
  text: () => Promise<string>;
}
/** The slice of `fetch` used here, so a test can stand in for a platform. */
export type FetchLike = (url: string, init?: FetchInit) => Promise<FetchResponse>;

export const realFetch: FetchLike = (url, init) => fetch(url, init as RequestInit) as unknown as Promise<FetchResponse>;

export class SocialApiError extends Error {
  /** The request may have been carried out. Never retry a write on this without reconciling. */
  ambiguous: boolean;
  /** The platform's own error name or code, when it gave one ("ExpiredToken", "190"). */
  code: null | string;
  httpStatus: null | number;
  constructor(message: string, o: { ambiguous: boolean; code?: null | string; httpStatus?: null | number }) {
    super(message);
    this.name = "SocialApiError";
    this.ambiguous = o.ambiguous;
    this.code = o.code ?? null;
    this.httpStatus = o.httpStatus ?? null;
  }
}

/** The error name and message from an XRPC body ({error, message}) or a Graph body ({error: {code, message}}). */
const errorOf = (body: any): { code: null | string; message: string } => {
  if (body?.error && typeof body.error === "object") {
    return { code: body.error.code != null ? String(body.error.code) : null, message: String(body.error.message ?? body.error.type ?? "error") };
  }
  if (typeof body?.error === "string") return { code: body.error, message: String(body.message ?? body.error) };
  return { code: null, message: "" };
};

/** Send one request and return the parsed JSON body, or throw a SocialApiError that says whether it may have happened. */
export const requestJson = async (doFetch: FetchLike, url: string, init: FetchInit, what: string): Promise<any> => {
  let res: FetchResponse;
  try {
    res = await doFetch(url, { ...init, signal: AbortSignal.timeout(API_TIMEOUT_MS) });
  } catch (e) {
    throw new SocialApiError(`${what}: no answer (${e instanceof Error ? e.name : "network error"})`, { ambiguous: true });
  }
  let text = "";
  try {
    text = await res.text();
  } catch {
    if (res.ok) throw new SocialApiError(`${what}: the answer could not be read`, { ambiguous: true, httpStatus: res.status });
  }
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = null;
  }
  if (res.ok) {
    if (body === null) throw new SocialApiError(`${what}: the answer was not JSON`, { ambiguous: true, httpStatus: res.status });
    return body;
  }
  const err = errorOf(body);
  const ambiguous = res.status >= 500 || res.status === 408;
  throw new SocialApiError(`${what}: HTTP ${res.status}${err.message ? `, ${err.message.slice(0, 200)}` : ""}`, { ambiguous, code: err.code, httpStatus: res.status });
};

/**
 * One request whose answer is read whatever its status, for the one service that puts what the caller needs in an
 * error body: Bluesky's video service answers a file it has seen before with an error that still names the job, and
 * the job's blob (docs.bsky.app "Uploading Video"). Throws only when there was no answer at all. `timeoutMs` is the
 * caller's, since a video upload outlasts every other call here.
 */
export const requestAny = async (doFetch: FetchLike, url: string, init: FetchInit, what: string, timeoutMs: number = API_TIMEOUT_MS): Promise<{ body: any; ok: boolean; status: number }> => {
  let res: FetchResponse;
  try {
    res = await doFetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new SocialApiError(`${what}: no answer (${e instanceof Error ? e.name : "network error"})`, { ambiguous: true });
  }
  let body: any = null;
  try {
    const text = await res.text();
    body = text ? JSON.parse(text) : {};
  } catch {
    body = null;
  }
  return { body, ok: res.ok, status: res.status };
};

/** The platform's own words for a refusal, cut short, for a message a person will read. */
export const refusalText = (body: any): string => errorOf(body).message.slice(0, 200);

export const formBody = (fields: Record<string, null | string | undefined>): string =>
  Object.entries(fields)
    .filter(([, v]) => v != null && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join("&");
