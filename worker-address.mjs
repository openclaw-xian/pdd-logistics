// worker-address.mjs — 退货地址：list / create prepare+continue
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
const FLOW_DIR = (JOB.recordRoot || "records").replace(/\\/g, "/").replace(/\/$/, "") + "/_flows";
let task = null, page = null;
function spaceKey(s){let h=0;for(const c of String(s||""))h=(h*31+c.codePointAt(0))>>>0;return h.toString(36);}
async function withProfileLock(fn){
  const lock=path.join(os.tmpdir(),"pdd-logistics-address-space-lock-"+spaceKey(JOB.profile));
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
  if (JOB.resultPath) { await fs.mkdir(path.dirname(JOB.resultPath), { recursive: true }).catch(() => {}); await fs.writeFile(JOB.resultPath, JSON.stringify(out, null, 1), "utf8").catch(() => {}); }
  if (JOB.logPath) await fs.writeFile(JOB.logPath, logs.join("\n"), "utf8").catch(() => {});
  return out;
}
async function loadState() { try { return JSON.parse(await fs.readFile(SPACE_STATE, "utf8")); } catch (e) { return {}; } }
async function saveState(s) { try { await fs.writeFile(SPACE_STATE, JSON.stringify(s, null, 1), "utf8"); } catch (e) {} }

async function assertNotLogin() {
  const x = await page.evaluate(() => ({ url: location.href, body: document.body.innerText || "" }));
  if (/login|passport|signin/i.test(x.url) || (/扫码登录|账号登录|请登录/.test(x.body) && !/商家后台|物流工具|发货管理|主账号/.test(x.body))) throw new Error("login_required:" + x.url);
}
async function openShop(skipNavigate = false) {
  const ps = await profiles();
  const prof = ps.find((x) => String(x.name || "") === String(JOB.profile || ""));
  if (!prof) throw new Error("shop_not_logged_in:" + JOB.profile);
  if (JOB.spaceName) {
    const spaces = await listTaskSpaces();
    const hit = spaces.find((s) => String(s.name || "") === String(JOB.spaceName) && String(s.profileName || "") === String(JOB.profile || "") && String(s.ownership) === "agent");
    if (hit) {
      task = await taskSpace(hit.id);
      if (skipNavigate) {
        const pages = await task.pages().catch(() => []);
        page = pages.find(async (p) => /addressManagement|aftersales/.test(String(await p.url()))) || pages[pages.length - 1] || await task.newPage();
      } else {
        await ensurePage();
      }
    }
    else await withProfileLock(async () => {
      const again = await listTaskSpaces();
      const row = again.find((s) => String(s.name || "") === String(JOB.spaceName) && String(s.profileName || "") === String(JOB.profile || "") && String(s.ownership) === "agent");
      task = row ? await taskSpace(row.id) : await taskSpace(JOB.spaceName, { profileId: prof.id });
      await ensurePage();
    });
    if (!skipNavigate) {
      await page.goto("https://mms.pinduoduo.com/orders/order/carriage/addressManagement", { timeout: 60000 });
      await page.waitForTimeout(5000);
    }
    const text = await page.evaluate(() => document.body.innerText || "");
    if (!text.includes(JOB.shop)) { await assertNotLogin(); throw new Error("shop_mismatch"); }
    return text;
  }
  const spaces = await listTaskSpaces();
  const state = await loadState();
  const key = String(JOB.profile || "");
  const preferred = state[key] && state[key].name ? String(state[key].name) : "";
  const ours = spaces.filter((s) => /^pdd-logistics-/.test(String(s.name || "")) && String(s.profileName || "") === key);
  let entry = preferred ? ours.find((s) => String(s.name || "") === preferred) : null;
  if (!entry && ours.length) entry = ours[0];
  if (!entry && JOB.spaceName) entry = spaces.find((s) => String(s.name || "") === String(JOB.spaceName));
  if (!entry) {
    const name = "pdd-logistics-" + JOB.shop;
    task = await taskSpace(name, { profileId: prof.id });
    state[key] = { name };
    await saveState(state);
    log("space_new", JSON.stringify({ id: task.id, name }));
    const pages = await task.pages().catch(() => []);
    page = pages[pages.length - 1] || await task.newPage();
    await page.goto("https://mms.pinduoduo.com/orders/order/carriage/addressManagement", { timeout: 60000 });
    await page.waitForTimeout(5000);
    const text0 = await page.evaluate(() => document.body.innerText || "");
    if (!text0.includes(JOB.shop)) { await assertNotLogin(); throw new Error("shop_mismatch"); }
    return text0;
  }
  task = String(entry.ownership) === "agent" ? await taskSpace(entry.id) : await takeOverTaskSpace(entry.id);
  state[key] = { name: String(entry.name || "") };
  await saveState(state);
  log("space", JSON.stringify({ id: entry.id, name: entry.name, ownership: entry.ownership }));
  const pages = await task.pages().catch(() => []);
  page = pages.find(async (p) => /addressManagement|aftersales/.test(String(await p.url()))) || pages[pages.length - 1];
  if (!page) page = await task.newPage();
  if (!skipNavigate) {
    await page.goto("https://mms.pinduoduo.com/orders/order/carriage/addressManagement", { timeout: 60000 });
    await page.waitForTimeout(5000);
  }
  const text = await page.evaluate(() => document.body.innerText || "");
  if (!text.includes(JOB.shop)) { await assertNotLogin(); throw new Error("shop_mismatch"); }
  return text;
}

async function clickNewReturnAddress() {
  const ok = await page.evaluate(() => {
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const bs=[...document.querySelectorAll("button")].filter(vis).filter((b)=>(b.innerText||"").trim()==="新建");
    if (bs.length<3) return false;
    bs[2].click(); return true;
  });
  if (!ok) throw new Error("return_address_new_button_not_found");
  await page.waitForTimeout(2000);
}

async function setRegion(region) {
  const input = await page.evaluate(() => {
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const i=[...document.querySelectorAll("input")].find((x)=>vis(x)&&x.placeholder==="请选择");
    if(!i)return null;
    const r=i.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};
  });
  if (!input) throw new Error("region_input_not_found");
  await page.mouse.click(input.x, input.y);
  await page.waitForTimeout(900);
  const levels=[region.province,region.city,region.district];
  for (let col=0; col<3; col++) {
    const ok=await page.evaluate(({col,level})=>{
      const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
      const uls=[...document.querySelectorAll("ul.CSD_menuUl_5-193-0")].filter(vis);
      const ul=uls[col]; if(!ul)return false;
      const li=[...ul.querySelectorAll("li")].find((x)=>(x.textContent||"").trim()===level);
      if(!li)return false; li.click(); return true;
    },{col,level:String(levels[col]||"")});
    if(!ok) throw new Error("region_option_not_found:"+levels[col]);
    await page.waitForTimeout(900);
  }
  const got=await page.evaluate(()=>{const i=[...document.querySelectorAll("input")].find((x)=>x.offsetParent&&x.placeholder==="请选择");return i?i.value:"";});
  const want=levels.join(" / ");
  if(got.replace(/\s+/g,"")!==want.replace(/\s+/g,"")) throw new Error("region_mismatch:"+got);
  return got;
}

async function fillForm(address) {
  const res=await page.evaluate(({address})=>{
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const set=(el,v)=>{const proto=el.tagName==="TEXTAREA"?window.HTMLTextAreaElement.prototype:window.HTMLInputElement.prototype;const setter=Object.getOwnPropertyDescriptor(proto,"value").set;setter.call(el,v);el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}));};
    const inputs=[...document.querySelectorAll("input,textarea")].filter(vis);
    const name=inputs.find((x)=>x.placeholder==="请填写发件人姓名");
    const detail=inputs.find((x)=>x.tagName==="TEXTAREA"&&x.placeholder.includes("详细街道"));
    const phone=inputs.find((x)=>x.placeholder.includes("11位手机号"));
    if(name)set(name,address.name); if(detail)set(detail,address.detail); if(phone)set(phone,address.phone);
    return {name:name?name.value:null,detail:detail?detail.value:null,phone:phone?phone.value:null};
  },{address});
  if(!res.name||!res.detail||!res.phone) throw new Error("address_fields_not_found");
  return res;
}

async function requestCode() {
  const hit=await page.evaluate(()=>{
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const txt=(x)=>(x?(x.innerText||x.textContent||"").trim():"");
    const b=[...document.querySelectorAll("button,span,div")].filter((x)=>vis(x)&&!x.children.length&&txt(x)==="获取验证码").pop();
    if(!b)return null;
    const r=b.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};
  });
  if(!hit) throw new Error("get_code_button_not_found");
  await page.mouse.click(hit.x, hit.y);
  await page.waitForTimeout(1500);
  const txt=await page.evaluate(()=>document.body.innerText||"");
  if(!txt.includes("验证码发送成功")&&!txt.includes("验证码已发送")&&!txt.includes("还剩")&&!/\d+\s*\/\s*\d+/.test(txt)&&!/重新获取|秒后/.test(txt)) throw new Error("code_not_sent");
  return true;
}

async function readAddresses() {
  return page.evaluate(()=>{
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const txt=(x)=>(x?(x.innerText||x.textContent||"").replace(/\s+/g," ").trim():"");
    const rows=[...document.querySelectorAll("tr")].filter(vis).map((tr)=>txt(tr));
    return rows.filter((t)=>/编辑/.test(t)&&/1\d{10}/.test(t)&&!/电子面单|在线下单/.test(t)).map((t)=>({text:t}));
  }).catch(()=>[]);
}

async function prepareCreate() {
  await clickNewReturnAddress();
  const region=await setRegion(JOB.address.region);
  const filled=await fillForm(JOB.address);
  await requestCode();
  const flowId="addr-"+Date.now().toString(36);
  await fs.mkdir(FLOW_DIR,{recursive:true}).catch(()=>{});
  await fs.writeFile(path.join(FLOW_DIR,flowId+".json"),JSON.stringify({flowId,shop:JOB.shop,profile:JOB.profile,spaceName:"pdd-logistics-"+JOB.shop,address:{...JOB.address,region},createdAt:Date.now()},null,1),"utf8");
  return {status:"needs", needs:{code:"phone_code",flowId,question:"验证码已发送，请把6位手机验证码发我",phone:JOB.address.phone}, filled, region};
}

async function continueCreate() {
  const flowPath=path.join(FLOW_DIR,String(JOB.flowId)+".json");
  const flow=JSON.parse(await fs.readFile(flowPath,"utf8"));
  const pages=await task.pages().catch(()=>[]);
  page=null;
  for(const p of pages){ try{const t=await p.evaluate(()=>document.body.innerText||""); if(t.includes("新增退货地址")||t.includes("编辑退货地址")) {page=p;break;}}catch(e){} }
  if(!page) throw new Error("flow_page_not_found");
  const filled=await page.evaluate((code)=>{
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const i=[...document.querySelectorAll("input")].find((x)=>vis(x)&&x.placeholder==="请输入手机验证码");
    if(!i)return false; const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,"value").set;
    setter.call(i,code); i.dispatchEvent(new Event("input",{bubbles:true})); i.dispatchEvent(new Event("change",{bubbles:true})); return true;
  },String(JOB.phoneCode));
  if(!filled) throw new Error("code_input_not_found");
  const btn=await page.evaluate(()=>{
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const t=(x)=>(x?(x.innerText||x.textContent||"").trim():"");
    const b=[...document.querySelectorAll("button")].filter((x)=>vis(x)&&t(x)==="确认").pop();
    if(!b)return null; const r=b.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};
  });
  if(!btn) throw new Error("address_confirm_button_not_found");
  await page.mouse.click(btn.x,btn.y);
  await page.waitForTimeout(2000);
  // 平台可能弹「地址不符合规范，是否确认提交」，需要二次确认
  const warned=await page.evaluate(()=>{const t=document.body.innerText||"";return /不符合规范|是否确认提交|确认提交|地址异常/.test(t);});
  if(warned){
    log("address_warning_confirm");
    const wbtn=await page.evaluate(()=>{
      const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
      const t=(x)=>(x?(x.innerText||x.textContent||"").trim():"");
      const cands=[...document.querySelectorAll("button")].filter((x)=>vis(x)&&/^(确认提交|确认|继续提交|确定)$/.test(t(x)));
      const b=cands[cands.length-1]; if(!b)return null; const r=b.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),text:t(b)};
    });
    if(wbtn){ log("warning_click", wbtn.text); await page.mouse.click(wbtn.x,wbtn.y); await page.waitForTimeout(3000); }
  }
  const text=await page.evaluate(()=>document.body.innerText||"");
  const rowMatch=text.includes(flow.address.name)&&text.includes(flow.address.phone);
  const modalStill=text.includes("新增退货地址");
  if(!rowMatch||modalStill) throw new Error("address_not_verified:row="+rowMatch+" modal="+modalStill);
  await fs.rm(flowPath).catch(()=>{});
  return {status:"done", address:flow.address, verified:true, rowText:text.slice(-300)};
}


async function findAddressRow(a, actionText) {
  const need = { name: String(a.name || "").trim(), phone: String(a.phone || "").trim(), region: a.region || {}, detail: String(a.detail || "").trim() };
  return page.evaluate(({need,actionText})=>{
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const txt=(x)=>(x?(x.innerText||x.textContent||"").replace(/\s+/g," ").trim():"");
    const regionText=[need.region.province,need.region.city,need.region.district].filter(Boolean).join("");
    for(const tr of [...document.querySelectorAll("tr")].filter(vis)){
      const t=txt(tr);
      if(!t.includes(need.name)||!t.includes(need.phone)) continue;
      if(regionText && !t.replace(/\s+/g,"").includes(regionText)) continue;
      if(need.detail && !t.includes(need.detail)) continue;
      const btn=[...tr.querySelectorAll("button,span,div,a")].filter((x)=>vis(x)&&!x.children.length&&txt(x)===actionText)[0];
      if(!btn) continue;
      const r=btn.getBoundingClientRect();
      return {text:t,isDefault:/已设为默认/.test(t),x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};
    }
    return null;
  },{need,actionText});
}

async function prepareEdit() {
  const oldAddress = JOB.address || {};
  const changes = JOB.changes || {};
  const newAddress = { ...oldAddress, ...changes, region: changes.region || oldAddress.region };
  const row = await findAddressRow(oldAddress, "编辑");
  if (!row) throw new Error("address_not_found_for_edit");
  log("edit_address_row", JSON.stringify(row));
  await page.mouse.click(row.x, row.y);
  await page.waitForTimeout(2000);
  const modal = await page.evaluate(()=>document.body.innerText||"");
  if (!/编辑退货地址/.test(modal)) throw new Error("edit_address_modal_not_found");
  if (changes.region) await setRegion(newAddress.region);
  const filled = await fillForm(newAddress);
  await requestCode();
  const flowId = "addr-" + Date.now().toString(36);
  await fs.mkdir(FLOW_DIR,{recursive:true}).catch(()=>{});
  await fs.writeFile(path.join(FLOW_DIR,flowId+".json"),JSON.stringify({flowId,mode:"edit",shop:JOB.shop,profile:JOB.profile,spaceName:JOB.spaceName || ("pdd-logistics-"+JOB.shop),oldAddress,address:newAddress,createdAt:Date.now()},null,1),"utf8");
  return {status:"needs", needs:{code:"phone_code",flowId,question:"验证码已发送，请把6位手机验证码发我",phone:newAddress.phone}, before:oldAddress, after:newAddress, filled};
}

async function continueEdit() {
  const flowPath=path.join(FLOW_DIR,String(JOB.flowId)+".json");
  const flow=JSON.parse(await fs.readFile(flowPath,"utf8"));
  if (flow.mode !== "edit") throw new Error("flow_mode_mismatch");
  const pages=await task.pages().catch(()=>[]);
  page=null;
  for(const p of pages){ try{const t=await p.evaluate(()=>document.body.innerText||""); if(t.includes("编辑退货地址")) {page=p;break;}}catch(e){} }
  if(!page) throw new Error("flow_page_not_found");
  const filled=await page.evaluate((code)=>{
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const i=[...document.querySelectorAll("input")].find((x)=>vis(x)&&x.placeholder==="请输入手机验证码");
    if(!i)return false; const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,"value").set;
    setter.call(i,code); i.dispatchEvent(new Event("input",{bubbles:true})); i.dispatchEvent(new Event("change",{bubbles:true})); return true;
  },String(JOB.phoneCode));
  if(!filled) throw new Error("code_input_not_found");
  const btn=await page.evaluate(()=>{
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const t=(x)=>(x?(x.innerText||x.textContent||"").trim():"");
    const b=[...document.querySelectorAll("button")].filter((x)=>vis(x)&&t(x)==="确认").pop();
    if(!b)return null; const r=b.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};
  });
  if(!btn) throw new Error("address_confirm_button_not_found");
  await page.mouse.click(btn.x,btn.y);
  await page.waitForTimeout(2000);
  const warned=await page.evaluate(()=>{const t=document.body.innerText||"";return /不符合规范|是否确认提交|确认提交|地址异常/.test(t);});
  if(warned){
    log("edit_address_warning_confirm");
    const wbtn=await page.evaluate(()=>{
      const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
      const t=(x)=>(x?(x.innerText||x.textContent||"").trim():"");
      const cands=[...document.querySelectorAll("button")].filter((x)=>vis(x)&&/^(确认提交|确认|继续提交|确定)$/.test(t(x)));
      const b=cands[cands.length-1]; if(!b)return null; const r=b.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),text:t(b)};
    });
    if(wbtn){ log("warning_click", wbtn.text); await page.mouse.click(wbtn.x,wbtn.y); await page.waitForTimeout(3000); }
  }
  const text=await page.evaluate(()=>document.body.innerText||"");
  const newRow=await findAddressRow(flow.address,"编辑").catch(()=>null);
  const oldRow=await findAddressRow(flow.oldAddress,"编辑").catch(()=>null);
  const modalStill=text.includes("编辑退货地址");
  if(!newRow||modalStill) throw new Error("address_edit_not_verified:row="+!!newRow+" modal="+modalStill);
  const changedIdentity=flow.oldAddress.name!==flow.address.name||flow.oldAddress.phone!==flow.address.phone||flow.oldAddress.detail!==flow.address.detail;
  if(changedIdentity&&oldRow&&oldRow.text!==newRow.text) throw new Error("old_address_still_present_after_edit");
  await fs.rm(flowPath).catch(()=>{});
  return {status:"done", before:flow.oldAddress, after:flow.address, verified:true, rowText:(newRow&&newRow.text||"").slice(0,300)};
}

async function deleteAddress() {
  const a = JOB.address || {};
  const need = { name: String(a.name || "").trim(), phone: String(a.phone || "").trim(), region: a.region || {}, detail: String(a.detail || "").trim() };
  if (!need.name || !need.phone) throw new Error("delete_address_identity_missing");
  const row = await page.evaluate(({name,phone,region,detail})=>{
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const txt=(x)=>(x?(x.innerText||x.textContent||"").replace(/\s+/g," ").trim():"");
    const want=name+" "+phone;
    const trs=[...document.querySelectorAll("tr")].filter(vis);
    for(const tr of trs){
      const t=txt(tr);
      if(!t.includes(name)||!t.includes(phone)) continue;
      const regionText=[region.province,region.city,region.district].filter(Boolean).join("");
      if(regionText && !t.includes(regionText)) continue;
      if(detail && !t.includes(detail)) continue;
      const del=[...tr.querySelectorAll("button,span,div,a")].filter((x)=>vis(x)&&!x.children.length&&txt(x)==="删除")[0];
      if(!del) continue;
      const isDefault=/已设为默认/.test(t);
      const r=del.getBoundingClientRect();
      return {text:t,isDefault,x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};
    }
    return null;
  }, need);
  if (!row) throw new Error("address_not_found_for_delete");
  if (row.isDefault) throw new Error("cannot_delete_default_address");
  log("delete_address_row", JSON.stringify(row));
  await page.mouse.click(row.x, row.y);
  await page.waitForTimeout(1200);
  const confirm = await page.evaluate(()=>{
    const vis=(x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0;};
    const t=(x)=>(x?(x.innerText||x.textContent||"").trim():"");
    const wants=[...document.querySelectorAll("button,span,div")].filter((x)=>vis(x)&&!x.children.length&&/确定删除/.test(t(x)));
    const b=wants[wants.length-1];
    if(!b)return null; const r=b.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),text:t(b)};
  });
  if (!confirm) throw new Error("delete_confirm_button_not_found");
  await page.mouse.click(confirm.x, confirm.y);
  await page.waitForTimeout(2000);
  const after = await page.evaluate(({name,phone})=>{
    const t=document.body.innerText||"";
    return {stillThere:t.includes(name)&&t.includes(phone)};
  }, need);
  if (after.stillThere) throw new Error("address_still_present_after_delete");
  return {status:"done", deleted:need};
}
async function main() {
  const action=String(JOB.action||"");
  await openShop(action === "continue-create" || action === "continue-edit");
  if (action==="list") {
    const addresses=await readAddresses();
    return {status:"done", addresses};
  }
  if (action==="prepare-create") return await prepareCreate();
  if (action==="prepare-edit") return await prepareEdit();
  if (action==="delete") return await deleteAddress();
  if (action==="continue-create") return await continueCreate();
  if (action==="continue-edit") return await continueEdit();
  throw new Error("action_unsupported:"+action);
}

let result;
try { result=await main(); await writeResult({ok:result.status!=="failed",...result}); }
catch(e){ let msg=String(e.message||e); try{ if(page) msg += " | page=" + (await page.evaluate(()=>document.body.innerText||"")).slice(-400); }catch(_){} log("ERROR",msg); result={status:"failed",error:msg}; await writeResult({ok:false,...result}); }
finally {
  if (JOB.cleanupSpace === true) {
    try { if(task) await task.finish({keep:[]}); } catch(e){}
  } else if (result && (result.status==="needs" || (result.status==="failed" && JOB.keepOnFailure))) {
    // 保持页面给用户填验证码，不 finish
  } else {
    try { if(task) await task.finish({keep:[]}); } catch(e){}
  }
}
console.log("WORKER_RESULT="+JSON.stringify({shop:JOB.shop,status:result&&result.status,error:result&&result.error}));
