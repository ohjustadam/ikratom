import type { Metadata } from "next";
import Link from "@/components/Link";
import { GUIDES, SHOTS, type Guide, type ShotId } from "@/modules/tutorials/guides";
import { CopyGuide } from "@/modules/tutorials/CopyGuide";

export const metadata: Metadata = {
  alternates: { canonical: "/tutorials/pictures" },
  title: "All the tutorial pictures",
  description: "Every picture from the iKratom tutorials, ready to save and share, with the words to go with them.",
};

/** Each picture once, under the first guide that uses it. */
function picturesByGuide(): { guide: Guide; ids: ShotId[] }[] {
  const used = new Set<ShotId>();
  return GUIDES.map((guide) => ({
    guide,
    ids: guide.steps.flatMap((s) => (s.shot && !used.has(s.shot) ? (used.add(s.shot), [s.shot]) : [])),
  }));
}

export default function TutorialPicturesPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:px-8">
      <Link href="/tutorials" className="inline-flex min-h-11 items-center text-sm text-emerald-400 hover:underline">← All tutorials</Link>
      <h1 className="mt-1 text-3xl font-bold sm:text-4xl">All the tutorial pictures</h1>
      <p className="mt-3 max-w-2xl text-lg text-zinc-300">
        Save any of these and post them wherever you help people. Each guide also has its words, ready to copy.
      </p>
      <p className="mt-2 max-w-2xl text-sm text-zinc-400">
        The member in the pictures is made up, so nobody&apos;s private details are in them. The pictures and the words leave out our web address, because some sites block posts that mention it.
      </p>

      {picturesByGuide().map(({ guide, ids }) => (
        <section key={guide.slug} id={guide.slug} className="mt-12 scroll-mt-20">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-bold">
              <Link href={`/tutorials/${guide.slug}`} className="hover:text-emerald-300"><span aria-hidden>{guide.icon}</span> {guide.title}</Link>
            </h2>
            <CopyGuide slug={guide.slug} />
          </div>
          {ids.length > 0 && (
            <ul className="mt-4 grid items-start gap-5 sm:grid-cols-2">
              {ids.map((id) => (
                <li key={id} className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/40">
                  <a href={`/tutorials/save/${id}.jpg`} target="_blank" rel="noopener">
                    {/* eslint-disable-next-line @next/next/no-img-element -- already sized and compressed */}
                    <img src={`/tutorials/save/${id}.jpg`} alt={SHOTS[id].alt} loading="lazy" decoding="async" className="max-h-[32rem] w-full object-contain" />
                  </a>
                  <div className="flex items-center justify-between gap-3 border-t border-zinc-800 px-4 py-2">
                    <span className="text-sm text-zinc-200">{SHOTS[id].title}</span>
                    <a href={`/tutorials/save/${id}.jpg`} download={`ikratom-${id}.jpg`} className="inline-flex min-h-11 shrink-0 items-center text-sm font-semibold text-emerald-400 hover:underline">↓ Save</a>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
