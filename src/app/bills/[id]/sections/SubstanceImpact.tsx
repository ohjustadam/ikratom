import type { BillPageCtx } from "../bill-page-data";
import { SUBSTANCE_LABEL, STANCE_STYLE } from "../bill-styles";
import type { SubstanceTargeting } from "../bill-types";

export function SubstanceImpact({ ctx }: { ctx: BillPageCtx }) {
  const { bill } = ctx;
  return (
    <>
      {/* Substance impact — per-alkaloid stance. Placed FIRST because
          the most common reader question is "does this bill affect
          plain leaf or just 7-OH?" and we want them to see the answer
          before any prose. Five fixed substance classes ensure the
          rendering is consistent across every bill. */}
      {bill.substance_targeting && (
        <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-300">
              Substance impact
            </h2>
            <span className="text-[10px] uppercase tracking-wider text-zinc-600">
              what each part of the kratom umbrella sees
            </span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {(Object.keys(SUBSTANCE_LABEL) as Array<keyof SubstanceTargeting>).map((k) => {
              const entry = bill.substance_targeting?.[k];
              if (!entry) return null;
              const meta = SUBSTANCE_LABEL[k];
              const style = STANCE_STYLE[entry.stance] ?? STANCE_STYLE.unaddressed;
              return (
                <div
                  key={k}
                  className={`rounded-md border p-3 ${style.cls}`}
                  title={meta.tooltip}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-semibold">
                      {meta.name}
                      {meta.abbrev && (
                        <span className="ml-1 text-[10px] opacity-70">({meta.abbrev})</span>
                      )}
                    </span>
                    <span className="text-base leading-none">{style.emoji}</span>
                  </div>
                  <div className="mt-1 text-[11px] font-mono uppercase tracking-wider opacity-80">
                    {style.label}
                    {entry.schedule && entry.schedule !== "-" && (
                      <span className="ml-1">· Sch. {entry.schedule}</span>
                    )}
                  </div>
                  {entry.scope && entry.scope !== "-" && entry.stance !== "unaddressed" && (
                    <div className="mt-0.5 text-[10px] opacity-70">
                      {entry.scope.replace(/_/g, " ")}
                    </div>
                  )}
                  {entry.notes && (
                    <p className="mt-1.5 text-[10px] leading-snug opacity-75">{entry.notes}</p>
                  )}
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-[10px] uppercase tracking-wider text-zinc-600">
            AI-classified per-alkaloid stance.{" "}
            {bill.substance_targeting_analyzed_at && (
              <>Analyzed {new Date(bill.substance_targeting_analyzed_at).toLocaleDateString()}.</>
            )}{" "}
            <span className="normal-case tracking-normal">
              We distinguish natural leaf, MGM, 7-OH, pseudoindoxyl, and synthetic
              derivatives — &ldquo;kratom&rdquo; alone is too coarse.
            </span>
          </p>
        </section>
      )}

    </>
  );
}
