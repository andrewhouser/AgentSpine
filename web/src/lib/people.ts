/**
 * The person page's shapes and its few sentences (PLAN-open-work section 15, R7). `PeopleWords` in
 * ios/AgentSpine/Core/Models.swift mirrors these, and test/people-screen.test.mjs holds them equal.
 * Everything else on the page is the server's: which way a promise runs, whether it is late.
 */
export interface PersonMoment {
  at: null | string;
  atMs: null | number;
  audio: boolean;
  meetingId: number;
  meetingTitle: string;
  quote: string;
  speaker: null | string;
}

export interface PersonOpenItem {
  claimId: number;
  direction: "they-owe" | "you-owe";
  due: null | string;
  inferred: boolean;
  late: boolean;
  moment: null | PersonMoment;
  text: string;
}

export interface PersonHeardItem {
  claimId: number;
  kind: string;
  moment: null | PersonMoment;
  reviewed: null | string;
  text: string;
}

/** One line of "For today" (section 15, R9), built in code. */
export interface ForTodayItem {
  claimId: number;
  kind: "they-owe" | "waiting" | "you-owe";
  late: boolean;
  moment: null | PersonMoment;
  text: string;
}

export interface Person {
  aliases: string[];
  daysSince: null | number;
  forToday: ForTodayItem[];
  heard: PersonHeardItem[];
  id: number;
  lastOneToOne: { at: string; meetingId: number; title: string } | null;
  name: string;
  nextOneToOne: { at: string; title: string } | null;
  onTeam: boolean;
  open: PersonOpenItem[];
}

export interface PersonRow {
  aliases: string[];
  daysSince: null | number;
  id: number;
  name: string;
  onTeam: boolean;
  theyOwe: number;
  youOwe: number;
}

const first = (name: string): string => name.trim().split(/\s+/)[0] ?? name;

/** "You owe" or "Lee owes". */
export const directionLabel = (direction: PersonOpenItem["direction"], name: string): string =>
  direction === "you-owe" ? "You owe" : `${first(name)} owes`;

/** "Last 1:1 8 days ago", "Last 1:1 today", or "No 1:1 recorded". */
export const oneToOneLine = (daysSince: null | number): string =>
  daysSince === null ? "No 1:1 recorded" : daysSince === 0 ? "Last 1:1 today" : daysSince === 1 ? "Last 1:1 yesterday" : `Last 1:1 ${daysSince} days ago`;

/** The list row's counts: "You owe 2 · they owe 1", or "Nothing open". */
export const openCountLine = (youOwe: number, theyOwe: number): string =>
  youOwe + theyOwe === 0 ? "Nothing open" : `You owe ${youOwe} · they owe ${theyOwe}`;

/** "12:40 into the meeting", from milliseconds. */
export const atLine = (atMs: null | number): string => {
  if (atMs === null || atMs < 0) return "";
  const s = Math.floor(atMs / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return `${h > 0 ? `${h}:${String(m).padStart(2, "0")}` : m}:${sec} into the meeting`;
};

/** The label on a "For today" line: "You owe", "Waiting to hear", "Lee owes you". */
export const forTodayLabel = (kind: ForTodayItem["kind"], name: string): string =>
  kind === "you-owe" ? "You owe" : kind === "waiting" ? "Waiting to hear" : `${first(name)} owes you`;

/** A 1:1 on the line: "Prep: 2 you owe · 1 they owe", or "Prep: nothing open". */
export const prepLine = (prep: { theyOwe: number; youOwe: number }): string =>
  prep.youOwe + prep.theyOwe === 0 ? "Prep: nothing open" : `Prep: ${prep.youOwe} you owe · ${prep.theyOwe} they owe`;

/** One row of "Due" (section 15, R12): an open commitment with whose it is. */
export interface DueItem extends PersonOpenItem {
  personId: number;
  personName: string;
}

export interface DueGroups {
  late: DueItem[];
  later: DueItem[];
  soon: DueItem[];
  undated: DueItem[];
}

/** The groups in the order the screen shows them, with their headings. */
export const DUE_SECTIONS: { key: keyof DueGroups; label: string }[] = [
  { key: "late", label: "Late" },
  { key: "soon", label: "This week" },
  { key: "later", label: "Later" },
  { key: "undated", label: "No date said" },
];

/** Whose it is: "You owe Lee" or "Lee owes you". */
export const dueOwnerLine = (direction: PersonOpenItem["direction"], name: string): string =>
  direction === "you-owe" ? `You owe ${first(name)}` : `${first(name)} owes you`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "due 24 Nov" from the claim's date as written; a date it cannot read is shown as said. */
export const dueWhenLine = (due: null | string): string => {
  if (!due) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(due);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? `due ${Number(m[3])} ${month}` : `due ${due}`;
};

/** Something you said you would do, owed to nobody yet, so it is on nobody's page (section 15, R7). */
export interface UnplacedItem {
  claimId: number;
  due: null | string;
  late: boolean;
  moment: null | PersonMoment;
  text: string;
}

export const UNPLACED_TITLE = "Owed to nobody yet";
export const UNPLACED_NOTE = "You said you would do these, and nothing says who for. Choose who each one is owed to and it moves to their page. Nothing is guessed.";
export const UNPLACED_PICK = "Who is it owed to?";
