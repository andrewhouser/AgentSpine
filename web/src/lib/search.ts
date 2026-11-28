/**
 * Where a search over past runs found its words (PLAN-open-work section 13 H4). The server says which part
 * matched (`matched` on each hit of GET /api/search); this is how the three clients word it. `SearchWords` in
 * ios/AgentSpine/Core/Models.swift mirrors it, and test/search-screen.test.mjs holds the two equal.
 */
export type SearchMatch = "answer" | "goal" | "title" | "tool";

/** "Found in the answer", or "" for a part this build does not know (a newer server). */
export const matchedLine = (matched: null | string | undefined): string =>
  ({
    answer: "Found in the answer",
    goal: "Found in what you asked",
    title: "Found in the thread's title",
    tool: "Found in what it looked up",
  })[String(matched ?? "")] ?? "";
