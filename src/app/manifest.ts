import type { MetadataRoute } from "next";
import { siteConfig } from "@/config/site.config";

/**
 * PWA manifest — what installs as an app on Android (via Chrome's "Add
 * to Home Screen" → APK via Bubblewrap), iOS (via Safari "Add to Home
 * Screen" → IPA via PWABuilder), and desktop (via Chrome / Edge install
 * prompt).
 *
 * Spec references that matter for app-store readiness:
 *   - id: stable identifier so the OS tracks installs across origin
 *     changes (matters if we ever move from .org to .app or similar)
 *   - scope: defines what URLs the PWA "owns" — anything outside this
 *     opens in the user's regular browser, in-app URLs stay in the
 *     PWA window
 *   - maskable icon: adaptive icons on Android require an icon with
 *     ~10% safe-zone padding; we expose both purpose:any and
 *     purpose:maskable
 *   - screenshots: Chrome Android shows these in the install prompt
 *     dialog
 *   - display_override: tries window-controls-overlay (cleaner desktop
 *     window chrome) and falls back through to standalone / browser
 *   - prefer_related_applications: false → tell the browser to install
 *     THIS PWA, not redirect to a native app
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/?ikratom-pwa",
    name: siteConfig.name,
    short_name: siteConfig.name,
    description: siteConfig.description,
    // The installed app opens on the one box (search or share a link) with the
    // live feed under it (owner ask 2026-12-04). `id` above stays fixed, so
    // existing installs keep their identity when this changes.
    start_url: "/start?utm_source=pwa",
    scope: "/",
    display: "standalone",
    display_override: ["window-controls-overlay", "standalone", "minimal-ui", "browser"],
    background_color: "#0a0a0a",
    theme_color: "#0a0a0a",
    orientation: "portrait-primary",
    lang: "en-US",
    dir: "ltr",
    prefer_related_applications: false,
    categories: ["news", "politics", "social", "lifestyle", "education"],
    icons: [
      {
        // 512x512 from app/icon.tsx
        src: "/icon",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        // Static high-res — falls through when /icon route is unreachable.
        src: "/ikratom-icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        // Maskable variant: the mark at 56% of the canvas, inside the
        // 80% circle Android may crop to (scripts/brand-icons.mjs).
        src: "/ikratom-icon-512-maskable.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
      {
        // 1024 for Apple App Store (required minimum) + sharper
        // hi-dpi rendering on tablets.
        src: "/ikratom-icon-1024.png",
        sizes: "1024x1024",
        type: "image/png",
        purpose: "any",
      },
      {
        // Android's home-screen size; Chrome's install check wants 192 + 512.
        src: "/ikratom-icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/apple-icon",
        sizes: "180x180",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/ikratom-icon-180.png",
        sizes: "180x180",
        type: "image/png",
        purpose: "any",
      },
    ],
    screenshots: [
      // Chrome install prompt dialog uses these. opengraph-image
      // doubles as a wide-form screenshot; we can add proper
      // screenshots once we capture them.
      {
        src: "/opengraph-image",
        sizes: "1200x630",
        type: "image/png",
        form_factor: "wide",
        label: "iKratom — the advocate's toolbelt",
      },
    ],
    // Web Share Target — registers iKratom in the OS share sheet as
    // "Share to iKratom". Sharing a link/article from a browser or app
    // GET-navigates to /alerts/submit with the shared title/text/url as
    // query params. The page's smart link box checks the link at once ("we
    // already have this, here it is") and one tap adds a new one; the full
    // tip form below it is prefilled too. (Android/Chromium TWA + desktop
    // PWA honor this; iOS ignores it, which is fine.)
    share_target: {
      action: "/alerts/submit",
      method: "GET",
      enctype: "application/x-www-form-urlencoded",
      params: {
        title: "title",
        text: "text",
        url: "url",
      },
    },
    shortcuts: [
      {
        // Long-press the app icon → "Share a link" opens the smart link box.
        // A real home-screen widget needs a native app (parked); this shortcut
        // plus the share sheet above is the free equivalent (2026-11-25).
        name: "Share a link",
        short_name: "Share a link",
        description: "Paste a link about kratom. We'll check if we already have it.",
        url: "/alerts/submit?from=shortcut",
        icons: [{ src: "/icon", sizes: "512x512", type: "image/png" }],
      },
      {
        name: "Active campaigns",
        short_name: "Campaigns",
        description: "One-click emails to your legislators",
        url: "/campaigns",
        icons: [{ src: "/icon", sizes: "512x512", type: "image/png" }],
      },
      {
        name: "Pulse — live alerts",
        short_name: "Pulse",
        description: "Critical / alert / watch feed",
        url: "/pulse",
        icons: [{ src: "/icon", sizes: "512x512", type: "image/png" }],
      },
      {
        name: "BoP Watch",
        short_name: "BoP",
        description: "State pharmacy board monitoring",
        url: "/bop-watch",
        icons: [{ src: "/icon", sizes: "512x512", type: "image/png" }],
      },
      {
        name: "Messages",
        short_name: "DMs",
        description: "Encrypted direct messages",
        url: "/messages",
        icons: [{ src: "/icon", sizes: "512x512", type: "image/png" }],
      },
    ],
  };
}
