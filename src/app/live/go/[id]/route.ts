/**
 * Open a hearing chat line by id alone, the way a report in
 * /admin/moderation/reports refers to it: resolves the hearing's slug and
 * redirects to the line. The chat is public, so this confirms nothing a
 * visitor could not already read; it still needs a signed-in member.
 * ("go" can't collide with a hearing: slugs are at least 3 characters.)
 */
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f-]{36}$/i;
const notFound = () => new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return notFound();
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return notFound();

  const svc = createServiceRoleClient();
  const { data: line } = await svc.from("live_event_messages").select("event_id").eq("id", id).maybeSingle();
  if (!line) return notFound();
  const { data: ev } = await svc.from("live_events").select("slug").eq("id", line.event_id).maybeSingle();
  if (!ev) return notFound();
  return NextResponse.redirect(new URL(`/live/${ev.slug}#m-${id}`, req.url), { headers: { "Cache-Control": "private, no-store" } });
}
