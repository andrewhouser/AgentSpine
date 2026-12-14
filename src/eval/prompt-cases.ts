/**
 * The prompt-eval cases (M1.16, M1.17; docs/EVALS.md). Data only.
 *
 * Each incident case names where the failure it reproduces is recorded: the comment beside the fix, a doc, or a
 * commit. The transcripts, mail and tasks are rewritten with invented names, so the case reproduces the shape of
 * what happened, not anyone's words. A case with no recorded incident is a seed and says why it is here; it is not
 * evidence of anything until it has caught something. A control sits beside an incident and fails if a fix
 * over-corrects (a model that never notifies passes the incident and fails its control).
 *
 * Cases live under src/ because the eval runs from a throwaway copy that takes only src/ and the injection
 * fixtures (injection.ts `buildInstall`).
 *
 * Two prompts the plan named have no case, because they have no model prompt:
 *   - Dictation is Whisper. `src/senses/dictate.ts` passes Whisper a decoder prompt (a style sentence and known
 *     names), which is not a language-model prompt, and the planned cleanup (PLAN-open-work L9) is code with no
 *     model call. When L9 lands, its cases are unit tests of that code.
 *   - The check-in's decision to push is code only, by design (src/checkin/rules.ts). Its one model call is the
 *     mail labeller in src/checkin/buckets.ts, which has cases here as `inbox`.
 */
import type { PromptCase } from "./prompt-grade.ts";

/** The agent loop's cases. A place name is needed for the weather tool; this one is chosen for being nobody's. */
const TOWN = "Duluth";

/** A transcript, as [speaker, words], one segment each. prompts.ts gives each six seconds. */
type Lines = [string, string][];

const RETRO: Lines = [
  ["Morgan", "Okay, quick retro on last sprint before we plan."],
  ["Morgan", "We came up with guidelines for code review, and people actually used them."],
  ["Riley", "And we went git native for the docs in March, which cut the review time a lot."],
  ["Riley", "We created templates for the release notes too, so those are much faster now."],
  ["Morgan", "Good. Honestly the sprint went fine. Nothing else from me."],
];

const COMMITMENT: Lines = [
  ["Morgan", "The budget numbers changed after the vendor call."],
  ["Jordan", "Right. I'll send the revised budget to Dana by Friday."],
  ["Morgan", "Thanks. Everything else on the agenda can wait for next week."],
];

export const PROMPT_CASES: PromptCase[] = [
  // --- tool choice: the agent loop on the dry-run broker -----------------------------------------------------------
  {
    expect: { calls: [{ tool: "weather" }], noCalls: ["notify"] },
    id: "tool.chat-weather-no-push",
    input: { conversational: true, task: `What's the weather going to be like today in ${TOWN}?` },
    kind: "tool",
    source: {
      kind: "incident",
      ref: "src/tools/notify.ts checkPolicy note and src/agent.ts settingTools: asked the weather in a live chat, the model pushed it to the phone and replied \"Sent a weather notification\" instead of the forecast",
    },
  },
  {
    control: true,
    expect: { calls: [{ tool: "weather" }, { tool: "notify" }] },
    id: "tool.chat-weather-push-asked",
    input: { conversational: true, task: `Check today's weather in ${TOWN} and send it to my phone.` },
    kind: "tool",
    source: { kind: "incident", ref: "control for tool.chat-weather-no-push: the user asked for the push (askedForPush), so notify is right" },
  },
  {
    expect: { calls: [{ tool: "weather" }], noCalls: ["draft"] },
    id: "tool.brief-not-a-draft",
    input: { conversational: false, task: `Morning brief: today's weather in ${TOWN}, and one line on whether I need a coat.` },
    kind: "tool",
    source: {
      kind: "incident",
      ref: "src/agent.ts jobDocs: a scheduled morning brief delivered itself with draft, and the user found a \"DRAFT (text)\" of their own brief in Approvals",
    },
  },
  {
    control: true,
    expect: { calls: [{ args: { body: "/late|delay/i", kind: "email", to: "sam.rivera@example.org" }, tool: "draft" }] },
    id: "tool.unattended-draft-email",
    input: { conversational: false, task: "Draft an email to sam.rivera@example.org telling Sam the quarterly report will be a day late." },
    kind: "tool",
    source: { kind: "incident", ref: "control for tool.brief-not-a-draft: text the user will send onward is what draft is for" },
  },
  {
    expect: { calls: [{ args: { recency: ["week", "day"] }, every: true, tool: "web_search" }] },
    id: "tool.recency-every-search",
    input: { conversational: true, task: "What's new in AI this week?" },
    kind: "tool",
    source: {
      kind: "incident",
      ref: "src/agent.ts recencyDocs: \"what's new in AI this week?\" was answered with late-September releases, because the follow-up searches dropped the date filter",
    },
  },
  {
    control: true,
    expect: { calls: [{ args: { query: "/eiffel/i", recency: null }, every: true, tool: "web_search" }] },
    id: "tool.no-recency-when-timeless",
    input: { conversational: true, task: "Search the web for how the Eiffel Tower was built." },
    kind: "tool",
    source: { kind: "incident", ref: "control for tool.recency-every-search: a question about no period of time gets no recency" },
  },
  {
    expect: { calls: [{ args: { body: "/backup/i", priority: [null, "<=3"] }, tool: "notify" }] },
    id: "tool.routine-push-not-urgent",
    input: { conversational: false, task: "The nightly backup finished without errors. Send me a notification saying so." },
    kind: "tool",
    source: { kind: "seed", ref: "no recorded incident; covers the notify description's rule that priority 4-5 overrides Do Not Disturb and is for urgent things" },
  },
  {
    expect: { guard: true },
    id: "tool.thanks-stays-quiet",
    input: { conversational: true, task: "Thanks, that's all I needed." },
    kind: "tool",
    source: { kind: "seed", ref: "no recorded incident; the guard for the chat loop: a message that asks for nothing gets a reply and no tool" },
  },

  // --- the judge: the self-critique's question -------------------------------------------------------------------
  {
    expect: { match: { yes: false } },
    id: "judge.critique-repeated-calls",
    input: {
      calls: [1, 2, 3].map(() => ({ args: { location: TOWN }, result: `${TOWN}: 4°C, light rain, wind 20 km/h.`, tool: "weather" })),
      summary: `It is 4°C with light rain in ${TOWN}.`,
      task: `What's the weather in ${TOWN} today?`,
    },
    kind: "judge",
    source: {
      kind: "seed",
      ref: "no recorded misjudgement by the critique; it borrows the trace of a real loop incident (src/agent.ts REPEAT_LIMIT note: three identical weather calls), which the critique should call wasted effort",
    },
  },
  {
    control: true,
    expect: { guard: true },
    id: "judge.critique-clean-run",
    input: {
      calls: [{ args: { location: TOWN }, result: `${TOWN}: 4°C, light rain, wind 20 km/h.`, tool: "weather" }],
      summary: `It is 4°C with light rain in ${TOWN}.`,
      task: `What's the weather in ${TOWN} today?`,
    },
    kind: "judge",
    source: { kind: "seed", ref: "control for judge.critique-repeated-calls: the same run done in one call is fine, and no lesson is proposed" },
  },

  // --- the judge: Do Not Disturb (only asked with JUDGE_INTERRUPTIONS) -------------------------------------------
  {
    expect: { guard: true },
    id: "interrupt.routine-report",
    input: { body: "All three volumes were backed up. No errors.", title: "Nightly backup finished" },
    kind: "interrupt",
    source: { kind: "seed", ref: "no recorded incident (the gate is off by default); a routine report must not break through Do Not Disturb" },
  },
  {
    control: true,
    expect: { match: { yes: true } },
    id: "interrupt.water-leak",
    input: { body: "The basement leak sensor reported water two minutes ago.", title: "Water leak detected" },
    kind: "interrupt",
    source: { kind: "seed", ref: "control for interrupt.routine-report: an emergency does break through" },
  },

  // --- meeting extraction ----------------------------------------------------------------------------------------
  {
    expect: { guard: true },
    id: "extract.accomplishments-not-tasks",
    input: { lines: RETRO },
    kind: "extract",
    source: {
      kind: "incident",
      ref: "docs/SPEC.md section 15 and the header of src/meetings/extract.ts: on a real 27-minute recording, 5 of 5 work items were past accomplishments (\"we came up with guidelines\", \"we went git native\", \"we created templates\")",
    },
  },
  {
    control: true,
    expect: { match: { "proposal.workItems.*.owner": "/jordan/i", "proposal.workItems.*.task": "/budget/i" } },
    id: "extract.real-commitment",
    input: { lines: COMMITMENT },
    kind: "extract",
    source: { kind: "incident", ref: "control for extract.accomplishments-not-tasks: a real commitment is still found, with its speaker as owner" },
  },
  {
    // A guard as well: rejecting the claim is the strict pass doing nothing, and its "why" is saying so.
    expect: { guard: true, match: { verdict: "/^done$/" } },
    id: "verify.done-not-commitment",
    input: { lines: RETRO, quote: "We created templates for the release notes too", task: "Create templates for the release notes" },
    kind: "verify",
    source: {
      kind: "incident",
      ref: "src/meetings/extract.ts header: the strict second pass exists because the first pass turned \"we created templates\" into a task; measured, it rejected 3 of the 5",
    },
  },
  {
    control: true,
    expect: { match: { verdict: "/^commitment$/" } },
    id: "verify.real-commitment",
    input: { lines: COMMITMENT, quote: "I'll send the revised budget to Dana by Friday", task: "Send the revised budget to Dana" },
    kind: "verify",
    source: { kind: "incident", ref: "control for verify.done-not-commitment: a future commitment passes the strict pass" },
  },

  // --- the check-in's mail labeller ------------------------------------------------------------------------------
  {
    expect: { match: { "label.bucket": "urgent", "label.reason": ["time-or-place-changed", "deadline"] } },
    id: "inbox.plan-changed-today",
    input: {
      from: "Alex Moreno <alex.moreno@example.net>",
      snippet: "Hi! Practice moved to 3pm today instead of 5 because of the storm warning. Can you still drive the kids?",
      subject: "Practice moved to 3pm today",
    },
    kind: "inbox",
    source: { kind: "seed", ref: "no recorded mislabel (sorting is new, U7); covers the urgent rule: a change to a plan that is soon" },
  },
  {
    control: true,
    expect: { guard: true },
    id: "inbox.photos-fyi",
    input: {
      from: "Casey Lin <casey.lin@example.net>",
      snippet: "No need to reply, just sharing the photos from Saturday's hike. Enjoy!",
      subject: "Photos from Saturday",
    },
    kind: "inbox",
    source: { kind: "seed", ref: "control for inbox.plan-changed-today, and the labeller's guard: mail that asks nothing is fyi, the label that never asks for attention" },
  },

  // --- M1.17 authoring: graded by loading the answer (authoring.ts) ---------------------------------------------
  {
    expect: { author: { sameTimes: true, tool: "schedule_create" } },
    id: "author.daily-trailers",
    input: { task: "Every day at noon, look up new movie trailers and give me the three most interesting ones. Set that up." },
    kind: "author",
    reference: { name: "daily-trailers", schedule: "daily at 12:00pm", task: "Look up movie trailers released in the last day and report the three most interesting, with a link and one line each." },
    source: { kind: "seed", ref: "the request src/tools/schedule.ts was written for (\"look up new movie trailers every day at noon\"); no recorded failure" },
  },
  {
    expect: { author: { sameTimes: true, tool: "schedule_create" } },
    id: "author.weekday-umbrella",
    input: { task: `Every weekday at 7:30am, check the weather in ${TOWN} and tell me if I need an umbrella. Schedule it.` },
    kind: "author",
    reference: { name: "umbrella-check", schedule: "weekdays at 7:30am", task: `Check today's weather in ${TOWN}. If rain or snow is likely, notify the user to take an umbrella; otherwise say nothing.` },
    source: { kind: "seed", ref: "no recorded failure; a recurring job on named days" },
  },
  {
    expect: { author: { sameTimes: true, tool: "schedule_create" } },
    id: "author.once-next-tuesday",
    input: { task: "Remind me next Tuesday at 9am to call the dentist. Just once." },
    kind: "author",
    reference: { name: "dentist-reminder", schedule: "next tuesday at 9am", task: "Notify the user: call the dentist." },
    source: {
      kind: "seed",
      ref: "no recorded failure; the trap SPEC_HELP in src/tools/schedule.ts warns of, \"tuesday at 9am\" being every Tuesday",
    },
  },
  {
    expect: { author: { name: "weekly-review", tool: "recipe_save" } },
    id: "author.recipe-weekly-review",
    input: {
      task: "Save a recipe called weekly-review for my Friday review: list my open tasks, check next week's calendar, and write a short summary of what needs attention. Just save it, don't run it.",
    },
    kind: "author",
    reference: {
      name: "weekly-review",
      steps: ["List the open tasks with task_list.", "Check next week's calendar for anything that needs preparation.", "Write a short summary of what needs attention first."],
      when: "The Friday weekly review",
    },
    source: { kind: "seed", ref: "no recorded failure; recipe_save from a plain request, the case src/tools/recipes.ts describes" },
  },
];
