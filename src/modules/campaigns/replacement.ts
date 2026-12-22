import { createServiceRoleClient } from "@/lib/supabase/service-role";

/**
 * The live letter that took a retired one's place, so an old link in a notice
 * or an email still lands somewhere useful. Members can't read retired letters
 * (RLS), hence the service role; only the public slug comes back.
 */
export async function replacementSlug(slug: string): Promise<string | null> {
  const db = createServiceRoleClient();
  const { data: old } = await db.from("campaigns").select("superseded_by").eq("slug", slug).maybeSingle();
  if (!old?.superseded_by) return null;
  const { data: next } = await db
    .from("campaigns").select("slug").eq("id", old.superseded_by).eq("active", true).maybeSingle();
  return next?.slug && next.slug !== slug ? next.slug : null;
}
