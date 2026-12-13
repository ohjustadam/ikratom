import Link from "@/components/Link";
import { WinLine } from "@/components/WinLine";
import { getRecentWins } from "@/lib/recent-wins-data";
import type { WinKind } from "@/lib/recent-wins";

export const metadata = {
  title: "Recent wins",
  description: "Kratom bans voted down, bans that did not pass, and laws that protect kratom consumers, from the last 12 months. Each with its source.",
  alternates: { canonical: "/wins" },
};
// Static + ISR like /campaigns: the data is a cached public snapshot, no cookies.
export const revalidate = 900;

const GROUPS: { title: string; kinds: WinKind[] }[] = [
  { title: "Local votes", kinds: ["local_ban_failed", "local_regulation_instead"] },
  { title: "State ban bills", kinds: ["state_ban_failed", "state_ban_vetoed"] },
  { title: "New state laws", kinds: ["pro_law_enacted"] },
];

export default async function WinsPage() {
  const wins = await getRecentWins();
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">Last 12 months</p>
      <h1 className="mt-2 text-3xl font-bold">Recent wins</h1>
      <p className="mt-3 text-sm text-zinc-400">
        What happened, where, and the source for each. Local votes come from news reports of council and commission
        votes; bills come from the state legislature&apos;s own record. A bill counts here when it would have banned the
        natural leaf and did not pass, or when it became a law that protects kratom consumers, like a Kratom Consumer
        Protection Act or an age limit.
      </p>
      {wins.length === 0 && <p className="mt-8 text-sm text-zinc-500">Nothing recorded in the last 12 months yet.</p>}
      {GROUPS.map((g) => {
        const rows = wins.filter((w) => g.kinds.includes(w.kind));
        if (rows.length === 0) return null;
        return (
          <section key={g.title} className="mt-8">
            <h2 className="text-lg font-bold">
              {g.title} <span className="text-sm font-normal text-zinc-500">({rows.length})</span>
            </h2>
            <ul className="mt-3 space-y-3">
              {rows.map((w) => (
                <WinLine key={w.key} win={w} />
              ))}
            </ul>
          </section>
        );
      })}
      <p className="mt-10 text-xs text-zinc-500">
        Bans that passed are listed on <Link href="/banned" className="text-emerald-400 hover:underline">/banned</Link>,
        and bills still moving on <Link href="/bills" className="text-emerald-400 hover:underline">/bills</Link>.
      </p>
    </div>
  );
}
