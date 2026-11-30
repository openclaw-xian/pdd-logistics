import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolveShops, groupGoodsIdsByShop } from "./stores.mjs";
import { resolveLedgerRoot } from "./shop-ledger.mjs";

const SELF = path.dirname(fileURLToPath(import.meta.url));
const EGO_DEFAULT = path.join(os.homedir(), ".local", "share", "ego", "active_version_dir", "ego-browser.exe");

export async function runCheck(cfgPath = "") {
  const issues = [];
  const warnings = [];
  let cfg = {};
  if (cfgPath) {
    try {
      const text = await fsp.readFile(cfgPath, "utf8");
      cfg = JSON.parse(text.replace(/^\uFEFF/, ""));
    } catch (e) {
      issues.push({ code: "config_invalid", question: "配置读取失败：" + cfgPath + " | " + String(e && e.message || e) });
    }
  }
  const recordRoot = String(cfg.recordRoot || cfg.root || "").replace(/\\/g, "/").replace(/\/$/, "");
  const ego = String(cfg.ego || process.env.PDD_EGO_BROWSER || EGO_DEFAULT).replace(/\\/g, "/");
  const ledgerRoot = resolveLedgerRoot(cfg);
  if (!ledgerRoot) warnings.push({ code: "ledger_root_optional", question: "未配置 ledgerRoot；只读模式可跑，写模式会 exit 3" });

  let shopsInput = cfg.shops || [];
  if (!shopsInput.length && Array.isArray(cfg.goodsIds) && cfg.goodsIds.length) {
    if (!ledgerRoot) issues.push({ code: "ledger_root_required", question: "未配置 ledgerRoot，无法按 goodsId 反查店铺" });
    else {
      const g = await groupGoodsIdsByShop(ledgerRoot, cfg.goodsIds);
      if (g.unknown.length) issues.push({ code: "unknown_shop", question: "未建档/索引缺失：" + g.unknown.join(", ") + "；先跑 node index.mjs add --shop <店铺> --goods-id " + g.unknown.join(",") });
      shopsInput = [...g.byShop].map(([shop, goodsIds]) => ({ shop, goodsIds }));
    }
  }
  const stores = await resolveShops(shopsInput, { cfg, recordRoot });
  for (const e of stores.errors) {
    const question = "storesConfig 读取失败：" + e.path + " | " + e.message;
    if (e.explicit) issues.push({ code: "stores_config_invalid", question });
    else warnings.push({ code: "stores_config_warning", question });
  }
  if (stores.unresolved.length) {
    const available = stores.mapping.map((x) => x.shop + " → " + x.profile).join("; ") || "无";
    issues.push({ code: "stores_not_found", question: "未解析 profile：" + stores.unresolved.join(", ") + "；可用映射：" + available + "；请配置 storesConfig 或 <recordRoot>/_stores.json" });
  }

  if (!(cfg.shops || []).length && !stores.source) warnings.push({ code: "stores_not_configured", question: "未提供 shops，也没有找到 stores 映射；本次只做环境自检" });

  let profiles = [];
  if (!fs.existsSync(ego)) {
    issues.push({ code: "ego_not_found", question: "ego-browser 不存在：" + ego });
  } else {
    const r = spawnSync(process.execPath, [path.join(SELF, "space.mjs"), "list"], { encoding: "utf8", windowsHide: true, timeout: 10000 });
    try {
      const rows = JSON.parse(String(r.stdout || "").trim());
      profiles = [...new Set(rows.map((x) => String(x.profileName || "")).filter(Boolean))];
    } catch {
      issues.push({ code: "profiles_unreadable", question: "无法读取 ego profile 列表；检查 ego 是否运行" });
    }
    if (!profiles.length && !issues.some((x) => x.code === "profiles_unreadable")) {
      issues.push({ code: "profiles_empty", question: "ego 没有可用 profile；请先登录店铺" });
    }
  }

  const ok = issues.length === 0;
  console.log(JSON.stringify({
    ok,
    node: process.version,
    ego,
    ledgerRoot: ledgerRoot || null,
    stores: {
      source: stores.source,
      shops: stores.shops,
      mapping: stores.mapping,
      unresolved: stores.unresolved,
      candidates: stores.candidates,
    },
    profiles,
    degraded: !shopsInput.length && !stores.source,
    issues,
    warnings,
  }, null, 1));
  return ok ? 0 : 3;
}
