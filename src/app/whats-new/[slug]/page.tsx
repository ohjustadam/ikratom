import { marked } from "marked";
import Link from "@/components/Link";
import { notFound } from "next/navigation";
import { getPatchNote } from "@/lib/patch-notes";
import Scoreboard from "./Scoreboard";
import AreaBars from "./AreaBars";
import Ledger from "./Ledger";
import { comingNextSection } from "@/lib/patch-note-coming-next";
import { member2faAccess } from "@/modules/auth/member-2fa-gate";
import { Members2faOnly } from "@/components/auth/Members2faOnly";

/**
 * A patch note, from either source (see src/lib/patch-notes.ts), for members
 * with 2-step sign-in (owner, 2026-12-04; see src/app/whats-new/page.tsx).
 *
 * Dynamic, not ISR: a cached render would hand one reader's view to the next.
 * Access is checked first, before the note is even read. The metadata is the
 * same generic, noindex title for every slug, because metadata goes out even
 * when the page is refused (AGENTS.md pitfall 9), so a note's title and
 * summary never reach a reader without access.
 */
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Patch note",
  robots: { index: false, follow: false },
};

export default async function PatchNotePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await member2faAccess();
  if (access !== "ok") return <Members2faOnly access={access} path={`/whats-new/${encodeURIComponent(slug)}`} />;
  const note = await getPatchNote(slug);
  if (!note) notFound();

  // A note with ledger items (migration 0323) shows the scoreboard and the
  // ledger. Every other note renders its markdown exactly as before.
  const ledger = note.items.length > 0;
  const html = ledger ? "" : await marked.parse(note.bodyMd, { gfm: true, breaks: false });
  // A ledger note hides its body, except a "Coming next" section (see the helper).
  const coming = ledger ? comingNextSection(note.bodyMd) : null;
  const comingHtml = coming ? await marked.parse(coming, { gfm: true, breaks: false }) : "";

  return (
    <div className={`mx-auto px-4 py-10 sm:px-6 lg:px-8 ${ledger ? "max-w-5xl" : "max-w-3xl"}`}>
      <Link href="/whats-new" className="text-xs text-zinc-500 hover:text-emerald-400">
        ← What&apos;s new
      </Link>
      <header className="mt-2 mb-6 border-b border-zinc-800 pb-4">
        <p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">
          Patch note
        </p>
        <h1 className="mt-2 text-3xl font-bold sm:text-4xl">{note.title}</h1>
        {note.published && (
          <p className="mt-2 font-mono text-xs text-zinc-500">{note.published}</p>
        )}
        {note.summary && <p className="mt-3 text-sm text-zinc-300">{note.summary}</p>}
      </header>
      {ledger ? (
        <>
          <Scoreboard items={note.items} figures={note.figures} />
          <AreaBars items={note.items} />
          <Ledger items={note.items} />
          {comingHtml && (
            <section
              className="briefing-md mt-8 rounded-lg border border-zinc-800 p-4"
              dangerouslySetInnerHTML={{ __html: comingHtml }}
            />
          )}
          <p className="mt-6 border-t border-zinc-800 pt-4 text-xs text-zinc-500">
            &ldquo;Member report&rdquo; marks a change that started with something a member
            told us. Member names never appear. PR numbers link to the public code history.
            Spot something off? Send it from the{" "}
            <Link href="/feedback" className="text-emerald-400 hover:underline">
              Feedback
            </Link>{" "}
            page.
          </p>
        </>
      ) : (
        <article className="briefing-md" dangerouslySetInnerHTML={{ __html: html }} />
      )}
    </div>
  );
}
