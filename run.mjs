// run.mjs — pdd-logistics 调度（当前实现 freight-create）
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { resolveShops, groupGoodsIdsByShop } from "./stores.mjs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { resolveLedgerRoot, recordShopOperation } from "./shop-ledger.mjs";

if (process.argv.includes("--check")) {
  const checkArg = process.argv.slice(2).find((x) => x !== "--check" && !x.startsWith("--")) || "";
  const { runCheck } = await import("./check.mjs");
  process.exit(await runCheck(checkArg));
}
const CFG_PATH = process.argv[2];
if (!CFG_PATH) { console.error("用法: node run.mjs logistics-config.json"); process.exit(2); }
async function readConfig(file) {
  let text;
  try { text = await fs.readFile(file, "utf8"); }
  catch (e) { console.error((e && e.code === "ENOENT" ? "配置文件不存在: " : "配置读取失败: ") + file + (e && e.code !== "ENOENT" ? " | " + e.message : "")); process.exit(2); }
  text = text.replace(/^﻿/, "");
  try { return JSON.parse(text); }
  catch (e) { console.error("配置 JSON 解析失败: " + file + " | " + e.message); process.exit(2); }
}
const CFG = await readConfig(CFG_PATH);
const SELF_DIR = path.dirname(fileURLToPath(import.meta.url));
const mode = String(CFG.mode || "");
const isAddress = ["address-list", "address-create", "address-edit", "address-delete"].includes(mode);
const isBind = mode === "bind-products";
const WORKER = String(CFG.worker || path.join(SELF_DIR, isBind ? "worker-bind.mjs" : isAddress ? "worker-address.mjs" : "worker-logistics.mjs")).replace(/\\/g, "/");
const RECORD_ROOT = String(CFG.recordRoot || "").replace(/\\/g, "/").replace(/\/$/, "");
const LEDGER_ROOT = resolveLedgerRoot(CFG);
const EGO = String(CFG.ego || path.join(os.homedir(), ".local", "share", "ego", "active_version_dir", "ego-browser.exe")).replace(/\\/g, "/");
const RUN_ID = String(CFG.runId || ("logistics-" + new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)));
const RUN_DIR = path.join(RECORD_ROOT || ".", "_runs", RUN_ID);
const RESULT_DIR = path.join(RUN_DIR, "results");
const LOG_DIR = path.join(RUN_DIR, "logs");
const RUNTIME = path.join(os.tmpdir(), "pdd-logistics-runtime", RUN_ID);
let shops = (CFG.shops || []).map((s) => typeof s === "string" ? { shop: s } : s).filter((s) => s && s.shop);
const issues = [];
const addIssue = (code, q) => issues.push({ code, question: q });
if (!shops.length && mode === "bind-products" && Array.isArray(CFG.goodsIds) && CFG.goodsIds.length) {
  const g = await groupGoodsIdsByShop(LEDGER_ROOT, CFG.goodsIds);
  if (g.unknown.length) addIssue("unknown_shop", "未建档/索引缺失：" + g.unknown.join(", ") + "；先跑 node index.mjs add --shop <店铺> --goods-id " + g.unknown.join(","));
  else shops = [...g.byShop].map(([shop, goodsIds]) => ({ shop, goodsIds }));
}
const storeRes = await resolveShops(shops, { cfg: CFG, recordRoot: RECORD_ROOT });
shops = storeRes.shops;
for (const e of storeRes.errors) {
  const q = "storesConfig 读取失败：" + e.path + " | " + e.message;
  if (e.explicit) addIssue("stores_config_invalid", q); else console.error("WARN " + q);
}
if (storeRes.unresolved.length) addIssue("stores_not_found", "未解析 profile：" + storeRes.unresolved.join(", ") + "；可用映射：" + (storeRes.mapping.map((x) => x.shop + " → " + x.profile).join("; ") || "无") + "；请配置 storesConfig 或 <recordRoot>/_stores.json");

if (!["freight-create", "address-list", "address-create", "address-edit", "address-delete", "bind-products"].includes(mode)) addIssue("mode_invalid", "支持 freight-create / address-list / address-create / address-edit / address-delete / bind-products");
if (!shops.length) addIssue("shops_missing", "config 需要 shops");
if (!CFG.recordRoot) addIssue("record_root_missing", "config 需要 recordRoot");
const readOnlyMode = mode === "address-list";
if (!LEDGER_ROOT && !readOnlyMode) addIssue("ledger_root_required", "首次使用请指定运营日志目录 ledgerRoot，不要默认 C 盘");
if (!LEDGER_ROOT && readOnlyMode) console.error("WARN ledgerRoot 未配置（只读模式跳过记账）");
if (mode === "freight-create") {
  const tpl = CFG.template || {};
  if (!String(tpl.name || "").trim()) addIssue("template_name_missing", "模板名不能为空");
  if (!tpl.shipFrom || !tpl.shipFrom.province || !tpl.shipFrom.city || !tpl.shipFrom.district) addIssue("ship_from_missing", "发货地省/市/区都要填");
  const nd = (tpl.notDeliver && tpl.notDeliver.mode) || "ask";
  if (nd === "ask") addIssue("not_deliver_ask", "请先确认不配送区域：default / none / custom");
  if (nd === "none") addIssue("not_deliver_not_implemented", "notDeliver.mode=none 待实现");
  if (nd === "custom") {
    if (String(tpl.notDeliver.base || "default") !== "default") addIssue("not_deliver_base_unsupported", "custom 仅支持 base=default");
    if (!Array.isArray(tpl.notDeliver.regions) || !tpl.notDeliver.regions.length) addIssue("not_deliver_regions_missing", "custom 需要 regions 列表");
  }
  if (CFG.confirmWrite !== true) addIssue("write_not_confirmed", "新建模板需要 confirmWrite:true");
}
let ADDRESS_FLOW = null;
if (mode === "address-create" || mode === "address-edit") {
  const isContinue = !!(CFG.flowId && CFG.phoneCode);
  if (isContinue) {
    const flowPath = path.join(RECORD_ROOT || ".", "_flows", String(CFG.flowId) + ".json");
    try { ADDRESS_FLOW = JSON.parse(await fs.readFile(flowPath, "utf8")); } catch (e) { addIssue("flow_not_found", "找不到 address flow：" + flowPath); }
    if (CFG.confirmWrite !== true) addIssue("write_not_confirmed", "提交地址需要 confirmWrite:true");
    if (mode === "address-edit" && ADDRESS_FLOW && ADDRESS_FLOW.mode !== "edit") addIssue("flow_mode_mismatch", "这个 flow 不是 address-edit");
  } else if (mode === "address-create") {
    const a = CFG.address || {};
    if (!a.name || !a.phone || !a.region || !a.region.province || !a.region.city || !a.region.district || !a.detail) addIssue("address_missing", "address 需要 name/phone/region(省市区)/detail");
    if (CFG.confirmWrite !== true) addIssue("write_not_confirmed", "新增地址需要 confirmWrite:true");
  } else {
    const a = CFG.address || {};
    const ch = CFG.changes || {};
    if (!a.name || !a.phone || !a.region || !a.region.province || !a.region.city || !a.region.district || !a.detail) addIssue("edit_address_missing", "address-edit 需要旧地址完整 name/phone/region(省市区)/detail");
    if (!["name", "phone", "region", "detail"].some((k) => ch[k] != null && ch[k] !== "")) addIssue("edit_changes_missing", "changes 至少需要 name/phone/region/detail 之一");
    const merged = { ...a, ...ch, region: ch.region || a.region };
    if (!merged.name || !merged.phone || !merged.region || !merged.region.province || !merged.region.city || !merged.region.district || !merged.detail) addIssue("edit_address_incomplete", "编辑后的 name/phone/region(省市区)/detail 必须完整");
    if (CFG.confirmWrite !== true) addIssue("write_not_confirmed", "编辑地址需要 confirmWrite:true");
  }
}
if (mode === "address-list" && CFG.confirmWrite === false) addIssue("write_not_confirmed", "address-list 不需要 confirmWrite");
if (mode === "address-delete") {
  const a = CFG.address || {};
  if (!a.name || !a.phone || !a.region || !a.region.province || !a.region.city || !a.region.district || !a.detail) addIssue("delete_address_missing", "address-delete 需要完整 name/phone/region/detail");
  if (CFG.confirmDelete !== true) addIssue("delete_not_confirmed", "删除地址需要 confirmDelete:true");
}
if (mode === "bind-products") {
  const a = CFG.address || {};
  if (!a.name || !a.phone) addIssue("bind_address_missing", "bind-products 需要 address.name/address.phone");
  if (!Array.isArray(CFG.goodsIds) || !CFG.goodsIds.length) addIssue("goods_ids_missing", "bind-products 需要 goodsIds");
  if (CFG.confirmWrite !== true) addIssue("write_not_confirmed", "绑定商品需要 confirmWrite:true");
}
if (!existsSync(EGO)) addIssue("ego_not_found", "ego-browser 不可用");
if (issues.length) { console.log("PREFLIGHT=needs_user_input"); console.log(JSON.stringify({ status: "needs_user_input", issues }, null, 1)); process.exit(3); }

await fs.mkdir(RESULT_DIR, { recursive: true });
await fs.mkdir(LOG_DIR, { recursive: true });
await fs.mkdir(RUNTIME, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runOne(store, i) {
  const addressAction = mode === "address-list" ? "list" : mode === "address-delete" ? "delete" : mode === "address-create" ? (CFG.flowId && CFG.phoneCode ? "continue-create" : "prepare-create") : mode === "address-edit" ? (CFG.flowId && CFG.phoneCode ? "continue-edit" : "prepare-edit") : null;
  const job = {
    shop: store.shop, profile: store.profile || null,
    mode,
    action: addressAction,
    template: CFG.template,
    address: CFG.address,
    changes: CFG.changes,
    goodsIds: store.goodsIds || CFG.goodsIds,
    flowId: CFG.flowId,
    phoneCode: CFG.phoneCode,    keepOnFailure: CFG.keepOnFailure === true,
    spaceName: CFG.spaceName || (ADDRESS_FLOW && ADDRESS_FLOW.spaceName),
    cleanupSpace: CFG.cleanupSpace === true,
    recordRoot: CFG.recordRoot,
    resultPath: path.join(RESULT_DIR, store.shop + ".json"),
    logPath: path.join(LOG_DIR, store.shop + ".log"),
  };
  const wrapper = path.join(RUNTIME, "job-" + i + ".mjs");
  await fs.writeFile(wrapper, "globalThis.__JOB = " + JSON.stringify(job) + ";\nawait import('file:///" + WORKER + "');\n", "utf8");
  const started = Date.now();
  const wrapperUrl = "file:///" + wrapper.replace(/\\/g, "/");
  const child = spawn(EGO, ["nodejs", "-e", "await import('" + wrapperUrl + "')"], { stdio: "inherit", windowsHide: true });
  let result = null;
  child.on("error", (e) => { try { console.error("SPAWN_ERROR=" + e.message); } catch (_) {} });
  const deadline = started + Number(CFG.jobTimeoutSec || 600) * 1000;
  while (!result && Date.now() < deadline) {
    try { result = JSON.parse(await fs.readFile(job.resultPath, "utf8")); } catch (e) { await sleep(500); }
  }
  if (!result) result = { ok: false, status: "failed", error: "no_result_file" };
  try { if (!child.killed) child.kill(); } catch (e) {}
  try { await fs.rm(wrapper, { force: true }); } catch (e) {}
  return { shop: store.shop, result, wallSec: Number(((Date.now() - started) / 1000).toFixed(1)) };
}

const done = [];
for (let i = 0; i < shops.length; i++) {
  const r = await runOne(shops[i], i);
  done.push(r);
  try {
    if (LEDGER_ROOT) await recordShopOperation({ root: LEDGER_ROOT, shop: r.shop, module: mode.startsWith("address") ? "address" : mode === "freight-create" ? "freight" : "bind", action: mode, period: "", status: r.result.status || "unknown", outputs: r.result.records || [], runId: RUN_ID, evidence: path.join(RESULT_DIR, r.shop + ".json") });
  } catch (e) { console.error("SHOP_LEDGER_FAILED " + (e && e.message || e)); }
  console.log("DONE " + r.shop + " status=" + (r.result.status || "?") + " wall=" + r.wallSec + "s" + (r.result.error ? " err=" + r.result.error : ""));
}
const report = { runId: RUN_ID, mode, recordRoot: RECORD_ROOT, template: CFG.template, stores: done.map((d) => ({ shop: d.shop, wallSec: d.wallSec, ...d.result })) };
await fs.writeFile(path.join(RUN_DIR, "report.json"), JSON.stringify(report, null, 1), "utf8");
console.log("REPORT=" + path.join(RUN_DIR, "report.json"));
if (report.stores.some((s) => s.status === "failed")) process.exit(5);
if (report.stores.some((s) => s.status === "needs" || s.needs)) process.exit(4);
