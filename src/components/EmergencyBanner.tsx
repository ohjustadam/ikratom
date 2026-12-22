import { ClosableNotice } from "@/components/notices/ClosableNotice";
import { CloseNoticeButton } from "@/components/notices/CloseNoticeButton";
import { emergencyNoticeKey } from "@/lib/closed-notices";
import { getPublicEmergencyBanner } from "@/lib/emergency-banner";

/**
 * Site-wide emergency banner — server component, renders in the ROOT layout.
 * Renders nothing when emergency_mode is off.
 *
 * Reads through the COOKIELESS cached helper (`lib/emergency-banner.ts`), not
 * `getEmergencyConfig()`. The banner is identical for every visitor, so a
 * session-bound read bought nothing — and because this renders in the root
 * layout, that one cookie read opted EVERY route in the app out of static
 * generation. Do not point this back at the cookie client.
 *
 * Visitors can close it. What they closed is this notice, by key; the next one
 * has another key and shows (src/lib/closed-notices.ts).
 */
export async function EmergencyBanner() {
  const config = await getPublicEmergencyBanner();
  if (!config.emergencyMode || !config.title) return null;

  const severity = config.severity;
  const noticeKey = emergencyNoticeKey(config);
  const cls =
    severity === "critical"
      ? "border-red-500 bg-red-950/40 text-red-100"
      : severity === "urgent"
        ? "border-amber-500 bg-amber-950/40 text-amber-100"
        : "border-blue-500 bg-blue-950/40 text-blue-100";
  const labelCls =
    severity === "critical"
      ? "text-red-300"
      : severity === "urgent"
        ? "text-amber-300"
        : "text-blue-300";

  return (
    <ClosableNotice noticeKey={noticeKey} className={`border-b-2 ${cls}`}>
      <div className="mx-auto flex max-w-6xl items-start gap-2 px-4 py-3 sm:items-center sm:gap-3 sm:px-6 lg:px-8">
        <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className={`text-[10px] font-bold uppercase tracking-widest ${labelCls}`}>
              {severity === "critical" ? "🚨 Critical" : severity === "urgent" ? "⚠ Urgent" : "ℹ Heads up"}
            </p>
            <p className="mt-0.5 text-sm font-semibold leading-tight sm:text-base">
              {config.title}
            </p>
            {config.body && (
              <p className="mt-0.5 text-xs sm:text-sm">{config.body}</p>
            )}
          </div>
          {config.ctaLabel && config.ctaHref && (
            <a
              href={config.ctaHref}
              className="shrink-0 rounded-md bg-zinc-950 px-4 py-2 text-sm font-semibold text-zinc-100 hover:bg-zinc-900"
            >
              {config.ctaLabel} →
            </a>
          )}
        </div>
        <CloseNoticeButton noticeKey={noticeKey} title={config.title} className="-mr-2 -mt-2 sm:mt-0" />
      </div>
    </ClosableNotice>
  );
}
