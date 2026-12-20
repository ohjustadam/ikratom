import { redirect } from "next/navigation";
import Link from "@/components/Link";
import { createClient } from "@/lib/supabase/server";
import { listMyEmailPresets } from "@/modules/email-presets/actions";
import { EmailPresetsPanel } from "./EmailPresetsPanel";

export const metadata = { title: "My saved wording" };

const Field = ({ name }: { name: string }) => (
  <code className="rounded bg-zinc-900 px-1 py-0.5 text-xs text-zinc-300">{`{{${name}}}`}</code>
);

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
        <h1 className="text-3xl font-bold">My saved wording</h1>
        <p className="mt-1 text-sm text-zinc-400">
          Write something once and reuse it in any letter: an opening, your story, or a whole letter. You can save up to 5.
        </p>
        <div className="mt-3 rounded-md border border-emerald-800/40 bg-emerald-950/10 p-3 text-sm text-emerald-100">
          <p className="font-semibold">Where you use it</p>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-zinc-300">
            <li>Open any letter on the site.</li>
            <li>Press <strong className="text-zinc-100">Use my saved wording</strong> above the letter.</li>
            <li>Choose one, then add it to the letter or replace the whole letter.</li>
          </ol>
          <p className="mt-2 text-xs text-zinc-400">
            Nothing goes into a letter unless you press that button. Changing or deleting wording here never changes a letter you already sent.
          </p>
        </div>
        <p className="mt-3 text-xs text-zinc-500">
          These fill themselves in: <Field name="full_name" />, <Field name="city" /> and <Field name="state" /> with your details, and{" "}
          <Field name="recipient_title" /> <Field name="recipient_last_name" /> with the official&apos;s, like &ldquo;Senator Jones&rdquo;.
        </p>
      </header>

      <EmailPresetsPanel initial={presets} />
      <p className="mt-6 text-sm">
        <Link href="/campaigns" className="text-emerald-400 hover:underline">Find a letter to send →</Link>
      </p>
    </div>
  );
}
