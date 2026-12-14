/**
 * A sent message's own id, and the retry that keeps it (M0.11).
 *
 * A send whose reply is lost (a phone on cellular, the dashboard over Tailscale) used to leave two choices: give up
 * on a message the server may well have taken, or send it again and pay for a second run and a second card. The
 * server now answers a repeat of the same `clientMessageId` in the same conversation with the first run, so the
 * id is minted once per message and every retry of that message carries it. A new message, including "Retry" on
 * an earlier turn, which is meant to ask again, gets a new id.
 */

/**
 * 32 hex characters from `getRandomValues`. Not `crypto.randomUUID`: that exists only on a secure origin, and the
 * dashboard is also opened over plain http on the LAN, where it is undefined.
 */
export const newClientMessageId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

/** How long to wait before each retry. Two, because a third failure in a row is an outage, not a dropped reply. */
export const SEND_RETRY_DELAYS_MS = [1000, 4000];

/**
 * Run `send` and retry it after a network failure only. `fetch` rejects with a TypeError when no reply came back,
 * which is the one case where the server may have the message and the client cannot know; an HTTP error is an
 * answer, so it is thrown at once. `send` must carry the same `clientMessageId` every time it is called, which is
 * what makes the retry safe: never replay a mutation without it.
 */
export const sendWithRetry = async <T>(
  send: () => Promise<T>,
  delays: readonly number[] = SEND_RETRY_DELAYS_MS,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<T> => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send();
    } catch (e) {
      if (!(e instanceof TypeError) || attempt >= delays.length) throw e;
      await sleep(delays[attempt]);
    }
  }
};
