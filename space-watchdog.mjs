// space-watchdog.mjs — 父进程被强杀后清理登记过的临时 space
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const [runDir, parentPidRaw, ego, cleanup] = process.argv.slice(2);
const parentPid = Number(parentPidRaw);
const doneFile = path.join(runDir, "run.done");
const logFile = path.join(runDir, "watchdog.log");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (s) => { try { fs.appendFileSync(logFile, new Date().toISOString() + " " + s + "\n"); } catch {} };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

log("watchdog start parent=" + parentPid);
for (let i = 0; i < 86400; i++) {
  if (fs.existsSync(doneFile)) { log("run done, exit"); process.exit(0); }
  if (!alive(parentPid)) break;
  await sleep(1000);
}
if (fs.existsSync(doneFile)) process.exit(0);
log("parent gone, cleanup");
await sleep(1000);

function registrations() {
  let files = [];
  try { files = fs.readdirSync(runDir).filter((x) => /^job-\d+\.space\.json$/.test(x)); } catch {}
  const spaces = [];
  for (const f of files) {
    try { const s = JSON.parse(fs.readFileSync(path.join(runDir, f), "utf8")); if (s && (s.id != null || s.name)) spaces.push(s); } catch {}
  }
  return spaces;
}
function cleanupOnce(spaces) {
  if (!spaces.length) return;
  const req = { action: "cleanup", spaces };
  const expr = "globalThis.__PDD_CLEANUP_REQ=" + JSON.stringify(req) + ";await import('file:///" + cleanup.replace(/\\/g, "/") + "')";
  const r = spawnSync(ego, ["nodejs", "-e", expr], { encoding: "utf8", windowsHide: true, timeout: 60000 });
  log("cleanup code=" + r.status + " out=" + String(r.stdout || "").trim() + " err=" + String(r.stderr || "").trim());
}

for (let i = 0; i < 6; i++) {
  cleanupOnce(registrations());
  if (i < 5) await sleep(2000);
}
log("watchdog exit");
process.exit(0);
