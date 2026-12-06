/**
 * The patch notes ("show our work") are for signed-in members with 2-step
 * sign-in (owner, 2026-12-04). Two halves: the access decision itself, and a
 * scan of the pages, because a gate that a page forgets to call, calls after
 * reading the note, or caches for everyone is no gate.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/modules/auth/mfa-bypass", () => ({ hasMfaBypass: vi.fn() }));
vi.mock("@/modules/auth/actions-trusted-devices", () => ({ isCurrentDeviceTrusted: vi.fn() }));

import { decideMember2faAccess as decide } from "@/modules/auth/member-2fa-gate";

describe("who may read the patch notes", () => {
  it("asks a signed-out visitor to sign in", () => {
    expect(decide({ signedIn: false, currentLevel: null, nextLevel: null, cleared: false })).toBe("sign-in");
  });
  it("asks a member with no factor to turn 2FA on, even with a stray bypass", () => {
    expect(decide({ signedIn: true, currentLevel: "aal1", nextLevel: "aal1", cleared: false })).toBe("enroll");
    expect(decide({ signedIn: true, currentLevel: "aal1", nextLevel: "aal1", cleared: true })).toBe("enroll");
  });
  it("asks a member with a factor for the code until it is entered", () => {
    expect(decide({ signedIn: true, currentLevel: "aal1", nextLevel: "aal2", cleared: false })).toBe("verify");
  });
  it("lets in an aal2 session, the code cookie or a remembered device", () => {
    expect(decide({ signedIn: true, currentLevel: "aal2", nextLevel: "aal2", cleared: false })).toBe("ok");
    expect(decide({ signedIn: true, currentLevel: "aal1", nextLevel: "aal2", cleared: true })).toBe("ok");
  });
});

const PAGES = [
  { file: join("src", "app", "whats-new", "page.tsx"), read: "listPatchNotes(" },
  { file: join("src", "app", "whats-new", "[slug]", "page.tsx"), read: "getPatchNote(" },
];

describe("every patch note page checks access first and is never cached", () => {
  for (const { file, read } of PAGES) {
    const src = readFileSync(join(process.cwd(), file), "utf8");
    const body = src.slice(src.indexOf("export default async function"));

    it(`${file} asks before it reads a note`, () => {
      const gate = body.indexOf("await member2faAccess()");
      expect(gate).toBeGreaterThan(-1);
      expect(body.indexOf(read)).toBeGreaterThan(gate);
      expect(body).toMatch(/if \(access !== "ok"\) return <Members2faOnly/);
    });

    it(`${file} renders per reader`, () => {
      expect(src).toMatch(/export const dynamic = "force-dynamic"/);
      expect(src).not.toMatch(/export const revalidate\b/);
      expect(src).not.toMatch(/generateStaticParams/);
    });

    it(`${file} keeps its metadata generic and out of search`, () => {
      expect(src).not.toMatch(/generateMetadata/);
      expect(src).toMatch(/robots: \{ index: false, follow: false \}/);
    });
  }
});
