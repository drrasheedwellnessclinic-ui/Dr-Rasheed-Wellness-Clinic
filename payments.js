/* Payments: the clinic's money in one place (doctor, reception, pharmacy).
   Today (cash book + closing my drawer) · Receipts · Online check · Refunds · Other charges · Expenses · Monthly statement.
   Database rules: supabase/payments.sql */

const PM = {tab: "today", period: "today", from: null, to: null, method: "", source: "", staff: "", q: "", ok: null, names: {}};
const PAY_LABEL = {cash: "Cash", jazzcash: "JazzCash", easypaisa: "Easypaisa", bank: "Bank transfer", card: "Card", online: "Online transfer"};
// what can be chosen when taking money (the older "online" only shows on old receipts)
const payMethods = () => PM.ok ? {cash: "Cash", jazzcash: "JazzCash", easypaisa: "Easypaisa", bank: "Bank transfer", card: "Card"} : {cash: "Cash", card: "Card", online: "Online transfer"};
const OTHER_KINDS = {dressing: "Dressing", injection: "Injection", nebulisation: "Nebulisation", procedure: "Minor procedure", ecg: "ECG", bp_sugar: "BP / sugar check",
  lab_sample: "Lab sample collection", certificate: "Medical certificate", daycare: "Daycare stay", walk_in_medicine: "Medicine (walk-in)", service: "Service", other: "Other"};
const EXP_CATS = {rent: "Rent", electricity: "Electricity", gas: "Gas", water: "Water", internet: "Internet / phone", medicine_purchase: "Medicine purchase",
  medical_supplies: "Medical supplies (gloves, syringes …)", lab_outsourcing: "Lab outsourcing", equipment: "Equipment", repairs: "Repairs", cleaning: "Cleaning",
  printing: "Printing / stationery", salaries: "Salaries", staff_food: "Staff tea / food", marketing: "Marketing", other: "Other"};
const SRC_LABEL = {consultation: "Consultation fee", medicines: "Medicines", other: "Other charges"};
const PAY_SETUP = `<p class="muted">Payments need a one-time setup: run <b>payments.sql</b> in Supabase (SQL Editor), then reload the app.</p>`;
const isPaySetupErr = e => e && /other_income|expenses|refund_requests|drawer_closings|drawer_summary|schema cache|does not exist|could not find/i.test(e.message || "");
const isOnlineM = m => m && m !== "cash";
const tsShort = ts => new Date(ts).toLocaleString("en-GB", {timeZone: CLINIC_TIME_ZONE, day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true});
const dayStartISO = d => new Date(`${d}T00:00:00+05:00`).toISOString();
const dayEndISO = d => new Date(`${addDays(d, 1)}T00:00:00+05:00`).toISOString();
const isDocP = () => S.me.role === "doctor";

async function checkPayments(){
  const [a, b] = await Promise.all([sb.from("other_income").select("id").limit(1), sb.from("receipts").select("id").limit(1)]);
  PM.ok = !a.error; PM.one = PM.ok && !b.error;   // one receipt per check-in (single-receipt.sql)
}
async function payNames(){
  if(Object.keys(PM.names).length) return;
  const {data} = await sb.from("profiles").select("id, full_name");
  (data || []).forEach(p => PM.names[p.id] = p.full_name);
  PM.names[S.me.id] = S.me.full_name;
}
const nameOf = id => PM.names[id] || (id === S.me.id ? S.me.full_name : "Staff");

// All money taken between two times, as one list
async function payLoad(fromISO, toISO){
  const [b, o] = await Promise.all([
    sb.from("bills").select(`id, receipt_no, kind, amount, method, status, paid_at, paid_by, visit_id, patient_id, txn_ref, proof_path, verified_at, refund_reason, patients(full_name, mr_number)${PM.one ? ", receipts(receipt_no)" : ""}`)
      .in("status", ["paid", "refunded"]).gt("amount", 0).gte("paid_at", fromISO).lt("paid_at", toISO).order("paid_at", {ascending: false}).limit(2000),
    PM.ok ? sb.from("other_income").select(`*, patients(full_name, mr_number)${PM.one ? ", receipts(receipt_no)" : ""}`).gte("received_at", fromISO).lt("received_at", toISO).order("received_at", {ascending: false}).limit(2000) : {data: []}
  ]);
  if(b.error) throw b.error;
  const rows = [
    ...(b.data || []).map(x => ({t: "bill", id: x.id, no: x.receipts?.receipt_no ? combinedNo(x.receipts.receipt_no) : String(x.receipt_no), at: x.paid_at, amount: +x.amount, method: x.method, by: x.paid_by, src: x.kind,
      what: SRC_LABEL[x.kind], who: x.patients?.full_name || "Patient", mrn: x.patients?.mr_number, patient_id: x.patient_id, visit_id: x.visit_id,
      ref: x.txn_ref, proof: x.proof_path, verified: x.verified_at, refunded: x.status === "refunded", refundWhy: x.refund_reason, raw: x})),
    ...((o.data || []).map(x => ({t: "other", id: x.id, no: x.receipts?.receipt_no ? combinedNo(x.receipts.receipt_no) : "C" + x.receipt_no, at: x.received_at, amount: +x.amount, method: x.method, by: x.received_by, src: "other",
      what: x.description || OTHER_KINDS[x.kind], kind: x.kind, who: x.patients?.full_name || "Walk-in", mrn: x.patients?.mr_number, patient_id: x.patient_id,
      ref: x.txn_ref, proof: x.proof_path, verified: x.verified_at, refunded: x.status === "refunded", refundWhy: x.refund_reason, raw: x})))
  ].sort((a, c) => c.at.localeCompare(a.at));
  // staff see the receipts they took; the doctor sees everything
  return isDocP() ? rows : rows.filter(r => r.by === S.me.id);
}
const live = rows => rows.filter(r => !r.refunded);
const sumOf = rows => rows.reduce((s, r) => s + r.amount, 0);
function groupSum(rows, key){ const o = {}; rows.forEach(r => { const k = typeof key === "function" ? key(r) : r[key]; o[k] = (o[k] || 0) + r.amount; }); return o; }
const payStat = (label, value, sub, tone = "") => `<div class="stat ${tone}"><span class="muted">${label}</span><b>${value}</b><span class="muted" style="font-size:.82rem">${sub}</span></div>`;
function payBars(items){
  const max = Math.max(1, ...items.map(i => i[1]));
  return `<div class="pbars">${items.sort((a, b) => b[1] - a[1]).map(([l, v]) => `<div><span>${esc(l)}</span><i><em style="width:${Math.max(3, v / max * 100)}%"></em></i><b>${money(v)}</b></div>`).join("")}</div>`;
}

/* ======== the page ======== */
async function renderPayments(){
  $("left").hidden = true; $("left").innerHTML = "";
  if(PM.ok == null) await checkPayments();
  const doc = isDocP();
  const tabs = [["today", "Today"], ["receipts", "Receipts"], ["online", "Online check"], ["refunds", "Refunds"], ["other", "Other charges"], ["expenses", "Expenses"], ...(doc ? [["statement", "Monthly statement"]] : [])];
  if(!tabs.some(t => t[0] === PM.tab)) PM.tab = "today";
  $("right").innerHTML = `<div class="panel"><div class="panel-head"><h2>Payments</h2></div>
    <div class="team-tabs" role="group" aria-label="Payments">${tabs.map(([k, l]) => `<button class="btn ghost small" data-pmt="${k}" aria-pressed="${PM.tab === k}">${l}<span class="pm-n" id="pmn-${k}"></span></button>`).join("")}</div>
    <div id="pmBody"><p class="muted">Loading…</p></div></div>`;
  $("right").querySelectorAll("[data-pmt]").forEach(b => b.onclick = () => { PM.tab = b.dataset.pmt; renderPayments(); });
  payBadges();
  await payNames().catch(() => {});
  const body = $("pmBody");
  if(!PM.ok && !["today", "receipts"].includes(PM.tab)){ body.innerHTML = PAY_SETUP; return; }
  try{ await ({today: pmToday, receipts: pmReceipts, online: pmOnline, refunds: pmRefunds, other: pmOther, expenses: pmExpenses, statement: pmStatement})[PM.tab](body); }
  catch(e){ body.innerHTML = isPaySetupErr(e) ? PAY_SETUP : `<p class="error-box">${esc(e.message || e)}</p>`; }
}
// counts on the tabs: refunds waiting, online payments not yet checked (doctor)
async function payBadges(){
  if(!PM.ok || !isDocP()) return;
  const since = new Date(Date.now() - 45 * 864e5).toISOString();
  const [r, b, o] = await Promise.all([
    sb.from("refund_requests").select("id", {count: "exact", head: true}).eq("status", "requested"),
    sb.from("bills").select("id", {count: "exact", head: true}).eq("status", "paid").not("method", "in", "(cash)").not("method", "is", null).is("verified_at", null).gte("paid_at", since),
    sb.from("other_income").select("id", {count: "exact", head: true}).eq("status", "paid").neq("method", "cash").is("verified_at", null).gte("received_at", since)
  ]);
  const set = (k, n) => { const e = $("pmn-" + k); if(e) e.textContent = n ? ` ${n}` : ""; };
  set("refunds", r.count || 0); set("online", (b.count || 0) + (o.count || 0));
}

/* ======== Today ======== */
async function pmToday(body){
  const t = today(), doc = isDocP();
  const rows = await payLoad(dayStartISO(t), dayEndISO(t)), got = live(rows);
  let exps = [];
  if(PM.ok){ const {data} = await sb.from("expenses").select("*").eq("spent_on", t).order("created_at", {ascending: false}); exps = data || []; }
  const total = sumOf(got), cash = sumOf(got.filter(r => r.method === "cash")), out = exps.reduce((s, e) => s + +e.amount, 0);
  body.innerHTML = `${PM.ok ? "" : PAY_SETUP}
    <div class="stats pm-stats">
      ${payStat(doc ? "Collected today" : "I collected today", money(total), `${got.length} receipt${got.length === 1 ? "" : "s"}`)}
      ${payStat("Cash", money(cash), "should be in the drawer")}
      ${payStat("Online", money(total - cash), "JazzCash · Easypaisa · bank · card")}
      ${payStat("Expenses", money(out), `${exps.length} today`, out ? "tone-red" : "")}
    </div>
    <div class="pm-grid">
      ${PM.ok && S.me.role !== "nurse" ? `<section class="pm-box" id="closeBox"><h3>Close my drawer</h3><p class="muted">Loading…</p></section>` : ""}
      <section class="pm-box"><h3>Today by type</h3>${got.length ? payBars(Object.entries(groupSum(got, "src")).map(([k, v]) => [SRC_LABEL[k], v])) : `<p class="muted">Nothing collected yet today.</p>`}
        ${got.length ? `<h3>By method</h3>${payBars(Object.entries(groupSum(got, "method")).map(([k, v]) => [PAY_LABEL[k] || k, v]))}` : ""}
        ${doc && got.length ? `<h3>By staff</h3>${payBars(Object.entries(groupSum(got, "by")).map(([k, v]) => [nameOf(k), v]))}` : ""}</section>
    </div>
    <div class="panel-head" style="margin-top:1rem"><h3 style="margin:0">Today’s receipts</h3><button class="btn ghost small" id="pmAll">All receipts</button></div>
    ${rows.length ? receiptTable(rows.slice(0, 15)) : `<p class="muted">No receipts yet today.</p>`}
    ${PM.ok ? `<section id="closingsBox" style="margin-top:1rem"></section>` : ""}`;
  $("pmAll").onclick = () => { PM.tab = "receipts"; PM.period = "today"; renderPayments(); };
  wireReceipts(body, rows);
  if($("closeBox")) drawCloseBox($("closeBox"));
  if($("closingsBox")) drawClosings($("closingsBox"));
}
async function drawCloseBox(box){
  const {data: s, error} = await sb.rpc("drawer_summary");
  if(error){ box.innerHTML = `<h3>Close my drawer</h3>${isPaySetupErr(error) ? PAY_SETUP : `<p class="error-box">${esc(error.message)}</p>`}`; return; }
  const cin = +s.cash_bills + +s.cash_other, cout = +s.expenses + +s.refunds;
  box.innerHTML = `<h3>Close my drawer</h3>
    <p class="muted" style="margin-top:0;font-size:.9rem">Since ${s.last_closed ? `your last closing at ${clockTime(s.last_closed)}` : "the start of today"}. Count the cash and enter it; the app works out what should be there.</p>
    <div class="cb">
      <label class="cb-row"><span>Cash in the drawer at the start</span><input id="cbOpen" type="number" min="0" step="1" value="0" inputmode="numeric"></label>
      <div class="cb-row"><span>+ Cash taken (${S.me.role === "pharmacist" ? "medicines" : S.me.role === "receptionist" ? "consultation fees" : "fees and medicines"})</span><b>${money(s.cash_bills)}</b></div>
      ${+s.cash_other ? `<div class="cb-row"><span>+ Cash other charges</span><b>${money(s.cash_other)}</b></div>` : ""}
      ${+s.expenses ? `<div class="cb-row"><span>− Expenses paid from the drawer</span><b>${money(s.expenses)}</b></div>` : ""}
      ${+s.refunds ? `<div class="cb-row"><span>− Cash refunds given back</span><b>${money(s.refunds)}</b></div>` : ""}
      <div class="cb-row cb-total"><span>Should be in the drawer</span><b id="cbExp"></b></div>
      <div class="cb-row muted"><span>Online (not in the drawer)</span><span>${money(s.online_in)}</span></div>
      <div class="cb-row muted"><span>Receipts</span><span>${s.receipts}</span></div>
    </div>
    <div class="grid g2" style="margin-top:.6rem"><div><label for="cbCount">Cash I counted</label><input id="cbCount" type="number" min="0" step="1" inputmode="numeric"></div>
      <div><label for="cbHand">Handed to the doctor / bank <span class="muted" style="font-weight:400">(optional)</span></label><input id="cbHand" type="number" min="0" step="1" inputmode="numeric"></div></div>
    <p class="cb-diff" id="cbDiff"></p>
    <label for="cbNote">Note <span class="muted" style="font-weight:400">(optional)</span></label><input id="cbNote" maxlength="200" placeholder="e.g. Rs 100 short, gave change from my pocket" autocomplete="off">
    <div class="actions"><button class="btn" id="cbGo">Close my drawer</button></div>`;
  const upd = () => {
    const exp = (+$("cbOpen").value || 0) + cin - cout; $("cbExp").textContent = money(exp);
    const c = $("cbCount").value === "" ? null : +$("cbCount").value, d = c == null ? null : c - exp;
    $("cbDiff").innerHTML = d == null ? "" : d === 0 ? `<span class="cb-ok">✓ Matches exactly</span>` : d < 0 ? `<span class="fee-due">Short by ${money(-d)}</span>` : `<span class="cb-extra">Extra ${money(d)}</span>`;
  };
  ["cbOpen", "cbCount"].forEach(id => $(id).oninput = upd); upd();
  $("cbGo").onclick = e => busy(e.currentTarget, async () => {
    if($("cbCount").value === ""){ toast("Count the cash and enter it first", true); $("cbCount").focus(); return; }
    const {data, error} = await sb.rpc("close_drawer", {p_counted: +$("cbCount").value, p_opening: +$("cbOpen").value || 0,
      p_handed: $("cbHand").value === "" ? null : +$("cbHand").value, p_note: val("cbNote") || null});
    if(error){ fail(error, "Couldn’t close the drawer"); return; }
    const d = +data.difference;
    toast(d === 0 ? "Drawer closed. Cash matches ✓" : d < 0 ? `Drawer closed. Cash short by ${money(-d)}` : `Drawer closed. Extra cash ${money(d)}`, d !== 0);
    renderPayments();
  });
}
async function drawClosings(box){
  const doc = isDocP();
  const {data, error} = await sb.from("drawer_closings").select("*").order("closed_at", {ascending: false}).limit(doc ? 30 : 10);
  if(error || !data.length){ box.innerHTML = ""; return; }
  box.innerHTML = `<h3>${doc ? "Drawer closings" : "My drawer closings"}</h3><div class="scroll"><table class="meds"><thead><tr><th>Closed</th>${doc ? "<th>By</th>" : ""}<th>Expected</th><th>Counted</th><th>Difference</th><th>Online</th><th>Handed over</th>${doc ? "<th></th>" : ""}</tr></thead>
    <tbody>${data.map(c => { const d = +c.difference; return `<tr><td>${tsShort(c.closed_at)}${c.note ? `<br><span class="muted">${esc(c.note)}</span>` : ""}</td>${doc ? `<td>${esc(nameOf(c.staff_id))}</td>` : ""}
      <td>${money(c.cash_expected)}</td><td>${money(c.cash_counted)}</td><td class="${d < 0 ? "fee-due" : d > 0 ? "cb-extra" : "cb-ok"}">${d === 0 ? "✓ 0" : (d > 0 ? "+" : "−") + money(Math.abs(d))}</td>
      <td>${money(c.online_in)}</td><td>${c.handed_over != null ? money(c.handed_over) : "–"}</td>
      ${doc ? `<td>${c.checked_at ? `<span class="muted">Checked ✓</span>` : `<button class="btn ghost small" data-dcchk="${c.id}">Mark checked</button>`}</td>` : ""}</tr>`; }).join("")}</tbody></table></div>`;
  box.querySelectorAll("[data-dcchk]").forEach(b => b.onclick = () => busy(b, async () => {
    const {error} = await sb.from("drawer_closings").update({checked_by: S.me.id, checked_at: new Date().toISOString()}).eq("id", b.dataset.dcchk);
    if(error){ fail(error, "Couldn’t save"); return; }
    b.outerHTML = `<span class="muted">Checked ✓</span>`;
  }));
}

/* ======== Receipts ======== */
const PERIODS = [["today", "Today"], ["yesterday", "Yesterday"], ["7", "Last 7 days"], ["month", "This month"], ["lastmonth", "Last month"], ["custom", "Dates…"]];
function periodRange(){
  const t = today();
  switch(PM.period){
    case "yesterday": return [addDays(t, -1), t];
    case "7": return [addDays(t, -6), addDays(t, 1)];
    case "month": return [t.slice(0, 8) + "01", addDays(t, 1)];
    case "lastmonth": { const d = new Date(t.slice(0, 8) + "01T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() - 1); const s = d.toISOString().slice(0, 10); return [s, t.slice(0, 8) + "01"]; }
    case "custom": return [PM.from || t, addDays(PM.to || t, 1)];
    default: return [t, addDays(t, 1)];
  }
}
async function pmReceipts(body){
  const [a, b] = periodRange();
  const rows = await payLoad(dayStartISO(a), dayStartISO(b));
  const q = PM.q.trim().toLowerCase();
  const list = rows.filter(r => (!PM.method || r.method === PM.method) && (!PM.source || r.src === PM.source) && (!PM.staff || r.by === PM.staff)
    && (!q || [r.who, mr(r.mrn), r.no, r.ref, r.what].some(x => String(x || "").toLowerCase().includes(q))));
  const staffIds = [...new Set(rows.map(r => r.by))];
  body.innerHTML = `<div class="picks">${PERIODS.map(([k, l]) => `<button type="button" class="pick" data-per="${k}" aria-pressed="${PM.period === k}">${l}</button>`).join("")}</div>
    ${PM.period === "custom" ? `<div class="actions" style="margin:.5rem 0"><input type="date" id="pmFrom" value="${PM.from || today()}" style="width:auto"> to <input type="date" id="pmTo" value="${PM.to || today()}" style="width:auto"><button class="btn ghost small" id="pmGo">Show</button></div>` : ""}
    <div class="pm-filters">
      <input id="pmQ" placeholder="Search name, MR, receipt no. or transaction ID" value="${esc(PM.q)}" autocomplete="off">
      <select id="pmSrc" aria-label="Type"><option value="">All types</option>${Object.entries(SRC_LABEL).map(([k, l]) => `<option value="${k}" ${PM.source === k ? "selected" : ""}>${l}</option>`).join("")}</select>
      <select id="pmMeth" aria-label="Method"><option value="">All methods</option>${Object.entries(PAY_LABEL).map(([k, l]) => `<option value="${k}" ${PM.method === k ? "selected" : ""}>${l}</option>`).join("")}</select>
      ${isDocP() ? `<select id="pmStaff" aria-label="Taken by"><option value="">Everyone</option>${staffIds.map(id => `<option value="${id}" ${PM.staff === id ? "selected" : ""}>${esc(nameOf(id))}</option>`).join("")}</select>` : ""}
    </div>
    <p class="pm-sum"><b>${money(sumOf(live(list)))}</b> from ${live(list).length} receipt${live(list).length === 1 ? "" : "s"}${list.some(r => r.refunded) ? ` · ${list.filter(r => r.refunded).length} refunded (not counted)` : ""}
      ${list.length ? `<button class="btn ghost small" id="pmCsv">Download CSV</button>` : ""}</p>
    ${list.length ? receiptTable(list) : `<p class="muted">No receipts for this choice.</p>`}`;
  body.querySelectorAll("[data-per]").forEach(x => x.onclick = () => { PM.period = x.dataset.per; renderPayments(); });
  if($("pmGo")) $("pmGo").onclick = () => { PM.from = $("pmFrom").value; PM.to = $("pmTo").value; renderPayments(); };
  let tm; $("pmQ").oninput = () => { clearTimeout(tm); tm = setTimeout(() => { PM.q = $("pmQ").value; pmReceipts(body).then(() => { const i = $("pmQ"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 350); };
  $("pmSrc").onchange = () => { PM.source = $("pmSrc").value; pmReceipts(body); };
  $("pmMeth").onchange = () => { PM.method = $("pmMeth").value; pmReceipts(body); };
  if($("pmStaff")) $("pmStaff").onchange = () => { PM.staff = $("pmStaff").value; pmReceipts(body); };
  if($("pmCsv")) $("pmCsv").onclick = () => downloadCSV(`Receipts ${a} to ${addDays(b, -1)}.csv`, [["Receipt", "Date", "Patient", "MR", "For", "Amount", "Method", "Transaction ID", "Checked", "Taken by", "Refunded"],
    ...list.map(r => [r.no, tsShort(r.at), r.who, r.mrn ? mr(r.mrn) : "", r.what, r.amount, PAY_LABEL[r.method] || r.method, r.ref || "", r.verified ? "yes" : "", nameOf(r.by), r.refunded ? "yes" : ""])]);
  wireReceipts(body, list);
}
// Items paid together at check-in share one receipt number: show them as one row
function groupReceipts(list){
  const out = [], seen = new Map();
  list.forEach(r => {
    if(!String(r.no).startsWith("RC-")){ out.push(r); return; }
    let g = seen.get(r.no);
    if(!g){ g = {...r, group: true, lines: [], amount: 0, what: ""}; seen.set(r.no, g); out.push(g); }
    g.lines.push(r);
    if(!r.refunded) g.amount += r.amount;
    g.what = g.lines.map(x => x.what).join(" + ");
    g.refunded = g.lines.every(x => x.refunded); g.partRefund = g.lines.some(x => x.refunded) && !g.refunded;
    g.verified = g.lines.every(x => x.verified); g.ref = g.ref || r.ref;
  });
  return out;
}
function receiptTable(list){
  list = groupReceipts(list);
  receiptTable.last = list;
  return `<div class="scroll"><table class="meds pm-t"><thead><tr><th>No.</th><th>Time</th><th>Patient</th><th>For</th><th>Method</th><th class="num">Amount</th>${isDocP() ? "<th>By</th>" : ""}</tr></thead><tbody>${list.map(r => `<tr class="${r.refunded ? "pm-refunded" : ""}" data-rc="${r.t}|${r.id}" tabindex="0">
    <td>${esc(r.no)}</td><td>${tsShort(r.at)}</td><td><b>${esc(r.who)}</b>${r.mrn ? `<br><span class="muted">${mr(r.mrn)}</span>` : ""}</td><td>${esc(r.what)}</td>
    <td>${esc(PAY_LABEL[r.method] || r.method || "")}${isOnlineM(r.method) ? (r.verified ? ` <span class="chip s-done">✓ checked</span>` : r.ref ? ` <span class="chip s-waiting">to check</span>` : ` <span class="chip s-out">no ID</span>`) : ""}</td>
    <td class="num">${r.refunded ? `<s>${money(r.group ? r.lines.reduce((s, x) => s + x.amount, 0) : r.amount)}</s> <span class="chip s-out">Refunded</span>` : money(r.amount)}${r.partRefund ? ` <span class="chip s-out">part refunded</span>` : ""}</td>${isDocP() ? `<td>${esc(nameOf(r.by))}</td>` : ""}</tr>`).join("")}</tbody></table></div>`;
}
function wireReceipts(box, rows){
  const shown = receiptTable.last || rows;
  box.querySelectorAll("[data-rc]").forEach(tr => {
    const open = () => { const [t, id] = tr.dataset.rc.split("|"); const r = shown.find(x => x.t === t && x.id === id) || rows.find(x => x.t === t && x.id === id); r?.group ? openCombined(r) : openReceiptPM(r); };
    tr.onclick = open; tr.onkeydown = e => { if(e.key === "Enter") open(); };
  });
}
async function openReceiptPM(r){
  if(!r) return;
  const doc = isDocP(), mineRecent = r.by === S.me.id && Date.now() - new Date(r.at) < 3 * 864e5, canProof = PM.ok && !r.refunded && (doc || mineRecent) && isOnlineM(r.method);
  const canRefund = PM.ok && !r.refunded && (doc || (S.me.role === "receptionist" && r.src !== "medicines") || (S.me.role === "pharmacist" && r.src !== "consultation"));
  const {el, close} = showModal(`<h2 style="margin-top:0">Receipt ${esc(r.no)}</h2>
    <div class="cb">
      <div class="cb-row"><span>Patient</span><b>${esc(r.who)}${r.mrn ? ` · ${mr(r.mrn)}` : ""}</b></div>
      <div class="cb-row"><span>For</span><b>${esc(r.what)}</b></div>
      <div class="cb-row"><span>Amount</span><b>${money(r.amount)}</b></div>
      <div class="cb-row"><span>Paid by</span><b>${esc(PAY_LABEL[r.method] || r.method)}</b></div>
      <div class="cb-row"><span>When</span><span>${tsShort(r.at)}</span></div>
      <div class="cb-row"><span>Taken by</span><span>${esc(nameOf(r.by))}</span></div>
      ${isOnlineM(r.method) ? `<div class="cb-row"><span>Transaction ID</span><b>${esc(r.ref || "–")}</b></div><div class="cb-row"><span>Checked against the account</span><span>${r.verified ? `✓ ${tsShort(r.verified)}` : "Not yet"}</span></div>` : ""}
      ${r.refunded ? `<div class="cb-row"><span>Refunded</span><b class="fee-due">${esc(r.refundWhy || "")}</b></div>` : ""}
    </div>
    ${canProof ? `<div class="grid g2" style="margin-top:.6rem"><div><label for="rpRef">Transaction ID</label><input id="rpRef" value="${esc(r.ref || "")}" maxlength="60" autocomplete="off"></div>
      <div><label>Screenshot</label><label class="btn ghost small lab-pick" style="margin-top:.2rem">${r.proof ? "Replace screenshot" : "Add screenshot"}<input type="file" id="rpFile" accept="image/*,application/pdf" hidden></label> <span class="muted" id="rpFileName"></span></div></div>` : ""}
    <div class="actions">
      ${canProof ? `<button class="btn" id="rpSave">Save</button>` : ""}
      ${r.proof ? `<button class="btn ghost" id="rpView">View screenshot</button>` : ""}
      ${doc && isOnlineM(r.method) && !r.refunded ? `<button class="btn ${r.verified ? "ghost" : ""}" id="rpVerify">${r.verified ? "Untick" : "✓ Checked in account"}</button>` : ""}
      <button class="btn ghost" id="rpPrint">Print receipt</button>
      ${canRefund ? `<button class="btn danger" id="rpRefund">${doc ? "Refund" : "Ask for refund"}</button>` : ""}
      <button class="btn ghost" id="rpClose">Close</button></div>`, "Receipt");
  $("rpClose").onclick = close;
  let file = null;
  if($("rpFile")) $("rpFile").onchange = e => { file = e.target.files[0] || null; $("rpFileName").textContent = file ? file.name : ""; };
  if($("rpSave")) $("rpSave").onclick = e => busy(e.currentTarget, async () => {
    let path = null;
    if(file){ path = await uploadProof(file); if(!path) return; }
    const {error} = await sb.rpc("set_payment_proof", {p_source: r.t === "bill" ? "bill" : "other", p_id: r.id, p_ref: val("rpRef") || null, p_proof: path});
    if(error){ fail(error, "Couldn’t save"); return; }
    close(); toast("Saved"); renderPayments();
  });
  if($("rpView")) $("rpView").onclick = () => viewProof(r.proof);
  if($("rpVerify")) $("rpVerify").onclick = e => busy(e.currentTarget, async () => {
    const {error} = await sb.rpc("verify_payment", {p_source: r.t === "bill" ? "bill" : "other", p_id: r.id, p_ok: !r.verified});
    if(error){ fail(error, "Couldn’t save"); return; }
    close(); toast(r.verified ? "Unticked" : "Marked as checked ✓"); renderPayments();
  });
  $("rpPrint").onclick = () => printPayReceipt(r);
  if($("rpRefund")) $("rpRefund").onclick = () => { close(); refundForm(r); };
}
// One check-in receipt with several items: open an item to check, add proof or refund it
function openCombined(g){
  const {close} = showModal(`<h2 style="margin-top:0">Receipt ${esc(g.no)}</h2>
    <p style="margin-top:0">${esc(g.who)}${g.mrn ? ` · ${mr(g.mrn)}` : ""} · ${tsShort(g.at)} · ${esc(PAY_LABEL[g.method] || g.method)}${g.ref ? ` · ${esc(g.ref)}` : ""}</p>
    <ul class="lab-list">${g.lines.map((x, i) => `<li><span><b>${esc(x.what)}</b>${x.refunded ? ` <span class="chip s-out">Refunded</span>` : ""}</span><span class="actions" style="margin:0"><b>${money(x.amount)}</b><button class="btn ghost small" data-cbl="${i}">Open</button></span></li>`).join("")}
      <li><span><b>Total</b></span><b>${money(g.amount)}</b></li></ul>
    <p class="muted" style="font-size:.88rem">To refund or check one item, open it.</p>
    <div class="actions"><button class="btn" id="cbPrint">Print receipt</button><button class="btn ghost" id="cbClose">Close</button></div>`, "Receipt");
  $("cbClose").onclick = close;
  document.querySelectorAll("[data-cbl]").forEach(b => b.onclick = () => { close(); openReceiptPM(g.lines[+b.dataset.cbl]); });
  $("cbPrint").onclick = () => printPayReceipt(g);
}
function refundForm(r){
  const doc = isDocP();
  const {close} = showModal(`<h2 style="margin-top:0">${doc ? "Refund" : "Ask for a refund"}: receipt ${esc(r.no)}</h2>
    <p style="margin-top:0">${esc(r.who)} · ${esc(r.what)} · <b>${money(r.amount)}</b> (${esc(PAY_LABEL[r.method] || r.method)})</p>
    <label for="rfWhy">Why is the money being returned?</label><textarea id="rfWhy" style="min-height:4rem" placeholder="e.g. Charged twice; patient left before being seen; wrong medicine billed"></textarea>
    <p class="muted" style="font-size:.88rem">${doc ? "The receipt is kept and marked refunded; it stops counting as income." : "The doctor approves it. Once approved, give the money back; the receipt is kept and marked refunded."}</p>
    <div class="actions"><button class="btn danger" id="rfGo">${doc ? "Refund now" : "Send to the doctor"}</button><button class="btn ghost" id="rfNo">Cancel</button></div>`, "Refund");
  $("rfNo").onclick = close;
  $("rfGo").onclick = e => busy(e.currentTarget, async () => {
    const why = val("rfWhy"); if(why.length < 3){ toast("Write the reason", true); return; }
    const {error} = await sb.rpc("request_refund", {p_source: r.t === "bill" ? "bill" : "other", p_id: r.id, p_reason: why});
    if(error){ fail(error, "Couldn’t save"); return; }
    close(); toast(doc ? "Refunded" : "Sent to the doctor for approval"); renderPayments();
  });
}
function printPayReceipt(r){
  printAs("Receipt", r.who, r.mrn ? mr(r.mrn) : "", r.no, new Date(r.at).toLocaleDateString("en-CA", {timeZone: CLINIC_TIME_ZONE}));
  doPrint(`${printHeader(null)}<div class="pm-print"><h2>Payment receipt</h2>
    <table><tr><td>Receipt no.</td><td><b>${esc(r.no)}</b></td></tr><tr><td>Date</td><td>${tsShort(r.at)}</td></tr>
    <tr><td>Patient</td><td>${esc(r.who)}${r.mrn ? ` (${mr(r.mrn)})` : ""}</td></tr>
    ${r.group ? r.lines.map(x => `<tr><td>${esc(x.what)}</td><td>${x.refunded ? "<s>" + money(x.amount) + "</s> refunded" : money(x.amount)}</td></tr>`).join("") + `<tr><td><b>Total</b></td><td><b>${money(r.amount)}</b></td></tr>`
      : `<tr><td>For</td><td>${esc(r.what)}</td></tr><tr><td>Amount</td><td><b>${money(r.amount)}</b></td></tr>`}<tr><td>Paid by</td><td>${esc(PAY_LABEL[r.method] || r.method)}${r.ref ? ` · ${esc(r.ref)}` : ""}</td></tr>
    ${r.refunded ? `<tr><td>Status</td><td><b>REFUNDED</b></td></tr>` : ""}</table>
    <p class="pm-print-foot">Received by ${esc(nameOf(r.by))} · ${esc(S.clinic.clinic_name)}</p></div>`);
}
async function uploadProof(file){
  const small = typeof labShrink === "function" ? await labShrink(file) : file;
  const ext = small.type === "application/pdf" ? "pdf" : small.type === "image/png" ? "png" : "jpg";
  const path = `${S.me.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const {error} = await sb.storage.from("payment-proofs").upload(path, small, {contentType: small.type || "image/jpeg"});
  if(error){ fail(error, "Couldn’t upload the screenshot"); return null; }
  return path;
}
async function viewProof(path){
  const {data, error} = await sb.storage.from("payment-proofs").createSignedUrl(path, 600);
  if(error || !data?.signedUrl){ toast("Couldn’t open the screenshot", true); return; }
  if(/\.pdf$/i.test(path)){ window.open(data.signedUrl, "_blank", "noopener"); return; }
  const {close} = showModal(`<img src="${esc(data.signedUrl)}" alt="Payment screenshot" class="lab-img"><div class="actions"><button class="btn ghost" id="vpClose">Close</button></div>`, "Screenshot");
  $("vpClose").onclick = close;
}
function downloadCSV(name, rows){
  const csv = rows.map(r => r.map(x => { const s = String(x ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(",")).join("\n");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + csv], {type: "text/csv"})); a.download = fileSafe(name.replace(/\.csv$/, "")) + ".csv"; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ======== Online check ======== */
async function pmOnline(body){
  const doc = isDocP(), from = new Date(Date.now() - 45 * 864e5);
  const rows = groupReceipts((await payLoad(from.toISOString(), new Date(Date.now() + 864e5).toISOString())).filter(r => isOnlineM(r.method) && !r.refunded));
  PM.onlineShow = PM.onlineShow || "todo";
  const list = PM.onlineShow === "todo" ? rows.filter(r => !r.verified) : rows;
  body.innerHTML = `<p class="muted" style="margin-top:0">${doc ? "Payments by JazzCash, Easypaisa, bank or card in the last 45 days. Check each against the account statement and tick it." : "Your payments by JazzCash, Easypaisa, bank or card. Add the transaction ID and a screenshot so the doctor can check them."}</p>
    <div class="picks"><button type="button" class="pick" data-os="todo" aria-pressed="${PM.onlineShow === "todo"}">Not checked yet (${rows.filter(r => !r.verified).length})</button><button type="button" class="pick" data-os="all" aria-pressed="${PM.onlineShow === "all"}">All (${rows.length})</button></div>
    ${list.length ? `<ul class="fb-list" style="margin-top:.6rem">${list.map(r => `<li><div class="fb-line"><b>${money(r.amount)}</b><span class="chip ${r.verified ? "s-done" : "s-waiting"}">${r.verified ? "✓ Checked" : "To check"}</span><span>${esc(PAY_LABEL[r.method] || r.method)}</span><span class="muted">${tsShort(r.at)} · receipt ${esc(r.no)}</span></div>
      <p style="margin:.35rem 0">${esc(r.who)} · ${esc(r.what)} · taken by ${esc(nameOf(r.by))}<br>Transaction ID: <b>${esc(r.ref || "not added")}</b></p>
      <div class="actions" style="margin:0">${r.proof ? `<button class="btn ghost small" data-ovw="${r.t}|${r.id}">View screenshot</button>` : ""}
        ${doc ? `<button class="btn small ${r.verified ? "ghost" : ""}" data-ovf="${r.t}|${r.id}">${r.verified ? "Untick" : "✓ Checked in account"}</button>` : ""}
        <button class="btn ghost small" data-ood="${r.t}|${r.id}">Open receipt</button></div></li>`).join("")}</ul>`
      : `<p class="muted">${PM.onlineShow === "todo" ? "Everything is checked ✓" : "No online payments in the last 45 days."}</p>`}`;
  const find = k => { const [t, id] = k.split("|"); return list.find(r => r.t === t && r.id === id); };
  body.querySelectorAll("[data-os]").forEach(b => b.onclick = () => { PM.onlineShow = b.dataset.os; pmOnline(body); });
  body.querySelectorAll("[data-ovw]").forEach(b => b.onclick = () => viewProof(find(b.dataset.ovw).proof));
  body.querySelectorAll("[data-ood]").forEach(b => b.onclick = () => { const r = find(b.dataset.ood); r.group ? openCombined(r) : openReceiptPM(r); });
  body.querySelectorAll("[data-ovf]").forEach(b => b.onclick = () => busy(b, async () => {
    const r = find(b.dataset.ovf);
    for(const x of r.group ? r.lines : [r]){   // one payment at check-in: tick all its items together
      const {error} = await sb.rpc("verify_payment", {p_source: x.t === "bill" ? "bill" : "other", p_id: x.id, p_ok: !r.verified});
      if(error){ fail(error, "Couldn’t save"); return; }
    }
    pmOnline(body); payBadges();
  }));
}

/* ======== Refunds ======== */
async function pmRefunds(body){
  const doc = isDocP();
  const {data, error} = await sb.from("refund_requests").select("*").order("requested_at", {ascending: false}).limit(200);
  if(error) throw error;
  const wait = data.filter(x => x.status === "requested"), done = data.filter(x => x.status !== "requested");
  const line = x => `<div class="fb-line"><b>${money(x.amount)}</b><span class="chip ${x.status === "approved" ? "s-out" : x.status === "declined" ? "s-none" : "s-waiting"}">${x.status === "approved" ? "Refunded" : x.status === "declined" ? "Declined" : "Waiting for the doctor"}</span>
      <span class="muted">receipt ${x.source === "other" ? "C" : ""}${x.receipt_no} · ${esc(PAY_LABEL[x.method] || x.method || "")} · paid ${x.paid_at ? tsShort(x.paid_at) : ""}</span></div>
    <p style="margin:.35rem 0">${esc(x.patient_name || "Walk-in")} · ${esc(x.what || "")}<br><b>Reason:</b> ${esc(x.reason)}<br><span class="muted">Asked by ${esc(nameOf(x.requested_by))}, ${tsShort(x.requested_at)}${x.decided_at ? ` · decided ${tsShort(x.decided_at)}` : ""}${x.decision_note ? ` · ${esc(x.decision_note)}` : ""}</span></p>`;
  body.innerHTML = `<p class="muted" style="margin-top:0">${doc ? "Reception and pharmacy ask here before giving money back. Approved receipts are kept and marked refunded; they stop counting as income." : "To return money, open the receipt (Receipts tab) and tap “Ask for refund”. The doctor approves it here."}</p>
    <h3>Waiting${wait.length ? ` (${wait.length})` : ""}</h3>
    ${wait.length ? `<ul class="fb-list">${wait.map(x => `<li class="fresh">${line(x)}${doc ? `<div class="actions" style="margin:0"><button class="btn danger small" data-rfok="${x.id}">Approve refund</button><button class="btn ghost small" data-rfno="${x.id}">Decline</button></div>` : ""}</li>`).join("")}</ul>` : `<p class="muted">Nothing waiting.</p>`}
    ${done.length ? `<h3>Decided</h3><ul class="fb-list">${done.map(x => `<li>${line(x)}</li>`).join("")}</ul>` : ""}`;
  const decide = (id, ok) => {
    const {close} = showModal(`<h2 style="margin-top:0">${ok ? "Approve this refund?" : "Decline this refund?"}</h2>
      <label for="rdNote">Note <span class="muted" style="font-weight:400">(optional)</span></label><input id="rdNote" autocomplete="off">
      <div class="actions"><button class="btn ${ok ? "danger" : ""}" id="rdGo">${ok ? "Approve refund" : "Decline"}</button><button class="btn ghost" id="rdNo">Cancel</button></div>`, "Refund");
    $("rdNo").onclick = close;
    $("rdGo").onclick = e => busy(e.currentTarget, async () => {
      const {error} = await sb.rpc("decide_refund", {p_id: id, p_approve: ok, p_note: val("rdNote") || null});
      if(error){ fail(error, "Couldn’t save"); return; }
      close(); toast(ok ? "Refund approved" : "Refund declined"); renderPayments();
    });
  };
  body.querySelectorAll("[data-rfok]").forEach(b => b.onclick = () => decide(b.dataset.rfok, true));
  body.querySelectorAll("[data-rfno]").forEach(b => b.onclick = () => decide(b.dataset.rfno, false));
}

/* ======== Other charges ======== */
async function pmOther(body){
  const t = today(), {data, error} = await sb.from("other_income").select("*, patients(full_name, mr_number)").gte("received_at", dayStartISO(addDays(t, -6))).order("received_at", {ascending: false});
  if(error) throw error;
  const methods = payMethods();
  let patient = null, kind = "dressing";
  body.innerHTML = `<div class="pm-form">
      <h3 style="margin-top:0">Take a payment for something else</h3>
      <div class="picks" id="ocKinds">${Object.entries(OTHER_KINDS).filter(([k]) => k !== "service").map(([k, l]) => `<button type="button" class="pick" data-ock="${k}" aria-pressed="${k === kind}">${l}</button>`).join("")}</div>
      <div class="grid g2" style="margin-top:.6rem">
        <div><label for="ocAmt">Amount (Rs)</label><input id="ocAmt" type="number" min="1" step="1" inputmode="numeric"></div>
        <div><label for="ocMeth">Paid by</label><select id="ocMeth">${Object.entries(methods).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></div>
        <div><label for="ocDesc">Details <span class="muted" style="font-weight:400">(optional)</span></label><input id="ocDesc" maxlength="200" placeholder="e.g. Dressing, left foot" autocomplete="off"></div>
        <div id="ocRefBox" hidden><label for="ocRef">Transaction ID</label><input id="ocRef" maxlength="60" autocomplete="off"></div>
      </div>
      <label for="ocPat" style="margin-top:.6rem">Patient <span class="muted" style="font-weight:400">(optional: name or MR number; leave empty for a walk-in)</span></label>
      <input id="ocPat" autocomplete="off" placeholder="Search patient"><div id="ocPatList" class="pm-patlist"></div>
      <div class="actions"><button class="btn" id="ocGo">Payment received</button></div></div>
    <h3>Last 7 days${isDocP() ? "" : " (taken by me)"}</h3>
    ${data.length ? receiptTable(data.map(x => ({t: "other", id: x.id, no: "C" + x.receipt_no, at: x.received_at, amount: +x.amount, method: x.method, by: x.received_by, src: "other",
      what: x.description || OTHER_KINDS[x.kind], who: x.patients?.full_name || "Walk-in", mrn: x.patients?.mr_number, ref: x.txn_ref, proof: x.proof_path, verified: x.verified_at, refunded: x.status === "refunded", refundWhy: x.refund_reason}))) : `<p class="muted">Nothing yet.</p>`}`;
  const list = data.map(x => ({t: "other", id: x.id, no: "C" + x.receipt_no, at: x.received_at, amount: +x.amount, method: x.method, by: x.received_by, src: "other",
    what: x.description || OTHER_KINDS[x.kind], who: x.patients?.full_name || "Walk-in", mrn: x.patients?.mr_number, ref: x.txn_ref, proof: x.proof_path, verified: x.verified_at, refunded: x.status === "refunded", refundWhy: x.refund_reason}));
  wireReceipts(body, list);
  body.querySelectorAll("[data-ock]").forEach(b => b.onclick = () => { kind = b.dataset.ock; body.querySelectorAll("[data-ock]").forEach(x => x.setAttribute("aria-pressed", x === b)); });
  $("ocMeth").onchange = () => { $("ocRefBox").hidden = $("ocMeth").value === "cash"; };
  let tm;
  $("ocPat").oninput = () => { patient = null; clearTimeout(tm); tm = setTimeout(async () => {
    const q = $("ocPat").value.trim(); if(q.length < 2){ $("ocPatList").innerHTML = ""; return; }
    const f = searchFilter(q); if(!f) return;
    const ids = await searchIds(q);
    let qq = sb.from("patients").select("id, full_name, mr_number").limit(6);
    qq = ids ? qq.in("id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]) : qq.or(f);
    const {data: found} = await qq.order("full_name");
    const ps = found || [];
    $("ocPatList").innerHTML = ps.map(p => `<button type="button" class="pick" data-ocp="${p.id}">${esc(p.full_name)} · ${mr(p.mr_number)}</button>`).join("") || `<span class="muted">No match</span>`;
    $("ocPatList").querySelectorAll("[data-ocp]").forEach(x => x.onclick = () => { patient = ps.find(p => p.id === x.dataset.ocp); $("ocPat").value = `${patient.full_name} · ${mr(patient.mr_number)}`; $("ocPatList").innerHTML = ""; });
  }, 300); };
  $("ocGo").onclick = e => busy(e.currentTarget, async () => {
    const amt = +$("ocAmt").value; if(!(amt > 0)){ toast("Enter the amount", true); $("ocAmt").focus(); return; }
    const m = $("ocMeth").value;
    const {data: row, error: er} = await sb.from("other_income").insert({kind, description: val("ocDesc") || null, amount: amt, method: m, patient_id: patient?.id || null,
      txn_ref: m !== "cash" ? val("ocRef") || null : null}).select("*").single();
    if(er){ fail(er, "Couldn’t save"); return; }
    toast(`Received ${money(amt)} · receipt C${row.receipt_no}`);
    const r = {t: "other", id: row.id, no: "C" + row.receipt_no, at: row.received_at, amount: +row.amount, method: row.method, by: row.received_by, src: "other",
      what: row.description || OTHER_KINDS[row.kind], who: patient?.full_name || "Walk-in", mrn: patient?.mr_number, ref: row.txn_ref};
    const {close} = showModal(`<h2 style="margin-top:0">Payment received ✓</h2><p>${money(amt)} · ${esc(r.what)} · receipt ${esc(r.no)}</p>
      <div class="actions"><button class="btn" id="ocPr">Print receipt</button><button class="btn ghost" id="ocOk">Done</button></div>`, "Received");
    $("ocPr").onclick = () => { close(); printPayReceipt(r); };
    $("ocOk").onclick = close;
    pmOther(body);
  });
}

/* ======== Expenses ======== */
async function pmExpenses(body){
  const t = today(), doc = isDocP(), from = doc ? t.slice(0, 8) + "01" : addDays(t, -6);
  const {data, error} = await sb.from("expenses").select("*").gte("spent_on", from).order("spent_on", {ascending: false}).order("created_at", {ascending: false});
  if(error) throw error;
  const methods = payMethods(); delete methods.online;
  body.innerHTML = `<div class="pm-form"><h3 style="margin-top:0">Add an expense</h3>
      <div class="grid g2">
        <div><label for="exCat">What for</label><select id="exCat">${Object.entries(EXP_CATS).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></div>
        <div><label for="exAmt">Amount (Rs)</label><input id="exAmt" type="number" min="1" step="1" inputmode="numeric"></div>
        <div><label for="exMeth">Paid by</label><select id="exMeth">${Object.entries(methods).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></div>
        <div><label for="exOn">Date</label><input id="exOn" type="date" value="${t}" max="${t}" ${doc ? "" : "disabled"}></div>
      </div>
      <label class="tick" style="margin-top:.6rem"><input type="checkbox" id="exDrawer" checked> Paid from my cash drawer</label>
      <label for="exNote" style="margin-top:.4rem">Note <span class="muted" style="font-weight:400">(optional)</span></label><input id="exNote" maxlength="300" placeholder="e.g. LESCO bill November, 2 boxes of gloves" autocomplete="off">
      <div class="actions"><label class="btn ghost small lab-pick">Photo of the bill<input type="file" id="exFile" accept="image/*,application/pdf" hidden></label><span class="muted" id="exFileName"></span><button class="btn" id="exGo">Save expense</button></div></div>
    <h3>${doc ? "This month" : "Last 7 days (mine)"} · ${money(data.reduce((s, e) => s + +e.amount, 0))}</h3>
    ${doc && data.length ? payBars(Object.entries(data.reduce((o, e) => (o[EXP_CATS[e.category]] = (o[EXP_CATS[e.category]] || 0) + +e.amount, o), {}))) : ""}
    ${data.length ? `<div class="scroll"><table class="meds pm-t"><thead><tr><th>Date</th><th>What for</th><th class="num">Amount</th><th>Paid</th><th>Note</th>${doc ? "<th>By</th>" : ""}<th></th></tr></thead><tbody>${data.map(e => {
      const canDel = doc || (e.created_by === S.me.id && Date.now() - new Date(e.created_at) < 864e5);
      return `<tr><td>${fmtDate(e.spent_on)}</td><td>${esc(EXP_CATS[e.category] || e.category)}</td><td class="num">${money(e.amount)}</td><td>${esc(PAY_LABEL[e.method] || e.method)}${e.from_drawer && e.method === "cash" ? " · drawer" : ""}</td>
        <td>${esc(e.note || "")}${e.bill_path ? ` <button class="btn ghost small" data-exv="${esc(e.bill_path)}">Bill</button>` : ""}</td>${doc ? `<td>${esc(nameOf(e.created_by))}</td>` : ""}
        <td>${canDel ? `<button class="btn ghost small" data-exdel="${e.id}">Delete</button>` : ""}</td></tr>`; }).join("")}</tbody></table></div>` : `<p class="muted">No expenses yet.</p>`}`;
  let file = null;
  $("exFile").onchange = e => { file = e.target.files[0] || null; $("exFileName").textContent = file ? file.name : ""; };
  $("exMeth").onchange = () => { $("exDrawer").disabled = $("exMeth").value !== "cash"; if($("exDrawer").disabled) $("exDrawer").checked = false; };
  if(doc){ $("exDrawer").checked = false; }
  body.querySelectorAll("[data-exv]").forEach(b => b.onclick = () => viewProof(b.dataset.exv));
  body.querySelectorAll("[data-exdel]").forEach(b => b.onclick = () => busy(b, async () => {
    const {error} = await sb.from("expenses").delete().eq("id", b.dataset.exdel);
    if(error){ fail(error, "Couldn’t delete"); return; } toast("Expense deleted"); pmExpenses(body);
  }));
  $("exGo").onclick = e => busy(e.currentTarget, async () => {
    const amt = +$("exAmt").value; if(!(amt > 0)){ toast("Enter the amount", true); $("exAmt").focus(); return; }
    let path = null; if(file){ path = await uploadProof(file); if(!path) return; }
    const {error} = await sb.from("expenses").insert({category: $("exCat").value, amount: amt, method: $("exMeth").value, from_drawer: $("exDrawer").checked && $("exMeth").value === "cash",
      spent_on: $("exOn").value || t, note: val("exNote") || null, bill_path: path});
    if(error){ fail(error, "Couldn’t save the expense"); return; }
    toast(`Expense saved: ${money(amt)}`); pmExpenses(body);
  });
}

/* ======== Monthly statement (doctor) ======== */
async function pmStatement(body){
  PM.month = PM.month || today().slice(0, 7);
  const ym = PM.month, first = ym + "-01", next = (() => { const d = new Date(first + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10); })();
  const rows = await payLoad(dayStartISO(first), dayStartISO(next)), got = live(rows), refunded = rows.filter(r => r.refunded);
  const {data: exps, error} = await sb.from("expenses").select("*").gte("spent_on", first).lt("spent_on", next);
  if(error) throw error;
  const inc = sumOf(got), out = exps.reduce((s, e) => s + +e.amount, 0), net = inc - out;
  const bySrc = groupSum(got, "src"), byM = groupSum(got, "method"), byCat = exps.reduce((o, e) => (o[e.category] = (o[e.category] || 0) + +e.amount, o), {});
  const days = {}; got.forEach(r => { const d = new Date(r.at).toLocaleDateString("en-CA", {timeZone: CLINIC_TIME_ZONE}); (days[d] = days[d] || {inc: 0, n: 0}).inc += r.amount; days[d].n++; });
  exps.forEach(e => { (days[e.spent_on] = days[e.spent_on] || {inc: 0, n: 0}).out = (days[e.spent_on].out || 0) + +e.amount; });
  const dl = Object.keys(days).sort();
  const label = monthLabel(ym);
  body.innerHTML = `<div class="actions" style="margin:0 0 .8rem;align-items:center"><label for="stM" class="muted" style="margin:0">Month</label><input type="month" id="stM" value="${ym}" max="${today().slice(0, 7)}" style="width:auto">
      <button class="btn ghost small" id="stPrint">Print statement</button><button class="btn ghost small" id="stCsv">Download CSV</button></div>
    <div class="stats pm-stats">${payStat("Income", money(inc), `${got.length} receipt${got.length === 1 ? "" : "s"}`)}${payStat("Expenses", money(out), `${exps.length} entr${exps.length === 1 ? "y" : "ies"}`, out ? "tone-red" : "")}
      ${payStat(net >= 0 ? "Profit" : "Loss", money(Math.abs(net)), "income − expenses", net < 0 ? "tone-red" : "")}${payStat("Refunded", money(sumOf(refunded)), `${refunded.length} receipt${refunded.length === 1 ? "" : "s"}`)}</div>
    <div class="pm-grid">
      <section class="pm-box"><h3>Income by type</h3>${inc ? payBars(Object.entries(bySrc).map(([k, v]) => [SRC_LABEL[k], v])) : `<p class="muted">No income.</p>`}
        ${got.some(r => r.src === "other") ? `<h3>Other charges</h3>${payBars(Object.entries(groupSum(got.filter(r => r.src === "other"), r => OTHER_KINDS[r.kind || r.raw?.kind] || "Other")))}` : ""}
        ${inc ? `<h3>By method</h3>${payBars(Object.entries(byM).map(([k, v]) => [PAY_LABEL[k] || k, v]))}` : ""}</section>
      <section class="pm-box"><h3>Expenses</h3>${out ? payBars(Object.entries(byCat).map(([k, v]) => [EXP_CATS[k] || k, v])) : `<p class="muted">No expenses.</p>`}</section>
    </div>
    <h3>Day by day</h3>
    ${dl.length ? `<div class="scroll"><table class="meds pm-t"><thead><tr><th>Date</th><th class="num">Receipts</th><th class="num">Income</th><th class="num">Expenses</th><th class="num">Net</th></tr></thead><tbody>${dl.map(d => `<tr><td>${fmtDate(d)}</td><td class="num">${days[d].n}</td><td class="num">${money(days[d].inc)}</td><td class="num">${days[d].out ? money(days[d].out) : "–"}</td><td class="num">${money(days[d].inc - (days[d].out || 0))}</td></tr>`).join("")}</tbody>
      <tfoot><tr><td><b>Total</b></td><td class="num"><b>${got.length}</b></td><td class="num"><b>${money(inc)}</b></td><td class="num"><b>${money(out)}</b></td><td class="num"><b>${money(net)}</b></td></tr></tfoot></table></div>` : `<p class="muted">Nothing this month.</p>`}`;
  $("stM").onchange = () => { if($("stM").value){ PM.month = $("stM").value; pmStatement(body); } };
  $("stCsv").onclick = () => downloadCSV(`Statement ${label}.csv`, [["Date", "Receipts", "Income", "Expenses", "Net"], ...dl.map(d => [d, days[d].n, days[d].inc, days[d].out || 0, days[d].inc - (days[d].out || 0)]), ["Total", got.length, inc, out, net]]);
  $("stPrint").onclick = () => { printAs("Monthly statement", label); doPrint(`${printHeader(null)}<div class="pm-print"><h2>Monthly statement: ${esc(label)}</h2>
    <table><tr><td>Income</td><td><b>${money(inc)}</b></td></tr>${Object.entries(bySrc).map(([k, v]) => `<tr><td>&nbsp;&nbsp;${SRC_LABEL[k]}</td><td>${money(v)}</td></tr>`).join("")}
    <tr><td>Expenses</td><td><b>${money(out)}</b></td></tr>${Object.entries(byCat).map(([k, v]) => `<tr><td>&nbsp;&nbsp;${esc(EXP_CATS[k] || k)}</td><td>${money(v)}</td></tr>`).join("")}
    <tr><td><b>${net >= 0 ? "Profit" : "Loss"}</b></td><td><b>${money(Math.abs(net))}</b></td></tr>${refunded.length ? `<tr><td>Refunded (not in income)</td><td>${money(sumOf(refunded))}</td></tr>` : ""}</table>
    <h3>By method</h3><table>${Object.entries(byM).map(([k, v]) => `<tr><td>${esc(PAY_LABEL[k] || k)}</td><td>${money(v)}</td></tr>`).join("")}</table>
    <h3>Day by day</h3><table><tr><th align="left">Date</th><th align="right">Income</th><th align="right">Expenses</th><th align="right">Net</th></tr>${dl.map(d => `<tr><td>${fmtDate(d)}</td><td align="right">${money(days[d].inc)}</td><td align="right">${days[d].out ? money(days[d].out) : "–"}</td><td align="right">${money(days[d].inc - (days[d].out || 0))}</td></tr>`).join("")}</table></div>`); };
}

/* ======== taking money: method + transaction ID helpers used by check-in and pharmacy ======== */
function methodPicker(name, current = "cash"){
  return `<fieldset class="paidby"><legend>Paid by</legend>${Object.entries(payMethods()).map(([k, l]) => `<label><input type="radio" name="${name}" value="${k}" ${k === current ? "checked" : ""}> ${l}</label>`).join("")}</fieldset>
    ${PM.ok ? `<div class="pm-ref" data-refbox="${name}" hidden><label for="${name}Ref">Transaction ID <span class="muted" style="font-weight:400">(optional)</span></label><input id="${name}Ref" maxlength="60" autocomplete="off" placeholder="from the JazzCash / Easypaisa / bank message"></div>` : ""}`;
}
function wireMethodPicker(root, name){
  const box = root.querySelector(`[data-refbox="${name}"]`); if(!box) return;
  const sync = () => { box.hidden = (root.querySelector(`[name=${name}]:checked`)?.value || "cash") === "cash"; };
  root.querySelectorAll(`[name=${name}]`).forEach(r => r.onchange = sync); sync();
}
async function attachTxnRef(billQuery, ref){
  if(!PM.ok || !ref) return;
  const {data} = await billQuery;
  if(data?.id) await sb.rpc("set_payment_proof", {p_source: "bill", p_id: data.id, p_ref: ref, p_proof: null});
}
