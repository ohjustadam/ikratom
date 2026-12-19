import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "@/components/Link";
import { AnnotatedShot } from "@/modules/tutorials/AnnotatedShot";
import { coverOf, guideBySlug, GUIDES } from "@/modules/tutorials/guides";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => GUIDES.map((g) => ({ slug: g.slug }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const guide = guideBySlug((await params).slug);
  if (!guide) return { title: "Tutorials" };
  return {
    alternates: { canonical: `/tutorials/${guide.slug}` },
    title: guide.title,
    description: guide.summary,
    openGraph: { title: guide.title, description: guide.summary, images: [`/tutorials/save/${coverOf(guide)}.jpg`] },
  };
}

export default async function GuidePage({ params }: Props) {
  const guide = guideBySlug((await params).slug);
  if (!guide) notFound();
  const next = guideBySlug(guide.next)!;

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <Link href="/tutorials" className="inline-flex min-h-11 items-center text-sm text-emerald-400 hover:underline">← All tutorials</Link>
      <h1 className="mt-1 text-3xl font-bold sm:text-4xl"><span aria-hidden>{guide.icon}</span> {guide.title}</h1>
      <p className="mt-2 text-lg text-zinc-300">{guide.summary}</p>
      <p className="mt-1 text-sm text-zinc-500">{guide.minutes} min read</p>

      <ol className="mt-8 space-y-12">
        {guide.steps.map((s, i) => (
          <li key={s.title}>
            <h2 className="flex items-start gap-3 text-xl font-bold">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-base font-bold text-zinc-950">{i + 1}</span>
              <span className="pt-0.5">{s.title}</span>
            </h2>
            <p className="mt-2 text-zinc-300">{s.body}</p>
            {s.list && (
              <ul className="mt-3 list-disc space-y-1.5 pl-5 text-zinc-300 marker:text-emerald-500">
                {s.list.map((x) => <li key={x}>{x}</li>)}
              </ul>
            )}
            {s.shot && <AnnotatedShot id={s.shot} eager={i === 0} />}
            {s.link && (
              <Link href={s.link.href} className="mt-3 inline-flex min-h-11 items-center rounded-md border border-emerald-600 px-4 text-sm font-semibold text-emerald-300 hover:bg-emerald-950/40">
                {s.link.label} →
              </Link>
            )}
          </li>
        ))}
      </ol>

      <div className="mt-14 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
        <p className="text-sm text-zinc-400">Next guide</p>
        <Link href={`/tutorials/${next.slug}`} className="mt-1 block text-lg font-bold text-emerald-300 hover:underline">{next.icon} {next.title} →</Link>
        <p className="mt-1 text-sm text-zinc-400">{next.summary}</p>
      </div>
    </div>
  );
}
