"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin/require";
import { addCandidates, discoverCandidates, inspectCandidates, markContacted, removeItem, requeueSkipped, sendNext, sendOneOff, setPaused } from "@/lib/outreach/queue";

const PATH = "/admin/outreach";
const lines = (formData: FormData, key: string) => String(formData.get(key) ?? "").split(/[\s,;]+/);

export type OutreachActionState = { message: string | null };

export async function addDomainsAction(_prev: OutreachActionState, formData: FormData): Promise<OutreachActionState> {
  await requireAdmin();
  const r = await addCandidates(lines(formData, "domains"));
  revalidatePath(PATH);
  return { message: `${r.added} added, ${r.existing} already in the queue${r.invalid ? `, ${r.invalid} invalid` : ""}. They are checked within the hour, or now with “Check all candidates”.` };
}

export async function markContactedAction(_prev: OutreachActionState, formData: FormData): Promise<OutreachActionState> {
  await requireAdmin();
  const n = await markContacted(lines(formData, "domains"));
  revalidatePath(PATH);
  return { message: `${n} domains marked as already contacted.` };
}

/** One round of checks (about 40 s); the “Check all candidates” button calls it until none are left. */
export async function inspectRoundAction(): Promise<{ inspected: number; ready: number; remaining: number }> {
  await requireAdmin();
  return inspectCandidates(40_000);
}

export async function sendNowAction(): Promise<void> {
  await requireAdmin();
  await sendNext({ force: true });
  revalidatePath(PATH);
}

export async function pauseAction(formData: FormData): Promise<void> {
  await requireAdmin();
  await setPaused(formData.get("paused") === "true");
  revalidatePath(PATH);
}

export async function removeAction(formData: FormData): Promise<void> {
  await requireAdmin();
  await removeItem(String(formData.get("domain") ?? ""));
  revalidatePath(PATH);
}

export async function discoverNowAction(): Promise<void> {
  await requireAdmin();
  await discoverCandidates({ force: true });
  revalidatePath(PATH);
}

export async function recheckSkippedAction(): Promise<void> {
  await requireAdmin();
  await requeueSkipped();
  revalidatePath(PATH);
}

/** Puts the ready domains back to be checked, so their figures and email text are refreshed. */
export async function recheckReadyAction(): Promise<void> {
  await requireAdmin();
  await requeueSkipped("ready");
  revalidatePath(PATH);
}

export async function sendOneOffAction(_prev: OutreachActionState, formData: FormData): Promise<OutreachActionState> {
  await requireAdmin();
  const get = (k: string) => String(formData.get(k) ?? "");
  const r = await sendOneOff({ to: get("to"), subject: get("subject"), body: get("body") });
  revalidatePath(PATH);
  return { message: r.note };
}
