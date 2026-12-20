import type { Metadata } from "next";
import Link from "@/components/Link";
import { coverOf, GROUPS, GUIDES, type Guide } from "@/modules/tutorials/guides";
import { TutorialsCard } from "@/modules/tutorials/TutorialsCard";
import { AskBox } from "@/modules/help/AskBox";

export const metadata: Metadata = {
  alternates: { canonical: "/tutorials" },
  title: "Tutorials and help",
  description: "Short picture guides to iKratom: send letters, personalize them, set up your dashboard, colors, alerts, calls, groups and more.",
};

/** Guides that live on their own pages. */
const ALSO = [
  { href: "/how-it-works", icon: "📘", name: "The getting-started guide", body: "Every tool on one page, staying anonymous, and common questions." },
  { href: "/how-it-works/for-leaders", icon: "🎖️", name: "The leader guide", body: "Each leader tool, what it's for, and the rules that go with it." },
  { href: "/install", icon: "📲", name: "Install iKratom", body: "Steps for iPhone, Android and Windows." },
  { href: "/academy", icon: "🎓", name: "The Academy", body: "Learn the facts about kratom and earn a certificate." },
  { href: "/tutorials/pictures", icon: "🖼️", name: "All the pictures", body: "Save any picture from these guides and share it." },
];

export default function TutorialsPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8">
      <header>
        <p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">Tutorials and help</p>
        <h1 className="mt-1 text-3xl font-bold sm:text-4xl">Learn iKratom in a few minutes</h1>
        <p className="mt-3 max-w-2xl text-lg text-zinc-300">
          Short guides with pictures. Each one shows exactly where to tap. New here? Do parts 1, 2 and 3 in order.
        </p>
        <nav aria-label="Guide groups" className="mt-5 flex flex-wrap gap-2">
          {GROUPS.map((g) => (
            <a key={g.id} href={`#${g.id}`} className="inline-flex min-h-11 items-center rounded-full border border-zinc-700 px-4 text-sm text-zinc-200 hover:border-emerald-500 hover:text-emerald-300">{g.title}</a>
          ))}
        </nav>
      </header>

      <div className="mt-8 grid grid-cols-1 gap-4 lg:grid-cols-2"><AskBox /><TutorialsCard guidesLink={false} /></div>

      {GROUPS.map((g) => (
        <section key={g.id} id={g.id} className="mt-12 scroll-mt-20">
          <h2 className="text-2xl font-bold">{g.title}</h2>
          <p className="mt-1 text-zinc-400">{g.intro}</p>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {GUIDES.filter((x) => x.group === g.id).map((x) => <GuideCard key={x.slug} guide={x} />)}
          </div>
        </section>
      ))}

      <section className="mt-12">
        <h2 className="text-2xl font-bold">Also worth a look</h2>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {ALSO.map((a) => (
            <Link key={a.href} href={a.href} className="block rounded-lg border border-zinc-800 bg-zinc-950/40 p-4 hover:border-emerald-600">
              <p className="font-semibold text-zinc-100"><span aria-hidden>{a.icon}</span> {a.name}</p>
              <p className="mt-1 text-sm text-zinc-400">{a.body}</p>
            </Link>
          ))}
        </div>
        <p className="mt-6 text-sm text-zinc-400">
          Still stuck? <Link href="/support" className="text-emerald-400 hover:underline">Ask us</Link>. A real person reads it.
        </p>
      </section>
    </div>
  );
}

function GuideCard({ guide }: { guide: Guide }) {
  return (
    <Link href={`/tutorials/${guide.slug}`} className="group flex flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/40 hover:border-emerald-600">
      {/* eslint-disable-next-line @next/next/no-img-element -- already sized and compressed */}
      <img src={`/tutorials/${coverOf(guide)}.webp`} alt="" loading="lazy" decoding="async" className="aspect-[16/9] w-full border-b border-zinc-800 object-cover object-top" />
      <div className="flex flex-1 flex-col p-4">
        {guide.part && <p className="text-xs font-semibold text-emerald-400">Part {guide.part}</p>}
        <h3 className="font-semibold text-zinc-100 group-hover:text-emerald-300"><span aria-hidden>{guide.icon}</span> {guide.title}</h3>
        <p className="mt-1 flex-1 text-sm text-zinc-400">{guide.summary}</p>
        <p className="mt-3 text-xs text-zinc-500">{guide.minutes} min read</p>
      </div>
    </Link>
  );
}
