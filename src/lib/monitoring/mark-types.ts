// Shared with the dashboard's client components: no server imports here.

export type MarkKind = "action" | "page";
/** done: the owner says it is fixed. not_applicable: it doesn't apply to this site, with a reason. */
export type MarkStatus = "done" | "not_applicable";
export type Mark = { status: MarkStatus; reason: string | null };
/** Marks by action id, or by page address. */
export type Marks = Record<string, Mark>;
export type MarkInput = { kind: MarkKind; ref: string; status: MarkStatus | null; reason?: string };
export const MAX_REASON = 300;
