// Tiny process helpers for test runners (Windows-safe tree kill).
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export interface Managed { name: string; child: ChildProcess; log: string }
export function start(name: string, cmd: string, args: string[], opts: { cwd?: string; env?: Record<string, string | undefined>; log: string }): Managed {
  mkdirSync(dirname(opts.log), { recursive: true });
  const out = createWriteStream(opts.log);
  const child = spawn(cmd, args, { cwd: opts.cwd, env: { ...process.env, ...opts.env }, shell: process.platform === "win32", stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.pipe(out); child.stderr?.pipe(out);
  return { name, child, log: opts.log };
}
export function stop(m: Managed) {
  if (!m.child.pid) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(m.child.pid), "/T", "/F"], { stdio: "ignore" });
  else m.child.kill("SIGTERM");
}
export async function waitFor(url: string, ms = 60_000, ok: (r: Response) => boolean = (r) => r.ok) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (ok(await fetch(url))) return; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 700)); }
  throw new Error(`timeout waiting for ${url}`);
}
