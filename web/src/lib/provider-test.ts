import type { ProviderRow, ProviderTestStep } from "./types.ts";

/**
 * The words round a provider test that the server does not write (src/provider-test.ts writes the rest). Mirrored by
 * `ProviderTestWords` in ios/AgentSpine/Core/Models.swift.
 */

/** Never "local" for a cloud provider: that button spends tokens on somebody else's machine. */
export const testLabel = (cls: ProviderRow["class"]): string => (cls === "local" ? "Test local answer" : "Test cloud answer");

export const testNote = (cls: ProviderRow["class"]): string =>
  cls === "local"
    ? "Asks this model one made-up question. Nothing of yours is sent, and no other model is tried."
    : "Asks this model one made-up question, which spends a few tokens. Nothing of yours is sent, and no other model is tried.";

/** Read out before each step, so the result does not rest on the mark or its color. */
export const stepWord = (state: ProviderTestStep["state"]): string =>
  ({ failed: "Failed", ok: "Passed", running: "Checking", todo: "Not checked", unknown: "Could not tell", waiting: "Waiting" })[state];

export const stepMark = (state: ProviderTestStep["state"]): string =>
  ({ failed: "✕", ok: "✓", running: "…", todo: "○", unknown: "?", waiting: "…" })[state];
