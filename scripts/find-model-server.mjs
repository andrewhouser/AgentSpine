/**
 * Find a model server on this machine, for `npm run setup`.
 *
 * `.env.example` carries an invented address, so a fresh install used to start pointed at a machine that does not
 * exist, and the first sign of it was a failed chat. This looks where the common servers listen by default and, when
 * the answer is clear, puts it in the `.env` that setup has just made.
 *
 * This machine only. Looking round the network for open ports is not something a setup script should do unasked, and
 * a model host elsewhere is one line to type. It reads each server's model list and asks no model anything: whether
 * the model really answers is the test in the app (src/provider-test.ts).
 */
export const USUAL_PORTS = [
  { name: "MLX or llama.cpp", port: 8080 },
  { name: "MLX or llama.cpp", port: 8081 },
  { name: "Ollama", port: 11434 },
  { name: "LM Studio", port: 1234 },
  { name: "vLLM", port: 8000 },
];

/** Loopback answers or refuses at once; this is for a port held by something that accepts and says nothing. */
const TIMEOUT_MS = 1500;

/** A name that says it makes embeddings, reranks or hears speech, so it is not offered as the chat model. */
const NOT_CHAT = /embed|bge-|gte-|(?:^|[/-])e5-|minilm|rerank|whisper|kokoro/i;

/** A model name goes into `.env` as is, so one with a space, a quote or a line break is left for a person to type. */
const PLAIN_NAME = /^[\w./:@+-]{1,200}$/;

/** Every usual port with an OpenAI-style model list behind it: `{ chat, name, url }`, `chat` being its likely chat models. */
export const findModelServers = async (ports = USUAL_PORTS, timeoutMs = TIMEOUT_MS) => {
  const found = await Promise.all(
    ports.map(async ({ name, port }) => {
      const url = `http://127.0.0.1:${port}/v1`;
      try {
        const res = await fetch(`${url}/models`, { redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
        const body = await res.json();
        // Port 8080 and 8000 belong to every kind of web server; only a model list counts.
        if (!res.ok || !Array.isArray(body?.data)) return null;
        const ids = body.data.map((m) => m?.id).filter((id) => typeof id === "string" && PLAIN_NAME.test(id));
        return { chat: ids.filter((id) => !NOT_CHAT.test(id)), name, url };
      } catch {
        return null;
      }
    }),
  );
  return found.filter((s) => s !== null);
};

/**
 * `.env` with the found server in place of the example's invented one. Only the two example lines are replaced, and
 * only while they still hold exactly what the example holds, so nothing a person typed is ever changed.
 */
export const pointEnvAt = (env, example, { model, url }) => {
  let out = env;
  for (const [key, value] of [["LOCAL_LLM_URL", url], ["LOCAL_MODEL", model]]) {
    const line = new RegExp(`^${key}=.*$`, "m");
    const was = example.match(line)?.[0];
    if (value && was && out.match(line)?.[0] === was) out = out.replace(line, () => `${key}=${value}`);
  }
  return out;
};
