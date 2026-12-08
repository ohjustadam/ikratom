import Link from "@/components/Link";
import { EventCard } from "./EventCard";
import type { CalendarEvent } from "./types";

/**
 * Day-grouped list view (the default). It opens on TODAY: past days (recent
 * bill actions, recorded local votes) only show when the member asks, newest
 * first, below the upcoming ones (PJ round 5 bug 8: it opened on June 5).
 */
export function EventList({ groups, todayYmd, hasFilters, showPast, pastToggleHref }: {
  groups: Map<string, CalendarEvent[]>;
  todayYmd: string;
  hasFilters: boolean;
  showPast: boolean;
  pastToggleHref: string;
}) {
  const days = [...groups.entries()];
  const upcoming = days.filter(([day]) => day >= todayYmd);
  const past = days.filter(([day]) => day < todayYmd).reverse();

  return (
    <div className="space-y-6">
      {upcoming.length === 0 ? (
        <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-10 text-center">
          <p className="text-3xl">📅</p>
          <p className="mt-2 text-sm text-zinc-400">
            No events match the current filter in the next 90 days.
          </p>
          {hasFilters && (
            <Link href="/calendar" className="mt-3 inline-block text-xs text-emerald-400 hover:underline">
              Clear filters →
            </Link>
          )}
        </div>
      ) : (
        upcoming.map(([day, es]) => <DayGroup key={day} day={day} events={es} todayYmd={todayYmd} />)
      )}

      {past.length > 0 && (
        <div className="border-t border-zinc-800 pt-4">
          <Link href={pastToggleHref} scroll={false} className="text-xs text-emerald-400 hover:underline">
            {showPast ? "Hide past events ↑" : `Show past events (${past.reduce((n, [, es]) => n + es.length, 0)}) ↓`}
          </Link>
          {showPast && (
            <div className="mt-4 space-y-6 opacity-90">
              {past.map(([day, es]) => <DayGroup key={day} day={day} events={es} todayYmd={todayYmd} />)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function DayGroup({ day, events, todayYmd }: { day: string; events: CalendarEvent[]; todayYmd: string }) {
  const rel = Math.round((Date.parse(day + "T12:00:00Z") - Date.parse(todayYmd + "T12:00:00Z")) / 86_400_000);
  return (
    <section>
      <h2 className="mb-2 flex items-baseline gap-3 border-b border-zinc-800 pb-1">
        <span className="text-base font-bold text-zinc-100">
          {new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}
        </span>
        <span className="text-xs text-zinc-500">
          {rel === 0 ? "today" : rel === 1 ? "tomorrow" : rel === -1 ? "yesterday" : rel < 0 ? `${Math.abs(rel)}d ago` : `in ${rel}d`}
        </span>
      </h2>
      <ul className="space-y-2">
        {events.map((e, i) => <EventCard key={i} e={e} />)}
      </ul>
    </section>
  );
}
