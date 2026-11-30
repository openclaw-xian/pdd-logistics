import fs from "node:fs/promises";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
const CFG_PATH = process.argv[2];
if (!CFG_PATH) { console.error("用法: node run-concurrent.mjs <config.json>"); process.exit(2); }
const CFG = JSON.parse(await fs.readFile(CFG_PATH, "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SELF = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.join(SELF, "run.mjs");
const CLEANUP = path.join(SELF, "space-cleanup.mjs");
const WATCHDOG = path.join(SELF, "space-watchdog.mjs");
const EGO = String(CFG.ego || path.join(os.homedir(), ".local", "share", "ego", "active_version_dir", "ego-browser.exe")).replace(/\\/g, "/");
const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
const key = (s) => { let h = 0; for (const c of String(s || "")) h = (h * 31 + c.codePointAt(0)) >>> 0; return h.toString(36); };
const ROOT = String(CFG.root || process.env.PDD_LOGISTICS_ROOT || path.join(process.cwd(), "logistics-output"));
const REPORT_ROOT = String(CFG.recordRoot || ROOT);
const jobs = (CFG.jobs || []).map((j, i) => ({ ...j, idx: i })).filter((j) => j.shop && j.profile);
const limit = Math.max(1, Number(CFG.concurrency || jobs.length || 1));
if (!jobs.length) { console.error("jobs_missing"); process.exit(3); }
const dir = path.join(ROOT, "_runs", "concurrent-" + stamp + "-" + process.pid); await fs.mkdir(dir, { recursive: true });
const watchdog = spawn(process.execPath, [WATCHDOG, dir, String(process.pid), EGO, CLEANUP], { detached: true, stdio: "ignore", windowsHide: true });
watchdog.unref();
const profileSeq = new Map();
const children = new Set();
function runSpaceCleanup(req) {
  return new Promise((resolve) => {
    if (!EGO) return resolve({ ok: false, error: "ego_missing" });
    const expr = "globalThis.__PDD_CLEANUP_REQ=" + JSON.stringify(req) + ";await import('file:///" + CLEANUP.replace(/\\/g, "/") + "')";
    const child = spawn(EGO, ["nodejs", "-e", expr], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = "", err = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("exit", (code) => {
      const line = (out + "\n" + err).split(/\r?\n/).find((x) => x.startsWith("SPACE_CLEANUP="));
      let parsed = null; try { parsed = line ? JSON.parse(line.slice("SPACE_CLEANUP=".length)) : null; } catch {}
      resolve({ ok: code === 0, code, result: parsed, stdout: out, stderr: err });
    });
    child.on("error", (e) => resolve({ ok: false, error: String(e && e.message || e) }));
  });
}
async function registeredSpaces() {
  let files = [];
  try { files = (await fs.readdir(dir)).filter((x) => /^job-\d+\.space\.json$/.test(x)); } catch {}
  const spaces = [];
  for (const f of files) {
    try { const s = JSON.parse(await fs.readFile(path.join(dir, f), "utf8")); if (s && (s.id != null || s.name)) spaces.push(s); } catch {}
  }
  return spaces;
}
function killTree(child) {
  if (!child || child.exitCode != null) return;
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    else child.kill("SIGKILL");
  } catch {}
}
let stopping = false;
async function cleanupAndExit(code) {
  if (stopping) return;
  stopping = true;
  console.log("CONCURRENT_STOPPING=" + code);
  for (const child of children) killTree(child);
  await sleep(800);
  const spaces = await registeredSpaces();
  if (spaces.length) {
    const r = await runSpaceCleanup({ action: "cleanup", spaces });
    console.log("CONCURRENT_CLEANUP=" + JSON.stringify(r.result || { error: r.error || r.stderr }));
  }
  await fs.writeFile(path.join(dir, "run.done"), "stopped\n", "utf8").catch(() => {});
  process.exit(code);
}
process.on("SIGINT", () => { cleanupAndExit(130); });
process.on("SIGTERM", () => { cleanupAndExit(143); });
const sweep = await runSpaceCleanup({ action: "sweep", prefix: "pdd-logistics-", minAgeMs: Number(CFG.staleSpaceMinAgeMs || 15 * 60 * 1000), exclude: [] });
if (sweep.result) console.log("CONCURRENT_SWEEP=" + JSON.stringify({ cleaned: sweep.result.cleaned, errors: sweep.result.errors }));

function lockOwnerDead(owner) {
  if (!owner || owner.host !== os.hostname() || !Number.isInteger(owner.pid) || owner.pid <= 0) return null;
  try { process.kill(owner.pid, 0); return false; } catch (e) { return !(e && e.code === "EPERM"); }
}
async function withGoodsLock(goodsId, fn) {
  if (!goodsId) return fn();
  const lock = path.join(os.tmpdir(), "pdd-logistics-goods-lock-" + String(goodsId).replace(/[^\w.-]/g, "_"));
  const ownerFile = path.join(lock, "owner.json");
  const deadline = Date.now() + 180000;
  for (;;) {
    try {
      await fs.mkdir(lock);
      await fs.writeFile(ownerFile, JSON.stringify({ pid: process.pid, host: os.hostname(), time: new Date().toISOString() }), "utf8");
      break;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      let owner = null; try { owner = JSON.parse(await fs.readFile(ownerFile, "utf8")); } catch {}
      let st = null; try { st = await fs.stat(lock); } catch {}
      const expired = st && Date.now() - st.mtimeMs > (owner ? 30 * 60 * 1000 : 60 * 1000);
      if (lockOwnerDead(owner) === true || expired) { await fs.rm(lock, { recursive: true, force: true }).catch(() => {}); continue; }
      if (Date.now() > deadline) throw new Error("goods_lock_timeout:" + goodsId);
      await sleep(500);
    }
  }
  try { return await fn(); } finally { await fs.rm(lock, { recursive: true, force: true }).catch(() => {}); }
}
async function runJob(job) {
  const n = profileSeq.get(job.profile) || 0; profileSeq.set(job.profile, n + 1);
  const delay = n * Number(CFG.staggerMs || 2000); if (delay) await sleep(delay);
  const runId = "logistics-conc-" + stamp + "-" + process.pid + "-" + job.idx;
  const spaceName = "pdd-logistics-" + key(job.profile) + "-" + job.idx + "-" + Date.now().toString(36);
  const registryPath = path.join(dir, "job-" + job.idx + ".space.json");
  await fs.writeFile(registryPath, JSON.stringify({ id: null, name: spaceName, profile: job.profile, jobId: job.idx, createdAt: Date.now() }, null, 1), "utf8");
  const sub = { ...CFG, ...job, shops: [{ shop: job.shop, profile: job.profile }], spaceName, spaceRegistryPath: registryPath, cleanupSpace: job.cleanupSpace !== false, runId }; delete sub.jobs; delete sub.concurrency; delete sub.idx;
  const cfg = path.join(dir, "job-" + job.idx + ".json"); await fs.writeFile(cfg, JSON.stringify(sub, null, 1), "utf8");
  return await withGoodsLock(Array.isArray(job.goodsIds) && job.goodsIds.length === 1 ? job.goodsIds[0] : "", async () => {
    const t0 = Date.now(); const child = spawn(process.execPath, [RUN, cfg], { stdio: "inherit", windowsHide: true });
    children.add(child);
    await new Promise((r) => child.on("exit", r));
    children.delete(child);
    const reportPath = path.join(REPORT_ROOT, "_runs", runId, "report.json");
    let s = null; try { s = JSON.parse(await fs.readFile(reportPath, "utf8")).stores[0]; } catch {}
    return s ? { jobId: job.idx, shop: job.shop, profile: job.profile, goodsId: job.goodsId || "", mode: job.mode || "", status: s.status, created: !!s.created, deleted: !!s.deleted, adId: s.adId || s.after?.adId || null, error: s.error || null, wallSec: Number(((Date.now() - t0) / 1000).toFixed(1)) } : { jobId: job.idx, shop: job.shop, profile: job.profile, goodsId: job.goodsId || "", mode: job.mode || "", status: "failed", created: false, deleted: false, adId: null, error: "no_report", wallSec: Number(((Date.now() - t0) / 1000).toFixed(1)) };
  });
}
const results = new Array(jobs.length); let next = 0;
async function worker() { while (true) { const i = next++; if (i >= jobs.length) return; results[i] = await runJob(jobs[i]); console.log("CONCURRENT_ITEM=" + JSON.stringify(results[i])); } }
await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, () => worker()));
const ok = results.every((r) => r.status === "done");
const final = { batchId: "concurrent-" + stamp + "-" + process.pid, concurrency: limit, ok, results, succeeded: results.filter((r) => r.status === "done"), failed: results.filter((r) => r.status !== "done") };
await fs.writeFile(path.join(dir, "concurrent-report.json"), JSON.stringify(final, null, 1), "utf8");
console.log("CONCURRENT_REPORT=" + path.join(dir, "concurrent-report.json"));
console.log("CONCURRENT_RESULT_JSON=" + JSON.stringify(final));
await fs.writeFile(path.join(dir, "run.done"), "completed\n", "utf8").catch(() => {});
process.exit(ok ? 0 : (results.some((r) => ["needs", "needs_user_input", "needs_user_action", "needs_user_decision"].includes(r.status)) ? 4 : 5));
