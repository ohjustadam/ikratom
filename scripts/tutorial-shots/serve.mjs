/**
 * Runs the site locally for tutorial screenshots, on http://localhost:3015,
 * against the stand-in database in mock-supabase.mjs.
 *
 *   node scripts/tutorial-shots/serve.mjs            (leave it running)
 *   node scripts/tutorial-shots/shoot.mjs            (in another terminal)
 *
 * Every key is blanked except the public Supabase URL and anon key, which only
 * the stand-in uses, for public reads. The site process never sees a secret,
 * so it cannot send mail, call an AI or write to the database.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { startMock } from "./mock-supabase.mjs";

const env = Object.fromEntries(
  [...readFileSync(".env.local", "utf8").matchAll(/^([A-Z0-9_]+)=(.*)$/gm)].map((m) => [m[1], m[2].trim().replace(/^["']|["']$/g, "")]),
);
const MOCK_PORT = 54399;
let role = "member";
await startMock({
  port: MOCK_PORT,
  realUrl: env.NEXT_PUBLIC_SUPABASE_URL,
  anonKey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  role: () => role,
  log: (m) => console.log(`[mock] ${m}`),
});
// shoot.mjs switches which made-up member is signed in.
const { createServer } = await import("node:http");
createServer((req, res) => { role = new URL(req.url, "http://x").searchParams.get("role") ?? role; res.end(role); }).listen(MOCK_PORT + 1, "127.0.0.1");

const blanked = Object.fromEntries(Object.keys(env).map((k) => [k, ""]));
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", "3015"], {
  stdio: "inherit",
  env: {
    ...process.env,
    ...blanked,
    APP_URL: "http://localhost:3015",
    NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "demo-anon",
    SUPABASE_SERVICE_ROLE_KEY: "demo-service",
    NEXT_TELEMETRY_DISABLED: "1",
  },
});
child.on("exit", (code) => process.exit(code ?? 0));
process.on("SIGTERM", () => child.kill());
