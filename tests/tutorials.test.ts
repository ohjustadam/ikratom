/**
 * The tutorials (/tutorials) and the guided tour.
 *
 * The old annotated screenshots rotted because nothing tied the words to the
 * pictures or the links to real pages. These checks do. They also hold the two
 * rules the owner set on 2026-12-19: everyone sees the new tour once, and
 * "Reset all tutorials" really brings every first-time tip back.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import manifest from "../src/lib/route-manifest.generated.json";
import { coverOf, GROUPS, guideBySlug, GUIDES, SHOTS, type ShotId } from "../src/modules/tutorials/guides";
import { guideAsText } from "../src/modules/tutorials/CopyGuide";
import { SITE_TOUR, siteTourSteps, tourDue } from "../src/modules/tutorials/tour-steps";
import { DEVICE_TUTORIAL_KEYS, DEVICE_TUTORIAL_PREFIXES } from "../src/modules/tutorials/reset-device";

const ROOT = path.join(__dirname, "..");
const routes = (manifest.routes as { route: string }[]).map((r) => r.route);
const routeExists = (href: string) => {
  const p = href.split(/[?#]/)[0].replace(/\/$/, "") || "/";
  return routes.some((r) => r === p || new RegExp(`^${r.replace(/\[[^\]]+\]/g, "[^/]+")}$`).test(p));
};
const used = new Set(GUIDES.flatMap((g) => g.steps.flatMap((s) => (s.shot ? [s.shot] : []))));
const ids = Object.keys(SHOTS) as ShotId[];

describe("picture guides", () => {
  it("has a guide in every group and no repeated address", () => {
    expect(GUIDES.length).toBeGreaterThanOrEqual(15);
    expect(new Set(GUIDES.map((g) => g.slug)).size).toBe(GUIDES.length);
    for (const g of GROUPS) expect(GUIDES.some((x) => x.group === g.id), g.id).toBe(true);
    expect(GUIDES.map((g) => g.slug)).not.toContain("pictures"); // that page's own address
  });

  it.each(GUIDES.map((g) => [g.slug, g] as const))("%s: links, next guide and cover are real", (_slug, g) => {
    for (const s of g.steps) if (s.link) expect(routeExists(s.link.href), s.link.href).toBe(true);
    expect(guideBySlug(g.next), `next: ${g.next}`).toBeDefined();
    expect(g.next).not.toBe(g.slug);
    expect(SHOTS[coverOf(g)]).toBeDefined();
  });

  it("would catch a dead link", () => expect(routeExists("/no-such-page")).toBe(false));

  it("copies without a link or web address", () => {
    for (const g of GUIDES) {
      const text = guideAsText(g.slug);
      expect(text).toContain(g.steps.at(-1)!.title);
      expect(text).not.toMatch(/https?:|ikratom\.org|www\./i);
    }
  });
});

describe("tutorial pictures", () => {
  it("uses every picture that was taken", () => {
    expect(ids.length).toBeGreaterThanOrEqual(30);
    expect(ids.filter((id) => !used.has(id))).toEqual([]);
  });

  it.each(ids)("%s: both files exist and every mark is inside the picture", (id) => {
    expect(fs.existsSync(path.join(ROOT, `public/tutorials/${id}.webp`))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, `public/tutorials/save/${id}.jpg`))).toBe(true);
    const { w, h, marks, alt } = SHOTS[id];
    expect(alt.length).toBeGreaterThan(20);
    expect(marks.length).toBeGreaterThan(0);
    for (const m of marks) {
      expect(m.label.length).toBeGreaterThan(3);
      expect(m.badge.x > 0 && m.badge.x < w && m.badge.y > 0 && m.badge.y < h, `${m.label} number`).toBe(true);
      expect(m.ring.x >= 0 && m.ring.y >= 0 && m.ring.x + m.ring.w <= w && m.ring.y + m.ring.h <= h, `${m.label} ring`).toBe(true);
    }
  });

  it("leaves no picture behind that the guides don't know", () => {
    const onDisk = fs.readdirSync(path.join(ROOT, "public/tutorials")).filter((f) => f.endsWith(".webp")).map((f) => f.slice(0, -5));
    expect(onDisk.sort()).toEqual([...ids].sort());
  });
});

describe("the guided tour", () => {
  const viewer = { isShopOwner: false, isMedical: false, isLeader: false, isAdmin: false };
  const steps = (v: Partial<typeof viewer>) => siteTourSteps({ ...viewer, ...v } as Parameters<typeof siteTourSteps>[0]);
  const words = (v: Partial<typeof viewer>) => JSON.stringify(steps(v));

  it("is due once, including for members who finished the old tours", () => {
    // The column can't be empty (not null default '{}'), so no value means the
    // profile didn't load. Don't start a tour on a failed read.
    expect(tourDue(null)).toBe(false);
    expect(tourDue({})).toBe(true);
    expect(tourDue({ "leader-tour": "2026-01-01" })).toBe(true);
    expect(tourDue({ [SITE_TOUR]: "2026-12-19" })).toBe(false);
  });

  it("gives each role its own step", () => {
    const plain = steps({}).length;
    for (const role of ["isShopOwner", "isMedical", "isLeader", "isAdmin"] as const) {
      expect(steps({ [role]: true }).length, role).toBeGreaterThan(plain);
    }
  });

  it("covers colors, settings and the dashboard, and ends on how to see it again", () => {
    expect(words({})).toMatch(/color/i);
    expect(words({})).toMatch(/settings/i);
    expect(words({})).toMatch(/customize/i);
    expect(JSON.stringify(steps({}).at(-1))).toMatch(/reset/i);
  });
});

describe("Reset all tutorials", () => {
  // Any first-time tip that remembers itself on the device must be on the list.
  const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));

  it("lists keys the site really uses", () => {
    const src = files(path.join(ROOT, "src")).filter((f) => !f.endsWith("reset-device.ts")).map((f) => fs.readFileSync(f, "utf8")).join("\n");
    expect(DEVICE_TUTORIAL_KEYS.length).toBeGreaterThan(0);
    for (const k of [...DEVICE_TUTORIAL_KEYS, ...DEVICE_TUTORIAL_PREFIXES]) expect(src.includes(k), k).toBe(true);
  });
});
