import Link from "@/components/Link";
import { winDate, type Win } from "@/lib/recent-wins";

/** One recent win: date, place, what happened, and the source it rests on. */
export function WinLine({ win, showDetail = true }: { win: Win; showDetail?: boolean }) {
  return (
    <li className="flex gap-2 text-sm leading-snug">
      <span className="mt-0.5 shrink-0 text-emerald-400" aria-hidden>✓</span>
      <span className="min-w-0">
        <span className="text-zinc-500">{winDate(win.date)} · </span>
        <span className="font-semibold text-zinc-100">{win.place}</span>
        <span className="text-zinc-300">: {win.headline}</span>
        {showDetail && win.detail && <span className="block truncate text-xs text-zinc-500">{win.detail}</span>}
        <span className="text-xs">
          {" "}
          {win.href && (
            <Link href={win.href} className="text-emerald-400 hover:underline">
              details
            </Link>
          )}
          {win.href && <span className="text-zinc-600"> · </span>}
          <a href={win.sourceUrl} target="_blank" rel="noopener noreferrer nofollow" className="text-emerald-400 hover:underline">
            source ↗
          </a>
        </span>
      </span>
    </li>
  );
}
