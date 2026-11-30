// worker-bind.mjs — 商品级退货地址绑定
const fs = await import("node:fs/promises");
const os = await import("node:os");
const path = await import("node:path");
const JOB = globalThis.__JOB || {};
const T0 = Date.now();
const logs = [];
const log = (...a) => { const s = "[t=" + ((Date.now() - T0) / 1000).toFixed(1) + "s] " + a.map((x) => typeof x === "string" ? x : JSON.stringify(x)).join(" "); logs.push(s); console.log(s); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RECORD_DIR = (JOB.recordRoot || "records").replace(/\\/g, "/").replace(/\/$/, "") + "/" + JOB.shop;
const SPACE_STATE = String(JOB.spaceStatePath || (os.homedir() + "/.pdd-logistics-spaces.json")).replace(/\\/g, "/");
let task = null, page = null;

function today() { return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); }
function localStamp() { return new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace("T", " ").slice(0, 19) + " +08:00"; }
async function writeResult(obj) {
  const out = { ...obj, shop: JOB.shop, elapsedSec: Number(((Date.now() - T0) / 1000).toFixed(1)) };
  if (JOB.resultPath) { await fs.mkdir(path.dirname(JOB.resultPath), { recursive: true }).catch(() => {}); await fs.writeFile(JOB.resultPath, JSON.stringify(out, null, 1), "utf8").catch(() => {}); }
  if (JOB.logPath) await fs.writeFile(JOB.logPath, logs.join("\n"), "utf8").catch(() => {});
  return out;
}
async function loadState() { try { return JSON.parse(await fs.readFile(SPACE_STATE, "utf8")); } catch (e) { return {}; } }
async function saveState(s) { try { await fs.writeFile(SPACE_STATE, JSON.stringify(s, null, 1), "utf8"); } catch (e) {} }

async function openShop() {
  const ps = await profiles();
  const prof = ps.find((x) => String(x.name || "") === String(JOB.profile || ""));
  if (!prof) throw new Error("shop_not_logged_in:" + JOB.profile);
  const spaces = await listTaskSpaces();
  const state = await loadState();
  const key = String(JOB.profile || "");
  const preferred = state[key] && state[key].name ? String(state[key].name) : "";
  const ours = spaces.filter((s) => /^pdd-logistics-/.test(String(s.name || "")) && String(s.profileName || "") === key);
  let entry = preferred ? ours.find((s) => String(s.name || "") === preferred) : null;
  if (!entry && ours.length) entry = ours[0];
  if (!entry) {
    const name = "pdd-logistics-" + JOB.shop;
    task = await taskSpace(name, { profileId: prof.id });
    state[key] = { name }; await saveState(state); log("space_new", JSON.stringify({ id: task.id, name }));
    const pages = await task.pages().catch(() => []);
    page = pages[pages.length - 1] || await task.newPage();
  } else {
    task = String(entry.ownership) === "agent" ? await taskSpace(entry.id) : await takeOverTaskSpace(entry.id);
    state[key] = { name: String(entry.name || "") }; await saveState(state);
    log("space", JSON.stringify({ id: entry.id, name: entry.name, ownership: entry.ownership }));
    const pages = await task.pages().catch(() => []);
    page = pages.find(async (p) => /aftersales/.test(String(await p.url()))) || pages[pages.length - 1];
    if (!page) page = await task.newPage();
  }
  await page.goto("https://mms.pinduoduo.com/aftersales/setup?tab=3", { timeout: 60000 });
  await page.waitForTimeout(5000);
  // 点菜单进入商品退货地址
  const hit = await page.evaluate(() => {
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const txt=(x)=>(x?(x.innerText||x.textContent||"").trim():"");
    const el=[...document.querySelectorAll("a,span,div")].filter((x)=>vis(x)&&!x.children.length&&txt(x)==="设置商品退货地址").pop();
    if(!el)return null; const r=el.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};
  });
  if (hit) { await page.mouse.click(hit.x, hit.y); await page.waitForTimeout(4000); }
  const text = await page.evaluate(() => document.body.innerText || "");
  if (!text.includes("设置系统自动同意退货的退货地址")) throw new Error("product_return_page_not_open");
  return text;
}

async function findAddressCard(addr) {
  return page.evaluate(({name,phone})=>{
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const txt=(x)=>(x?(x.innerText||x.textContent||"").replace(/\s+/g," ").trim():"");
    const labels=[...document.querySelectorAll("*")].filter((x)=>vis(x)&&!x.children.length&&txt(x).includes(name)&&txt(x).includes(phone));
    const lab=labels[labels.length-1];
    if(!lab)return null;
    const lr=lab.getBoundingClientRect(); const ly=lr.top+lr.height/2;
    const btns=[...document.querySelectorAll("button")].filter((b)=>vis(b)&&txt(b)==="添加商品");
    let best=null,bd=1e9;
    for(const b of btns){ const r=b.getBoundingClientRect(); const d=Math.abs(r.top+r.height/2-ly); if(d<bd){bd=d;best=b;} }
    if(!best)return null;
    let n=best, card=null;
    for(let i=0;i<7&&n;i++){ n=n.parentElement; if(!n)break; const tx=txt(n); if((tx.includes("已绑定")||tx.includes("暂未绑定商品"))&&tx.includes(name)&&tx.includes(phone)){ card=n; break; } }
    const count=(txt(card||best).match(/已绑定\s*(\d+)\s*件商品/)||[])[1] || "0";
    const r=best.getBoundingClientRect(); const cr=(card||best).getBoundingClientRect();
    const details=[...document.querySelectorAll("button")].filter((b)=>vis(b)&&txt(b)==="查看详情");
    let dbest=null,dbd=1e9;
    for(const b of details){ const q=b.getBoundingClientRect(); const d=Math.abs(q.top+q.height/2-ly); if(d<dbd){dbd=d;dbest=b;} }
    const dr=dbest?dbest.getBoundingClientRect():null;
    return {text:txt(card||best),count:Number(count),x:Math.round(cr.left),y:Math.round(cr.top),w:Math.round(cr.width),h:Math.round(cr.height),button:{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)},detailButton:dr?{x:Math.round(dr.x+dr.width/2),y:Math.round(dr.y+dr.height/2)}:null,distance:Math.round(bd)};
  }, {name:addr.name,phone:addr.phone});
}
async function ensureSpecifiedAddress(addr) {
  const card = await findAddressCard(addr);
  if (card) return { existed: true, card };
  // 添加指定地址
  const hit = await page.evaluate(() => {
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const txt=(x)=>(x?(x.innerText||x.textContent||"").trim():"");
    const el=[...document.querySelectorAll("button,span,div")].filter((x)=>vis(x)&&!x.children.length&&(txt(x)==="+ 添加指定地址"||txt(x)==="添加指定地址")).pop();
    if(!el)return null; const r=el.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};
  });
  if (!hit) throw new Error("add_specified_address_button_not_found");
  await page.mouse.click(hit.x, hit.y); await page.waitForTimeout(1500);
  // 选地址 radio（按行文本）
  const picked = await page.evaluate(({name,phone})=>{
    const txt=(x)=>(x?(x.innerText||x.textContent||"").replace(/\s+/g," ").trim():"");
    const rows=[...document.querySelectorAll("div")].filter((d)=>d.offsetParent&&txt(d).includes(name)&&txt(d).includes(phone));
    const row=rows[rows.length-1]; if(!row)return false;
    const radio=row.querySelector("input[type=radio]"); if(!radio)return false;
    radio.click(); return true;
  }, {name:addr.name,phone:addr.phone});
  if (!picked) throw new Error("address_radio_not_found");
  const cont = await page.evaluate(() => {
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const txt=(x)=>(x?(x.innerText||x.textContent||"").trim():"");
    const b=[...document.querySelectorAll("button")].filter((x)=>vis(x)&&txt(x)==="继续添加商品").pop();
    if(!b)return null; const r=b.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};
  });
  if (!cont) throw new Error("continue_add_product_button_not_found");
  await page.mouse.click(cont.x, cont.y); await page.waitForTimeout(2500);
  return { existed: false, card: null };
}

async function openProductPicker() {
  const card = await findAddressCard(JOB.address);
  if (!card) throw new Error("address_card_not_found_after_add");
  await page.mouse.click(card.button.x, card.button.y); await page.waitForTimeout(2500);
}

async function bindProducts(idsArg) {
  const ids = (idsArg || JOB.goodsIds || []).map(String).filter(Boolean);
  if (!ids.length) throw new Error("goods_ids_missing");
  await openProductPicker();
  const fill = await page.evaluate((ids) => {
    const i=[...document.querySelectorAll("input")].find((x)=>x.offsetParent&&x.placeholder&&x.placeholder.includes("请输入商品ID"));
    if(!i)return false; const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,"value").set;
    setter.call(i,ids.join(",")); i.dispatchEvent(new Event("input",{bubbles:true})); i.dispatchEvent(new Event("change",{bubbles:true})); return true;
  }, ids);
  if (!fill) throw new Error("product_search_input_not_found");
  const q = await page.evaluate(() => {
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const txt=(x)=>(x?(x.innerText||x.textContent||"").trim():"");
    const inp=[...document.querySelectorAll("input")].find((x)=>x.offsetParent&&x.placeholder&&x.placeholder.includes("请输入商品ID"));
    if(!inp)return null; const ir=inp.getBoundingClientRect(); const iy=ir.top+ir.height/2;
    const els=[...document.querySelectorAll("button,span,div")].filter((x)=>vis(x)&&!x.children.length&&txt(x)==="查询");
    let best=null,bd=1e9;
    for(const e of els){ const r=e.getBoundingClientRect(); const d=Math.abs((r.top+r.height/2)-iy); if(d<bd){bd=d;best=e;} }
    if(!best)return null; const r=best.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),distance:Math.round(bd)};
  });
  if (!q) throw new Error("query_button_not_found");
  await page.mouse.click(q.x, q.y); await page.waitForTimeout(2500);
  const selected = await page.evaluate((ids) => {
    let n=0;
    for(const id of ids){
      const row=[...document.querySelectorAll("tr")].find((tr)=>(tr.innerText||"").includes(id));
      if(!row) continue;
      const r=row.getBoundingClientRect();
      if(r.width<=0) continue;
      window.__pddBindPoint = {x:Math.round(r.left+22), y:Math.round(r.top+r.height/2)};
      n++;
    }
    return n;
  }, ids);
  if (!selected) {
    const cancel = await page.evaluate(() => {
      const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
      const t=(x)=>(x?(x.innerText||x.textContent||"").trim():"");
      const b=[...document.querySelectorAll("button")].filter((x)=>vis(x)&&t(x)==="取消").pop();
      if(!b)return false; b.click(); return true;
    });
    if(cancel) await page.waitForTimeout(1200);
    return { noRows: true, ids, selected: "已选商品 (0)" };
  }
  // 逐行鼠标点勾选
  for (const id of ids) {
    const pt = await page.evaluate((id) => {
      const row=[...document.querySelectorAll("tr")].find((tr)=>(tr.innerText||"").includes(id));
      if(!row)return null; const r=row.getBoundingClientRect(); return {x:Math.round(r.left+22),y:Math.round(r.top+r.height/2)};
    }, id);
    if (!pt) throw new Error("product_row_disappeared:" + id);
    await page.mouse.click(pt.x, pt.y);
    await page.waitForTimeout(400);
  }
  const selCount = await page.evaluate(() => (document.body.innerText || "").match(/已选商品\s*\(\d+\)/)?.[0] || "");
  log("selected", selCount);
  const conf = await page.evaluate(() => {
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const txt=(x)=>(x?(x.innerText||x.textContent||"").trim():"");
    const b=[...document.querySelectorAll("button")].filter((x)=>vis(x)&&txt(x)==="确认添加").pop();
    if(!b)return null; const r=b.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};
  });
  if (!conf) throw new Error("confirm_add_button_not_found");
  await page.mouse.click(conf.x, conf.y); await page.waitForTimeout(3500);
  const card = await findAddressCard(JOB.address);
  return { ids, selected: selCount, card };
}

async function checkDetailForIds(ids) {
  const card = await findAddressCard(JOB.address);
  if (!card || !card.detailButton) return { found: [], foundAll: false, text: "" };
  await page.mouse.click(card.detailButton.x, card.detailButton.y);
  await page.waitForTimeout(2000);
  const found = [];
  for (const id of ids) {
    const ok = await page.evaluate((id) => {
      const vis = (x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const t = (x) => (x ? String(x.innerText || x.textContent || "").replace(/\s+/g, " ").trim() : "");
      const inp = [...document.querySelectorAll("input")].find((x) => vis(x) && /商品名称或ID|商品ID/.test(String(x.placeholder || "")));
      if (!inp) return false;
      const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      set.call(inp, String(id));
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      inp.dispatchEvent(new Event("change", { bubbles: true }));
      const ir = inp.getBoundingClientRect(); const iy = ir.top + ir.height / 2;
      const btns = [...document.querySelectorAll("button,span,div")].filter((x) => vis(x) && !x.children.length && t(x) === "查询");
      let best = null, bd = 1e9;
      for (const b of btns) { const r = b.getBoundingClientRect(); const d = Math.abs(r.top + r.height / 2 - iy); if (d < bd) { bd = d; best = b; } }
      if (best) { const r = best.getBoundingClientRect(); window.__pddQueryPoint = { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; }
      return !!best;
    }, id);
    if (!ok) continue;
    const pt = await page.evaluate(() => window.__pddQueryPoint || null);
    if (pt) await page.mouse.click(pt.x, pt.y);
    await page.waitForTimeout(2200);
    const hit = await page.evaluate((id) => {
      const t = (x) => (x ? String(x.innerText || x.textContent || "").replace(/\s+/g, " ").trim() : "");
      return [...document.querySelectorAll("tr")].some((tr) => tr.offsetParent && t(tr).includes(String(id)) && /移动到其他退货地址|撤销绑定|修改/.test(t(tr)));
    }, id);
    if (hit) found.push(String(id));
  }
  const text = await page.evaluate(() => document.body.innerText || "");
  return { found, foundAll: found.length === ids.length, text: text.slice(-800) };
}
async function main() {
  await openShop();
  await ensureSpecifiedAddress(JOB.address);
  const beforeCard = await findAddressCard(JOB.address);
  const before = beforeCard?.text || "";
  const ids = (JOB.goodsIds || []).map(String).filter(Boolean);
  const pre = await checkDetailForIds(ids).catch((e) => ({ found: [], foundAll: false, error: String(e.message || e) }));
  if (pre.foundAll) return { status: "done", alreadyBound: true, address: JOB.address, goodsIds: JOB.goodsIds, before, after: before, detail: pre };
  const missing = ids.filter((id) => !pre.found.includes(id));
  await openShop();
  const bind = await bindProducts(missing);
  if (bind.noRows) {
    throw new Error("product_rows_not_found_and_detail_missing:" + missing.join(","));
  }
  const after = (await findAddressCard(JOB.address))?.text || "";
  return { status: "done", alreadyBound: false, address: JOB.address, goodsIds: JOB.goodsIds, alreadyFound: pre.found, newlyBound: missing, before, after, selected: bind.selected, card: bind.card };
}

let result;
try { result=await main(); await writeResult({ok:true,...result}); }
catch(e){ const msg=String(e.message||e); log("ERROR",msg); result={status:"failed",error:msg}; await writeResult({ok:false,...result}); }
finally { try{ if(task) await task.finish({keep:[]}); }catch(e){} }
console.log("WORKER_RESULT="+JSON.stringify({shop:JOB.shop,status:result&&result.status,error:result&&result.error}));
