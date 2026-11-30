import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

function norm(p) { return String(p || "").replace(/\\/g, "/"); }

export async function resolveShops(shops, { cfg = {}, recordRoot = "" } = {}) {
  const input = (shops || []).map((s) => typeof s === "string" ? { shop: s } : s).filter((s) => s && s.shop);
  const need = input.filter((s) => !s.profile);
  const candidates = [
    cfg.storesConfig,
    process.env.PDD_STORES_CONFIG,
    path.join(os.homedir(), ".config", "pdd", "stores.json"),
    recordRoot ? path.join(recordRoot, "_stores.json") : "",
  ].filter(Boolean).map(norm);
  const map = new Map();
  const sources = [];
  for (const p of candidates) {
    try {
      const raw = await fs.readFile(p, "utf8");
      const j = JSON.parse(raw.replace(/^\uFEFF/, ""));
      const rows = Array.isArray(j) ? j : (Array.isArray(j.stores) ? j.stores : []);
      for (const r of rows) {
        if (!r || !r.shop || !r.profile || r.enabled === false) continue;
        const key = String(r.shop);
        if (!map.has(key)) map.set(key, String(r.profile));
      }
      if (rows.length) sources.push(p);
    } catch {}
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
    needed: need.length > 0,
  };
}
