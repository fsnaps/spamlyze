import Link from "next/link";
import type { ReactNode } from "react";
import { QuickCheckForm } from "@/components/quick-check-form";
import { DeepPriceText } from "@/components/deep-price";
import { deepReportEnabled } from "@/lib/deep/config";
import { CHECKER_PATH } from "@/lib/spam-signals";
import { statusOf, type RankingUpdate, type UpdateStatus } from "@/lib/gsc/updates";

const STATUS_STYLES: Record<UpdateStatus, string> = {
  rolling: "bg-red-500/10 text-red-700 dark:text-red-300",
  announced: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  done: "bg-stone-500/10 text-muted",
};
const STATUS_LABELS: Record<UpdateStatus, string> = { rolling: "Rolling out", announced: "Announced", done: "Completed" };

export function StatusBadge({ u }: { u: RankingUpdate }) {
  const s = statusOf(u);
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLES[s]}`}>
      {s === "rolling" && <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />}
      {STATUS_LABELS[s]}
    </span>
  );
}

export const KIND_LABELS = { spam: "Spam update", core: "Core update", other: "Other update" } as const;

export const H2 = ({ children, id }: { children: ReactNode; id?: string }) => (
  <h2 id={id} className="mt-14 scroll-mt-8 text-2xl font-semibold tracking-tight">
    {children}
  </h2>
);
export const P = ({ children }: { children: ReactNode }) => <p className="mt-4 leading-7 text-muted">{children}</p>;

/** The Quick Check form, framed for the update the page is about. */
export function CheckCta({ title, body }: { title: string; body: ReactNode }) {
  return (
    <section id="check" className="mt-14 scroll-mt-8 rounded-2xl border-2 border-accent bg-surface p-6 sm:p-8">
      <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
      <p className="mt-3 leading-7 text-muted">{body}</p>
      <div className="mt-6">
        <QuickCheckForm />
      </div>
      <p className="mt-3 text-sm text-muted">
        Free, no sign-up: 15 sampled pages in about 30 seconds.{" "}
        <Link href={CHECKER_PATH} className="underline underline-offset-4 hover:text-foreground">
          How the checker works
        </Link>
        .
        {deepReportEnabled() && (
          <>
            {" "}
            For every page plus your Search Console data,{" "}
            <Link href="/#deep-report" className="font-medium text-foreground underline decoration-accent underline-offset-4">
              get the Deep Report, <DeepPriceText />
            </Link>
            .
          </>
        )}
      </p>
    </section>
  );
}
