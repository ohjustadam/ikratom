"use client";

import { useState, useTransition } from "react";
import { useSignIn } from "@/components/auth/SignInContext";
import { checkLink, shareLink, type LinkBoxResult } from "@/modules/link-box/actions";

/**
 * The Share it state both boxes use: the campaign-request tick, the note, the
 * answer for the last link, and the share/check calls. SmartLinkBox (homepage,
 * dashboard, /alerts/submit) and OneBox (the installed app's /start) share it
 * so a fix to the share flow lands in both.
 */
export function useLinkShare() {
  const { user, requireSignIn } = useSignIn();
  const [result, setResult] = useState<{ url: string; r: LinkBoxResult } | null>(null);
  const [requestCampaign, setRequestCampaign] = useState(false);
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();

  /** Share a link. Signed-out members are asked to sign in first. */
  async function share(url: string) {
    if (!user && !(await requireSignIn())) return;
    start(async () => {
      const r = await shareLink(url, { requestCampaign, note }).catch(
        () => ({ status: "error", message: "Something went wrong. Please try again." }) as LinkBoxResult,
      );
      setResult({ url, r });
    });
  }

  /** Only LOOK at a link (no tip is filed): the share sheet's auto-check. */
  function check(url: string) {
    start(async () => {
      const r = await checkLink(url).catch(() => null);
      if (r) setResult({ url, r });
    });
  }

  /** The answer for this exact link; an answer for a changed link is never shown. */
  const resultFor = (url: string) => (result && result.url === url ? result.r : null);

  return { user, pending, requestCampaign, setRequestCampaign, note, setNote, share, check, resultFor, setResult };
}
