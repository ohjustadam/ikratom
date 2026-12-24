import Link from "@/components/Link";
import { createClient } from "@/lib/supabase/server";
import { publicHandle, publicRole, type PublicRole } from "@/lib/public-handle";
import { RoleTag } from "@/components/RoleTag";
import { NewThreadForm } from "./NewThreadForm";

/**
 * The group's private discussion board (migration 0273). Members only: RLS
 * returns nothing to anyone else, and the page only renders this for members.
 * Authors show as @username, never a real name.
 */
export async function Discussion({ coalitionId, slug, prefill }: {
  coalitionId: string; slug: string;
  prefill?: { title: string; body: string; pin?: boolean } | null;
}) {
  const sb = await createClient();
  const { data } = await sb
    .from("coalition_threads")
    .select("id, title, author_id, reply_count, last_post_at, pinned_at, photo_id")
    .eq("coalition_id", coalitionId)
    .is("deleted_at", null)
    .order("pinned_at", { ascending: false, nullsFirst: false })
    .order("last_post_at", { ascending: false })
    .limit(50);
  const threads = (data ?? []) as {
    id: string; title: string; author_id: string; reply_count: number; last_post_at: string; pinned_at: string | null;
    photo_id: string | null;
  }[];

  // Posts since 0372 keep their pictures in coalition_post_images (RLS: active ones only, for members).
  const { data: pictures } = threads.length
    ? await sb.from("coalition_post_images").select("thread_id")
        .in("thread_id", threads.map((t) => t.id)).is("post_id", null).eq("status", "active").limit(500)
    : { data: [] };
  const hasPicture = new Set((pictures ?? []).map((p) => p.thread_id as string));

  const authorIds = [...new Set(threads.map((t) => t.author_id))];
  const handles = new Map<string, string>();
  const tags = new Map<string, PublicRole>();
  if (authorIds.length > 0) {
    const { data: profs } = await sb.rpc("get_public_profiles", { p_ids: authorIds });
    for (const p of (profs ?? []) as { id: string; username: string | null; state: string | null; is_admin?: boolean | null; is_advocate_leader?: boolean | null }[]) {
      handles.set(p.id, publicHandle(p));
      const tag = publicRole(p);
      if (tag) tags.set(p.id, tag);
    }
  }

  return (
    <section id="discussion" className="mb-6">
      <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-zinc-300">
        💬 Discussion
      </h2>
      {threads.length === 0 ? (
        <p className="mb-3 text-sm text-zinc-400">
          No discussions yet. Start one: plan a call-in day, share a hearing date, or split up who emails whom.
        </p>
      ) : (
        <ul className="mb-4 space-y-1.5">
          {threads.map((t) => (
            <li key={t.id}>
              <Link
                href={`/coalitions/${slug}/t/${t.id}`}
                className={`flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded border px-3 py-2.5 hover:border-emerald-600 ${
                  t.pinned_at ? "border-amber-600/50 bg-amber-950/10" : "border-zinc-800 bg-zinc-950/40"}`}
              >
                <span className="font-semibold text-zinc-100">
                  {t.pinned_at && <span className="mr-1 text-amber-300" title="Pinned">📌</span>}
                  {(t.photo_id || hasPicture.has(t.id)) && <span className="mr-1" title="Has an image">🖼</span>}{t.title}
                </span>
                <span className="text-[11px] text-zinc-500">{handles.get(t.author_id) ?? "@member"}<RoleTag role={tags.get(t.author_id)} /></span>
                <span className="ml-auto text-[11px] text-zinc-500">
                  {t.reply_count} repl{t.reply_count === 1 ? "y" : "ies"} · {new Date(t.last_post_at).toLocaleDateString()}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <NewThreadForm slug={slug} prefill={prefill} />
    </section>
  );
}
