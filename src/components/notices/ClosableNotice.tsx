"use client";

import { closedNoticeCss, CLOSED_NOTICES_SCRIPT } from "@/lib/closed-notices";
import { useClosedNotices } from "./closed-store";

/**
 * A notice that is part of the page's cached HTML and can be closed. The inline
 * script and rule hide a closed one before the first paint; React then takes
 * it out of the page.
 */
export function ClosableNotice({ noticeKey, className, children }: { noticeKey: string; className: string; children: React.ReactNode }) {
  const closed = useClosedNotices().has(noticeKey);
  if (closed) return null;
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: CLOSED_NOTICES_SCRIPT }} />
      <style dangerouslySetInnerHTML={{ __html: closedNoticeCss(noticeKey) }} />
      <div role="alert" data-notice={noticeKey} className={className}>
        {children}
      </div>
    </>
  );
}
