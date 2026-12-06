import Link from "@/components/Link";
import { listPatchNotes } from "@/lib/patch-notes";
import { countsLine } from "@/lib/patch-note-items";
import { member2faAccess } from "@/modules/auth/member-2fa-gate";
import { Members2faOnly } from "@/components/auth/Members2faOnly";

// Generic on purpose: metadata goes out even when the page is refused.
export const metadata = {
  title: "What's new",
  robots: { index: false, follow: false },
};

/**
 * /whats-new — "show our work": every patch note, for members with 2-step
 * sign-in (owner, 2026-12-04). Signed-out visitors, members without 2FA and
 * members who haven't entered their code see Members2faOnly instead.
 *
 * Reads src/lib/patch-notes.ts, which merges the markdown back-catalogue with
 * the `patch_notes` table (migration 0250), so publishing needs no deploy.
 *
 * Dynamic, not ISR: the page differs per reader, and a cached copy would serve
 * one reader's view to the next. It was ISR while it was public and crawlable
 * (the September 2026 egress lesson); a refused request now costs one session
 * check and no database read, and crawlers are refused too.
 */
export const dynamic = "force-dynamic";

export default async function WhatsNewIndex() {
  const access = await member2faAccess();
  if (access !== "ok") return <Members2faOnly access={access} path="/whats-new" />;
  const notes = await listPatchNotes();

  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 lg:px-8">
      <header className="mb-10">
        <p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">
          📰 What&apos;s new
        </p>
        <h1 className="mt-2 text-4xl font-bold">Show our work</h1>
        <p className="mt-3 max-w-2xl text-sm text-zinc-400">
          What we built, week by week: new features and fixes you can use. Every
          note stays here, for members with 2-step sign-in.
        </p>
      </header>

      {notes.length === 0 ? (
        <p className="rounded-md border border-zinc-800 bg-zinc-950/40 p-8 text-center text-sm text-zinc-500">
          First patch note coming soon.
        </p>
      ) : (
        <ul className="space-y-4">
          {notes.map((n) => (
            <li key={n.slug} className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-5 hover:border-emerald-500">
              <Link href={`/whats-new/${n.slug}`} className="block">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  {n.published && <span className="font-mono text-zinc-500">{n.published}</span>}
                </div>
                <h2 className="mt-2 text-xl font-bold leading-tight">{n.title}</h2>
                {n.summary && <p className="mt-1 text-sm text-zinc-400">{n.summary}</p>}
                {n.counts && (
                  <p className="mt-2 font-mono text-xs text-zinc-300">
                    {countsLine(n.counts)}
                    {n.counts.memberReports > 0 && (
                      <span className="text-emerald-400">
                        {" · "}
                        {n.counts.memberReports} from member reports
                      </span>
                    )}
                  </p>
                )}
                <p className="mt-2 text-xs text-emerald-400">Read all changes →</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
