/**
 * Every way something can leave this machine, on one page (idea 3 of docs/CLAUDE_OpenJarvis_eval.md; PLATFORM
 * section 11 wants the same page for first run). `GET /api/ways-out`, drawn in Settings → What can leave.
 *
 * It says what is POSSIBLE under the settings as they stand, not what happened: it reads switches, addresses and
 * whether a key exists, never a message, a run or a key's value. The page says so too.
 *
 * The danger in a page like this is drift. A list kept beside the code goes stale, and a stale one is worse than none,
 * because it is believed. Two things hold it:
 *
 *   - Whether a way is open is asked of the code that enforces it: a tool's own `available` or `checkPolicy`, a
 *     publisher's `modeOf`, the rail's `classOfAddress` and `acceptanceView`. No switch is read a second way here
 *     where such a function exists.
 *   - test/fixtures/ways-out-covers.mjs says, for every entry in `WAYS`, which source files make its connections, the
 *     hosts they name and the tools whose arguments go there. The test scans `src/` and fails when a file opens a
 *     connection, names a host or starts a program that no entry covers. A new way out therefore cannot ship without a
 *     row. The lists are beside the test because test/architecture.test.mjs allows those hosts and modules to be named
 *     in one place each, and this page is not a reason to loosen that.
 *
 * For the same reason it imports none of the modules that hold a credential: src/server.ts, which may, passes in
 * whether each is there (`Held`).
 *
 * "This machine" is the wrong line for a home with a model host on its network, so each row has a place: `yours` is
 * hardware this home owns as far as its address shows (src/providers.ts, `addressClass`), and `outside` is anything
 * else.
 */
import fs from "node:fs";

import { acceptanceView } from "./acceptance.ts";
import {
  APNS_ENABLED,
  COMFY_URL,
  DASHBOARD_PUBLIC_URL,
  EMBEDDINGS_URL,
  GOOGLE_TOKEN_PATH,
  IMAGE_BASE_URL,
  loadPolicy,
  MEETING_EXTRACT_BASE_URL,
  OUTGOING_ENFORCE,
  TAVILY_API_KEY,
  TTS_BASE_URL,
  WEB_SEARCH_ORDER,
} from "./config.ts";
import { blockedReason } from "./headsup/watch/loop.ts";
import { headsupSecrets } from "./headsup/settings.ts";
import { modeOf as instagramMode } from "./instagram/runner.ts";
import { modeOf as socialMode } from "./social/runner.ts";
import { classOfAddress, PROVIDERS } from "./tiers.ts";
import { registry } from "./tools/index.ts";
import type { Policy } from "./types.ts";

export type WayGroup = "accounts" | "lookups" | "models" | "posting" | "programs" | "reaching";

export const GROUP_LABELS: Readonly<Record<WayGroup, string>> = {
  accounts: "Your Google account",
  lookups: "Looking things up",
  models: "Models and speech",
  posting: "Posting in public",
  programs: "Other tools and programs",
  reaching: "Reaching you and other people",
};
const GROUP_ORDER: readonly WayGroup[] = ["models", "lookups", "accounts", "programs", "posting", "reaching"];

export interface WayRow {
  /** For a cloud model: the kinds of private material a person accepted it for, with the date. Absent on every other row. */
  accepted?: { at: null | string; kind: string; label: string }[];
  /** The setting that opens or shuts it, so the person knows where to go. */
  change: string;
  /** Whether a credential it needs is there. Never the value. Null when it needs none. */
  credential: "not set" | "set" | null;
  id: string;
  name: string;
  /** Whether anything can go this way now. */
  on: boolean;
  place: "outside" | "yours";
  /** What is sent, in plain words. */
  sends: string;
  /** What holds private material back here, or that nothing does. */
  stops: string;
  /** Who receives it: a company, or a host. */
  to: string;
  /** Why it is on or off, when that is not obvious. */
  why?: string;
}

export interface WaysOut {
  generated: string;
  groups: { label: string; rows: WayRow[] }[];
  /** What this page cannot see. */
  limits: string[];
  /** Rows that are open and go outside. */
  open: number;
}

/** What only src/server.ts may ask, each as a plain fact: never a token, never a path. */
export interface Held {
  blueskySession: boolean;
  /** The calendar queued posts are written to, or null while that is off. */
  calendar: null | string;
  dashboard: { host: string; token: boolean };
  googleWrite: boolean;
  instagramToken: boolean;
  /** Where pictures for posts are uploaded, or null with no storage key. */
  mediaEndpoint: null | string;
  threadsToken: boolean;
}

interface Way {
  group: WayGroup;
  /** Names it for test/fixtures/ways-out-covers.mjs. */
  key: string;
  rows: (policy: Policy, held: Held) => WayRow[];
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).host || "an address that does not parse";
  } catch {
    return "an address that does not parse";
  }
};
const placeOf = (url: string): WayRow["place"] => (classOfAddress(url) === "local" ? "yours" : "outside");
const present = (yes: unknown): WayRow["credential"] => (yes ? "set" : "not set");
/** A tool's own answer to "may this be used at all", with arguments that are valid when only `checkPolicy` can say. */
const gate = (tool: string, policy: Policy, args: unknown = {}): boolean => {
  const t = registry[tool];
  return t ? (t.available ? t.available(policy) : t.checkPolicy(policy, args)).allowed : false;
};

/** What happens when a run that has read something private wants to send text (src/outgoing-rail.ts). */
const RAIL = OUTGOING_ENFORCE
  ? "After it has read something private, the assistant has to ask you before it sends text here, and is refused if nobody is there to ask."
  : "Nothing blocks this after the assistant has read something private. That check only keeps a log for now (OUTGOING_ENFORCE is off).";

const PUBLIC_POST = "A post goes out only after a person approves that exact content.";
const DRY = "Dry run: nothing is published, though the account may still be read.";

/** A service with one address in `.env` that private text may reach only when the address is this home's own. */
const service = (o: { change: string; credential?: WayRow["credential"]; id: string; name: string; open?: boolean; outsideOpen: boolean; outsideStops: string; sends: string; url: string }): WayRow => {
  const place = o.url ? placeOf(o.url) : "yours";
  const allowed = Boolean(o.url) && (o.open ?? true);
  return {
    change: o.change,
    credential: o.credential ?? null,
    id: o.id,
    name: o.name,
    on: allowed && (place === "yours" || o.outsideOpen),
    place,
    sends: o.sends,
    stops: !o.url ? "Nothing is set up, so nothing is sent." : place === "yours" ? "Nothing needs to: it is your own hardware." : o.outsideStops,
    to: o.url ? hostOf(o.url) : "Nowhere: no address is set",
  };
};

export const WAYS: readonly Way[] = [
  {
    // Every chat model, through the router. model-probe.ts asks the same host which models it has, and sends no text.
    // provider-test.ts sends one fixed question, and only when a person presses Test.
    group: "models",
    key: "chat-models",
    rows: () =>
      PROVIDERS.map((p): WayRow => {
        const outside = p.class === "cloud";
        const accepted = outside ? acceptanceView(p.id).filter((k) => k.on).map(({ at, kind, label }) => ({ at, kind, label })) : [];
        return {
          ...(outside ? { accepted } : {}),
          change: outside ? `${p.declaredBy} in .env, and Settings → Models for private material` : `${p.declaredBy} in .env`,
          credential: p.id === "cloud" ? present(p.apiKey) : null,
          id: `model:${p.id}`,
          name: p.model,
          on: true,
          place: outside ? "outside" : "yours",
          sends: outside
            ? "Your question, the thread so far, and what the assistant gathered to answer it, when a question is sent to this model. Its test button in Settings sends one made-up question."
            : "Everything the assistant works on, private material included.",
          stops: !outside
            ? "Nothing needs to: it is your own hardware."
            : accepted.length
              ? "Only the private kinds you accepted may go. A project marked \"never leaves this machine\" and the assistant's own learning never do."
              : "Private material is refused here, because you have not accepted this company for any kind of it.",
          to: hostOf(p.baseUrl),
        };
      }),
    // Study's model calls follow the topic's privacy, not the run's (src/outgoing-rail.ts, STUDY), so they are named here.
  },
  {
    group: "models",
    key: "search-index",
    rows: () => [
      service({
        change: "EMBEDDINGS_URL in .env",
        id: "embeddings",
        name: "Search index",
        outsideOpen: true,
        outsideStops: "Private text is refused at an outside address, so private memories fall back to matching words.",
        sends: "The text of memories, project sources and searches, to be indexed.",
        url: EMBEDDINGS_URL,
      }),
    ],
  },
  {
    group: "models",
    key: "meeting-notes",
    rows: () =>
      MEETING_EXTRACT_BASE_URL
        ? [
            service({
              change: "MEETING_EXTRACT_BASE_URL in .env",
              id: "meeting-extraction",
              name: "Meeting notes model",
              outsideOpen: false,
              outsideStops: "Meetings are refused at an outside address, so the usual local model does the work.",
              sends: "Meeting transcripts.",
              url: MEETING_EXTRACT_BASE_URL,
            }),
          ]
        : [],
  },
  {
    group: "models",
    key: "speech",
    rows: () => [
      service({
        change: "TTS_URL in .env",
        id: "speech",
        name: "Spoken replies",
        outsideOpen: false,
        outsideStops: "Every reply counts as private here, so an outside address is refused.",
        sends: "The words to be read aloud.",
        url: TTS_BASE_URL,
      }),
    ],
  },
  {
    group: "models",
    key: "images",
    rows: (policy) =>
      [IMAGE_BASE_URL, COMFY_URL].filter((u, i, all) => u || (i === 0 && !all[1])).map((url, i) =>
        service({
          change: "images.enabled in policy.json, and IMAGE_URL or COMFY_URL in .env",
          id: `images:${i}`,
          name: "Making images",
          open: gate("generate_image", policy),
          outsideOpen: true,
          outsideStops: "A description written after reading something private is refused at an outside address.",
          sends: "The description of the picture, and a picture to work from if you gave one.",
          url,
        }),
      ),
  },
  {
    // study_resources and Heads-up research search through the same function.
    group: "lookups",
    key: "web-search",
    rows: (policy) => {
      const engines = WEB_SEARCH_ORDER.filter((n) => n === "browser" || (n === "tavily" && TAVILY_API_KEY)).map((n) => (n === "tavily" ? "Tavily" : "DuckDuckGo"));
      return [
        {
          change: "web.searchEnabled in policy.json",
          credential: WEB_SEARCH_ORDER.includes("tavily") ? present(TAVILY_API_KEY) : null,
          id: "web-search",
          name: "Web search",
          on: gate("web_search", policy) && engines.length > 0,
          place: "outside",
          sends: "The search words, from a chat, a scheduled job, a study topic or gift ideas in Heads-up.",
          stops: `${RAIL} Gift searches are built without anyone's name.`,
          to: engines.join(", then ") || "Nobody: no search engine is set up",
        },
      ];
    },
  },
  {
    group: "lookups",
    key: "web-pages",
    rows: (policy) => {
      const list = policy.browser?.navigateAllowlist ?? [];
      return [
        {
          change: "browser.enabled in policy.json",
          credential: null,
          id: "browser",
          name: "Opening web pages",
          on: gate("web_read", policy) || gate("browser", policy),
          place: "outside",
          sends: "The page's address, and anything the assistant types into it.",
          stops: RAIL,
          to: list.length ? `Only ${list.join(", ")}` : "Any site, except those in browser.neverDomains",
        },
      ];
    },
  },
  {
    group: "lookups",
    key: "site-audit",
    rows: (policy) => [
      {
        change: "browser.enabled in policy.json",
        credential: null,
        id: "site-audit",
        name: "Site audits",
        on: gate("site_audit", policy),
        place: "outside",
        sends: "The address of the site being audited. It is opened in a browser that is signed in to nothing.",
        stops: RAIL,
        to: "The site being audited",
      },
    ],
  },
  {
    // Its own switch is web search's: with search off it finds no pages to open.
    group: "lookups",
    key: "gift-pages",
    // Links put on a card for you to tap. The server never opens them.
    rows: (policy) => [
      {
        change: "web.searchEnabled in policy.json",
        credential: null,
        id: "gift-pages",
        name: "Gift and restaurant pages",
        on: gate("web_search", policy),
        place: "outside",
        sends: "A visit to the shop and restaurant pages a Heads-up search found, and to their pictures.",
        stops: "Nothing about you or the person is in the visit. Only public addresses are opened.",
        to: "The sites the search found",
      },
    ],
  },
  {
    group: "lookups",
    key: "weather",
    rows: (policy) => [
      {
        change: "weather.enabled in policy.json",
        credential: null,
        id: "weather",
        name: "Weather",
        on: gate("weather", policy),
        place: "outside",
        sends: "A place name: the one asked about, or your usual one from settings.",
        stops: `Your usual place goes whenever the weather is checked. ${RAIL}`,
        to: "Open-Meteo",
      },
    ],
  },
  {
    group: "lookups",
    key: "model-releases",
    rows: (policy) => [
      {
        change: "web.searchEnabled in policy.json",
        credential: null,
        id: "model-releases",
        name: "New model releases",
        on: gate("mlx_fit_models", policy),
        place: "outside",
        sends: "The name of the local model you use.",
        stops: "The assistant cannot add anything to this request.",
        to: "Hugging Face",
      },
    ],
  },
  {
    group: "lookups",
    key: "flights",
    rows: () => [
      {
        change: "headsup.flights in policy.json, and the flight key in Settings → Features",
        credential: present(headsupSecrets.get().flightKey),
        id: "flights",
        name: "Flight status",
        on: blockedReason("flight") === null,
        place: "outside",
        sends: "The flight number and date of a flight on your calendar that you asked to have watched.",
        stops: "Only the number and date are sent, never the event.",
        to: "AeroDataBox, through RapidAPI",
      },
    ],
  },
  {
    group: "lookups",
    key: "drives",
    rows: () => [
      {
        change: "headsup.travel in policy.json, and the routing key in Settings → Features",
        credential: present(headsupSecrets.get().routingKey),
        id: "drives",
        name: "Drive times",
        on: blockedReason("drive") === null,
        place: "outside",
        sends: "Your starting address and the address of a calendar event you asked to have watched.",
        stops: "Only the two addresses are sent, never the event's title or guests.",
        to: "TomTom",
      },
    ],
  },
  {
    group: "accounts",
    key: "google-read",
    rows: (policy) => {
      const token = fs.existsSync(GOOGLE_TOKEN_PATH);
      return [
        {
          change: "google.enabled in policy.json",
          credential: present(token),
          id: "google-read",
          name: "Reading Gmail and Calendar",
          on: gate("gmail_search", policy) && token,
          place: "outside",
          sends: "The words of a mail or calendar search. Mail and events come in; they are already Google's.",
          stops: `This sign-in cannot send or change anything. ${RAIL}`,
          to: "Google",
        },
      ];
    },
  },
  {
    group: "accounts",
    key: "google-write",
    rows: (policy, held) => {
      const token = held.googleWrite;
      const on = gate("gmail_triage", policy, { action: "archive", ids: ["probe"] }) && token;
      return [
        {
          change: "google.write.enabled in policy.json",
          credential: present(token),
          id: "google-write",
          name: "Changing Gmail and Calendar",
          on,
          place: "outside",
          sends:
            "Labels, archiving and trash in your mail, and events on the calendars you named. Drafts too, if drafts.gmail or drafts.calendar is set.",
          stops: `It cannot send mail or invite anyone. ${RAIL}`,
          to: "Google",
        },
        {
          change: "socialCalendar.enabled in policy.json",
          credential: present(token),
          id: "social-calendar",
          name: "Queued posts on your calendar",
          on: held.calendar !== null && token,
          place: "outside",
          sends: "The title, text and time of each queued post, as an event.",
          stops: "Only posts from the queue go here. No model has a part in it.",
          to: held.calendar !== null ? `Google, on the calendar "${held.calendar}"` : "Google",
        },
        {
          // The POST to the sender's own link is `postOneClickUnsubscribe`, in
          // src/headsup/research/net.ts beside the other guarded requests to addresses a stranger wrote.
          change: "google.write.enabled in policy.json",
          credential: null,
          id: "unsubscribe",
          name: "Unsubscribing from mail",
          on,
          place: "outside",
          sends: "The sender's own one-click unsubscribe link, which tells them your address is in use.",
          stops: "The link comes from the mail itself. The assistant cannot write one or add to it.",
          to: "The sender of the mail",
        },
      ];
    },
  },
  {
    group: "programs",
    key: "mcp",
    rows: (policy) =>
      Object.entries(policy.mcp?.servers ?? {}).map(([name, s]): WayRow => {
        const remote = !s.command;
        return {
          change: `mcp.enabled and mcp.servers.${name} in policy.json`,
          credential: s.tokenEnv ? present(process.env[s.tokenEnv]) : null,
          id: `mcp:${name}`,
          name: `${name} (MCP server)`,
          on: policy.mcp?.enabled === true && s.enabled !== false && (!s.tokenEnv || Boolean(process.env[s.tokenEnv])),
          place: remote ? placeOf(s.url ?? "") : "yours",
          sends: "Whatever the assistant puts in a call to one of its tools.",
          stops: remote ? RAIL : "It runs on this machine. What it sends on from there is up to that program, and this page cannot see it.",
          to: remote ? hostOf(s.url ?? "") : "A program on this machine",
        };
      }),
  },
  {
    group: "programs",
    key: "code",
    rows: (policy) => {
      const repos = Object.entries(policy.build?.repos ?? {});
      const pushable = repos.filter(([, r]) => r.gitWrite === true && r.allowPush === true).length;
      const commands = repos.reduce((n, [, r]) => n + Object.keys(r.commands ?? {}).length, 0);
      return [
        {
          change: "allowPush for a repo under build.repos in policy.json",
          credential: null,
          id: "git-push",
          name: "Pushing code",
          on: gate("git_write", policy) && pushable > 0,
          place: "outside",
          sends: "The commits on a branch.",
          stops: "A push waits for your approval, unless your policy approves it ahead of time. What the commits hold is not checked.",
          to: pushable ? `The git remote of ${pushable} repo${pushable === 1 ? "" : "s"}` : "The repo's git remote",
        },
        {
          change: "build.enabled and build.repos in policy.json",
          credential: null,
          id: "commands",
          name: "Commands you declared",
          on: gate("run_command", policy) && commands > 0,
          place: "outside",
          sends: "Whatever the command itself sends, such as a package install.",
          stops: "The assistant picks a command by name and cannot change it. What the command does online is not checked.",
          to: "Wherever the command connects",
        },
      ];
    },
  },
  {
    group: "posting",
    key: "instagram",
    rows: (policy, held) => {
      const mode = instagramMode(policy);
      return [
        {
          change: "instagram.enabled and instagram.publish in policy.json",
          credential: present(held.instagramToken),
          id: "instagram",
          name: "Instagram",
          on: mode !== "off" && held.instagramToken,
          place: "outside",
          sends: "The post: its caption and the address of its picture or video.",
          stops: PUBLIC_POST,
          to: "Meta, then anyone",
          ...(mode === "dry" ? { why: DRY } : {}),
        },
      ];
    },
  },
  {
    group: "posting",
    key: "social",
    rows: (policy, held) => {
      const row = (platform: "bluesky" | "threads", name: string, to: string, has: boolean): WayRow => {
        const mode = socialMode(policy, platform);
        return {
          change: `${platform}.enabled and ${platform}.publish in policy.json`,
          credential: present(has),
          id: platform,
          name,
          on: mode !== "off" && has,
          place: "outside",
          sends: "The post: its text, and its picture or video.",
          stops: PUBLIC_POST,
          to,
          ...(mode === "dry" ? { why: DRY } : {}),
        };
      };
      return [row("bluesky", "Bluesky", "Bluesky, then anyone", held.blueskySession), row("threads", "Threads", "Meta, then anyone", held.threadsToken)];
    },
  },
  {
    group: "posting",
    key: "hosted-media",
    rows: (_policy, held) => [
      {
        change: "The storage key file in the config folder (docs/INSTAGRAM.md)",
        credential: present(held.mediaEndpoint),
        id: "hosted-media",
        name: "Pictures and videos for posts",
        on: held.mediaEndpoint !== null,
        place: "outside",
        sends: "A picture or video you choose for a post. It is public as soon as it is uploaded, before the post is approved.",
        stops: "Only you can upload, from the Social Media screen. The assistant has no way to.",
        to: held.mediaEndpoint ? hostOf(held.mediaEndpoint) : "Your storage bucket",
      },
    ],
  },
  {
    group: "reaching",
    key: "push",
    rows: () => [
      {
        change: "The APNS_ settings in .env",
        credential: present(APNS_ENABLED),
        id: "push",
        name: "Notifications on your iPhone",
        on: APNS_ENABLED,
        place: "outside",
        sends: "The notification's title and text, which can quote your mail, calendar or meetings.",
        stops: "Nothing. The text passes through Apple on its way to your phone.",
        to: "Apple",
      },
    ],
  },
  {
    group: "reaching",
    key: "mac-apps",
    rows: (policy) => {
      const mail = gate("mac_control", policy, { action: "send_mail", to: "probe@example.com" });
      const messages = gate("mac_control", policy, { action: "send_message", to: "probe@example.com" });
      return [
        {
          change: "apps.allow in policy.json",
          credential: null,
          id: "mail-and-messages",
          name: "Apple Mail and Messages",
          on: mail || messages,
          place: "outside",
          sends: "An email or a text message the assistant wrote.",
          stops: "A send waits for your approval, unless your policy lets it go, such as when you asked for that exact message in chat.",
          to: mail && messages ? "The person it is addressed to" : mail ? "The person it is addressed to, by email only" : "The person it is addressed to, by message only",
        },
      ];
    },
  },
  {
    // The server's own replies: the one way out that is a door others knock on.
    group: "reaching",
    key: "dashboard",
    rows: (_policy, held) => {
      const { host, token } = held.dashboard;
      const loopback = /^(127\.|localhost$|::1$)/.test(host);
      return [
        {
          change: "DASHBOARD_HOST and DASHBOARD_TOKEN in .env",
          credential: present(token),
          id: "dashboard",
          name: "The web page and your apps",
          // A tunnel (Tailscale serve) reaches a loopback server too, and DASHBOARD_PUBLIC_URL is how that shows.
          on: !loopback || DASHBOARD_PUBLIC_URL !== "",
          place: "yours",
          sends: "Everything AgentSpine shows you, private material included.",
          stops: "Only a device with your dashboard token gets an answer.",
          to: loopback && !DASHBOARD_PUBLIC_URL ? "This machine only" : "Your own devices",
        },
      ];
    },
  },
];

/** What no scan of this server can show, said on the page so the list is not taken for more than it is. */
const LIMITS: readonly string[] = [
  "This lists what is possible with your settings now. It is not a record of what was sent.",
  "Updating AgentSpine downloads code and packages, and the model, speech and image servers download their models themselves.",
  "Once a program outside AgentSpine has something, such as your browser, a local MCP server or iCloud, this page cannot follow it.",
];

export const waysOut = (held: Held, now: Date = new Date(), policy: Policy = loadPolicy()): WaysOut => {
  const groups = GROUP_ORDER.map((g) => ({
    // Open first, and among those what goes outside first: the question the page answers.
    label: GROUP_LABELS[g],
    rows: WAYS.filter((w) => w.group === g)
      .flatMap((w) => w.rows(policy, held))
      .sort((a, b) => Number(b.on) - Number(a.on) || Number(a.place === "yours") - Number(b.place === "yours")),
  })).filter((g) => g.rows.length > 0);
  return {
    generated: now.toISOString(),
    groups,
    limits: [...LIMITS],
    open: groups.flatMap((g) => g.rows).filter((r) => r.on && r.place === "outside").length,
  };
};
