"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useSignIn } from "@/components/auth/SignInContext";

/**
 * Opens the code pop-up in place (owner: a 2FA prompt is never a redirect),
 * then re-renders the page so a server gate that now passes shows what it
 * was holding back.
 */
export function EnterCodeButton({
  className,
  children,
  onVerified,
}: {
  className?: string;
  children: ReactNode;
  onVerified?: () => void;
}) {
  const { requireMfa } = useSignIn();
  const router = useRouter();
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        if (!(await requireMfa())) return;
        onVerified?.();
        router.refresh();
      }}
    >
      {children}
    </button>
  );
}
