import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { listMyEmailPresets } from "@/modules/email-presets/actions";
import { EmailPresetsPanel } from "./EmailPresetsPanel";

export const metadata = { title: "Email tone presets" };

export default async function EmailPresetsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?redirect=/account/email-presets");

  const presets = await listMyEmailPresets();

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:px-8">
      <a href="/account" className="text-xs text-zinc-500 hover:text-emerald-400">
        ← Account
      </a>
      <header className="mt-2 mb-6">
        <h1 className="text-3xl font-bold">Email tone presets</h1>
        <p className="mt-1 text-sm text-zinc-400">
          Optional. Save up to 5 pieces of your own wording, like an opening or a sign-off, and copy one into a
          letter when you want it. Nothing is added to your letters unless you paste it in yourself.
        </p>
        <p className="mt-2 rounded-md border border-emerald-800/40 bg-emerald-950/10 p-2 text-xs text-emerald-200">
          Safe to change: editing or deleting a preset never changes a letter you already sent, or any campaign.
        </p>
        <p className="mt-2 text-xs text-zinc-500">
          You can use{" "}
          <code className="rounded bg-zinc-900 px-1 py-0.5 text-xs text-zinc-300">{"{{full_name}}"}</code>,{" "}
          <code className="rounded bg-zinc-900 px-1 py-0.5 text-xs text-zinc-300">{"{{recipient_title}}"}</code>,{" "}
          <code className="rounded bg-zinc-900 px-1 py-0.5 text-xs text-zinc-300">{"{{recipient_last_name}}"}</code> and{" "}
          <code className="rounded bg-zinc-900 px-1 py-0.5 text-xs text-zinc-300">{"{{state}}"}</code>: a letter fills them in for each official.
        </p>
      </header>

      <EmailPresetsPanel initial={presets} />
    </div>
  );
}
