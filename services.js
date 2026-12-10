/* Clinic services: the doctor's list (Settings → Services), selling at reception, and a patient's services.
   A sale is a payment in other_income with the service attached. Database rules: supabase/services.sql */

const SVC = {list: null, ok: null};
const SVC_CATS = {nutrition: "Nutrition", fitness: "Fitness & gym", package: "Check-up packages", chronic: "Long-term care", therapy: "Therapy",
  home: "Home visits", online: "Online", other: "Other"};
const SVC_ICON = {nutrition: "🥗", fitness: "🏋️", package: "🩺", chronic: "❤️", therapy: "🤲", home: "🏠", online: "💻", other: "✨"};
const svcSetup = `<p class="muted">Services need a one-time setup: run <b>services.sql</b> in Supabase (SQL Editor), after payments.sql.</p>`;
const durText2 = d => !d ? "" : d % 30 === 0 ? `${d / 30} month${d === 30 ? "" : "s"}` : d % 7 === 0 ? `${d / 7} week${d === 7 ? "" : "s"}` : `${d} days`;

async function loadServices(force){
  if(SVC.list && !force) return SVC.list;
  const {data, error} = await sb.from("services").select("*").order("sort").order("name");
  SVC.ok = !error; SVC.list = error ? [] : data;
  return SVC.list;
}

/* ---- reception: the services panel ---- */
async function drawServicesPanel(){
  const box = $("svcPanel"); if(!box) return;
  await loadServices(true);
  if(!SVC.ok){ box.hidden = S.me.role !== "doctor"; box.innerHTML = `<h2>Services</h2>${svcSetup}`; return; }
  const on = SVC.list.filter(s => s.active && +s.price > 0);
  box.hidden = false;
  box.innerHTML = `<div class="panel-head"><h2>Services</h2>${S.me.role === "doctor" ? `<button class="btn ghost small" id="svcSet">Change services</button>` : ""}</div>
    ${on.length ? `<div class="svc-grid">${on.map(s => `<button type="button" class="svc-card" data-svc="${s.id}"><span class="svc-ic" aria-hidden="true">${SVC_ICON[s.category] || "✨"}</span>
      <span class="svc-txt"><b>${esc(s.name)}</b><span class="muted">${money(s.price)}${s.price_flexible ? "+" : ""}${s.duration_days ? ` · ${durText2(s.duration_days)}` : ""}</span></span></button>`).join("")}</div>`
      : `<p class="muted">No services switched on yet.${S.me.role === "doctor" ? " Set prices and turn them on in Settings → Services." : " The doctor sets them up in Settings."}</p>`}`;
  box.querySelectorAll("[data-svc]").forEach(b => b.onclick = () => sellService(SVC.list.find(s => s.id === b.dataset.svc)));
  if($("svcSet")) $("svcSet").onclick = () => { setTab = "services"; goView("settings"); };
}

// Sell a service: who, how they paid, receipt
function sellService(svc, patient = null){
  const doc = S.me.role === "doctor", canPrice = doc || svc.price_flexible;
  const queue = (S.list || []).filter(v => v.patients && v.status !== "done").slice(0, 8);
  let pick = patient;
  const {el, close} = showModal(`<h2 style="margin:0 0 .2rem">${SVC_ICON[svc.category] || ""} ${esc(svc.name)}</h2>
    <p class="muted" style="margin:0 0 .6rem">${svc.description ? esc(svc.description) + " · " : ""}${svc.duration_days ? `lasts ${durText2(svc.duration_days)}` : "one-time"}</p>
    <label for="ssPat">Patient</label>
    <div id="ssChosen"></div>
    <div id="ssFind"><input id="ssPat" placeholder="Search name or MR number" autocomplete="off">
      ${queue.length ? `<div class="picks" style="margin-top:.4rem">${queue.map(v => `<button type="button" class="pick" data-ssq="${v.patient_id}">${esc(v.patients.full_name)}</button>`).join("")}</div>` : ""}
      <div id="ssList" class="pm-patlist"></div></div>
    <div class="grid g2" style="margin-top:.6rem">
      <div><label for="ssAmt">Amount (Rs)</label>${canPrice ? `<input id="ssAmt" type="number" min="1" step="1" inputmode="numeric" value="${+svc.price}">` : `<p class="fee-big" style="margin:.2rem 0">${money(svc.price)}</p>`}</div>
      <div><label for="ssNote">Note <span class="muted" style="font-weight:400">(optional)</span></label><input id="ssNote" maxlength="120" autocomplete="off" placeholder="e.g. starts Monday"></div>
    </div>
    ${methodPicker("ssm")}
    <div class="actions"><button class="btn" id="ssGo">Payment received</button><button class="btn ghost" id="ssNo">Cancel</button></div>`, "Sell a service");
  wireMethodPicker(el, "ssm");
  $("ssNo").onclick = close;
  const showPick = () => {
    $("ssChosen").innerHTML = pick ? `<div class="svc-chosen"><b>${esc(pick.full_name)}</b> <span class="muted">${mr(pick.mr_number)}</span> <button type="button" class="btn ghost small" id="ssChange">Change</button></div>` : "";
    $("ssFind").hidden = !!pick;
    if($("ssChange")) $("ssChange").onclick = () => { pick = null; showPick(); $("ssPat").focus(); };
  };
  showPick();
  el.querySelectorAll("[data-ssq]").forEach(b => b.onclick = () => { const v = queue.find(x => x.patient_id === b.dataset.ssq); pick = {id: v.patient_id, full_name: v.patients.full_name, mr_number: v.patients.mr_number}; showPick(); });
  let tm;
  $("ssPat").oninput = () => { clearTimeout(tm); tm = setTimeout(async () => {
    const q = $("ssPat").value.trim(); if(q.length < 2){ $("ssList").innerHTML = ""; return; }
    const f = searchFilter(q); if(!f) return;
    const ids = await searchIds(q);
    let qq = sb.from("patients").select("id, full_name, mr_number").limit(6);
    qq = ids ? qq.in("id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]) : qq.or(f);
    const {data} = await qq.order("full_name");
    const ps = data || [];
    $("ssList").innerHTML = ps.map(p => `<button type="button" class="pick" data-ssp="${p.id}">${esc(p.full_name)} · ${mr(p.mr_number)}</button>`).join("") || `<span class="muted">No match. Register the patient first.</span>`;
    $("ssList").querySelectorAll("[data-ssp]").forEach(x => x.onclick = () => { pick = ps.find(p => p.id === x.dataset.ssp); showPick(); });
  }, 300); };
  $("ssGo").onclick = e => busy(e.currentTarget, async () => {
    if(!pick){ toast("Choose the patient first", true); $("ssPat").focus(); return; }
    const amount = canPrice ? +$("ssAmt").value : +svc.price;
    if(!(amount > 0)){ toast("Enter the amount", true); return; }
    const m = el.querySelector("[name=ssm]:checked")?.value || "cash", note = val("ssNote");
    const {data: row, error} = await sb.from("other_income").insert({kind: "service", service_id: svc.id, amount, method: m, patient_id: pick.id,
      description: note ? `${svc.name} (${note})` : svc.name, txn_ref: m !== "cash" ? ($("ssmRef")?.value.trim() || null) : null}).select("*").single();
    if(error){ fail(error, "Couldn’t save the service"); return; }
    close();
    const r = {t: "other", id: row.id, no: "C" + row.receipt_no, at: row.received_at, amount: +row.amount, method: row.method, by: row.received_by, src: "other",
      what: row.description + (row.valid_until ? ` · until ${fmtDate(row.valid_until)}` : ""), who: pick.full_name, mrn: pick.mr_number, ref: row.txn_ref};
    const {close: c2} = showModal(`<h2 style="margin-top:0">Service booked ✓</h2>
      <p><b>${esc(pick.full_name)}</b> · ${esc(svc.name)}<br>${money(row.amount)} · ${esc(PAY_LABEL[row.method] || row.method)} · receipt ${esc(r.no)}${row.valid_until ? `<br>Runs until <b>${fmtDate(row.valid_until)}</b>` : ""}</p>
      <div class="actions"><button class="btn" id="sbPr">Print receipt</button><button class="btn ghost" id="sbOk">Done</button></div>`, "Booked");
    $("sbPr").onclick = () => { c2(); printPayReceipt(r); };
    $("sbOk").onclick = c2;
    if($("svcBox")) drawPatientServices($("svcBox"), {id: pick.id, full_name: pick.full_name, mr_number: pick.mr_number});
  });
}

/* ---- patient record: their services ---- */
async function drawPatientServices(box, p){
  if(!box) return;
  const {data, error} = await sb.rpc("patient_services", {p_patient: p.id});
  if(error){ box.innerHTML = ""; return; }
  await loadServices();
  const t = today(), canSell = ["doctor", "receptionist"].includes(S.me.role) && SVC.list.some(s => s.active && +s.price > 0);
  const running = data.filter(x => x.status !== "refunded" && x.valid_until && x.valid_until >= t);
  box.innerHTML = `<div class="lab-head"><h3>Services</h3>${canSell ? `<button class="btn ghost small" id="psAdd">Add a service</button>` : ""}</div>
    ${data.length ? `<ul class="lab-list">${data.slice(0, 8).map(x => { const on = x.valid_until && x.valid_until >= t && x.status !== "refunded";
      return `<li><span><b>${esc(x.service)}</b><span class="muted">${fmtDate(new Date(x.sold_at).toLocaleDateString("en-CA", {timeZone: CLINIC_TIME_ZONE}))}${x.valid_until ? ` → ${fmtDate(x.valid_until)}` : ""}</span></span>
        ${x.status === "refunded" ? `<span class="chip s-out">Refunded</span>` : on ? `<span class="chip s-done">Running · ${Math.round((new Date(x.valid_until) - new Date(t)) / 864e5) + 1} days left</span>` : x.valid_until ? `<span class="chip s-none">Ended</span>` : ""}</li>`; }).join("")}</ul>`
      : `<p class="muted">${canSell ? "No services yet." : "None."}</p>`}`;
  if(running.length) box.dataset.running = running.length;
  if($("psAdd")) $("psAdd").onclick = () => {
    const on = SVC.list.filter(s => s.active && +s.price > 0);
    const {close} = showModal(`<h2 style="margin-top:0">Add a service for ${esc(p.full_name)}</h2><div class="svc-grid">${on.map(s => `<button type="button" class="svc-card" data-pss="${s.id}"><span class="svc-ic">${SVC_ICON[s.category] || "✨"}</span><span class="svc-txt"><b>${esc(s.name)}</b><span class="muted">${money(s.price)}${s.duration_days ? ` · ${durText2(s.duration_days)}` : ""}</span></span></button>`).join("")}</div>
      <div class="actions"><button class="btn ghost" id="psNo">Cancel</button></div>`, "Add a service");
    $("psNo").onclick = close;
    document.querySelectorAll("[data-pss]").forEach(b => b.onclick = () => { close(); sellService(on.find(s => s.id === b.dataset.pss), p); });
  };
}

/* ---- Settings → Services (doctor) ---- */
async function renderServiceSettings(){
  $("right").innerHTML = `<div class="panel" id="svPanel"><h2>Services</h2><p class="muted">Loading…</p></div>`;
  await loadServices(true);
  const box = $("svPanel"); if(!box) return;
  if(!SVC.ok){ box.innerHTML = `<h2>Services</h2>${svcSetup}`; return; }
  const groups = Object.keys(SVC_CATS).map(c => [c, SVC.list.filter(s => s.category === c)]).filter(g => g[1].length);
  box.innerHTML = `<div class="panel-head"><h2>Services</h2><button class="btn" id="svAdd">Add a service</button></div>
    <p class="muted" style="margin-top:0">Reception sells these from the Reception screen and the patient’s profile. Set a price and switch a service on to offer it. Plans with a length show on the patient’s profile until they end.</p>
    ${groups.map(([c, list]) => `<h3>${SVC_ICON[c]} ${SVC_CATS[c]}</h3><div class="scroll"><table class="meds sv-t"><thead><tr><th>Service</th><th class="num">Price</th><th>Length</th><th>On</th><th></th></tr></thead><tbody>${list.map(s => `<tr class="${s.active ? "" : "sv-off"}">
      <td><b>${esc(s.name)}</b>${s.name_ur ? ` <span class="muted" dir="rtl" lang="ur">${esc(s.name_ur)}</span>` : ""}${s.description ? `<br><span class="muted">${esc(s.description)}</span>` : ""}</td>
      <td class="num">${+s.price ? money(s.price) + (s.price_flexible ? `<br><span class="muted">reception may change</span>` : "") : `<span class="muted">not set</span>`}</td>
      <td>${s.duration_days ? durText2(s.duration_days) : "one-time"}</td>
      <td><label class="svsw" title="${s.active ? "Offered" : "Not offered"}"><input type="checkbox" data-svon="${s.id}" ${s.active ? "checked" : ""} aria-label="Offer ${esc(s.name)}"><span></span></label></td>
      <td><button class="btn ghost small" data-sved="${s.id}">Edit</button></td></tr>`).join("")}</tbody></table></div>`).join("")}`;
  $("svAdd").onclick = () => serviceForm(null);
  box.querySelectorAll("[data-sved]").forEach(b => b.onclick = () => serviceForm(SVC.list.find(s => s.id === b.dataset.sved)));
  box.querySelectorAll("[data-svon]").forEach(c => c.onchange = async () => {
    const s = SVC.list.find(x => x.id === c.dataset.svon);
    if(c.checked && !(+s.price > 0)){ c.checked = false; toast("Set a price first", true); serviceForm(s, true); return; }
    c.disabled = true;
    const {error} = await sb.from("services").update({active: c.checked}).eq("id", s.id);
    c.disabled = false;
    if(error){ c.checked = !c.checked; fail(error, "Couldn’t save"); return; }
    s.active = c.checked; c.closest("tr").classList.toggle("sv-off", !c.checked);
    toast(c.checked ? `${s.name} is now offered` : `${s.name} switched off`);
  });
}
function serviceForm(s, turnOn = false){
  const {close} = showModal(`<h2 style="margin-top:0">${s ? "Edit service" : "Add a service"}</h2>
    <label for="svName">Name</label><input id="svName" maxlength="80" value="${esc(s?.name || "")}" placeholder="e.g. Personalised diet plan (1 month)" autocomplete="off">
    <label for="svUr" style="margin-top:.5rem">Name in Urdu <span class="muted" style="font-weight:400">(optional)</span></label><input id="svUr" dir="rtl" lang="ur" maxlength="80" value="${esc(s?.name_ur || "")}" autocomplete="off">
    <div class="grid g2" style="margin-top:.5rem">
      <div><label for="svCat">Type</label><select id="svCat">${Object.entries(SVC_CATS).map(([k, l]) => `<option value="${k}" ${(s?.category || "other") === k ? "selected" : ""}>${SVC_ICON[k]} ${l}</option>`).join("")}</select></div>
      <div><label for="svPrice">Price (Rs)</label><input id="svPrice" type="number" min="0" step="50" inputmode="numeric" value="${s && +s.price ? +s.price : ""}"></div>
      <div><label for="svDur">Lasts</label><select id="svDur"><option value="">One-time</option>${[7, 14, 30, 60, 90, 180, 365].map(d => `<option value="${d}" ${s?.duration_days === d ? "selected" : ""}>${durText2(d)}</option>`).join("")}</select></div>
      <div><label class="tick" style="margin-top:1.6rem"><input type="checkbox" id="svFlex" ${s?.price_flexible ? "checked" : ""}> Reception may change the price</label></div>
    </div>
    <label for="svDesc" style="margin-top:.5rem">What’s included <span class="muted" style="font-weight:400">(optional)</span></label><input id="svDesc" maxlength="300" value="${esc(s?.description || "")}" autocomplete="off">
    <label class="tick" style="margin-top:.6rem"><input type="checkbox" id="svOn" ${s?.active || turnOn || !s ? "checked" : ""}> Offer this service</label>
    <div class="actions"><button class="btn" id="svGo">Save</button>${s ? `<button class="btn danger" id="svDel">Delete</button>` : ""}<button class="btn ghost" id="svNo">Cancel</button></div>`, "Service");
  $("svNo").onclick = close;
  if(turnOn) $("svPrice").focus();
  $("svGo").onclick = e => busy(e.currentTarget, async () => {
    const name = val("svName"), price = $("svPrice").value === "" ? 0 : +$("svPrice").value, on = $("svOn").checked;
    if(name.length < 2){ toast("Write the service name", true); return; }
    if(!(price >= 0)){ toast("Check the price", true); return; }
    if(on && !price){ toast("Set a price to offer this service", true); $("svPrice").focus(); return; }
    const row = {name, name_ur: val("svUr") || null, category: $("svCat").value, price, price_flexible: $("svFlex").checked,
      duration_days: $("svDur").value ? +$("svDur").value : null, description: val("svDesc") || null, active: on};
    const {error} = s ? await sb.from("services").update(row).eq("id", s.id) : await sb.from("services").insert(row);
    if(error){ fail(error, /duplicate|unique/i.test(error.message) ? "A service with this name already exists" : "Couldn’t save"); return; }
    close(); toast("Saved"); renderServiceSettings();
  });
  if($("svDel")) $("svDel").onclick = e => busy(e.currentTarget, async () => {
    const {error} = await sb.from("services").delete().eq("id", s.id);
    if(error){ fail(error, "Couldn’t delete"); return; }
    close(); toast("Service deleted (past receipts are kept)"); renderServiceSettings();
  });
}

/* ======== check-in with services: one payment, one receipt, then the queue ======== */
const combinedNo = n => "RC-" + String(n).padStart(6, "0");
async function checkInServices(p){
  await loadServices();
  const isDoc = S.me.role === "doctor", fee = +S.clinic.consultation_fee || 0;
  const on = SVC.list.filter(s => s.active && +s.price > 0);
  const st = {fee: true, waiver: null, waiverState: null, picked: new Map()};
  return new Promise(resolve => {
    let result = null, poll = null;
    const {el, close} = showModal(`<form id="ciForm" class="grid" style="gap:.7rem">
      <h2 style="margin:0">Check-in and payment</h2>
      <p style="margin:0"><b>${esc(p.full_name)}</b> <span class="muted">${mr(p.mr_number)}</span></p>
      <div class="ci-list">
        <label class="ci-item ci-fee"><input type="checkbox" id="ciFee" checked><span class="ci-name">🩺 Consultation fee</span>
          ${isDoc ? `<input id="ciFeeAmt" class="ci-amt" inputmode="decimal" value="${fee}" aria-label="Consultation fee amount">` : `<b class="ci-price">${money(fee)}</b>`}</label>
        <div id="ciWaive" hidden></div>
        ${on.length ? `<div class="ci-sub">Services <span class="muted">(tick what the patient wants)</span></div>${on.map(s => `<label class="ci-item"><input type="checkbox" data-cis="${s.id}">
          <span class="ci-name">${SVC_ICON[s.category] || "✨"} ${esc(s.name)}${s.duration_days ? ` <span class="muted">· ${durText2(s.duration_days)}</span>` : ""}</span>
          ${isDoc || s.price_flexible ? `<input class="ci-amt" data-cia="${s.id}" inputmode="decimal" value="${+s.price}" aria-label="${esc(s.name)} amount">` : `<b class="ci-price">${money(s.price)}</b>`}</label>`).join("")}` : ""}
      </div>
      <div class="ci-total"><span>Total</span><b id="ciTotal"></b></div>
      <div id="ciPay">${methodPicker("cim")}</div>
      ${typeof docPickHtml === "function" ? docPickHtml() : ""}
      <div class="actions" style="margin:0"><button class="btn" type="submit" id="ciOk"></button><button class="btn ghost" type="button" id="ciCancel">Cancel</button></div></form>`, "Check-in");
    el.addEventListener("closing", () => { clearInterval(poll); resolve(result); });
    wireMethodPicker(el, "cim");
    $("ciCancel").onclick = close;
    const amtOf = id => { const i = el.querySelector(`[data-cia="${id}"]`); const s = on.find(x => x.id === id); return i ? num(i.value) : +s.price; };
    const feeAmt = () => isDoc ? num($("ciFeeAmt").value) : fee;
    const total = () => (st.fee ? (feeAmt() || 0) : 0) + [...el.querySelectorAll("[data-cis]:checked")].reduce((t, c) => t + (amtOf(c.dataset.cis) || 0), 0);
    const waiverOk = () => st.fee || isDoc || st.waiverState === "approved";
    const upd = () => {
      const t = total();
      $("ciTotal").textContent = money(t);
      $("ciPay").hidden = t <= 0;
      $("ciOk").textContent = !waiverOk() ? "Waiting for the doctor’s approval" : t > 0 ? `Paid ${money(t)} · add to queue` : "Add to queue";
      $("ciOk").disabled = !waiverOk();
    };
    const drawWaive = () => {
      const box = $("ciWaive");
      box.hidden = st.fee || isDoc;
      if(box.hidden) return;
      box.innerHTML = st.waiverState === "approved" ? `<p class="ci-note ok">✓ The doctor approved leaving out the consultation fee.</p>`
        : st.waiverState === "requested" ? `<p class="ci-note">⏳ Asked the doctor. Waiting for the answer…</p>`
        : `<div class="ci-note"><label for="ciWhy" style="margin:0">Leaving out the consultation fee needs the doctor’s approval. Why?</label>
            ${st.waiverState === "declined" ? `<p class="fee-due" style="margin:.2rem 0">The doctor declined. Tick the fee again, or ask again with a reason.</p>` : ""}
            <div style="display:flex;gap:.4rem;margin-top:.3rem"><input id="ciWhy" maxlength="200" placeholder="e.g. only here for the diet plan" autocomplete="off"><button class="btn small" type="button" id="ciAsk">Ask the doctor</button></div></div>`;
      if($("ciAsk")) $("ciAsk").onclick = e => busy(e.currentTarget, async () => {
        const why = val("ciWhy"); if(why.length < 3){ toast("Write the reason", true); return; }
        const {data, error} = await sb.rpc("request_fee_waiver", {p_patient: p.id, p_reason: why});
        if(error){ fail(error, "Couldn’t ask the doctor"); return; }
        st.waiver = data; st.waiverState = "requested"; drawWaive(); upd();
        clearInterval(poll);
        poll = setInterval(async () => {
          const {data: w} = await sb.from("fee_waivers").select("status").eq("id", st.waiver).maybeSingle();
          if(w && w.status !== "requested"){ clearInterval(poll); st.waiverState = w.status; if(el.isConnected){ drawWaive(); upd(); toast(w.status === "approved" ? "The doctor approved ✓" : "The doctor declined", w.status !== "approved"); } }
        }, 3000);
      });
    };
    $("ciFee").onchange = () => { st.fee = $("ciFee").checked; if(st.fee){ clearInterval(poll); } drawWaive(); upd(); };
    el.querySelectorAll("[data-cis], .ci-amt").forEach(x => x.addEventListener("input", upd));
    el.querySelectorAll("[data-cis]").forEach(x => x.addEventListener("change", upd));
    upd(); $("ciOk").focus();
    $("ciForm").onsubmit = e => { e.preventDefault(); if(!waiverOk()) return; busy($("ciOk"), async () => {
      if(isDoc && st.fee && !(feeAmt() >= 0)){ toast("Enter the fee as a number, for example 1000", true); return; }
      const svcs = [...el.querySelectorAll("[data-cis]:checked")].map(c => ({service_id: c.dataset.cis, amount: amtOf(c.dataset.cis)}));
      if(svcs.some(x => !(x.amount > 0))){ toast("Check the service amounts", true); return; }
      const t = total(), method = t > 0 ? (el.querySelector("[name=cim]:checked")?.value || "cash") : "cash";
      const {data, error} = await sb.rpc("check_in_with_services", {p_patient: p.id, p_method: method, p_services: svcs, p_fee: st.fee,
        p_amount: isDoc && st.fee ? feeAmt() : null, p_waiver: st.waiver, p_ref: method !== "cash" ? ($("cimRef")?.value.trim() || null) : null});
      if(error){ fail(error, "Couldn’t check in"); return; }
      const r = Array.isArray(data) ? data[0] : data;
      if(typeof assignDoctor === "function") await assignDoctor(r.visit_id);
      result = {visit_id: r.visit_id, token: r.token, receipt_no: r.receipt_no, combined: true, amount: +r.total, method: r.method, items: r.items || [], paid_at: new Date().toISOString()};
      close();
      showSlip(p, result);
    }); };
  });
}
// The doctor answers a fee-waiver question (from the bell)
async function answerFeeWaiver(id){
  const {data: w, error} = await sb.from("fee_waivers").select("*, patients(full_name, mr_number)").eq("id", id).maybeSingle();
  if(error || !w){ toast("Couldn’t open the request", true); return; }
  if(w.status !== "requested"){ toast(w.status === "approved" || w.status === "used" ? "Already approved" : "Already declined"); return; }
  const {close} = showModal(`<h2 style="margin-top:0">Leave out the consultation fee?</h2>
    <p><b>${esc(w.patients?.full_name || "Patient")}</b> <span class="muted">${w.patients ? mr(w.patients.mr_number) : ""}</span><br>Reason: ${esc(w.reason)}<br><span class="muted">Asked ${clockTime(w.requested_at)}</span></p>
    <div class="actions"><button class="btn" id="fwYes">Approve</button><button class="btn danger" id="fwNo">Decline</button><button class="btn ghost" id="fwLater">Later</button></div>`, "Fee approval");
  $("fwLater").onclick = close;
  const go = ok => e => busy(e.currentTarget, async () => {
    const {error} = await sb.rpc("decide_fee_waiver", {p_id: id, p_approve: ok});
    if(error){ fail(error, "Couldn’t save"); return; }
    close(); toast(ok ? "Approved. Reception can check the patient in now." : "Declined");
  });
  $("fwYes").onclick = go(true); $("fwNo").onclick = go(false);
}
