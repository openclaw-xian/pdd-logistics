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
