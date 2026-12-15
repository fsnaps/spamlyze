import { SIGNAL_LABELS } from "@/lib/check/labels";
import { raisedFrom, type SignalLevel } from "@/lib/check/scoring";

/** Says why the overall score sits in a higher level than its worst signal. Renders nothing when the two agree. */
export function ScoreReason({
  analysis: a,
}: {
  analysis: { riskScore: number; scoreVersion?: number; signals: { id: string; score: number; level: SignalLevel }[] };
}) {
  // Reports before scoreVersion carry the model's own number, not one built from the signals.
  const worst = a.scoreVersion ? raisedFrom(a.riskScore, a.signals) : null;
  if (!worst) return null;
  return (
    <p className="mt-3 text-sm leading-relaxed text-muted">
      Why {a.riskScore}: the worst signal, {(SIGNAL_LABELS[worst.id] ?? worst.id).toLowerCase()}, scores {worst.score}. Other signals
      add {a.riskScore - worst.score} {a.riskScore - worst.score === 1 ? "point" : "points"}, because several problems together are
      riskier than one.
    </p>
  );
}
