import type { Metadata } from "next";
import Link from "@/components/Link";
import { OneBox } from "@/components/link-box/OneBox";
import { LiveFeed } from "@/modules/pulse/LiveFeed";
import { RefreshOnReturn } from "@/components/RefreshOnReturn";

/**
 * /start: where the installed app opens (manifest start_url). One box that
 * searches or shares a link, and the live feed under it (owner ask
 * 2026-12-04). Not for search engines: the same content lives on /search and
 * /pulse.
 */
export const metadata: Metadata = {
  title: "Start",
  description: "Search iKratom or share a link, with the latest kratom alerts below.",
  alternates: { canonical: "/start" },
  robots: { index: false, follow: true },
};
// The feed is a 5-minute cached snapshot; rendering per request lets
// RefreshOnReturn pull the newest one when the member comes back.
export const dynamic = "force-dynamic";

const MORE = [
  { href: "/dashboard", label: "Your dashboard" },
  { href: "/campaigns", label: "Campaigns" },
  { href: "/pulse", label: "Pulse" },
];

export default function StartPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-4 px-4 py-4 sm:py-6">
      <OneBox />
      <LiveFeed />
      <nav aria-label="More of iKratom" className="flex flex-wrap gap-2">
        {MORE.map((m) => (
          <Link
            key={m.href}
            href={m.href}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm font-semibold text-zinc-200 hover:border-emerald-500"
          >
            {m.label}
          </Link>
        ))}
      </nav>
      <RefreshOnReturn />
    </div>
  );
}
