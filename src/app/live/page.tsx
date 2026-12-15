import type { Metadata } from "next";
import Link from "@/components/Link";
import { formatEventTime } from "@/lib/live-events";
import { getLiveEventList } from "@/lib/live-events-data";
import { LiveBadge } from "./[slug]/LiveBadge";

/** /live: every hearing and meeting we stream, newest first. */

export const revalidate = 300;

export const metadata: Metadata = {
  title: "Live hearings",
  description: "Kratom hearings and meetings, streamed on iKratom as they happen, with the officials to call.",
  alternates: { canonical: "/live" },
};

export default async function LiveIndexPage() {
  const events = await getLiveEventList().catch(() => []);
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:px-8">
      <header className="mb-6">
        <h1 className="text-3xl font-bold">Live hearings</h1>
        <p className="mt-2 text-sm text-zinc-400">
          When lawmakers hold a hearing or meeting on kratom, you can watch it here as it happens, then call the people who decide.
        </p>
      </header>
      {events.length === 0 ? (
        <p className="text-sm text-zinc-400">Nothing scheduled right now.</p>
      ) : (
        <ul className="space-y-3">
          {events.map((ev) => (
            <li key={ev.id}>
              <Link
                href={`/live/${ev.slug}`}
                className="block rounded-lg border border-zinc-800 bg-zinc-950/40 p-4 hover:border-emerald-600"
              >
                <LiveBadge timing={{ starts_at: ev.starts_at, ends_at: ev.ends_at }} />
                <p className="mt-2 font-semibold text-zinc-100">{ev.title}</p>
                <p className="mt-1 text-xs text-zinc-400">
                  {[ev.host_body, formatEventTime(ev.starts_at)].filter(Boolean).join(" · ")}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
