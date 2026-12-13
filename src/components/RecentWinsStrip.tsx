import Link from "@/components/Link";
import { WinLine } from "@/components/WinLine";
import { getRecentWins } from "@/lib/recent-wins-data";

/**
 * The compact "Recent wins" strip on the home page and /campaigns (PJ round 6:
 * announce wins somewhere visible). Real outcomes only, each with its source;
 * the full list is /wins. Renders nothing when there is nothing to show.
 */
export async function RecentWinsStrip({ max = 3, className = "" }: { max?: number; className?: string }) {
  const wins = (await getRecentWins()).slice(0, max);
  if (wins.length === 0) return null;
  return (
    <section aria-label="Recent wins" className={`rounded-lg border border-emerald-800/50 bg-emerald-950/15 p-4 ${className}`}>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-xs font-bold uppercase tracking-widest text-emerald-400">Recent wins</p>
        <Link href="/wins" className="text-xs font-semibold text-emerald-400 hover:underline">
          See all →
        </Link>
      </div>
      <ul className="mt-2 space-y-2">
        {wins.map((w) => (
          <WinLine key={w.key} win={w} />
        ))}
      </ul>
    </section>
  );
}
