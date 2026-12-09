/* Clinic analysis (doctor only).
   Reads visits, payments, follow-ups and stock for a period, compares it with the period
   before, and says what is going well, what needs attention and what to do next.
   Everything is worked out in the browser from the doctor's own data. */

const ANA = {per: "30", cache: new Map()};
const ANA_PERIODS = [["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"], ["m", "This month"]];
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const anaAdd = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const anaDayIso = iso => new Date(iso + "T00:00:00+05:00").toISOString();        // midnight at the clinic (Pakistan time)
const anaLocal = ts => new Date(ts).toLocaleString("en-CA", {timeZone: CLINIC_TIME_ZONE, hour12: false});
const anaDate = ts => anaLocal(ts).slice(0, 10);
const anaHour = ts => +new Date(ts).toLocaleString("en-GB", {timeZone: CLINIC_TIME_ZONE, hour: "2-digit", hour12: false}) % 24;
const anaWd = iso => new Date(iso + "T00:00:00Z").getUTCDay();
const anaPct = (a, b) => b ? Math.round((a - b) / b * 100) : 0;
const anaMins = (a, b) => (new Date(b) - new Date(a)) / 60000;
const hourLabel = h => `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`;
const shortDate = iso => new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", {day: "numeric", month: "short", timeZone: "UTC"});

function anaRange(per){
  const t = today();
  if(per === "m"){
    const from = t.slice(0, 8) + "01", n = +t.slice(8, 10);
    const prevFrom = anaAdd(from, -1).slice(0, 8) + "01", prevEnd = anaAdd(from, -1);
    const prevTo = anaAdd(prevFrom, n - 1) > prevEnd ? prevEnd : anaAdd(prevFrom, n - 1);
    return {from, to: t, prevFrom, prevTo, label: "This month", vs: `the same days of ${new Date(prevFrom + "T00:00:00Z").toLocaleDateString("en-GB", {month: "long", timeZone: "UTC"})}`};
  }
  const n = +per, from = anaAdd(t, -(n - 1)), prevTo = anaAdd(from, -1);
  return {from, to: t, prevFrom: anaAdd(from, -n), prevTo, label: ANA_PERIODS.find(p => p[0] === per)[1], vs: `the ${n} days before`};
}
async function anaFetchAll(build){
  const out = [];
  for(let f = 0; ; f += 1000){
    const {data, error} = await build().range(f, f + 999);
    if(error) throw error;
    out.push(...data);
    if(data.length < 1000) return out;
  }
}
// Everything the page needs, for this period and the one before
async function loadAnalysis(per){
  const hit = ANA.cache.get(per);
  if(hit && Date.now() - hit.at < 5 * 60000) return hit.res;
  const r = anaRange(per), origin = anaAdd(r.prevFrom, -120);
  let visits, timed = true;
  try{ visits = await anaFetchAll(() => sb.from("visits").select("id, patient_id, visit_date, created_at, status, diagnosis, follow_up, discharged_at, seen_at, dispensed_at").gte("visit_date", origin).order("visit_date")); }
  catch(_){ timed = false; visits = await anaFetchAll(() => sb.from("visits").select("id, patient_id, visit_date, created_at, status, diagnosis, follow_up").gte("visit_date", origin).order("visit_date")); }
  const soft = q => Promise.resolve(q).then(x => x.error ? [] : (x.data || []), () => []);   // a table that isn't set up just counts as empty
  const [newPts, bills, contacts, wa, moves] = await Promise.all([
    soft(sb.from("patients").select("id, created_at").gte("created_at", anaDayIso(r.prevFrom))),
    S.billsOk ? anaFetchAll(() => sb.from("bills").select("kind, amount, method, paid_at, items").eq("status", "paid").gte("paid_at", anaDayIso(r.prevFrom))).catch(() => []) : [],
    soft(sb.from("follow_up_contacts").select("visit_id, contacted_at").gte("contacted_at", anaDayIso(origin))),
    soft(sb.from("whatsapp_messages").select("patient_id, sent_at").gte("sent_at", anaDayIso(origin))),
    S.stockOk ? soft(sb.from("stock_moves").select("medicine_id, change, reason, created_at").gte("created_at", anaDayIso(r.prevFrom)).order("created_at")) : []]);
  if(S.stockOk) await loadMeds();
  const res = anaCompute(r, {visits, timed, newPts, bills, contacts, wa, moves, meds: S.stockOk ? [...S.medInfo.values()] : []});
  ANA.cache.set(per, {at: Date.now(), res});
  return res;
}

function anaPeriod(d, from, to){
  const inP = x => x >= from && x <= to;
  const vs = d.visits.filter(v => inP(v.visit_date));
  const newIds = new Set(d.newPts.filter(p => inP(anaDate(p.created_at))).map(p => p.id));
  const bills = d.bills.filter(b => inP(anaDate(b.paid_at)));
  const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);
  const fees = sum(bills.filter(b => b.kind === "consultation"), b => +b.amount), meds = sum(bills.filter(b => b.kind === "medicines"), b => +b.amount);
  const waits = d.timed ? vs.filter(v => v.seen_at && v.created_at).map(v => ({v, m: anaMins(v.created_at, v.seen_at)})).filter(x => x.m >= 0 && x.m <= 360) : [];
  // Follow-ups due in this period: did the patient come back within 3 days either side?
  const byPatient = new Map(); d.visits.forEach(v => (byPatient.get(v.patient_id) || byPatient.set(v.patient_id, []).get(v.patient_id)).push(v));
  const contacted = new Set(d.contacts.map(c => c.visit_id));
  const fu = {back: 0, missed: 0, missedNoReminder: 0, open: 0, reminded: 0, due: 0};
  d.visits.filter(v => v.follow_up && inP(v.follow_up) && v.follow_up > v.visit_date).forEach(v => {
    fu.due++;
    const lo = anaAdd(v.follow_up, -3), hi = anaAdd(v.follow_up, 3);
    const came = (byPatient.get(v.patient_id) || []).some(x => x.id !== v.id && x.visit_date > v.visit_date && x.visit_date >= lo && x.visit_date <= hi);
    const reminded = contacted.has(v.id) || d.wa.some(w => w.patient_id === v.patient_id && anaDate(w.sent_at) >= v.visit_date && anaDate(w.sent_at) <= hi);
    if(reminded) fu.reminded++;
    if(came) fu.back++;
    else if(hi >= today()) fu.open++;
    else { fu.missed++; if(!reminded) fu.missedNoReminder++; }
  });
  fu.rate = fu.back + fu.missed ? Math.round(fu.back / (fu.back + fu.missed) * 100) : null;
  return {vs, n: vs.length, newIds, newCount: newIds.size, newVisits: vs.filter(v => newIds.has(v.patient_id)).length,
    workDays: new Set(vs.map(v => v.visit_date)).size, bills, fees, meds, income: fees + meds,
    waits, wait: waits.length ? Math.round(sum(waits, x => x.m) / waits.length) : null, fu};
}

function anaCompute(r, d){
  // Only compare when the app was already in use for (nearly) the whole period before
  const first = d.visits.reduce((m, v) => !m || v.visit_date < m ? v.visit_date : m, null);
  let partial = !first || first > anaAdd(r.prevFrom, 3);
  const cur = anaPeriod(d, r.from, r.to), before = anaPeriod(d, r.prevFrom, r.prevTo);
  // ...and when the clinic was open on at least half as many days then, so a slow start doesn't look like a jump
  if(!partial && before.workDays < cur.workDays * 0.5) partial = true;
  const prev = partial ? anaPeriod(d, "9999-01-01", "9999-01-01") : before;
  const days = []; for(let x = r.from; x <= r.to; x = anaAdd(x, 1)) days.push(x);
  // patients each day
  const perDay = days.map(x => ({date: x, n: cur.vs.filter(v => v.visit_date === x).length}));
  // busiest times: average check-ins per weekday and hour (counting only days the clinic was open)
  const open = new Map(); perDay.filter(x => x.n).forEach(x => open.set(anaWd(x.date), (open.get(anaWd(x.date)) || 0) + 1));
  const heatCount = new Map(); cur.vs.forEach(v => { if(!v.created_at) return; const k = anaWd(v.visit_date) + ":" + anaHour(v.created_at); heatCount.set(k, (heatCount.get(k) || 0) + 1); });
  const hrs = [...heatCount.keys()].map(k => +k.split(":")[1]);
  const heat = {days: [1, 2, 3, 4, 5, 6, 0].filter(w => open.has(w)), hours: [], cells: new Map()};
  if(hrs.length){ for(let h = Math.min(...hrs); h <= Math.max(...hrs); h++) heat.hours.push(h); }
  heat.days.forEach(w => heat.hours.forEach(h => heat.cells.set(w + ":" + h, (heatCount.get(w + ":" + h) || 0) / open.get(w))));
  // diagnoses
  const dx = new Map();
  cur.vs.forEach(v => String(v.diagnosis || "").split(/[,;\n]+/).map(s => s.trim()).filter(Boolean).forEach(s => {
    const k = s.toLowerCase(), e = dx.get(k) || {name: s, n: 0}; e.n++; dx.set(k, e); }));
  const topDx = [...dx.values()].sort((a, b) => b.n - a.n).slice(0, 6);
  // weekly income, counted back from today so the newest week is complete
  const weeks = [];
  for(let e = days.length; e > 0; e -= 7){
    const ds = days.slice(Math.max(0, e - 7), e), set = new Set(ds), bs = cur.bills.filter(b => set.has(anaDate(b.paid_at)));
    weeks.unshift({from: ds[0], to: ds[ds.length - 1], part: ds.length < 7 ? ds.length : 0,
      fees: bs.filter(b => b.kind === "consultation").reduce((t, b) => t + +b.amount, 0), meds: bs.filter(b => b.kind === "medicines").reduce((t, b) => t + +b.amount, 0)});
  }
  const methods = ["cash", "jazzcash", "easypaisa", "bank", "card", "online"].map(k => [k, cur.bills.filter(b => b.method === k).reduce((t, b) => t + +b.amount, 0)]).filter(x => x[1] > 0);
  const medSales = new Map(); cur.bills.filter(b => b.kind === "medicines").forEach(b => (b.items || []).forEach(i => medSales.set(i.name, (medSales.get(i.name) || 0) + (+i.qty) * (+i.price))));
  const topMeds = [...medSales].sort((a, b) => b[1] - a[1]).slice(0, 5);
  // waiting by the hour the fee was paid, and the steps of a typical visit
  const byHour = new Map(); cur.waits.forEach(x => { const h = anaHour(x.v.created_at), e = byHour.get(h) || []; e.push(x.m); byHour.set(h, e); });
  const waitHours = [...byHour].filter(([, a]) => a.length >= 2).sort((a, b) => a[0] - b[0]).map(([h, a]) => ({h, m: Math.round(a.reduce((t, x) => t + x, 0) / a.length), n: a.length}));
  const avg = a => a.length ? Math.round(a.reduce((t, x) => t + x, 0) / a.length) : null;
  const ok = m => m >= 0 && m <= 360;
  const flow = d.timed ? {
    doctor: cur.wait,
    pharmacy: avg(cur.vs.filter(v => v.seen_at && v.dispensed_at).map(v => anaMins(v.seen_at, v.dispensed_at)).filter(ok)),
    discharge: avg(cur.vs.filter(v => v.dispensed_at && v.discharged_at).map(v => anaMins(v.dispensed_at, v.discharged_at)).filter(ok))} : null;
  // worst slot: a weekday and 2-hour band where waits are much longer than usual
  let slow = null;
  if(cur.waits.length >= 10){
    const band = new Map(); cur.waits.forEach(x => { const k = anaWd(x.v.visit_date) + ":" + (Math.floor(anaHour(x.v.created_at) / 2) * 2), e = band.get(k) || []; e.push(x.m); band.set(k, e); });
    [...band].forEach(([k, a]) => { const m = avg(a); if(a.length >= 4 && m >= cur.wait * 1.4 && m >= cur.wait + 10 && (!slow || m > slow.m)) slow = {wd: +k.split(":")[0], h: +k.split(":")[1], m, n: a.length}; });
  }
  // stock that ran out in the period, worked back from today's stock
  const outs = [];
  if(d.meds.length){
    const fromIso = anaDayIso(r.from), byMed = new Map();
    d.moves.forEach(m => (byMed.get(m.medicine_id) || byMed.set(m.medicine_id, []).get(m.medicine_id)).push(m));
    d.meds.forEach(med => {
      const mv = byMed.get(med.id) || [], after = mv.filter(m => m.created_at >= fromIso);
      let st = +med.stock - after.reduce((t, m) => t + +m.change, 0), times = 0, emptyDays = 0, since = st <= 0 && after.length ? fromIso : null;
      after.forEach(m => { const was = st; st += +m.change;
        if(was > 0 && st <= 0){ times++; since = m.created_at; }
        else if(was <= 0 && st > 0 && since){ emptyDays += Math.max(1, Math.round((new Date(m.created_at) - new Date(since)) / 864e5)); since = null; } });
      if(since && times) emptyDays += Math.max(1, Math.round((Date.now() - new Date(since)) / 864e5));
      const used = -after.filter(m => m.reason === "dispensed").reduce((t, m) => t + +m.change, 0);
      if(times) outs.push({med, times, emptyDays, used, nowOut: +med.stock <= 0});
    });
    outs.sort((a, b) => b.times - a.times || b.emptyDays - a.emptyDays);
  }
  const res = {r, d, cur, prev, partial, days, perDay, heat, topDx, weeks, methods, topMeds, waitHours, flow, slow, outs,
    meds: d.meds, target: +S.clinic.daily_target || 0};
  res.verdict = anaVerdict(res);
  return res;
}

// What is going well, what needs attention, and what to do: plain rules on the numbers above
function anaVerdict(a){
  const {cur, prev} = a, good = [], warn = [], todo = [], cmp = prev.n >= 5;
  const nDays = a.days.length;
  if(cmp){
    const p = anaPct(cur.n, prev.n);
    if(p >= 5) good.push(`Patients up ${p}% (${cur.n} against ${prev.n}).`);
    else if(p <= -5){ warn.push(`Patients down ${-p}% (${cur.n} against ${prev.n}).`); todo.push({t: "Message patients who are due a check-up or haven’t been back in a while.", go: "whatsapp", l: "Open WhatsApp"}); }
  }
  if(S.billsOk && prev.income > 0){
    const p = anaPct(cur.income, prev.income);
    if(p >= 5) good.push(`Income up ${p}% to ${money(cur.income)}.`);
    else if(p <= -5) warn.push(`Income down ${-p}% to ${money(cur.income)} (was ${money(prev.income)}).`);
    const ms = cur.income ? Math.round(cur.meds / cur.income * 100) : 0, pms = Math.round(prev.meds / prev.income * 100);
    if(ms - pms >= 3) good.push(`Medicine sales are ${ms}% of income, up from ${pms}%.`);
    else if(pms - ms >= 5) warn.push(`Medicine sales fell to ${ms}% of income (was ${pms}%).`);
  }
  if(cmp && prev.newCount >= 3){
    const p = anaPct(cur.newCount, prev.newCount);
    if(p >= 10) good.push(`${cur.newCount} new patients, up ${p}%.`);
    else if(p <= -20){ warn.push(`New patients fell to ${cur.newCount} (was ${prev.newCount}).`); todo.push({t: "Ask satisfied patients to recommend the clinic to family and friends."}); }
  }
  if(cur.waits.length >= 10){
    if(prev.waits.length >= 10 && cur.wait - prev.wait >= 5) warn.push(`Waiting for the doctor rose to ${cur.wait} min (was ${prev.wait}).`);
    else if(prev.waits.length >= 10 && prev.wait - cur.wait >= 5) good.push(`Waiting for the doctor fell to ${cur.wait} min (was ${prev.wait}).`);
    else if(cur.wait <= 20) good.push(`Patients see the doctor within ${cur.wait} min on average.`);
    if(a.slow){
      warn.push(`${WEEKDAY[a.slow.wd]}s ${hourLabel(a.slow.h)}–${hourLabel(a.slow.h + 2)} average ${a.slow.m} min of waiting.`);
      todo.push({t: `Ask patients to come earlier on ${WEEKDAY[a.slow.wd]}s, or add help between ${hourLabel(a.slow.h)} and ${hourLabel(a.slow.h + 2)}.`});
    }
  }
  if(cur.fu.rate !== null && cur.fu.back + cur.fu.missed >= 5){
    if(cur.fu.rate < 60) warn.push(`Only ${cur.fu.rate}% of follow-ups came back${cur.fu.missedNoReminder ? `; ${cur.fu.missedNoReminder} who didn’t were never reminded` : ""}.`);
    else if(cur.fu.rate >= 75) good.push(`${cur.fu.rate}% of follow-ups came back.`);
    if(cur.fu.missedNoReminder) todo.push({t: "Send a WhatsApp reminder the day before each follow-up.", go: "followups", l: "Open Follow-ups"});
  }
  if(a.target && cur.workDays >= 3){
    const hit = a.perDay.filter(x => x.n >= a.target).length;
    if(hit / cur.workDays >= .5) good.push(`Daily target of ${a.target} met on ${hit} of ${cur.workDays} working days.`);
  }
  if(a.outs.length){
    const names = a.outs.slice(0, 3).map(o => `${o.med.name}${o.times > 1 ? ` (${o.times} times)` : ""}`).join(", ");
    warn.push(`${a.outs.length} medicine${a.outs.length === 1 ? "" : "s"} ran out: ${names}.`);
    const o = a.outs[0], perDay = o.used / nDays, sugg = Math.max(Math.ceil(perDay * 14 / 10) * 10, Math.ceil(+o.med.min_stock * 1.5 / 10) * 10, 10);
    if(sugg > +o.med.min_stock) todo.push({t: `Raise the minimum stock of ${o.med.name} from ${fmtQty(o.med.min_stock)} to about ${sugg} (two weeks of use).`, go: "stock", l: "Open Stock register"});
  }
  if(cur.workDays >= 6){
    const byWd = new Map(); a.perDay.filter(x => x.n).forEach(x => { const e = byWd.get(anaWd(x.date)) || []; e.push(x.n); byWd.set(anaWd(x.date), e); });
    const avgs = [...byWd].map(([w, arr]) => [w, arr.reduce((t, x) => t + x, 0) / arr.length]).sort((p, q) => q[1] - p[1]);
    if(avgs.length >= 3){
      const rest = avgs.slice(1).reduce((t, x) => t + x[1], 0) / (avgs.length - 1);
      if(avgs[0][1] >= rest * 1.3) todo.push({t: `Plan extra help on ${WEEKDAY[avgs[0][0]]}s: your busiest day (about ${Math.round(avgs[0][1])} patients against ${Math.round(rest)} on other days).`});
    }
  }
  return {good: good.slice(0, 4), warn: warn.slice(0, 4), todo: todo.slice(0, 4)};
}

/* ---------- the page ---------- */
async function renderAnalysis(){
  $("left").innerHTML = ""; $("left").hidden = true;
  $("right").innerHTML = `<div class="ana" id="ana"><div class="ana-head"><div><h1>Clinic analysis</h1><p class="muted" id="anaNote">Working it out…</p></div>
    <div class="seg" role="group" aria-label="Period">${ANA_PERIODS.map(([k, l]) => `<button data-per="${k}" aria-pressed="${ANA.per === k}">${l}</button>`).join("")}</div></div>
    <div id="anaBody"><section class="panel"><p class="muted">Loading your visits, payments, follow-ups and stock…</p></section></div></div>`;
  $("ana").querySelectorAll("[data-per]").forEach(b => b.onclick = () => { ANA.per = b.dataset.per; renderAnalysis(); });
  let a;
  try{ a = await loadAnalysis(ANA.per); }
  catch(err){ if($("anaBody")) $("anaBody").innerHTML = `<section class="panel"><p>Couldn’t load the analysis: ${esc(err.message || err)}</p></section>`; return; }
  if(!$("anaBody") || S.view !== "analysis") return;
  drawAnalysis(a);
}
const anaChip = (d, good, unit = "%") => `<span class="d ${d === 0 ? "flat" : good ? "up" : "dn"}">${d > 0 ? "▲" : d < 0 ? "▼" : "–"} ${Math.abs(d)}${unit}</span>`;
function drawAnalysis(a){
  const {cur, prev, r} = a, v = a.verdict, cmp = prev.n > 0;
  $("anaNote").textContent = `${r.label} (${fmtDate(r.from)} to ${fmtDate(r.to)}), ` + (a.partial ? `not compared yet: the app wasn’t in use for all of ${r.vs}` : `compared with ${r.vs}`);
  const list = (arr, empty) => arr.length ? arr.map(t => `<li>${esc(t)}</li>`).join("") : `<li class="muted">${empty}</li>`;
  const kpi = (val, label, delta, sub = "") => `<div class="kpi"><span class="muted">${label}</span><b>${val}</b>${delta}${sub ? ` <span class="muted vs">${sub}</span>` : ""}</div>`;
  const vsTxt = cmp ? "vs before" : "";
  const incPer = cur.n ? cur.income / cur.n : 0, pIncPer = prev.n ? prev.income / prev.n : 0;
  $("anaBody").innerHTML = `
    <section class="panel" aria-labelledby="hv"><h2 id="hv" style="margin-bottom:.8rem">How we’re doing</h2>
      ${cur.n ? `<div class="verdict">
        <div class="ok"><h3><span class="ico" aria-hidden="true">✓</span>Going well</h3><ul>${list(v.good, "Nothing stands out yet. More visits will give a clearer picture.")}</ul></div>
        <div class="warn"><h3><span class="ico" aria-hidden="true">!</span>Needs attention</h3><ul>${list(v.warn, "Nothing worrying in this period.")}</ul></div>
        <div class="todo"><h3><span class="ico" aria-hidden="true">→</span>What to do next</h3><ol>${v.todo.length ? v.todo.map(x => `<li>${esc(x.t)}${x.go ? `<br><button class="btn ghost small" data-go="${x.go}">${x.l}</button>` : ""}</li>`).join("") : `<li class="muted">Keep doing what you’re doing.</li>`}</ol></div></div>`
      : `<p class="muted" style="margin:0">No visits in this period yet.</p>`}
    </section>
    <div class="kpis">
      ${kpi(cur.n, "Patients seen", cmp ? anaChip(anaPct(cur.n, prev.n), cur.n >= prev.n) : "", vsTxt)}
      ${kpi(cur.newCount, "New patients", cmp ? anaChip(anaPct(cur.newCount, prev.newCount), cur.newCount >= prev.newCount) : "", vsTxt)}
      ${S.billsOk ? kpi(money(cur.income), "Income", prev.income ? anaChip(anaPct(cur.income, prev.income), cur.income >= prev.income) : "", prev.income ? vsTxt : "")
        + kpi(cur.n ? money(Math.round(incPer)) : "–", "Income per patient", pIncPer ? anaChip(anaPct(incPer, pIncPer), incPer >= pIncPer) : "", pIncPer ? vsTxt : "") : ""}
      ${kpi(cur.wait !== null ? cur.wait + " min" : "–", "Wait for the doctor", cur.wait !== null && prev.wait !== null ? anaChip(cur.wait - prev.wait, cur.wait <= prev.wait, " min") : "", cur.wait !== null && prev.wait !== null ? vsTxt : (cur.wait === null ? "not enough data yet" : ""))}
      ${kpi(cur.fu.rate !== null ? cur.fu.rate + "%" : "–", "Follow-ups that came back", cur.fu.rate !== null && prev.fu.rate !== null ? anaChip(cur.fu.rate - prev.fu.rate, cur.fu.rate >= prev.fu.rate, " pts") : "", cur.fu.rate !== null && prev.fu.rate !== null ? vsTxt : (cur.fu.rate === null ? "none due yet" : ""))}
    </div>

    <section class="ana-sec" aria-labelledby="s1"><h2 id="s1">Patients and visits</h2>
      <p class="muted">${cur.n ? `${cur.n} visits on ${cur.workDays} working day${cur.workDays === 1 ? "" : "s"}, about ${Math.round(cur.n / Math.max(1, cur.workDays))} a day.` : "No visits yet in this period."}</p>
      <div class="ana-grid">
        <div class="panel"><button class="tbtn" data-t="pd">Table</button><h3>Patients seen each day</h3><p class="sub muted">${a.target ? `Dashed line: your daily target of ${a.target}` : "Visits per day"}</p>
          <div class="fig" id="figDays"><svg role="img" aria-label="Patients seen each day"></svg></div>
          <div id="tab-pd" hidden>${anaTable(["Day", "Patients"], a.perDay.filter(x => x.n).map(x => [fmtDate(x.date), x.n]))}</div></div>
        <div class="panel"><h3>Busiest times</h3><p class="sub muted">Average patients paying the fee each hour</p><div id="heat"></div></div>
      </div>
      <div class="ana-grid">
        <div class="panel"><h3>Most common diagnoses</h3><p class="sub muted">Visits in this period</p>${anaHbars(a.topDx.map(x => [x.name, x.n, `${x.n} visit${x.n === 1 ? "" : "s"}`]), "--s1", "No diagnoses written yet.")}</div>
        <div class="panel"><h3>New and returning patients</h3><p class="sub muted">Share of visits. New means registered in this period.</p>${cur.n ? anaSplit([["New", cur.newVisits, "--s1"], ["Returning", cur.n - cur.newVisits, "--s3"]], x => `${x} visit${x === 1 ? "" : "s"}`) : `<p class="muted">No visits yet.</p>`}</div>
      </div>
    </section>

    <section class="ana-sec" aria-labelledby="s2"><h2 id="s2">Money</h2>
      ${S.billsOk ? `<p class="muted">${money(cur.income)} in total: ${money(cur.fees)} from consultation fees and ${money(cur.meds)} from medicines.</p>
      <div class="ana-grid">
        <div class="panel"><button class="tbtn" data-t="inc">Table</button><h3>Income each week</h3><p class="sub muted">Consultation fees and medicine sales</p>
          <div class="fig" id="figInc"><svg role="img" aria-label="Income each week"></svg></div>
          <div class="legend"><span><i style="background:var(--s1)"></i>Consultation fees</span><span><i style="background:var(--s2)"></i>Medicines</span></div>
          <div id="tab-inc" hidden>${anaTable(["Week", "Fees", "Medicines", "Total"], a.weeks.map(w => [anaWeekLabel(w), money(w.fees), money(w.meds), money(w.fees + w.meds)]))}</div></div>
        <div class="panel"><h3>How patients pay</h3><p class="sub muted">Share of all payments</p>
          ${a.methods.length ? anaSplit(a.methods.map(([k, n], i) => [PAY[k], n, ["--s1", "--s2", "--s3", "--q2", "--q4", "--q5"][i]]), x => Math.round(x / cur.income * 100) + "%") : `<p class="muted">No payments yet.</p>`}
          <h3 style="margin-top:1.1rem">Top medicines by sales</h3>${anaHbars(a.topMeds.map(([n, x]) => [n, x, money(x)]), "--s2", "No medicine sales yet.")}</div>
      </div>` : `<div class="panel"><p class="muted" style="margin:0">Money figures appear once billing is set up (billing.sql in Supabase).</p></div>`}
    </section>

    <section class="ana-sec" aria-labelledby="s3"><h2 id="s3">Follow-ups and returns</h2>
      <p class="muted">${cur.fu.due ? `${cur.fu.due} follow-up${cur.fu.due === 1 ? "" : "s"} fell due in this period.` : "No follow-ups fell due in this period."}</p>
      <div class="panel"><h3>Did patients come back?</h3><p class="sub muted">Counted as back if they visited within 3 days of the follow-up date</p>
        ${cur.fu.back + cur.fu.missed ? anaSplit([["Came back", cur.fu.back, "--s1"], ["Reminded, didn’t come", cur.fu.missed - cur.fu.missedNoReminder, "--s2"], ["Not reminded, didn’t come", cur.fu.missedNoReminder, "--s3"]].filter(x => x[1] > 0), x => `${x} patient${x === 1 ? "" : "s"}`) : `<p class="muted">Nothing to count yet.</p>`}
        <div class="mini"><div><span class="muted">Reminders sent</span><b>${cur.fu.reminded}</b></div><div><span class="muted">Still within their 3 days</span><b>${cur.fu.open}</b></div>
          <div><span class="muted">Came back when reminded</span><b>${cur.fu.reminded ? Math.round(Math.min(cur.fu.back, cur.fu.reminded) / cur.fu.reminded * 100) + "%" : "–"}</b></div></div></div>
    </section>

    <section class="ana-sec" aria-labelledby="s4"><h2 id="s4">Speed and pharmacy</h2>
      ${a.d.timed && a.flow && a.flow.doctor !== null ? `<p class="muted">From paying the fee to leaving takes about ${(a.flow.doctor || 0) + (a.flow.pharmacy || 0) + (a.flow.discharge || 0)} minutes on average.</p>` : `<p class="muted">${a.d.timed ? "Waiting times appear as visits go through the steps." : "Waiting times need a one-time setup: run analysis.sql in Supabase."}</p>`}
      <div class="ana-grid">
        <div class="panel"><h3>Average wait for the doctor</h3><p class="sub muted">Minutes from paying the fee until the doctor sends the prescription, by the hour the fee was paid</p>
          ${a.waitHours.length ? `<div class="fig" id="figWait"><svg role="img" aria-label="Average wait by hour"></svg></div>` : `<p class="muted">Not enough timed visits yet.</p>`}</div>
        <div class="panel"><h3>A typical visit, step by step</h3><p class="sub muted">Average minutes</p>${anaFlow(a.flow)}
          <h3 style="margin-top:1.1rem">Stock that ran out</h3>${S.stockOk ? anaHbars(a.outs.slice(0, 6).map(o => [o.med.name, o.times, `${o.times} time${o.times === 1 ? "" : "s"}, ${o.emptyDays} day${o.emptyDays === 1 ? "" : "s"} empty${o.nowOut ? " (out now)" : ""}`]), "--s2", "Nothing ran out in this period.") : `<p class="muted">Appears once the stock register is set up.</p>`}</div>
      </div>
    </section>`;
  $("anaBody").querySelectorAll("[data-go]").forEach(b => b.onclick = () => { if(b.dataset.go === "stock") regFilter = "order"; goView(b.dataset.go); });
  $("anaBody").querySelectorAll(".tbtn").forEach(b => b.onclick = () => { const t = $("tab-" + b.dataset.t); t.hidden = !t.hidden; b.textContent = t.hidden ? "Table" : "Hide table"; });
  anaBars($("figDays").firstElementChild, a.perDay.map(x => ({lab: shortDate(x.date), v: x.n, t: `${fmtDate(x.date)}: ${x.n} patient${x.n === 1 ? "" : "s"}`})), {ref: a.target, color: "--s1"});
  if($("figInc")) anaStack($("figInc").firstElementChild, a.weeks);
  if($("figWait")) anaBars($("figWait").firstElementChild, a.waitHours.map(x => ({lab: hourLabel(x.h).replace(" ", ""), v: x.m, t: `Paid at ${hourLabel(x.h)}: waited ${x.m} min on average (${x.n} visits)`})), {color: "--s1"});
  anaHeat($("heat"), a.heat);
}
const anaWeekLabel = w => `${shortDate(w.from)} to ${shortDate(w.to)}${w.part ? ` (${w.part} day${w.part === 1 ? "" : "s"})` : ""}`;
const anaTable = (head, rows) => rows.length ? `<div class="scroll"><table class="t"><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : `<p class="muted">No data.</p>`;
function anaHbars(rows, c, empty){
  if(!rows.length) return `<p class="muted">${empty}</p>`;
  const mx = Math.max(...rows.map(r => r[1]));
  return `<ul class="hbars">${rows.map(([n, v, t]) => `<li><span>${esc(n)}</span><span><span class="hb-bar" style="width:${Math.max(3, v / mx * 100)}%;background:var(${c})"></span></span><span class="v">${esc(t)}</span></li>`).join("")}</ul>`;
}
function anaSplit(parts, f){
  return `<div class="split">${parts.map(([n, v, c]) => `<div style="flex:${v};background:var(${c})" title="${esc(n)}: ${esc(f(v))}"></div>`).join("")}</div>
    <div class="splitlab">${parts.map(([n, v, c]) => `<span><i style="background:var(${c})"></i>${esc(n)} <b>${esc(f(v))}</b></span>`).join("")}</div>`;
}
function anaFlow(fl){
  if(!fl || fl.doctor === null) return `<p class="muted">Not enough timed visits yet.</p>`;
  const st = [["Waiting and with the doctor", fl.doctor, "--s1"], ["At pharmacy", fl.pharmacy, "--s2"], ["Until discharge", fl.discharge, "--s3"]].filter(x => x[1] !== null);
  return `<div class="flow">${st.map(([n, m, c]) => `<div style="flex:${Math.max(m, 1)};background:var(${c})" title="${n}: ${m} min">${m}${m >= 8 ? " min" : ""}</div>`).join("")}</div>
    <div class="splitlab">${st.map(([n, m, c]) => `<span><i style="background:var(${c})"></i>${n} <b>${m} min</b></span>`).join("")}</div>`;
}
function anaHeat(box, h){
  if(!h.hours.length){ box.innerHTML = `<p class="muted">No check-ins yet.</p>`; return; }
  const mx = Math.max(...h.cells.values(), 0.0001), short = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const step = v => v <= 0 ? 0 : Math.min(5, 1 + Math.floor(v / mx * 4.999));
  box.innerHTML = `<div class="heat" style="grid-template-columns:2.6rem repeat(${h.hours.length},minmax(0,1fr))"><span></span>${h.hours.map(x => `<span class="l c-h">${x % 12 || 12}${x < 12 ? "a" : "p"}</span>`).join("")}
    ${h.days.map(w => `<span class="l">${short[w]}</span>${h.hours.map(x => { const v = h.cells.get(w + ":" + x) || 0; return `<span class="c q${step(v)}" data-t="${WEEKDAY[w]} ${hourLabel(x)}: ${v.toFixed(1)} patients on average"></span>`; }).join("")}`).join("")}</div>
    <div class="legend"><span class="muted">Fewer</span>${[1, 2, 3, 4, 5].map(i => `<i class="q${i}" style="width:16px;border-radius:2px"></i>`).join("")}<span class="muted">More</span></div>`;
  anaTips(box.querySelectorAll(".c"));
}
function anaTip(){ let t = document.getElementById("anaTip"); if(!t){ t = document.createElement("div"); t.id = "anaTip"; t.className = "ana-tip"; t.setAttribute("role", "status"); document.body.appendChild(t); } return t; }
function anaTips(els){
  els.forEach(el => {
    el.onmousemove = e => { const t = anaTip(); t.textContent = el.dataset.t; t.style.opacity = 1; t.style.left = Math.min(e.clientX + 12, innerWidth - t.offsetWidth - 8) + "px"; t.style.top = (e.clientY - 38) + "px"; };
    el.onmouseleave = () => { anaTip().style.opacity = 0; };
    el.onclick = e => el.onmousemove(e);   // tap on a tablet
  });
}
function anaWatch(s, draw){ draw(); if(s._ro) s._ro.disconnect(); s._ro = new ResizeObserver(draw); s._ro.observe(s); }
function anaBars(s, data, o){
  anaWatch(s, () => {
    const W = s.clientWidth, H = s.clientHeight; if(!W) return;
    const L = 30, B = 22, T = 10, mx = Math.max(o.ref || 0, ...data.map(d => d.v), 1) * 1.12, bw = (W - L) / Math.max(1, data.length), y = v => T + (H - T - B) * (1 - v / mx);
    const nice = Math.max(1, Math.ceil(mx / 3 / (mx > 30 ? 5 : 1)) * (mx > 30 ? 5 : 1)), ticks = [0, nice, nice * 2, nice * 3].filter(t => t < mx);
    const every = Math.ceil(data.length / (W < 520 ? 5 : 10));
    s.innerHTML = ticks.map(t => `<line x1="${L}" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="var(--grid)"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end" font-size="11" fill="var(--ink-soft)">${t}</text>`).join("")
      + data.map((d, i) => { const w = Math.max(1, Math.min(bw * .7, 40)), x = L + i * bw + (bw - w) / 2, h = H - B - y(d.v), r = Math.min(4, w / 2, h);
        return (d.v ? `<path d="M${x},${H - B}v${-(h - r)}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}v${h - r}z" fill="var(${o.color})"/>` : "")
          + `<rect class="hit" x="${L + i * bw}" y="${T}" width="${bw}" height="${H - T - B}" fill="transparent" data-t="${esc(d.t)}"/>`
          + (i % every === 0 ? `<text x="${L + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle" font-size="11" fill="var(--ink-soft)">${esc(d.lab)}</text>` : ""); }).join("")
      + (o.ref ? `<line x1="${L}" x2="${W}" y1="${y(o.ref)}" y2="${y(o.ref)}" stroke="var(--ink)" stroke-dasharray="4 4" stroke-width="1.5"/><text x="${W}" y="${y(o.ref) - 5}" text-anchor="end" font-size="11" fill="var(--ink)">Target ${o.ref}</text>` : "");
    anaTips(s.querySelectorAll(".hit"));
  });
}
function anaStack(s, wk){
  anaWatch(s, () => {
    const W = s.clientWidth, H = s.clientHeight; if(!W) return;
    const L = 46, B = 22, T = 10, mx = Math.max(1, ...wk.map(w => w.fees + w.meds)) * 1.12, bw = (W - L) / Math.max(1, wk.length), y = v => T + (H - T - B) * (1 - v / mx);
    const k = v => v >= 1000 ? Math.round(v / 1000) + "k" : Math.round(v);
    const ticks = [0, mx / 3, mx * 2 / 3].map(t => t >= 10000 ? Math.round(t / 10000) * 10000 : t >= 1000 ? Math.round(t / 1000) * 1000 : Math.round(t / 100) * 100);
    const every = Math.ceil(wk.length / (W < 520 ? 4 : 8));
    s.innerHTML = ticks.map(t => `<line x1="${L}" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="var(--grid)"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end" font-size="11" fill="var(--ink-soft)">${k(t)}</text>`).join("")
      + wk.map((w, i) => { const bwid = Math.min(bw * .6, 56), x = L + i * bw + (bw - bwid) / 2, yf = y(w.fees), yt = y(w.fees + w.meds), r = Math.min(4, yf - yt);
        return (w.fees ? `<rect x="${x}" y="${yf}" width="${bwid}" height="${H - B - yf}" fill="var(--s1)"/>` : "")
          + (w.meds ? `<path d="M${x},${yf - (w.fees ? 2 : 0)}V${yt + r}q0,${-r} ${r},${-r}h${bwid - 2 * r}q${r},0 ${r},${r}V${yf - (w.fees ? 2 : 0)}z" fill="var(--s2)"/>` : "")
          + `<rect class="hit" x="${L + i * bw}" y="${T}" width="${bw}" height="${H - T - B}" fill="transparent" data-t="${esc(anaWeekLabel(w))}: fees ${esc(money(w.fees))}, medicines ${esc(money(w.meds))}"/>`
          + (i % every === 0 ? `<text x="${x + bwid / 2}" y="${H - 6}" text-anchor="middle" font-size="11" fill="var(--ink-soft)">${shortDate(w.from)}</text>` : ""); }).join("");
    anaTips(s.querySelectorAll(".hit"));
  });
}

/* ---------- the dashboard card ---------- */
async function drawHomeAnalysis(){
  const box = $("hHow"); if(!box) return;
  let a;
  try{ a = await loadAnalysis("30"); }catch(_){ box.innerHTML = `<h2>How we’re doing</h2><p class="muted">Couldn’t load the analysis.</p>`; return; }
  if(!$("hHow")) return;
  const v = a.verdict, li = (arr, cls, ico) => arr.slice(0, 2).map(t => `<li class="${cls}"><span class="ico" aria-hidden="true">${ico}</span><span>${esc(t)}</span></li>`).join("");
  box.innerHTML = `<div class="panel-head"><h2>How we’re doing</h2><button class="btn ghost small" data-go="analysis">Open analysis</button></div>
    <p class="muted" style="margin:.1rem 0 .4rem;font-size:.9rem">Last 30 days${a.partial ? "" : ", compared with the 30 days before"}</p>
    ${a.cur.n ? `<ul class="howlist">${li(v.good, "ok", "✓")}${li(v.warn, "warn", "!")}${v.todo[0] ? `<li class="todo"><span class="ico" aria-hidden="true">→</span><span>${esc(v.todo[0].t)}</span></li>` : ""}</ul>
      ${!v.good.length && !v.warn.length && !v.todo.length ? `<p class="muted">Nothing stands out yet. More visits will give a clearer picture.</p>` : ""}`
      : `<p class="muted">No visits in the last 30 days yet.</p>`}`;
  box.querySelectorAll("[data-go]").forEach(b => b.onclick = () => goView(b.dataset.go));
}
