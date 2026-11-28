import Link from "@/components/Link";

/** The link box's answer card and its links (shared by SmartLinkResult and MediaResult). */
export function Note({ tone, title, children }: { tone: "ok" | "warn"; title: string; children?: React.ReactNode }) {
  const box = tone === "ok" ? "border-emerald-700 bg-emerald-950/40" : "border-amber-700 bg-amber-950/30";
  return (
    <div className={`rounded-lg border-2 p-4 text-lg leading-relaxed text-zinc-200 ${box}`}>
      <p className={`text-xl font-bold ${tone === "ok" ? "text-emerald-300" : "text-amber-200"}`}>{title}</p>
      {children && <div className="mt-2">{children}</div>}
    </div>
  );
}

export function Go({ href, children, inline = false }: { href: string; children: React.ReactNode; inline?: boolean }) {
  return inline
    ? <Link href={href} className="font-semibold text-emerald-300 underline underline-offset-4">{children}</Link>
    : <Link href={href} className="block font-semibold text-emerald-200 underline underline-offset-4 hover:text-emerald-100">{children}</Link>;
}
