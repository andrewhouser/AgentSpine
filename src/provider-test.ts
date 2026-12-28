/**
 * "Does this model provider answer?", asked by a person from Settings → Models, or from Today on an install no model
 * has answered yet (PLAN-open-work section 22, M6.2).
 *
 * `src/model-probe.ts` already says whether the host is up, and it counts any answer under 500 on purpose: it runs
 * every few seconds and only wants to know that a machine is there. So a rejected key, a wrong model name and an
 * embedding-only server all read as connected, and the first sign of trouble is a failed chat. This is the other
 * question, asked rarely: three steps, each with its own answer, and for the one that failed, what to change.
 *
 *   1. host     the address answered at all (`GET /models`, which costs the server nothing)
 *   2. model    sign-in was accepted and the configured model takes chat
 *   3. answer   a made-up question came back with words in it, how long it took, and which model said so
 *
 * ## What it sends, and where
 *
 * One fixed question (`QUESTION`), to the one provider asked about. It does not go through the router, on purpose:
 * `route()` falls through to the next provider when one fails, which is right for work and would make this test pass
 * on somebody else's answer. It carries no profile, memory, project or tool, so there is nothing for the privacy rail
 * to weigh. Keep it that way: a parameter for the text would be a road round the rail.
 *
 * ## What it still respects
 *
 * - **The model host's queue.** That server takes one request at a time, so a local test waits its turn in the person
 *   lane, says so, and can be called off while it waits. Only the question waits; the first step does not.
 * - **The cloud caps.** A cloud test spends a few tokens, so `guardCloudCall` is asked first and the call is recorded.
 * - **Routing state is left alone.** A test neither cools a provider, marks it broken nor clears it. When a broken one
 *   answers, the result says that "It is fixed" is still to be pressed: clearing is that button's meaning, not a side
 *   effect of this one.
 *
 * `.env` is read once, at start, so every remedy that changes it says to restart. Without that, "try again" would test
 * the old value and look like the fix had failed.
 *
 * All the words are written here and the clients only lay them out, so web, iPhone and Mac cannot tell different
 * stories. What a provider said is never quoted beyond its status and a clean error code: a 401 body can hold part of a
 * key, and a hostile server should not get to write a sentence on this screen. Its answer is shown, clipped, as text.
 */
import { CloudCapError, guardCloudCall } from "./cloud-cap.ts";
import { classify, apiKindOf } from "./limit-table.ts";
import { chatReply, clientFor, LLMError } from "./llm.ts";
import type { ChatReply } from "./llm.ts";
import * as store from "./memory/store.ts";
import { providerStates } from "./provider-state.ts";
import type { Provider } from "./providers.ts";
import { enqueue, queueStatus } from "./queue.ts";

/** The whole of what is ever sent. Made up, so it says nothing about anyone. */
export const QUESTION = "In one short sentence, what is two plus three?";
/** The model list. Longer than the periodic probe's 1.5 s: someone is waiting for a true answer, and a busy host is slow. */
export const HOST_TIMEOUT_MS = 5_000;
/** The question. Long enough for a server that loads its model on the first request, which can take most of a minute. */
export const ANSWER_TIMEOUT_MS = 90_000;
/** A sentence needs about twenty. The rest is room for a model that thinks first whatever it is told. */
export const ANSWER_MAX_TOKENS = 256;
const ANSWER_CHARS = 200;
const NAME_CHARS = 100;
/** How many of a server's models a remedy names. A Hugging Face cache can list dozens. */
const NAMES_SHOWN = 4;

export type TestStepKey = "answer" | "host" | "model";
/** `unknown`: the next step failed in a way that says nothing about this one. */
export type TestStepState = "failed" | "ok" | "running" | "todo" | "unknown" | "waiting";

export interface TestStep {
  key: TestStepKey;
  label: string;
  /** For a step that failed: what to change, in one or two sentences. */
  remedy?: string;
  /** What was found. Empty until there is something to say. */
  says: string;
  state: TestStepState;
}

export interface ProviderTest {
  /** When it started, ISO. */
  at: string;
  /** Something worth knowing after a pass. */
  note?: string;
  provider: string;
  /** What the model said, clipped. */
  reply?: string;
  state: "cancelled" | "failed" | "passed" | "running" | "waiting";
  steps: TestStep[];
}

const clean = (v: string, max: number): string => {
  const t = v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return "that address";
  }
};

const seconds = (ms: number): string => (ms < 950 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`);

/** The settings that belong to each declaring address, for a remedy that names what to edit. */
const MODEL_SETTING: Record<string, string> = { cloud: "CLOUD_MODEL", fast: "FAST_MODEL", local: "LOCAL_MODEL", vision: "VISION_MODEL" };
const addressSetting = (p: Provider): string => (p.id === "cloud" ? "CLOUD_LLM_URL" : p.declaredBy);
const RESTART = "then restart AgentSpine, because .env is read only at start";

interface Finding {
  remedy: string;
  says: string;
}

/** Why nothing answered, from the socket's own error code. */
const unreachable = (p: Provider, err: unknown): Finding => {
  const e = err as { cause?: { code?: unknown }; name?: string };
  const code = String(e?.cause?.code ?? "");
  const where = hostOf(p.baseUrl);
  const setting = addressSetting(p);
  if (code === "ENOTFOUND" || code === "EAI_AGAIN")
    return { remedy: `Check the name in ${setting}, ${RESTART}. For a machine at home, its IP address is the surest.`, says: `No machine called ${where} was found.` };
  if (code === "ECONNREFUSED")
    return p.id === "cloud"
      ? { remedy: `Check the address and port in ${setting}, ${RESTART}.`, says: `Nothing is listening at ${where}.` }
      : { remedy: `Start the model server, or correct the port in ${setting}, ${RESTART}. If it runs on another machine, it must listen on 0.0.0.0 and not only on itself.`, says: `The machine is there, but nothing is listening at ${where}.` };
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code))
    return { remedy: `Check whether ${setting} should start with http:// or https://, ${RESTART}.`, says: `${where} could not make a secure connection.` };
  if (e?.name === "TimeoutError")
    return queueStatus().running && p.lease
      ? { remedy: "The model host is working on something else right now, which can make it slow to reply. Try again when that finishes.", says: `${where} did not reply within ${HOST_TIMEOUT_MS / 1000} seconds.` }
      : { remedy: `Check that the machine is awake and on this network, and that ${setting} is its address now.`, says: `${where} did not reply within ${HOST_TIMEOUT_MS / 1000} seconds.` };
  return { remedy: `Check that the machine is on, that this one is on the same network, and that ${setting} is right. On a Mac, also check Local Network under Privacy & Security.`, says: `${where} could not be reached.` };
};

interface Listing {
  /** Model names, or null when the server gave no list this could read. */
  models: null | string[];
  status: number;
}

/** Step 1. Any HTTP answer is a host that is there. Not redirected: the address the person set is the one being tested. */
const askHost = async (p: Provider): Promise<Listing> => {
  const res = await fetch(`${p.baseUrl.replace(/\/+$/, "")}/models`, {
    headers: { authorization: `Bearer ${p.apiKey}` },
    redirect: "manual",
    signal: AbortSignal.timeout(HOST_TIMEOUT_MS),
  });
  let models: null | string[] = null;
  try {
    const body = (await res.json()) as { data?: unknown };
    if (res.ok && Array.isArray(body?.data)) {
      models = body.data.map((m) => (m as { id?: unknown })?.id).filter((id): id is string => typeof id === "string" && id !== "");
    }
  } catch {
    // Not JSON, or cut off. It answered, which is all this step asks.
  }
  return { models, status: res.status };
};

const signInFailed = (p: Provider, status: number): Finding =>
  p.id === "cloud"
    ? { remedy: `Check OPENAI_API_KEY and that its account may use ${clean(p.model, NAME_CHARS)}, ${RESTART}.`, says: `The key was rejected (${status}).` }
    : { remedy: `AgentSpine sends no key to ${p.declaredBy}. Run that server without one, or if it is a cloud service, set it with OPENAI_API_KEY and CLOUD_LLM_URL instead.`, says: `The server wants a key (${status}).` };

const listed = (models: string[]): string => {
  const names = models.slice(0, NAMES_SHOWN).map((m) => clean(m, NAME_CHARS)).join(", ");
  return models.length > NAMES_SHOWN ? `${names} and ${models.length - NAMES_SHOWN} more` : names;
};

/** A server's own words for "that model is not for chat": Ollama, OpenAI and the embedding servers each have some. */
const NOT_CHAT = /not support (?:chat|generate)|not a chat model|does not support chat|only supports? embedding|embedding model|embeddings? only/i;

/** Which step a failed question belongs to, and what to do about it. */
const readFailure = (p: Provider, err: unknown, models: null | string[]): Finding & { step: "answer" | "model" } => {
  const setting = MODEL_SETTING[p.id] ?? "the model name";
  const model = clean(p.model, NAME_CHARS);
  if (err instanceof CloudCapError) return { remedy: "Wait for the cap to reset, or raise it in .env and restart.", says: err.message, step: "answer" };
  if (!(err instanceof LLMError)) return { remedy: "Try again. If it keeps failing, the server's log on this machine has the detail.", says: "The test itself failed before an answer came back.", step: "answer" };
  if (err.timedOut) return { remedy: "A model that is still loading can take this long the first time, so try once more. If it happens again, the model is probably too large for that machine.", says: `The question was accepted, but no answer came within ${ANSWER_TIMEOUT_MS / 1000} seconds.`, step: "answer" };
  const { code, status } = err;
  const told = [status, code].filter(Boolean).join(", ");
  if (status === 401) return { ...signInFailed(p, status), step: "model" };
  if (NOT_CHAT.test(err.message))
    return { remedy: `Set ${setting} to a chat model${models?.length ? ` (this server lists ${listed(models)})` : ""}, ${RESTART}.`, says: `${model} does not take chat. It looks like an embedding model.`, step: "model" };
  if (status === 403) return { ...signInFailed(p, status), step: "model" };
  if (status === 404 || code === "model_not_found") {
    const has = models?.includes(p.model) ?? false;
    if (models?.length && !has) return { remedy: `Set ${setting} to one it lists (${listed(models)}), ${RESTART}.`, says: `The server has no model called ${model}.`, step: "model" };
    if (has) return { remedy: `That server may only make embeddings. Point ${addressSetting(p)} at one that answers chat, ${RESTART}.`, says: `The server lists ${model}, but has no chat at this address.`, step: "model" };
    if (code === "model_not_found") return { remedy: `Correct ${setting}, ${RESTART}.`, says: `The provider has no model called ${model}.`, step: "model" };
    return { remedy: `Check the path in ${addressSetting(p)}: most servers need it to end in /v1. Correct it, ${RESTART}.`, says: "Something answered, but there is no chat at this address.", step: "model" };
  }
  if (status !== null) {
    const verdict = classify(apiKindOf(p), err).kind;
    if (verdict === "broken") return { remedy: "Check the account's billing and quota with the provider.", says: `The provider refused the request (${told}).`, step: "answer" };
    if (verdict === "rate_limit" || status === 429) return { remedy: "Wait a minute and try again.", says: `The provider is at its limit (${told}).`, step: "answer" };
    if (status >= 500) return { remedy: "Look at that server's own log: it took the question and failed on it. Running out of memory is the usual reason.", says: `The server failed while answering (${told}).`, step: "answer" };
    return { remedy: `Check that ${setting} names a chat model that server supports.`, says: `The server refused the question (${told}).`, step: "answer" };
  }
  if (/reasoning and no content/.test(err.message)) return { remedy: `Turn thinking off on that server, or set ${setting} to a model that can answer without it, ${RESTART}.`, says: "The model spent the whole reply thinking and never answered.", step: "answer" };
  if (/unexpected response shape|JSON/i.test(err.message)) return { remedy: `Check that ${addressSetting(p)} is an OpenAI-style server and that its path ends in /v1, ${RESTART}.`, says: "Something answered, but not in the form a chat server uses.", step: "model" };
  return { remedy: "Try again. If it keeps happening, look at that server's own log.", says: "The connection dropped before an answer came back.", step: "answer" };
};

const LABELS: Record<TestStepKey, string> = { answer: "Answer received", host: "Host reachable", model: "Model available" };
const fresh = (provider: string): ProviderTest => ({
  at: new Date().toISOString(),
  provider,
  state: "running",
  steps: (["host", "model", "answer"] as const).map((key) => ({ key, label: LABELS[key], says: "", state: key === "host" ? "running" : "todo" })),
});

const live = (t: ProviderTest): boolean => t.state === "running" || t.state === "waiting";
/** Read through a call, because a cancel lands from another request while this one is waiting. */
const calledOff = (t: ProviderTest): boolean => t.state === "cancelled";

/** Run the three steps, writing what is found onto `t` as it goes, which is what a client polling it sees. */
const run = async (p: Provider, t: ProviderTest): Promise<void> => {
  const set = (key: TestStepKey, state: TestStepState, says = "", remedy?: string): void => {
    const s = t.steps.find((x) => x.key === key) as TestStep;
    s.state = state;
    s.says = says;
    if (remedy) s.remedy = remedy;
  };

  let listing: Listing;
  const asked = performance.now();
  try {
    listing = await askHost(p);
  } catch (err) {
    const why = unreachable(p, err);
    set("host", "failed", why.says, why.remedy);
    t.state = "failed";
    return;
  }
  if (listing.status >= 300 && listing.status < 400) {
    set("host", "failed", `${hostOf(p.baseUrl)} sends requests on to another address.`, `AgentSpine does not follow that, so private work cannot end up somewhere you did not choose. Put the final address in ${addressSetting(p)}, ${RESTART}.`);
    t.state = "failed";
    return;
  }
  set("host", "ok", `${hostOf(p.baseUrl)} replied in ${seconds(performance.now() - asked)}.`);

  // Only 401 ends it here. A key limited to chat can be refused the list with a 403, and a server with no list answers
  // 404; in both the question itself is the honest test.
  if (listing.status === 401) {
    const why = signInFailed(p, 401);
    set("model", "failed", why.says, why.remedy);
    t.state = "failed";
    return;
  }

  const ask = async (): Promise<{ ms: number; reply: ChatReply } | null> => {
    if (calledOff(t)) return null;
    t.state = "running";
    set("model", "running");
    set("answer", "running");
    // Left to push as it does for any call outside a run: that push is once per period, so swallowing it here would
    // leave the next unattended job that hits the cap silent.
    if (p.class === "cloud") guardCloudCall(null, { provider: p.id });
    const started = performance.now();
    const reply = await chatReply(clientFor(p.baseUrl, p.apiKey), p.model, [{ content: QUESTION, role: "user" }], {
      maxTokens: ANSWER_MAX_TOKENS,
      provider: p.id,
      purpose: "provider-test",
      timeoutMs: ANSWER_TIMEOUT_MS,
    });
    return { ms: performance.now() - started, reply };
  };

  try {
    if (p.lease && queueStatus().running) {
      t.state = "waiting";
      set("model", "waiting", "Waiting for the model host, which does one thing at a time and is busy.");
    }
    const got = p.lease ? await enqueue(ask, "person") : await ask();
    if (!got) return;
    const { ms, reply } = got;
    const by = clean(reply.answeredBy ?? p.model, NAME_CHARS);
    const text = clean(reply.text, ANSWER_CHARS);
    set("model", "ok", `${by} takes chat.`);
    if (!text) {
      set("answer", "failed", "The model replied with nothing.", `Try again. If it stays empty, set ${MODEL_SETTING[p.id]} to another chat model, ${RESTART}.`);
      t.state = "failed";
      return;
    }
    set("answer", "ok", `${by} answered in ${seconds(ms)}.`);
    t.reply = text;
    t.state = "passed";
    if (providerStates().some((s) => s.provider === p.id && s.state === "broken")) t.note = "It answers now, but it is still being skipped. Press “It is fixed” to use it again.";
  } catch (err) {
    const why = readFailure(p, err, listing.models);
    if (why.step === "model") {
      set("model", "failed", why.says, why.remedy);
      set("answer", "todo");
    } else {
      const inList = listing.models?.includes(p.model) ?? false;
      set("model", inList ? "ok" : "unknown", inList ? `The server lists ${clean(p.model, NAME_CHARS)}.` : "Could not tell, because no answer came back.");
      set("answer", "failed", why.says, why.remedy);
    }
    t.state = "failed";
  }
};

/** The last test of each provider. In memory: it describes the server as it is running, and a restart changes that. */
const TESTS = new Map<string, ProviderTest>();
let passedOnce = false;

export const lastTest = (id: string): null | ProviderTest => TESTS.get(id) ?? null;

/** Test one provider to the end. `startTest` is what the server uses; this one is awaited, for tests. */
export const testProvider = async (p: Provider, t: ProviderTest = fresh(p.id)): Promise<ProviderTest> => {
  try {
    await run(p, t);
  } catch (err) {
    // `run` handles every failure it knows. This is for one it does not, so no test is ever left "running".
    console.warn(`[provider-test] ${p.id}: ${err instanceof Error ? err.message : String(err)}`);
    t.state = "failed";
  }
  if (t.state === "passed") passedOnce = true;
  return t;
};

/** Start a test and return at once. A second press while one is going gets the same one, never a second question. */
export const startTest = (p: Provider): ProviderTest => {
  const going = TESTS.get(p.id);
  if (going && live(going)) return going;
  const t = fresh(p.id);
  TESTS.set(p.id, t);
  void testProvider(p, t);
  return t;
};

/**
 * Leave the line. Only while waiting: once the question is sent it ends by itself within `ANSWER_TIMEOUT_MS`. The
 * empty turn it leaves in the queue sends nothing and is over at once.
 */
export const cancelTest = (id: string): null | ProviderTest => {
  const t = TESTS.get(id);
  if (t?.state === "waiting") {
    t.state = "cancelled";
    for (const s of t.steps) if (s.state === "waiting") Object.assign(s, { says: "Not tested.", state: "todo" });
  }
  return t ?? null;
};

/** Whether this is an install no model has answered yet, which is when Today offers the test. */
export const neverAnswered = (): boolean => {
  if (passedOnce) return false;
  // Once true it stays true, so an install in use stops asking the database on every refresh of Today.
  passedOnce = store.hasModelAnswered();
  return !passedOnce;
};

/** For tests only. */
export const resetProviderTests = (): void => {
  TESTS.clear();
  passedOnce = false;
};
