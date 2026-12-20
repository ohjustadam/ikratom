"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { OPEN_HELP } from "./open-help";

// Loaded on the first press, so it adds nothing to a page nobody needs help on.
const HelpPanel = dynamic(() => import("./HelpPanel").then((m) => m.HelpPanel), { ssr: false });

/** The Help tab on the right edge of every page, under Feedback: above it, it would
 * cover the phone menu button whenever an announcement bar pushes the header down. */
export function HelpLauncher() {
  const [ask, setAsk] = useState<{ question?: string; n: number } | null>(null);
  const [open, setOpen] = useState(false);
  const tab = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const question = (e as CustomEvent<{ question?: string }>).detail?.question;
      setAsk((a) => ({ question, n: (a?.n ?? 0) + 1 }));
      setOpen(true);
    };
    window.addEventListener(OPEN_HELP, onOpen);
    return () => window.removeEventListener(OPEN_HELP, onOpen);
  }, []);

  const close = useCallback(() => { setOpen(false); setTimeout(() => tab.current?.focus(), 0); }, []);

  return (
    <>
      {!open && (
        <button ref={tab} type="button" data-tour="help" onClick={() => { setAsk((a) => ({ n: (a?.n ?? 0) + 1 })); setOpen(true); }}
          className="fixed right-0 top-1/2 z-40 translate-y-[2.75rem] rounded-l-lg bg-emerald-600 px-2 py-4 text-xs font-semibold text-white shadow-lg hover:bg-emerald-500 [writing-mode:vertical-rl]">
          Help
        </button>
      )}
      {ask && <HelpPanel open={open} ask={ask} onClose={close} />}
    </>
  );
}
