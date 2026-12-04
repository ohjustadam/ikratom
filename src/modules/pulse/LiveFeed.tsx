import Link from "@/components/Link";
import { getPulseSnapshot, type Alert } from "./snapshot";
import { KIND_BADGE, SEV_DOT } from "./badges";
import { ageLabel, orderForLiveFeed } from "./live-feed";

/**
 * The live feed under the one box on /start: the newest Pulse alerts,
 * critical first, one line each. Reads the same cached snapshot as /pulse
 * (5-minute refresh), so the start screen adds no database load of its own.
 */
export async function LiveFeed() {
  let alerts: Alert[] = [];
  try {
    alerts = (await getPulseSnapshot(null)).alerts;
  } catch {
    // The feed is a bonus under the box: if the snapshot fails, say so plainly.
  }
  const items = orderForLiveFeed(alerts);

  return (
    <section aria-labelledby="live-feed-h" className="rounded-xl border border-zinc-800 bg-zinc-950/40 p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="live-feed-h" className="flex items-center gap-2 text-lg font-bold text-zinc-50">
          <span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" aria-hidden />
          Live now
        </h2>
        <Link href="/pulse" className="text-sm font-semibold text-emerald-400 hover:underline">
          See all →
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="text-base text-zinc-400">
          No new alerts in the last two weeks. <Link href="/pulse" className="text-emerald-400 hover:underline">Open Pulse</Link>
        </p>
      ) : (
        <ul className="divide-y divide-zinc-800">
          {items.map((a) => (
            <FeedRow key={a.id} alert={a} />
          ))}
        </ul>
      )}
    </section>
  );
}

function FeedRow({ alert }: { alert: Alert }) {
  const kind = KIND_BADGE[alert.kind] ?? KIND_BADGE.news_break;
  return (
    <li className="py-2.5 first:pt-0 last:pb-0">
      <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
        <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${SEV_DOT[alert.severity] ?? "bg-zinc-600"}`} aria-hidden />
        <span className={`rounded border px-1.5 py-0.5 font-mono uppercase ${kind.cls}`}>{kind.label}</span>
        <span className="font-mono text-zinc-500">{alert.locality}</span>
        <span className="text-zinc-500">· {ageLabel(alert.created_at)}</span>
      </div>
      <a href={`/alerts/${alert.id}`} className="block text-base font-semibold leading-snug text-zinc-100 hover:text-emerald-400 hover:underline">
        {alert.title}
      </a>
    </li>
  );
}
