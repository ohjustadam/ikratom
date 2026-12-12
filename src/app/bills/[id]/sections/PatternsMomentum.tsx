import type { BillPageCtx } from "../bill-page-data";
import { PatternsClusters } from "./PatternsClusters";
import { PatternsPeople } from "./PatternsPeople";

export function PatternsMomentum({ ctx }: { ctx: BillPageCtx }) {
  return (
      <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-500">
          Patterns &amp; momentum
        </h2>
        <PatternsClusters ctx={ctx} />
        <PatternsPeople ctx={ctx} />
      </section>
  );
}
