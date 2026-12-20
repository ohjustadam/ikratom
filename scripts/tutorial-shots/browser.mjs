/** Opens the local demo site signed in as the made-up member (demo-data.mjs). */
import { chromium } from "playwright-chromium";
import { DEMO_ID, demoUser } from "./demo-data.mjs";

export const SITE = "http://localhost:3015";
const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");

export const SIZES = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 390, height: 780 },
};

export async function openBrowser() {
  return chromium.launch();
}

/** role: "member" | "leader" | "shop" | "no-email" | "sender" | "sending" | "visitor" (signed out). */
export async function openPage(browser, { size = "desktop", role = "member", prefs = {} } = {}) {
  if (role !== "visitor") await fetch(`http://127.0.0.1:54400/?role=${role}`);
  const ctx = await browser.newContext({
    viewport: SIZES[size],
    deviceScaleFactor: size === "phone" ? 2 : 1.5,
    isMobile: size === "phone",
    hasTouch: size === "phone",
    bypassCSP: true, // the site's security policy rightly refuses a local database
    colorScheme: "dark",
    timezoneId: "America/Chicago",
    reducedMotion: "reduce",
  });
  if (role !== "visitor") {
    const exp = Math.floor(Date.now() / 1000) + 3000;
    const access_token = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: DEMO_ID, email: "jordan@example.com", role: "authenticated", aud: "authenticated", exp, iat: exp - 3600, session_id: DEMO_ID, aal: "aal1" })}.demo-session`;
    const session = { access_token, refresh_token: "demo", token_type: "bearer", expires_in: 3000, expires_at: exp, user: demoUser(role) };
    await ctx.addCookies([{ name: "sb-127-auth-token", value: `base64-${b64(session)}`, url: SITE }]);
  }
  await ctx.addInitScript((p) => {
    const set = {
      ik_cookie_ack_v1: "1",
      "ikratom-share-banner-dismissed-v1": "1",
      "ikratom-install-dismissed-until": String(Date.now() + 9e9),
      "ikratom:push-banner-dismissed-at": String(Date.now()),
      "ikratom:calls-tour-seen": "1",
      "ik:setup-refresher:never": "1",
      ...p,
    };
    for (const [k, v] of Object.entries(set)) localStorage.setItem(k, v);
  }, prefs);
  // No real-time sockets, and nothing leaves this computer except public images.
  await ctx.routeWebSocket(/.*/, (ws) => { if (ws.url().includes("localhost:3015")) ws.connectToServer(); });
  return { ctx, page: await ctx.newPage() };
}
