import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

function norm(p) { return String(p || "").replace(/\\/g, "/"); }

export async function resolveShops(shops, { cfg = {}, recordRoot = "" } = {}) {
  const input = (shops || []).map((s) => typeof s === "string" ? { shop: s } : s).filter((s) => s && s.shop);
  const need = input.filter((s) => !s.profile);
  const candidates = [
    { path: cfg.storesConfig, explicit: true },
    { path: process.env.PDD_STORES_CONFIG, explicit: true },
    { path: path.join(os.homedir(), ".config", "pdd", "stores.json"), explicit: false },
    { path: recordRoot ? path.join(recordRoot, "_stores.json") : "", explicit: false },
  ].filter((x) => x.path).map((x) => ({ path: norm(x.path), explicit: x.explicit }));
  const map = new Map();
  const sources = [];
  const errors = [];
  const candidatesOut = candidates.map((c) => ({ ...c, exists: false }));
  for (const c of candidatesOut) {
    let raw;
    try {
      raw = await fs.readFile(c.path, "utf8");
      c.exists = true;
    } catch (e) {
      if (c.explicit || (e && e.code !== "ENOENT")) errors.push({ path: c.path, message: String(e && e.message || e), explicit: c.explicit });
      continue;
    }
    let j;
    try {
      j = JSON.parse(raw.replace(/^\uFEFF/, ""));
    } catch (e) {
      errors.push({ path: c.path, message: "JSON 解析失败: " + String(e && e.message || e), explicit: c.explicit });
      continue;
    }
    const rows = Array.isArray(j) ? j : (Array.isArray(j.stores) ? j.stores : []);
    for (const r of rows) {
      if (!r || !r.shop || !r.profile || r.enabled === false) continue;
      const key = String(r.shop);
      if (!map.has(key)) map.set(key, String(r.profile));
    }
    if (rows.length) sources.push(c.path);
  }
  const unresolved = [];
  const out = input.map((s) => {
    if (s.profile) return s;
    const profile = map.get(String(s.shop));
    if (profile) return { ...s, profile };
    unresolved.push(String(s.shop));
    return s;
  });
  return {
    shops: out,
    source: sources[0] || null,
    sources,
    mapping: [...map.entries()].map(([shop, profile]) => ({ shop, profile })),
    unresolved,
    errors,
    candidates: candidatesOut,
    needed: need.length > 0,
  };
}

function safeName(s) { return String(s || "unknown").replace(/[\/:*?"<>|]/g, "_").replace(/\s+/g, "_"); }

export async function resolveShopByGoodsId(root, goodsId) {
  const id = String(goodsId);
  let entries = [];
  try {
    const j = JSON.parse(await fs.readFile(path.join(root, "索引", "商品索引.json"), "utf8"));
    entries = Array.isArray(j.entries) ? j.entries : [];
  } catch {}
  const hits = entries.filter((e) => String(e.goodsId) === id);
  if (hits.length) {
    hits.sort((a, b) => String(b.lastTime || "").localeCompare(String(a.lastTime || "")));
    return { shop: hits[0].shop, source: "index", matches: hits, conflict: hits.length > 1 };
  }
  let shops = [];
  try { shops = await fs.readdir(path.join(root, "商品")); } catch {}
  for (const shop of shops) {
    const file = path.join(root, "商品", shop, safeName(id), "商品档案.json");
    try { await fs.access(file); } catch { continue; }
    try {
      const st = JSON.parse(await fs.readFile(file, "utf8"));
      if (st && st.shop) return { shop: st.shop, source: "state", matches: [st] };
    } catch {}
  }
  return { shop: null, source: "none", matches: [] };
}

export async function groupGoodsIdsByShop(root, goodsIds) {
  const byShop = new Map();
  const unknown = [];
  for (const id of (goodsIds || []).map(String)) {
    const r = await resolveShopByGoodsId(root, id);
    if (!r.shop) { unknown.push(id); continue; }
    if (!byShop.has(r.shop)) byShop.set(r.shop, []);
    byShop.get(r.shop).push(id);
  }
  return { byShop, unknown };
}
