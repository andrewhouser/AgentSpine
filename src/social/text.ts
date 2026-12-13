/**
 * The words a Bluesky or Threads post carries, made from the kit's Instagram caption by a fixed
 * rule (docs/SOCIAL.md, decisions). Pure functions, no I/O.
 *
 * The kit is written for Instagram: a body, then a line of hashtags, sometimes "Link in bio."
 * The rule keeps the body, drops "Link in bio." (both platforms take links in the post itself),
 * and handles the hashtag line per platform (rules.MAX_TAGS). A post in the kit may carry its own
 * `bluesky` or `threads` text instead, used as it is. Whatever comes out is what a person reads
 * and approves, verbatim; nothing is rewritten after approval.
 */
import { MAX_TAGS, TEXT_MAX } from "./rules.ts";
import { socialSettings } from "./settings.ts";
import type { Platform } from "./rules.ts";

const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });

/** User-perceived characters, the unit Bluesky's 300 is counted in. */
export const graphemes = (s: string): number => {
  let n = 0;
  for (const _ of segmenter.segment(s)) n++;
  return n;
};

/** Threads' count: one per character, but an emoji counts as its UTF-8 bytes. */
export const threadsLength = (s: string): number => {
  let n = 0;
  for (const ch of s) n += /\p{Extended_Pictographic}/u.test(ch) ? Buffer.byteLength(ch, "utf8") : 1;
  return n;
};

export const lengthOn = (platform: Platform, s: string): number => (platform === "bluesky" ? graphemes(s) : threadsLength(s));

const TAG_LINE = /^(#[\p{L}\p{N}_]+[ \t]*)+$/u;
const LINK_IN_BIO = /[ \t]*\blink in bio\b\.?/giu;

/** A caption split into its body and the hashtags of its trailing tag lines. */
export const splitCaption = (caption: string): { body: string; tags: string[] } => {
  const paragraphs = String(caption ?? "")
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.replace(LINK_IN_BIO, "").replace(/[ \t]+$/gm, "").trim())
    .filter(Boolean);
  const tags: string[] = [];
  while (paragraphs.length && TAG_LINE.test(paragraphs[paragraphs.length - 1])) {
    tags.unshift(...(paragraphs.pop()!.match(/#[\p{L}\p{N}_]+/gu) ?? []));
  }
  return { body: paragraphs.join("\n\n"), tags };
};

/**
 * The text for one platform, and anything that stops it being posted. `override` is the kit
 * post's own `bluesky` / `threads` field: when present it is used exactly as written.
 */
export const deriveText = (platform: Platform, caption: string, override?: null | string): { problems: string[]; text: string } => {
  const max = TEXT_MAX[platform];
  const label = platform === "bluesky" ? "Bluesky" : "Threads";
  const unit = platform === "bluesky" ? "graphemes" : "characters";
  let text: string;
  if (typeof override === "string" && override.trim()) text = override.trim();
  else {
    const { body, tags } = splitCaption(caption);
    text = body;
    const keep: string[] = [];
    for (const t of tags.slice(0, MAX_TAGS[platform])) {
      const next = `${body}\n\n${[...keep, t].join(" ")}`;
      if (lengthOn(platform, next) > max) break;
      keep.push(t);
    }
    if (keep.length) text = `${body}\n\n${keep.join(" ")}`;
  }
  const problems: string[] = [];
  if (!text) problems.push("the post has no text");
  const n = lengthOn(platform, text);
  if (n > max) problems.push(`the text is ${n} ${unit}, over ${label}${label.endsWith("s") ? "'" : "'s"} ${max}; give the kit post its own "${platform}" text`);
  return { problems, text };
};

/** A first line of description for a poster, when the kit gives none. Shown to the approver like the text. */
export const deriveAlt = (caption: string, override?: null | string): string => {
  if (typeof override === "string" && override.trim()) return override.trim();
  const first = splitCaption(caption).body.split("\n\n")[0] ?? "";
  const { showName } = socialSettings.get();
  const lead = showName ? `${showName} poster.` : "Poster.";
  return first ? `${lead} ${first}` : lead;
};

// ---- Bluesky rich text -------------------------------------------------------------------

export interface Facet {
  features: ({ $type: "app.bsky.richtext.facet#link"; uri: string } | { $type: "app.bsky.richtext.facet#tag"; tag: string })[];
  index: { byteEnd: number; byteStart: number };
}

// Null when no show host is set (settings/social.json `showHost`): then nothing in a post is a show link.
// Made on first use, not at import, so the settings file is read only by a run that posts or previews.
let showLink_: null | RegExp | undefined;
const showLinkPattern = (): null | RegExp => {
  if (showLink_ !== undefined) return showLink_;
  const host = socialSettings.get().showHost;
  showLink_ = host ? new RegExp(`(?<![\\w.@/-])((?:[a-z0-9-]+\\.)?${host.replace(/\./g, "\\.")})(/[A-Za-z0-9\\-_/]*)?`, "giu") : null;
  return showLink_;
};
const HASHTAG = /(?<![\p{L}\p{N}_&])#([\p{L}\p{N}_]+)/gu;

/** Where a mention of the show's site in a post links to, tagged with the platform for the site's source tracking. */
export const showLink = (host: string, path: string | undefined, platform: Platform): string => {
  const p = (path ?? "/").replace(/\/+$/, "") || "/";
  return `https://${host.toLowerCase()}${p}?src=${platform}`;
};

/** The links a post's text will carry, for the approval card: what a reader taps is part of what is approved. */
export const linksIn = (text: string, platform: Platform): string[] => {
  const pattern = showLinkPattern();
  return pattern ? [...text.matchAll(pattern)].map((m) => showLink(m[1], m[2], platform)) : [];
};

/**
 * Facets for a Bluesky post: each mention of the show's site (or one of its subdomains) becomes a
 * link, each hashtag a tag.
 * Offsets are UTF-8 bytes, as the richtext lexicon requires; JavaScript indexes are UTF-16.
 */
export const blueskyFacets = (text: string): Facet[] => {
  const bytesTo = (i: number): number => Buffer.byteLength(text.slice(0, i), "utf8");
  const out: Facet[] = [];
  const pattern = showLinkPattern();
  for (const m of pattern ? text.matchAll(pattern) : []) {
    const start = m.index;
    out.push({
      features: [{ $type: "app.bsky.richtext.facet#link", uri: showLink(m[1], m[2], "bluesky") }],
      index: { byteEnd: bytesTo(start + m[0].length), byteStart: bytesTo(start) },
    });
  }
  for (const m of text.matchAll(HASHTAG)) {
    const start = m.index;
    out.push({
      features: [{ $type: "app.bsky.richtext.facet#tag", tag: m[1].slice(0, 64) }],
      index: { byteEnd: bytesTo(start + m[0].length), byteStart: bytesTo(start) },
    });
  }
  return out.sort((a, b) => a.index.byteStart - b.index.byteStart);
};
