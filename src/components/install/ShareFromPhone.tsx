/**
 * "Send us a link from your phone": how to put Share it on the share sheet
 * and the home screen (Share it v2, owner ask 2026-11-28). Free on both
 * platforms. A live home-screen widget would need a store app, so iPhone uses
 * Apple's own Shortcuts app and Android uses the app's built-in shortcut.
 */
const LINK = "https://www.ikratom.org/alerts/submit?url=";

export default function ShareFromPhone({ platform }: { platform: "ios" | "android" }) {
  return (
    <section className="mt-10 rounded-md border border-emerald-800/40 bg-emerald-950/10 p-4">
      <p className="text-sm font-semibold text-emerald-300">🔗 Send us a link in one tap</p>
      <p className="mt-1 text-xs text-zinc-400">
        Saw a kratom story, a council agenda or a video? Send it to iKratom. We tell you at once if we
        already have it, and show you what you can do with it.
      </p>
      {platform === "ios" ? <IosSteps /> : <AndroidSteps />}
    </section>
  );
}

function IosSteps() {
  return (
    <ol className="mt-3 list-decimal space-y-2 pl-5 text-xs text-zinc-300">
      <li>Open the <b>Shortcuts</b> app (it comes with your iPhone) and tap <b>+</b>.</li>
      <li>Name it <b>Share to iKratom</b>. Tap <b>ⓘ</b> and turn on <b>Show in Share Sheet</b>.</li>
      <li>
        Tap the first block (&ldquo;Receive … from Share Sheet&rdquo;) and set <b>If there&apos;s no input</b> to{" "}
        <b>Get Clipboard</b>.
      </li>
      <li>Add the action <b>URL Encode</b>, and pick <b>Shortcut Input</b> as what to encode.</li>
      <li>
        Add the action <b>Text</b> and type{" "}
        <span className="break-all font-mono text-emerald-400">{LINK}</span>, then insert the{" "}
        <b>URL Encoded Text</b> right after it.
      </li>
      <li>Add the action <b>Open URLs</b>. Tap <b>Done</b>.</li>
      <li>
        Now in Safari, YouTube or any app: tap <b>Share</b> → <b>Share to iKratom</b>.
      </li>
      <li>
        <b>Home-screen button:</b> hold an empty spot on your home screen → <b>Edit</b> → <b>Add Widget</b> →{" "}
        <b>Shortcuts</b> → choose <b>Share to iKratom</b>. Copy a link, tap the button, done.
      </li>
    </ol>
  );
}

function AndroidSteps() {
  return (
    <ol className="mt-3 list-decimal space-y-2 pl-5 text-xs text-zinc-300">
      <li>Install iKratom from this page first (either method above).</li>
      <li>
        In Chrome, YouTube or any app: tap <b>Share</b> → <b>iKratom</b>. The link opens in Share it, already filled
        in.
      </li>
      <li>
        <b>Home-screen button:</b> hold the iKratom icon until its menu opens, then drag <b>Share a link</b> onto
        your home screen. Tap it any time to paste a link.
      </li>
    </ol>
  );
}
