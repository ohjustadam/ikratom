import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { messageTargets } from "@/modules/dm/message-targets";
import { NewConversation } from "./NewConversation";

import Link from "@/components/Link";
export const metadata = { title: "New message" };

export default async function NewMessagePage({
  searchParams,
}: {
  searchParams: Promise<{ to?: string }>;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?redirect=/messages/new");

  const { to } = await searchParams;

  // If ?to=<id> was passed (the Message button beside a name, or on a
  // profile), pre-pick them, when the viewer may message them at all.
  // get_public_profile never returns the encryption key, so until 2026-12-24
  // everyone reached this way read "hasn't opened Messages yet".
  let prefilled: {
    id: string;
    username: string | null;
    state: string | null;
    public_key: string | null;
  } | null = null;

  if (to && /^[0-9a-f-]{36}$/i.test(to) && to !== user.id) {
    const [[target], { data: pub }] = await Promise.all([
      messageTargets(supabase, [to]),
      supabase.rpc("get_public_profile", { p_id: to }),
    ]);
    if (target) {
      prefilled = {
        id: target.id,
        username: target.username,
        state: (pub as { state: string | null }[] | null)?.[0]?.state ?? null,
        public_key: target.public_key,
      };
    }
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6 lg:px-8">
      <Link href="/messages" className="text-xs text-zinc-500 hover:text-emerald-400">
        ← Messages
      </Link>
      <header className="mt-2 mb-6">
        <h1 className="text-3xl font-bold">New conversation</h1>
        <p className="mt-2 text-sm text-zinc-400">
          Search by @username. Conversations are end-to-end encrypted — only you and the
          recipient can read them.
        </p>
      </header>
      <NewConversation myUserId={user.id} prefilled={prefilled} />
    </div>
  );
}
