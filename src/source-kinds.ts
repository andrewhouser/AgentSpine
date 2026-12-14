/**
 * The kinds of private source a home can accept a cloud provider for (D3, M1.10; PLATFORM section 7).
 *
 * A closed list, on purpose. Acceptance is per provider and per kind, and anything that is not one of
 * these six is never accepted: the service names a direct endpoint is called by ("embeddings", "speech",
 * "images"), a kind a new tool forgot to declare, and `UNKNOWN_KIND`, which is what a pin with no kind
 * records. So a private call that cannot say what it carries stays on local providers, whatever the
 * record says (fail closed).
 *
 * No imports: the store, the rail and the tools all read this, and it must not pull any of them in.
 */
export const SOURCE_KINDS = ["mail", "calendar", "files", "meetings", "sources", "memories"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/** What a screen calls each kind. "sources" is a project's indexed documents. */
export const KIND_LABELS: Readonly<Record<SourceKind, string>> = {
  calendar: "Calendar",
  files: "Files",
  mail: "Mail",
  meetings: "Meetings",
  memories: "Memories",
  sources: "Project sources",
};

/** Recorded on a pin that did not say what it carries. Never accepted. */
export const UNKNOWN_KIND = "unknown";

export const isSourceKind = (k: unknown): k is SourceKind => typeof k === "string" && (SOURCE_KINDS as readonly string[]).includes(k);
