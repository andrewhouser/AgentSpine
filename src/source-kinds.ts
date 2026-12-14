/**
 * The kinds of private source a home can accept a cloud provider for (D3, M1.10; PLATFORM section 7).
 *
 * A closed list, on purpose. Acceptance is per provider and per kind, and anything that is not one of
 * these eight is never accepted: the service names a direct endpoint is called by ("embeddings", "speech",
 * "images"), a kind a new tool forgot to declare, and `UNKNOWN_KIND`, which is what a pin with no kind
 * records. So a private call that cannot say what it carries stays on local providers, whatever the
 * record says (fail closed).
 *
 * `profile` and `pictures` were added 2026-12-14 (C7 of the M1.15 read, the owner's answer): `profile.md` sits in the
 * system block of nearly every run, and a description of an image shared earlier in a thread rides in its turn
 * context, and both went to a cloud provider on any unpinned `deep` run. Both are private now, each with its own kind
 * so a person can accept one without the other. `pictures`, not "images": "images" is the service name image
 * generation passes to the endpoint guard (src/tools/generate-image.ts), and that one must stay outside this list.
 *
 * No imports: the store, the rail and the tools all read this, and it must not pull any of them in.
 */
export const SOURCE_KINDS = ["mail", "calendar", "files", "meetings", "sources", "memories", "profile", "pictures"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/**
 * What a screen calls each kind. "sources" is a project's indexed documents; "profile" is profile.md; "pictures" is what
 * was seen in an image a person shared. Short and plain: a refusal lowercases them into a sentence (`kindsPhrase`).
 */
export const KIND_LABELS: Readonly<Record<SourceKind, string>> = {
  calendar: "Calendar",
  files: "Files",
  mail: "Mail",
  meetings: "Meetings",
  memories: "Memories",
  pictures: "Image descriptions",
  profile: "Profile",
  sources: "Project sources",
};

/** Recorded on a pin that did not say what it carries. Never accepted. */
export const UNKNOWN_KIND = "unknown";

export const isSourceKind = (k: unknown): k is SourceKind => typeof k === "string" && (SOURCE_KINDS as readonly string[]).includes(k);
