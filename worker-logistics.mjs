// worker-logistics.mjs — 运费模板新建（ego 内）
const fs = await import("node:fs/promises");
const os = await import("node:os");
const path = await import("node:path");
const JOB = globalThis.__JOB || {};
const T0 = Date.now();
const logs = [];
const log = (...a) => { const s = "[t=" + ((Date.now() - T0) / 1000).toFixed(1) + "s] " + a.map((x) => typeof x === "string" ? x : JSON.stringify(x)).join(" "); logs.push(s); console.log(s); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (fn, ms, fallback) => Promise.race([fn(), sleep(ms).then(() => fallback)]);
const RECORD_DIR = (JOB.recordRoot || "records").replace(/\\/g, "/").replace(/\/$/, "") + "/" + JOB.shop;
const SPACE_STATE = String(JOB.spaceStatePath || (os.homedir() + "/.pdd-logistics-spaces.json")).replace(/\\/g, "/");
let task = null, page = null;
function spaceKey(s){let h=0;for(const c of String(s||""))h=(h*31+c.codePointAt(0))>>>0;return h.toString(36);}
async function withProfileLock(fn){
  const lock=path.join(os.tmpdir(),"pdd-logistics-space-lock-"+spaceKey(JOB.profile));
  const deadline=Date.now()+90000;
  for(;;){try{await fs.mkdir(lock);break;}catch(e){if(e.code!=="EEXIST")throw e;let st=null;try{st=await fs.stat(lock);}catch{}if(st&&Date.now()-st.mtimeMs>120000){await fs.rm(lock,{recursive:true,force:true});continue;}if(Date.now()>deadline)throw new Error("space_create_lock_timeout:"+JOB.profile);await sleep(400);}}
  try{return await fn();}finally{await fs.rm(lock,{recursive:true,force:true}).catch(()=>{});}
}
async function ensurePage(){
  page=(await task.pages())[0]||null;
  if(!page)page=await task.newPage();
  if(!page)throw new Error("space_page_create_failed");
  await page.goto("about:blank",{timeout:15000});
  return page;
}

function today() { return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); }
function localStamp() { return new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace("T", " ").slice(0, 19) + " +08:00"; }
async function writeResult(obj) {
  const out = { ...obj, shop: JOB.shop, elapsedSec: Number(((Date.now() - T0) / 1000).toFixed(1)) };
  try { if (JOB.resultPath) await fs.mkdir(path.dirname(JOB.resultPath), { recursive: true }); } catch (e) {}
  if (JOB.resultPath) await fs.writeFile(JOB.resultPath, JSON.stringify(out, null, 1), "utf8").catch(() => {});
  if (JOB.logPath) await fs.writeFile(JOB.logPath, logs.join("\n"), "utf8").catch(() => {});
  return out;
}
async function newPageSafe() { const pages = await task.pages().catch(() => []); if (pages.length >= 8) throw new Error("page_budget_full:" + pages.length); return task.newPage(); }

async function loadState() { try { return JSON.parse(await fs.readFile(SPACE_STATE, "utf8")); } catch (e) { return {}; } }
async function saveState(s) { try { await fs.writeFile(SPACE_STATE, JSON.stringify(s, null, 1), "utf8"); } catch (e) {} }

async function existingOrNewPage() {
  const pages = await task.pages().catch(() => []);
  if (pages.length) return pages[pages.length - 1];
  return newPageSafe();
}

async function assertNotLogin() {
  const x = await page.evaluate(() => ({ url: location.href, body: document.body.innerText || "" }));
  if (/login|passport|signin/i.test(x.url) || (/扫码登录|账号登录|请登录/.test(x.body) && !/商家后台|物流工具|发货管理|主账号/.test(x.body))) throw new Error("login_required:" + x.url);
}
async function openShop() {
  const ps = await profiles();
  const prof = ps.find((x) => String(x.name || "") === String(JOB.profile || ""));
  if (!prof) throw new Error("shop_not_logged_in:" + JOB.profile);
  if (JOB.spaceName) {
    const spaces = await listTaskSpaces();
    const hit = spaces.find((s) => String(s.name || "") === String(JOB.spaceName) && String(s.profileName || "") === String(JOB.profile || "") && String(s.ownership) === "agent");
    if (hit) { task = await taskSpace(hit.id); await ensurePage(); }
    else await withProfileLock(async () => {
      const again = await listTaskSpaces();
      const row = again.find((s) => String(s.name || "") === String(JOB.spaceName) && String(s.profileName || "") === String(JOB.profile || "") && String(s.ownership) === "agent");
      task = row ? await taskSpace(row.id) : await taskSpace(JOB.spaceName, { profileId: prof.id });
      await ensurePage();
    });
    await page.goto("https://mms.pinduoduo.com/orders/order/carriage/list", { timeout: 60000 });
    await page.waitForTimeout(5000);
    const area = await page.evaluate(() => { const t = document.body.innerText || ""; const i = t.indexOf("主账号"); return i >= 0 ? t.slice(Math.max(0, i - 60), i + 8) : ""; });
    if (!area.includes(JOB.shop)) { await assertNotLogin(); throw new Error("shop_mismatch:" + area.slice(-40)); }
    return;
  }
  const spaces = await listTaskSpaces();
  const state = await loadState();
  const key = String(JOB.profile || "");
  const preferred = state[key] && state[key].name ? String(state[key].name) : "";
  const ours = spaces.filter((s) => /^pdd-logistics-/.test(String(s.name || "")) && String(s.profileName || "") === key);
  let entry = preferred ? ours.find((s) => String(s.name || "") === preferred) : null;
  if (!entry && ours.length) entry = ours[0];
  if (entry) {
    state[key] = { name: String(entry.name || "") };
    await saveState(state);
    task = String(entry.ownership) === "agent" ? await taskSpace(entry.id) : await takeOverTaskSpace(entry.id);
    log("space", JSON.stringify({ id: entry.id, name: entry.name, ownership: entry.ownership }));
    page = await existingOrNewPage();
  }
  if (!page) {
    const name = "pdd-logistics-" + JOB.shop;
    task = await taskSpace(name, { profileId: prof.id });
    state[key] = { name };
    await saveState(state);
    log("space_new", JSON.stringify({ id: task.id, name }));
    page = await existingOrNewPage();
  }
  await page.goto("https://mms.pinduoduo.com/orders/order/carriage/list", { timeout: 60000 });
  await page.waitForTimeout(5000);
  const shopArea = await page.evaluate(() => { const t = document.body.innerText || ""; const i = t.indexOf("主账号"); return i >= 0 ? t.slice(Math.max(0, i - 60), i + 8) : ""; });
  if (!shopArea.includes(JOB.shop)) { await assertNotLogin(); throw new Error("shop_mismatch:" + shopArea.slice(-40)); }
}

async function templateNames() {
  return page.evaluate(() => {
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const rows=[...document.querySelectorAll("tr")].filter(vis);
    const out=[];
    for (const tr of rows) {
      const t=(tr.innerText||"").replace(/\s+/g," ").trim();
      if (!t || /模板名称/.test(t)) continue;
      const first=t.split(" ")[0];
      if (first && /按件计费|按重量计费/.test(t)) out.push({ name: first, text: t });
    }
    return out;
  }).catch(() => []);
}

async function clickText(text, selector = "button,span,div,label,a") {
  const hit = await page.evaluate(({ text, selector }) => {
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const txt=(x)=>(x?(x.innerText||x.textContent||"").trim():"");
    const els=[...document.querySelectorAll(selector)].filter((x)=>vis(x)&&!x.children.length&&txt(x)===text);
    const el=els[els.length-1];
    if(!el)return null;
    el.scrollIntoView({ block: "center" });
    const r=el.getBoundingClientRect();
    return { x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2) };
  }, { text, selector });
  if (!hit) return false;
  await page.mouse.click(hit.x, hit.y);
  await page.waitForTimeout(700);
  return true;
}

async function clickDomText(text, selector) {
  return page.evaluate(({ text, selector }) => {
    const txt=(x)=>(x?(x.innerText||x.textContent||"").trim():"");
    const el=[...document.querySelectorAll(selector)].filter((x)=>x.offsetParent&&txt(x)===text).pop();
    if(!el)return false; el.click(); return true;
  }, { text, selector });
}

async function setOrigin(origin) {
  const input = await page.evaluate(() => {
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const i=[...document.querySelectorAll("input")].find((x)=>vis(x)&&x.placeholder&&x.placeholder.includes("省/市/区"));
    if(!i)return null;
    const r=i.getBoundingClientRect();
    return { x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2) };
  });
  if (!input) throw new Error("origin_input_not_found");
  await page.mouse.click(input.x, input.y);
  await page.waitForTimeout(900);
  const levels = [origin.province, origin.city, origin.district];
  for (let col = 0; col < 3; col++) {
    const level = String(levels[col] || "").trim();
    if (!level) throw new Error("origin_level_empty:" + col);
    const ok = await page.evaluate(({ col, level }) => {
      const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
      const uls=[...document.querySelectorAll("ul.CSD_menuUl_5-193-0")].filter(vis);
      const ul=uls[col];
      if(!ul)return false;
      const li=[...ul.querySelectorAll("li")].find((x)=>(x.textContent||"").trim()===level);
      if(!li)return false;
      li.click(); return true;
    }, { col, level });
    if (!ok) throw new Error("origin_option_not_found:" + level);
    await page.waitForTimeout(900);
  }
  const got = await page.evaluate(() => {
    const i=[...document.querySelectorAll("input")].find((x)=>x.offsetParent&&x.placeholder&&x.placeholder.includes("省/市/区"));
    return i ? i.value : "";
  });
  const want = levels.join(" / ");
  if (got.replace(/\s+/g, "") !== want.replace(/\s+/g, "")) throw new Error("origin_mismatch:" + got);
  return got;
}

async function addPaidRegion(pr) {
  if (!pr || !pr.region) return null;
  if (!(await clickText("设置指定区域运费"))) throw new Error("paid_button_not_found");
  await page.waitForTimeout(700);
  const picked = await page.evaluate((region) => {
    const txt=(x)=>(x?(x.innerText||x.textContent||"").trim():"");
    const all=[...document.querySelectorAll("div,li,span")].filter((x)=>x.offsetParent&&!x.children.length&&txt(x)===region);
    const el=all[all.length-1];
    if(!el)return false; el.click(); return true;
  }, String(pr.region));
  if (!picked) throw new Error("paid_region_not_found:" + pr.region);
  await page.waitForTimeout(900);
  const vals = [pr.firstCount, pr.firstFee, pr.addCount, pr.addFee].map((x) => x === undefined ? "" : String(x));
  if (vals.some((v) => v === "")) throw new Error("paid_values_missing:" + pr.region);
  const filled = await page.evaluate((vals) => {
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const texts=[...document.querySelectorAll("input")].filter((x)=>vis(x)&&x.type==="text").slice(-4);
    if(texts.length<4)return false;
    const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,"value").set;
    texts.forEach((el,i)=>{setter.call(el,vals[i]);el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}));});
    return true;
  }, vals);
  if (!filled) throw new Error("paid_inputs_not_found:" + pr.region);
  return { region: pr.region, values: vals };
}

async function applyCustomNotDeliver(regions) {
  const defaults = ["香港", "澳门", "台湾", "西藏", "新疆"];
  const extra = (regions || []).map((x) => String(x || "").trim()).filter((r) => r && !defaults.includes(r));
  const applied = [];
  for (const region of extra) {
    const before = await page.evaluate(() => {
      const t = document.body.innerText || "";
      return Number((t.match(/已选(\d+)个区域/) || [])[1] || 0);
    });
    const clicked = await page.evaluate((region) => {
      const vis = (x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const txt = (x) => (x ? (x.innerText || x.textContent || "").trim() : "");
      const el = [...document.querySelectorAll(".CBX_textWrapper_5-193-0")].filter(vis).find((x) => txt(x) === region);
      if (!el) return false;
      el.click();
      return true;
    }, region);
    if (!clicked) throw new Error("custom_region_not_found:" + region);
    await page.waitForTimeout(700);
    const after = await page.evaluate(() => {
      const t = document.body.innerText || "";
      return { count: Number((t.match(/已选(\d+)个区域/) || [])[1] || 0), tail: t.slice(-900) };
    });
    if (after.count !== before - 1) throw new Error("custom_region_not_moved:" + region + ":" + before + "->" + after.count);
    const paid = await page.evaluate((region) => {
      const t = document.body.innerText || "";
      const paidStart = t.indexOf("买家付运费区域");
      const ndStart = t.indexOf("不配送区域");
      if (paidStart < 0 || ndStart < 0) return false;
      return t.slice(paidStart, ndStart).includes(region);
    }, region);
    if (paid) throw new Error("custom_region_became_paid:" + region);
    const reasoned = await page.evaluate((region) => {
      const vis = (x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const txt = (x) => (x ? (x.innerText || x.textContent || "").trim() : "");
      const reasons = [...document.querySelectorAll("label,span,div")].filter((x) => vis(x) && !x.children.length && txt(x) === "合作快递不配送该区域");
      const el = reasons.find((x) => {
        let n = x;
        for (let i = 0; i < 7 && n; i++) {
          n = n.parentElement;
          if (!n) break;
          const tx = txt(n);
          if (tx.includes(region) && tx.includes("不配送原因")) return true;
        }
        return false;
      });
      if (!el) return false;
      el.click();
      return true;
    }, region);
    if (!reasoned) throw new Error("custom_region_reason_not_found:" + region);
    await page.waitForTimeout(500);
    applied.push(region);
  }
  log("custom_not_deliver", JSON.stringify(applied));
  return applied;
}

async function createTemplate() {
  const tpl = JOB.template || {};
  const name = String(tpl.name || "").trim();
  if (!name) throw new Error("template_name_empty");
  const names = await templateNames();
  if (names.some((x) => x.name === name)) throw new Error("template_exists:" + name);
  if (!(await clickText("新建运费模板"))) throw new Error("new_button_not_found");
  await page.waitForTimeout(4500);
  const filledName = await page.evaluate((name) => {
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const inp=[...document.querySelectorAll("input")].find((x)=>vis(x)&&x.type==="text"&&!x.value&&x.placeholder==="请输入");
    if(!inp)return false;
    const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,"value").set;
    setter.call(inp,name);inp.dispatchEvent(new Event("input",{bubbles:true}));inp.dispatchEvent(new Event("change",{bubbles:true}));inp.focus();return true;
  }, name);
  if (!filledName) throw new Error("template_name_input_not_found");
  const originVal = await setOrigin(tpl.shipFrom || {});
  const nd = tpl.notDeliver || { mode: "default" };
  let appliedNotDeliver = [];
  if (String(nd.mode || "default") === "custom") {
    if (String(nd.base || "default") !== "default") throw new Error("custom_base_unsupported:" + String(nd.base));
    appliedNotDeliver = await applyCustomNotDeliver(Array.isArray(nd.regions) ? nd.regions : []);
  }
  const paid = [];
  const prs = Array.isArray(tpl.paidRegions) ? tpl.paidRegions : [];
  for (const pr of prs) paid.push(await addPaidRegion(pr));
  if (tpl.sfFree === true) {
    const ok = await page.evaluate(() => {
      const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
      const txt=(x)=>(x?(x.innerText||x.textContent||"").trim():"");
      const el=[...document.querySelectorAll("label,span,div")].find((x)=>vis(x)&&!x.children.length&&txt(x).includes("使用顺丰包邮"));
      if(!el)return false; el.click(); return true;
    });
    if (!ok) throw new Error("sf_checkbox_not_found");
    await page.waitForTimeout(500);
  }
  if (!(await clickText("提交"))) throw new Error("submit_button_not_found");
  await page.waitForTimeout(2200);
  if (!(await clickText("确认提交"))) throw new Error("confirm_submit_not_found");
  log("submit_confirmed");
  await page.waitForTimeout(2500);
  const names2 = await withTimeout(() => templateNames(), 8000, []);
  const row = names2.find((x) => x.name === name) || null;
  log("list_readback", JSON.stringify({ found: !!row, count: names2.length }));
  return { name, origin: originVal, paid, row, templateType: tpl.type || "custom", notDeliver: tpl.notDeliver || { mode: "default" }, appliedNotDeliver };
}

async function main() {
  await openShop();
  const created = await createTemplate();
  await fs.mkdir(RECORD_DIR, { recursive: true }).catch(() => {});
  const mdPath = RECORD_DIR + "/freight-created-" + today() + ".md";
  const lines = [
    "# 运费模板新建 · " + JOB.shop + " · " + today(),
    "", "| 项 | 值 |", "|---|---|",
    "| 模板名 | " + created.name + " |",
    "| 发货地 | " + created.origin + " |",
    "| 模板类型 | " + created.templateType + " |",
    "| 买家付运费区域 | " + (created.paid.length ? JSON.stringify(created.paid) : "无") + " |",
    "| 列表行 | " + (created.row ? created.row.text : "未回读到") + " |",
    "", "> 新建后已回读列表；未编辑/复制/删除其他模板。",
  ];
  await fs.appendFile(mdPath, (await fs.access(mdPath).then(()=>"\n\n---\n\n## 运行 "+localStamp()+"\n\n").catch(()=>"")) + lines.join("\n"), "utf8");
  return { status: "done", record: mdPath, created };
}

let result;
try { result = await main(); await writeResult({ ok: true, ...result }); }
catch (e) {
  const msg = String(e.message || e);
  log("ERROR", msg);
  result = { status: "failed", error: msg };
  await writeResult({ ok: false, ...result });
} finally {
  try { if (task) await task.finish({ keep: [] }); } catch (e) {}
}
console.log("WORKER_RESULT=" + JSON.stringify({ shop: JOB.shop, status: result && result.status, error: result && result.error }));
