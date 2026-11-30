import fs from "node:fs/promises";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
const CFG_PATH = process.argv[2];
if (!CFG_PATH) { console.error("用法: node run-concurrent.mjs <config.json>"); process.exit(2); }
const CFG = JSON.parse(await fs.readFile(CFG_PATH, "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SELF = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.join(SELF, "run.mjs");
const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
const key = (s) => { let h = 0; for (const c of String(s || "")) h = (h * 31 + c.codePointAt(0)) >>> 0; return h.toString(36); };
const ROOT = String(CFG.root || process.env.PDD_LOGISTICS_ROOT || path.join(process.cwd(), "logistics-output"));
const REPORT_ROOT = String(CFG.recordRoot || ROOT);
const jobs = (CFG.jobs || []).map((j, i) => ({ ...j, idx: i })).filter((j) => j.shop && j.profile);
const limit = Math.max(1, Number(CFG.concurrency || jobs.length || 1));
if (!jobs.length) { console.error("jobs_missing"); process.exit(3); }
const dir = path.join(ROOT, "_runs", "concurrent-" + stamp + "-" + process.pid); await fs.mkdir(dir, { recursive: true });
const profileSeq = new Map();
async function withGoodsLock(goodsId, fn) {
  if (!goodsId) return fn();
  const lock = path.join(os.tmpdir(), "pdd-logistics-goods-lock-" + String(goodsId).replace(/[^\w.-]/g, "_"));
  const deadline = Date.now() + 180000;
  for (;;) { try { await fs.mkdir(lock); break; } catch (e) { if (e.code !== "EEXIST") throw e; if (Date.now() > deadline) throw new Error("goods_lock_timeout:" + goodsId); await sleep(500); } }
  try { return await fn(); } finally { await fs.rm(lock, { recursive: true, force: true }).catch(() => {}); }
}
async function runJob(job) {
  const n = profileSeq.get(job.profile) || 0; profileSeq.set(job.profile, n + 1);
  const delay = n * Number(CFG.staggerMs || 2000); if (delay) await sleep(delay);
  const runId = "logistics-conc-" + stamp + "-" + process.pid + "-" + job.idx;
  const spaceName = "pdd-logistics-" + key(job.profile) + "-" + job.idx + "-" + Date.now().toString(36);
  const sub = { ...CFG, ...job, shops: [{ shop: job.shop, profile: job.profile }], spaceName, cleanupSpace: job.cleanupSpace !== false, runId }; delete sub.jobs; delete sub.concurrency; delete sub.idx;
  const cfg = path.join(dir, "job-" + job.idx + ".json"); await fs.writeFile(cfg, JSON.stringify(sub, null, 1), "utf8");
  return await withGoodsLock(Array.isArray(job.goodsIds) && job.goodsIds.length === 1 ? job.goodsIds[0] : "", async () => {
    const t0 = Date.now(); const child = spawn(process.execPath, [RUN, cfg], { stdio: "inherit", windowsHide: true });
    await new Promise((r) => child.on("exit", r));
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
process.exit(ok ? 0 : (results.some((r) => ["needs", "needs_user_input", "needs_user_action", "needs_user_decision"].includes(r.status)) ? 4 : 5));
