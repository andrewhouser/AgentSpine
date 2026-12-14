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

/**
 * The kinds that are the person's own rather than work material: what they wrote about themselves, and what was seen in
 * a picture they shared. Holding only these does not make a run's drafts work-private (CP2), which is why C7 pins a run
 * for them without marking it, and why a memory learned from such a run is recalled the same way (memory kinds,
 * 2026-12-14). Every other kind, and any kind this list does not know, is work context.
 */
export const PERSONAL_KINDS: readonly SourceKind[] = ["pictures", "profile"];

/**
 * The kinds a memory records as having come from, or null when they cannot be shown: nothing said, an empty list, or a
 * word that is not a source kind (`UNKNOWN_KIND` among them). Null reads as the generic `memories` kind and as work
 * context, which is what every memory was before the column, so an unreadable record fails closed.
 */
export const memoryKinds = (raw: unknown): null | SourceKind[] => {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(v) || v.length === 0 || !v.every(isSourceKind)) return null;
  return [...new Set(v as SourceKind[])].sort();
};

/** Whether material of these kinds is work context: true for null (unknown), and for any kind outside `PERSONAL_KINDS`. */
export const isWorkContext = (kinds: null | readonly string[]): boolean =>
  kinds == null || kinds.length === 0 || kinds.some((k) => !(PERSONAL_KINDS as readonly string[]).includes(k));
