/* Staff tab: roster, attendance (clinic QR), leave and monthly pay.
   The doctor sees and manages everyone; staff see their own record and who is on duty today.
   The database rules are in supabase/staff.sql. */

const TEAM = {tab: "today", month: null};
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const teamDow = iso => new Date(iso + "T00:00:00Z").getUTCDay();
const hm = t => { if(!t) return ""; const [h, m] = String(t).split(":").map(Number); return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "am" : "pm"}`; };
const tMin = t => { const [h, m] = String(t || "0:0").split(":").map(Number); return h * 60 + (m || 0); };
const localMin = ts => { const [h, m] = new Date(ts).toLocaleTimeString("en-GB", {timeZone: CLINIC_TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false}).split(":").map(Number); return (h % 24) * 60 + m; };
const durText = mins => { mins = Math.max(0, Math.round(mins)); const h = Math.floor(mins / 60), m = mins % 60; return h ? `${h} h${m ? ` ${m} min` : ""}` : `${m} min`; };
const monthDays = ym => { const [y, m] = ym.split("-").map(Number); const n = new Date(Date.UTC(y, m, 0)).getUTCDate(); return Array.from({length: n}, (_, i) => `${ym}-${String(i + 1).padStart(2, "0")}`); };
const monthLabel = ym => new Date(ym + "-01T00:00:00Z").toLocaleDateString("en-GB", {month: "long", year: "numeric", timeZone: "UTC"});
const ROLE_LABEL = r => (typeof ROLE_NAME !== "undefined" && ROLE_NAME[r]) || r;
const teamSetup = `<p class="muted">The Staff tab needs a one-time setup: run <b>staff.sql</b> in Supabase (SQL Editor).</p>`;
const isMissing = e => e && /schema cache|does not exist|could not find the (function|table)/i.test(e.message || "");

// The shift on a date: a date change wins over the weekly pattern
function shiftOn(staffId, iso, D){
  const c = D.changes.find(x => x.staff_id === staffId && x.on_date === iso);
  if(c) return c.off || !c.start_time ? null : {start: c.start_time, end: c.end_time, changed: true, note: c.note};
  const s = D.shifts.find(x => x.staff_id === staffId && x.weekday === teamDow(iso));
  return s ? {start: s.start_time, end: s.end_time} : null;
}
const leaveOn = (staffId, iso, D) => D.leave.find(l => l.staff_id === staffId && l.status === "approved" && l.from_date <= iso && iso <= l.to_date) || null;
// One day for one person: what happened, compared with the roster
function dayStatus(staffId, iso, D){
  const sh = shiftOn(staffId, iso, D), lv = leaveOn(staffId, iso, D), a = D.att.find(x => x.staff_id === staffId && x.work_date === iso), t = today();
  const late = a?.check_in && sh ? localMin(a.check_in) - tMin(sh.start) : null;
  const isLate = late != null && late > D.rules.late_grace_min;
  const worked = a?.check_in && a?.check_out ? (new Date(a.check_out) - new Date(a.check_in)) / 60000 : null;
  let s;
  if(lv && sh) s = lv.paid ? "leave" : "unpaid";
  else if(sh && a?.check_in) s = isLate ? "late" : "present";
  else if(sh && D.rules.track_from && iso < D.rules.track_from) s = "untracked";
  else if(sh && (iso < t || (iso === t && localMin(Date.now()) > tMin(sh.end)))) s = "absent";
  else if(sh) s = iso === t ? "notyet" : "future";
  else if(a?.check_in) s = "extra";
  else s = lv ? "leaveoff" : "off";
  return {iso, sh, lv, a, s, late: isLate ? late : 0, worked};
}
const DAY_CHIP = {present: ["s-done", "Present"], late: ["s-waiting", "Late"], absent: ["s-out", "Absent"], leave: ["s-ready", "Paid leave"], unpaid: ["s-out", "Unpaid leave"],
  notyet: ["s-none", "Not in yet"], untracked: ["s-none", "Before tracking"], future: ["s-none", "Rostered"], extra: ["s-ready", "Extra day"], off: ["s-none", "Off"], leaveoff: ["s-none", "Off"]};
const dayChip = s => `<span class="chip ${DAY_CHIP[s][0]}">${DAY_CHIP[s][1]}</span>`;
// A month for one person, with the pay worked out (doctor only has salaries)
function monthSummary(staffId, ym, D){
  const days = monthDays(ym).map(iso => dayStatus(staffId, iso, D));
  const n = k => days.filter(d => d.s === k).length;
  const rostered = days.filter(d => d.sh).length;
  const r = {days, rostered, present: n("present"), late: n("late"), absent: n("absent"), leave: n("leave"), unpaid: n("unpaid"), extra: n("extra"),
    lateMins: days.reduce((s, d) => s + d.late, 0), worked: days.reduce((s, d) => s + (d.worked || 0), 0)};
  const pay = D.pay?.find(p => p.staff_id === staffId);
  if(pay){
    const salary = Number(pay.monthly_salary || 0), perDay = rostered ? salary / rostered : 0, lpc = D.rules.lates_per_cut;
    const lateDays = lpc > 0 ? Math.floor(r.late / lpc) : 0;
    r.pay = {salary, perDay, lateDays, cutDays: r.absent + r.unpaid + lateDays};
    r.pay.cut = Math.round(perDay * r.pay.cutDays);
    r.pay.net = Math.max(0, Math.round(salary - r.pay.cut));
  }
  return r;
}

async function loadTeam(from, to){
  const isDoc = S.me.role === "doctor";
  const q = [
    isDoc ? sb.from("profiles").select("id, full_name, role, active").neq("role", "doctor").order("full_name") : Promise.resolve({data: [{id: S.me.id, full_name: S.me.full_name, role: S.me.role, active: true}]}),
    sb.from("staff_shifts").select("*"),
    sb.from("roster_changes").select("*").gte("on_date", from).lte("on_date", to),
    sb.from("attendance").select("*").gte("work_date", from).lte("work_date", to),
    sb.from("leave_requests").select("*").order("from_date", {ascending: false}).limit(300),
    sb.from("attendance_rules").select("*").maybeSingle(),
    isDoc ? sb.from("staff_pay").select("*") : Promise.resolve({data: null}),
    isDoc ? sb.from("staff_contacts").select("*") : Promise.resolve({data: null})
  ];
  const [p, sh, ch, at, lv, ru, pay, ct] = await Promise.all(q);
  const err = [sh, ch, at, lv, ru, pay].find(x => x.error)?.error || p.error;
  if(err) throw err;
  return {staff: (p.data || []).filter(x => x.active !== false), shifts: sh.data || [], changes: ch.data || [], att: at.data || [], leave: lv.data || [],
    rules: ru.data || {late_grace_min: 15, lates_per_cut: 3, track_from: null}, pay: pay.data, contacts: ct.error ? null : ct.data};
}

async function renderTeam(){
  $("left").hidden = true; $("left").innerHTML = "";
  $("right").innerHTML = `<div class="panel" id="teamPanel"><h2>Staff</h2><p class="muted">Loading…</p></div>`;
  if(S.me.role === "doctor") return renderTeamDoctor();
  return renderTeamMine();
}

/* ======== staff: my attendance, roster and leave ======== */
async function renderTeamMine(){
  const t = today(), ym = t.slice(0, 7), from = ym + "-01", to = addDays(t, 13);
  let D, duty;
  try{ [D, duty] = await Promise.all([loadTeam(from < addDays(t, -40) ? from : addDays(t, -40), to), sb.rpc("staff_on_duty")]); }
  catch(e){ $("teamPanel").innerHTML = `<h2>Staff</h2>${isMissing(e) ? teamSetup : `<p class="error-box">${esc(e.message)}</p>`}`; return; }
  const me = S.me.id, d = dayStatus(me, t, D), m = monthSummary(me, ym, D);
  const todayLine = !d.a?.check_in ? (d.lv ? "You’re on leave today." : d.sh ? `Not checked in yet. Your shift is <b>${hm(d.sh.start)} – ${hm(d.sh.end)}</b>.` : "You’re off today.")
    : `Checked in <b>${clockTime(d.a.check_in)}</b>${d.sh ? (d.late ? ` · <span class="fee-due">${d.late} min late</span>` : " · on time") : ""}${d.a.check_out ? ` · checked out <b>${clockTime(d.a.check_out)}</b> (${durText(d.worked)})` : ""}`;
  const week = Array.from({length: 14}, (_, i) => addDays(t, i)).map(iso => ({iso, sh: shiftOn(me, iso, D), lv: leaveOn(me, iso, D)}));
  const mine = D.leave.filter(l => l.staff_id === me);
  const LV = {pending: ["s-waiting", "Waiting for the doctor"], approved: ["s-done", "Approved"], declined: ["s-out", "Declined"], cancelled: ["s-none", "Withdrawn"]};
  $("right").innerHTML = `<div class="team-grid">
    <section class="panel"><h2>Today</h2><p class="team-today">${todayLine}</p>
      <div class="actions"><button class="btn" id="attScan">Scan attendance QR</button></div>
      <p class="muted" style="font-size:.88rem">Scan the clinic’s attendance QR code when you arrive and again when you leave.</p></section>
    <section class="panel"><h2>On duty today</h2>${duty.error ? `<p class="muted">Not available.</p>` : (duty.data || []).length ? `<ul class="lab-list">${duty.data.map(x =>
      `<li><span><b>${esc(x.full_name)}</b> <span class="muted">${esc(ROLE_LABEL(x.role))} · ${hm(x.start_time)} – ${hm(x.end_time)}</span></span>${x.on_leave ? `<span class="chip s-ready">On leave</span>` : x.checked_in ? `<span class="chip s-done">In</span>` : ""}</li>`).join("")}</ul>` : `<p class="muted">No one is rostered today.</p>`}</section>
    <section class="panel"><h2>My roster</h2><p class="muted" style="margin-top:0">Next two weeks</p><ul class="lab-list">${week.map(w => `<li><span><b>${WEEKDAYS[teamDow(w.iso)]} ${fmtDate(w.iso).replace(/ \d{4}$/, "")}</b></span>
      <span>${w.lv && w.sh ? `<span class="chip s-ready">Leave</span>` : w.sh ? `${hm(w.sh.start)} – ${hm(w.sh.end)}${w.sh.changed ? ` <span class="chip s-waiting">changed</span>` : ""}` : `<span class="muted">Off</span>`}</span></li>`).join("")}</ul></section>
    <section class="panel"><h2>My attendance: ${monthLabel(ym)}</h2>
      <div class="stats team-stats">${[["Present", m.present + m.late], ["Late", m.late], ["Absent", m.absent], ["Leave", m.leave + m.unpaid]].map(([k, v]) => `<div class="stat"><span class="muted">${k}</span><b>${v}</b></div>`).join("")}</div>
      <ul class="lab-list">${m.days.filter(x => x.iso <= t && !["off", "future", "leaveoff", "untracked"].includes(x.s)).reverse().slice(0, 31).map(x => `<li><span><b>${WEEKDAYS[teamDow(x.iso)]} ${fmtDate(x.iso).replace(/ \d{4}$/, "")}</b>
        <span class="muted">${x.a?.check_in ? `in ${clockTime(x.a.check_in)}${x.a.check_out ? `, out ${clockTime(x.a.check_out)}` : ""}${x.late ? ` · ${x.late} min late` : ""}` : x.sh ? `shift ${hm(x.sh.start)} – ${hm(x.sh.end)}` : ""}</span></span>${dayChip(x.s)}</li>`).join("") || `<li class="muted">Nothing yet this month.</li>`}</ul>
      <p class="muted" style="font-size:.86rem">Late means arriving more than ${D.rules.late_grace_min} minutes after your shift starts.</p></section>
    <section class="panel"><div class="panel-head"><h2>My leave</h2><button class="btn" id="askLeave">Request leave</button></div>
      ${mine.length ? `<ul class="lab-list">${mine.map(l => `<li><span><b>${fmtDate(l.from_date)}${l.to_date !== l.from_date ? " – " + fmtDate(l.to_date) : ""}</b>
        <span class="muted">${leaveDays(l)} day${leaveDays(l) === 1 ? "" : "s"}${l.reason ? " · " + esc(l.reason) : ""}${l.status === "approved" ? (l.paid ? " · paid" : " · unpaid") : ""}${l.decision_note ? " · doctor: " + esc(l.decision_note) : ""}</span></span>
        <span class="actions" style="margin:0"><span class="chip ${LV[l.status][0]}">${LV[l.status][1]}</span>${l.status === "pending" ? `<button class="btn ghost small" data-lvwd="${l.id}">Withdraw</button>` : ""}</span></li>`).join("")}</ul>` : `<p class="muted">No leave requested yet.</p>`}</section>
  </div>`;
  $("attScan").onclick = () => openScanner({title: "Scan the attendance QR", attendance: true});
  sb.from("staff_cards").select("*").eq("staff_id", me).maybeSingle().then(({data: c}) => {
    if(!c || !$("right").querySelector(".team-grid")) return;
    const sec = document.createElement("section"); sec.className = "panel";
    sec.innerHTML = `<h2>My ID card</h2>${staffCardHtml({full_name: S.me.full_name, role: S.me.role}, c)}<p class="muted" style="font-size:.86rem">Ask the doctor if your card is lost; a new one makes the old one stop working.</p>`;
    $("right").querySelector(".team-grid").appendChild(sec);
  });
  $("askLeave").onclick = () => leaveForm(null, renderTeamMine);
  $("right").querySelectorAll("[data-lvwd]").forEach(b => b.onclick = () => busy(b, async () => {
    const {error} = await sb.from("leave_requests").update({status: "cancelled"}).eq("id", b.dataset.lvwd);
    if(error){ fail(error, "Couldn’t withdraw"); return; }
    toast("Leave request withdrawn"); renderTeamMine();
  }));
}
const leaveDays = l => Math.round((new Date(l.to_date) - new Date(l.from_date)) / 864e5) + 1;

// Staff ask for leave; the doctor can also enter leave for someone (approved straight away)
function leaveForm(forStaff, after){
  const isDoc = S.me.role === "doctor";
  const {close} = showModal(`<h2 style="margin-top:0">${isDoc ? "Add leave" : "Request leave"}</h2>
    ${isDoc ? `<label for="lvWho">Staff member</label><select id="lvWho">${forStaff.map(p => `<option value="${p.id}">${esc(p.full_name)}</option>`).join("")}</select>` : ""}
    <div class="grid g2" style="margin-top:.5rem"><div><label for="lvFrom">From</label><input type="date" id="lvFrom" value="${addDays(today(), 1)}"></div>
      <div><label for="lvTo">To</label><input type="date" id="lvTo" value="${addDays(today(), 1)}"></div></div>
    <label for="lvWhy" style="margin-top:.5rem">Reason</label><input id="lvWhy" placeholder="e.g. family wedding, unwell" autocomplete="off">
    ${isDoc ? `<label class="tick" style="margin-top:.6rem"><input type="checkbox" id="lvPaid" checked> Paid leave (no salary cut)</label>` : `<p class="muted" style="font-size:.88rem">The doctor will approve or decline it. You’ll see the answer here.</p>`}
    <div class="actions"><button class="btn" id="lvGo">${isDoc ? "Add leave" : "Send request"}</button><button class="btn ghost" id="lvNo">Cancel</button></div>`, "Leave");
  $("lvNo").onclick = close;
  $("lvFrom").onchange = () => { if($("lvTo").value < $("lvFrom").value) $("lvTo").value = $("lvFrom").value; };
  $("lvGo").onclick = e => busy(e.currentTarget, async () => {
    const from = $("lvFrom").value, to = $("lvTo").value;
    if(!from || !to){ toast("Pick the dates", true); return; }
    if(to < from){ toast("The last day can’t be before the first", true); return; }
    if(!isDoc && from < today()){ toast("Leave can only be requested from today onwards", true); return; }
    const row = {staff_id: isDoc ? $("lvWho").value : S.me.id, from_date: from, to_date: to, reason: val("lvWhy") || null};
    if(isDoc){ row.status = "approved"; row.paid = $("lvPaid").checked; }
    const {error} = await sb.from("leave_requests").insert(row);
    if(error){ fail(error, "Couldn’t save the leave"); return; }
    close(); toast(isDoc ? "Leave added" : "Leave request sent to the doctor"); after?.();
  });
}

/* ======== doctor ======== */
async function renderTeamDoctor(){
  const t = today();
  TEAM.month = TEAM.month || t.slice(0, 7);
  const from = [TEAM.month + "-01", addDays(t, -7)].sort()[0], to = [monthDays(TEAM.month).slice(-1)[0], addDays(t, 60)].sort().reverse()[0];
  let D;
  try{ D = await loadTeam(from, to); }
  catch(e){ $("teamPanel").innerHTML = `<h2>Staff</h2>${isMissing(e) ? teamSetup : `<p class="error-box">${esc(e.message)}</p>`}`; return; }
  TEAM.D = D;
  const pending = D.leave.filter(l => l.status === "pending").length;
  const tabs = [["today", "Today"], ["roster", "Roster"], ["leave", `Leave${pending ? ` (${pending})` : ""}`], ["pay", "Attendance & pay"], ["cards", "ID cards"], ["qr", "Attendance QR"]];
  $("right").innerHTML = `<div class="panel" id="teamPanel"><div class="panel-head"><h2>Staff</h2></div>
    <div class="set-tabs team-tabs" role="group" aria-label="Staff section">${tabs.map(([k, l]) => `<button class="btn ghost small" data-tt="${k}" aria-pressed="${TEAM.tab === k}">${l}</button>`).join("")}</div>
    <div id="teamBody"></div></div>`;
  $("right").querySelectorAll("[data-tt]").forEach(b => b.onclick = () => { TEAM.tab = b.dataset.tt; renderTeamDoctor(); });
  if(!D.staff.length && TEAM.tab !== "qr"){ $("teamBody").innerHTML = `<p class="muted">No staff yet. Add staff logins in Settings first.</p>`; return; }
  ({today: teamToday, roster: teamRoster, leave: teamLeave, pay: teamPay, cards: teamCards, qr: teamQR})[TEAM.tab](D);
}

function teamToday(D){
  const t = today(), rows = D.staff.map(p => ({p, d: dayStatus(p.id, t, D)}));
  const n = k => rows.filter(r => r.d.s === k).length;
  $("teamBody").innerHTML = `<div class="panel-head"><p class="muted" style="margin:0">${WEEKDAYS_LONG[teamDow(t)]}, ${fmtDate(t)}</p><button class="btn wa small" id="waAll">Message staff on WhatsApp</button></div>
    <div class="stats team-stats">${[["In", n("present") + n("late") + n("extra")], ["Late", n("late")], ["Not in yet", n("notyet")], ["Absent", n("absent")], ["On leave", n("leave") + n("unpaid")]].map(([k, v]) => `<div class="stat"><span class="muted">${k}</span><b>${v}</b></div>`).join("")}</div>
    <div class="scroll"><table class="meds team-t"><thead><tr><th>Staff</th><th>Shift</th><th>Checked in</th><th>Checked out</th><th>Status</th><th></th></tr></thead><tbody>${rows.map(({p, d}) => `<tr>
      <td><b>${esc(p.full_name)}</b><br><span class="muted">${esc(ROLE_LABEL(p.role))}</span></td>
      <td>${d.sh ? `${hm(d.sh.start)} – ${hm(d.sh.end)}` : `<span class="muted">Off</span>`}</td>
      <td>${d.a?.check_in ? clockTime(d.a.check_in) + (d.late ? ` <span class="fee-due">+${d.late} min</span>` : "") + (d.a.source === "manual" ? ` <span class="muted">(by doctor)</span>` : "") : "–"}</td>
      <td>${d.a?.check_out ? `${clockTime(d.a.check_out)} <span class="muted">${durText(d.worked)}</span>` : "–"}</td>
      <td>${dayChip(d.s)}</td>
      <td><span class="actions" style="margin:0;flex-wrap:nowrap"><button class="btn ${staffPhone(p.id, D) ? "wa" : "ghost"} small" data-wa1="${p.id}">${staffPhone(p.id, D) ? "WhatsApp" : "Add WhatsApp"}</button><button class="btn ghost small" data-mark="${p.id}">${d.a ? "Correct" : "Mark present"}</button></span></td></tr>`).join("")}</tbody></table></div>
    <p class="muted" style="font-size:.86rem">Times come from the attendance QR. Use “Mark present” or “Correct” if someone forgot to scan.</p>`;
  $("teamBody").querySelectorAll("[data-mark]").forEach(b => b.onclick = () => markAttendance(D.staff.find(p => p.id === b.dataset.mark), t, D));
  $("teamBody").querySelectorAll("[data-wa1]").forEach(b => b.onclick = () => staffMessage(D.staff.find(p => p.id === b.dataset.wa1), D));
  $("waAll").onclick = () => staffMessageAll(D);
}
// The doctor records or corrects a day by hand
function markAttendance(p, iso, D){
  const a = D.att.find(x => x.staff_id === p.id && x.work_date === iso), sh = shiftOn(p.id, iso, D);
  const loc = ts => ts ? new Date(ts).toLocaleTimeString("en-GB", {timeZone: CLINIC_TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false}) : "";
  const {close} = showModal(`<h2 style="margin-top:0">${esc(p.full_name)}: ${fmtDate(iso)}</h2>
    <p class="muted" style="margin-top:0">${sh ? `Shift ${hm(sh.start)} – ${hm(sh.end)}` : "Not rostered this day"}</p>
    <div class="grid g2"><div><label for="maIn">Checked in</label><input type="time" id="maIn" value="${loc(a?.check_in) || (sh ? String(sh.start).slice(0, 5) : "")}"></div>
      <div><label for="maOut">Checked out <span class="muted" style="font-weight:400">(optional)</span></label><input type="time" id="maOut" value="${loc(a?.check_out)}"></div></div>
    <label for="maNote" style="margin-top:.5rem">Note</label><input id="maNote" value="${esc(a?.note || "")}" placeholder="e.g. forgot to scan" autocomplete="off">
    <div class="actions"><button class="btn" id="maGo">Save</button>${a ? `<button class="btn danger" id="maDel">Clear this day</button>` : ""}<button class="btn ghost" id="maNo">Cancel</button></div>`, "Attendance");
  $("maNo").onclick = close;
  const at = hhmm => hhmm ? new Date(`${iso}T${hhmm}:00+05:00`).toISOString() : null;
  $("maGo").onclick = e => busy(e.currentTarget, async () => {
    const ci = at($("maIn").value), co = at($("maOut").value);
    if(!ci){ toast("Enter the check-in time", true); return; }
    if(co && co <= ci){ toast("Check-out must be after check-in", true); return; }
    const row = {staff_id: p.id, work_date: iso, check_in: ci, check_out: co, source: "manual", note: val("maNote") || null};
    const {error} = a ? await sb.from("attendance").update(row).eq("id", a.id) : await sb.from("attendance").insert(row);
    if(error){ fail(error, "Couldn’t save"); return; }
    close(); toast("Attendance saved"); renderTeamDoctor();
  });
  if($("maDel")) $("maDel").onclick = e => busy(e.currentTarget, async () => {
    const {error} = await sb.from("attendance").delete().eq("id", a.id);
    if(error){ fail(error, "Couldn’t clear"); return; }
    close(); toast("Cleared"); renderTeamDoctor();
  });
}

function teamRoster(D){
  const t = today();
  const changes = D.changes.filter(c => c.on_date >= t).sort((a, b) => a.on_date.localeCompare(b.on_date));
  const cell = (p, w) => { const s = D.shifts.find(x => x.staff_id === p.id && x.weekday === w);
    return `<td><button class="roster-cell ${s ? "" : "off"}" data-rc="${p.id}|${w}">${s ? `${hm(s.start_time)}<br>${hm(s.end_time)}` : "Off"}</button></td>`; };
  const order = [1, 2, 3, 4, 5, 6, 0];
  $("teamBody").innerHTML = `<h3 style="margin-top:.2rem">Weekly shifts</h3><p class="muted" style="margin-top:0">Tap a day to set or change the shift.</p>
    <div class="scroll"><table class="meds roster-t"><thead><tr><th>Staff</th>${order.map(w => `<th>${WEEKDAYS[w]}</th>`).join("")}</tr></thead>
      <tbody>${D.staff.map(p => `<tr><td><b>${esc(p.full_name)}</b><br><span class="muted">${esc(ROLE_LABEL(p.role))}</span></td>${order.map(w => cell(p, w)).join("")}</tr>`).join("")}</tbody></table></div>
    <div class="panel-head" style="margin-top:1rem"><h3>Changes for particular dates</h3><button class="btn ghost small" id="rcAdd">Add a date change</button></div>
    ${changes.length ? `<ul class="lab-list">${changes.map(c => { const p = D.staff.find(x => x.id === c.staff_id); return `<li><span><b>${WEEKDAYS[teamDow(c.on_date)]} ${fmtDate(c.on_date)}</b> · ${esc(p?.full_name || "Staff")}
      <span class="muted">${c.off ? "Day off" : `${hm(c.start_time)} – ${hm(c.end_time)}`}${c.note ? " · " + esc(c.note) : ""}</span></span><button class="btn ghost small" data-rcdel="${c.staff_id}|${c.on_date}">Remove</button></li>`; }).join("")}</ul>`
      : `<p class="muted">None coming up. Use this for a swapped shift, a half day or a public holiday.</p>`}`;
  $("teamBody").querySelectorAll("[data-rc]").forEach(b => b.onclick = () => { const [id, w] = b.dataset.rc.split("|"); shiftForm(D.staff.find(p => p.id === id), +w, D); });
  $("rcAdd").onclick = () => changeForm(D);
  $("teamBody").querySelectorAll("[data-rcdel]").forEach(b => b.onclick = () => busy(b, async () => {
    const [id, d] = b.dataset.rcdel.split("|");
    const {error} = await sb.from("roster_changes").delete().eq("staff_id", id).eq("on_date", d);
    if(error){ fail(error, "Couldn’t remove"); return; }
    toast("Date change removed"); renderTeamDoctor();
  }));
}
function shiftForm(p, w, D){
  const s = D.shifts.find(x => x.staff_id === p.id && x.weekday === w);
  const {close} = showModal(`<h2 style="margin-top:0">${esc(p.full_name)}: ${WEEKDAYS_LONG[w]}</h2>
    <label class="tick"><input type="checkbox" id="sfOn" ${s ? "checked" : ""}> Works on ${WEEKDAYS_LONG[w]}s</label>
    <div class="grid g2" id="sfTimes" style="margin-top:.5rem"><div><label for="sfStart">Starts</label><input type="time" id="sfStart" value="${String(s?.start_time || "09:00").slice(0, 5)}"></div>
      <div><label for="sfEnd">Ends</label><input type="time" id="sfEnd" value="${String(s?.end_time || "17:00").slice(0, 5)}"></div></div>
    <label class="tick" style="margin-top:.6rem"><input type="checkbox" id="sfAll"> Same for Monday to Saturday</label>
    <div class="actions"><button class="btn" id="sfGo">Save</button><button class="btn ghost" id="sfNo">Cancel</button></div>`, "Shift");
  $("sfNo").onclick = close;
  const sync = () => { $("sfTimes").hidden = !$("sfOn").checked; }; $("sfOn").onchange = sync; sync();
  $("sfGo").onclick = e => busy(e.currentTarget, async () => {
    const days = $("sfAll").checked ? [1, 2, 3, 4, 5, 6] : [w], on = $("sfOn").checked, st = $("sfStart").value, en = $("sfEnd").value;
    if(on && (!st || !en)){ toast("Enter the start and end time", true); return; }
    if(on && en <= st){ toast("The shift must end after it starts", true); return; }
    const {error} = on
      ? await sb.from("staff_shifts").upsert(days.map(d => ({staff_id: p.id, weekday: d, start_time: st, end_time: en})), {onConflict: "staff_id,weekday"})
      : await sb.from("staff_shifts").delete().eq("staff_id", p.id).in("weekday", days);
    if(error){ fail(error, "Couldn’t save the shift"); return; }
    close(); toast("Roster saved"); renderTeamDoctor();
  });
}
function changeForm(D){
  const {close} = showModal(`<h2 style="margin-top:0">Change for a date</h2>
    <label for="cfWho">Staff member</label><select id="cfWho"><option value="*">Everyone (e.g. public holiday)</option>${D.staff.map(p => `<option value="${p.id}">${esc(p.full_name)}</option>`).join("")}</select>
    <label for="cfDate" style="margin-top:.5rem">Date</label><input type="date" id="cfDate" value="${addDays(today(), 1)}">
    <label class="tick" style="margin-top:.6rem"><input type="checkbox" id="cfOff" checked> Day off</label>
    <div class="grid g2" id="cfTimes" hidden><div><label for="cfStart">Starts</label><input type="time" id="cfStart" value="09:00"></div><div><label for="cfEnd">Ends</label><input type="time" id="cfEnd" value="13:00"></div></div>
    <label for="cfNote" style="margin-top:.5rem">Note</label><input id="cfNote" placeholder="e.g. Eid holiday, swapped with Amad" autocomplete="off">
    <div class="actions"><button class="btn" id="cfGo">Save</button><button class="btn ghost" id="cfNo">Cancel</button></div>`, "Roster change");
  $("cfNo").onclick = close;
  $("cfOff").onchange = () => { $("cfTimes").hidden = $("cfOff").checked; };
  $("cfGo").onclick = e => busy(e.currentTarget, async () => {
    const d = $("cfDate").value, off = $("cfOff").checked, st = $("cfStart").value, en = $("cfEnd").value;
    if(!d){ toast("Pick a date", true); return; }
    if(!off && (!st || !en || en <= st)){ toast("Enter a shift that ends after it starts", true); return; }
    const who = $("cfWho").value === "*" ? D.staff.map(p => p.id) : [$("cfWho").value];
    const {error} = await sb.from("roster_changes").upsert(who.map(id => ({staff_id: id, on_date: d, off, start_time: off ? null : st, end_time: off ? null : en, note: val("cfNote") || null})), {onConflict: "staff_id,on_date"});
    if(error){ fail(error, "Couldn’t save"); return; }
    close(); toast("Roster change saved"); renderTeamDoctor();
  });
}

function teamLeave(D){
  const name = id => esc(D.staff.find(p => p.id === id)?.full_name || "Former staff");
  const pending = D.leave.filter(l => l.status === "pending").sort((a, b) => a.from_date.localeCompare(b.from_date));
  const approved = D.leave.filter(l => l.status === "approved"), past = D.leave.filter(l => ["declined", "cancelled"].includes(l.status));
  const line = l => `<span><b>${name(l.staff_id)}</b> · ${fmtDate(l.from_date)}${l.to_date !== l.from_date ? " – " + fmtDate(l.to_date) : ""}
    <span class="muted">${leaveDays(l)} day${leaveDays(l) === 1 ? "" : "s"}${l.reason ? " · " + esc(l.reason) : ""}${l.status === "approved" ? (l.paid ? " · paid" : " · unpaid") : ""}${l.decision_note ? " · " + esc(l.decision_note) : ""}</span></span>`;
  $("teamBody").innerHTML = `<div class="panel-head"><h3 style="margin-top:.2rem">Waiting for you${pending.length ? ` (${pending.length})` : ""}</h3><button class="btn ghost small" id="lvAdd">Add leave for someone</button></div>
    ${pending.length ? `<ul class="lab-list">${pending.map(l => `<li>${line(l)}<span class="actions" style="margin:0"><button class="btn small" data-lvok="${l.id}">Approve</button><button class="btn ghost small" data-lvno="${l.id}">Decline</button></span></li>`).join("")}</ul>` : `<p class="muted">No leave requests waiting.</p>`}
    <h3>Approved</h3>${approved.length ? `<ul class="lab-list">${approved.map(l => `<li>${line(l)}<span class="actions" style="margin:0"><button class="btn ghost small" data-lvpaid="${l.id}">Make ${l.paid ? "unpaid" : "paid"}</button><button class="btn ghost small" data-lvdel="${l.id}">Remove</button></span></li>`).join("")}</ul>` : `<p class="muted">None yet.</p>`}
    ${past.length ? `<details class="lab-reps"><summary>Declined or withdrawn (${past.length})</summary><ul class="lab-list">${past.map(l => `<li>${line(l)}<span class="chip s-none">${l.status === "declined" ? "Declined" : "Withdrawn"}</span></li>`).join("")}</ul></details>` : ""}`;
  $("lvAdd").onclick = () => leaveForm(D.staff, renderTeamDoctor);
  const decide = (id, ok) => {
    const l = D.leave.find(x => x.id === id);
    const {close} = showModal(`<h2 style="margin-top:0">${ok ? "Approve" : "Decline"} leave</h2><p>${line(l)}</p>
      ${ok ? `<label class="tick"><input type="checkbox" id="ldPaid" checked> Paid leave (no salary cut)</label>` : ""}
      <label for="ldNote" style="margin-top:.5rem">Note to ${name(l.staff_id)} <span class="muted" style="font-weight:400">(optional)</span></label><input id="ldNote" autocomplete="off">
      <div class="actions"><button class="btn ${ok ? "" : "danger"}" id="ldGo">${ok ? "Approve" : "Decline"}</button><button class="btn ghost" id="ldNo">Cancel</button></div>`, "Leave");
    $("ldNo").onclick = close;
    $("ldGo").onclick = e => busy(e.currentTarget, async () => {
      const upd = {status: ok ? "approved" : "declined", decision_note: val("ldNote") || null}; if(ok) upd.paid = $("ldPaid").checked;
      const {error} = await sb.from("leave_requests").update(upd).eq("id", id);
      if(error){ fail(error, "Couldn’t save"); return; }
      close(); toast(ok ? "Leave approved" : "Leave declined"); renderTeamDoctor();
    });
  };
  $("teamBody").querySelectorAll("[data-lvok]").forEach(b => b.onclick = () => decide(b.dataset.lvok, true));
  $("teamBody").querySelectorAll("[data-lvno]").forEach(b => b.onclick = () => decide(b.dataset.lvno, false));
  $("teamBody").querySelectorAll("[data-lvpaid]").forEach(b => b.onclick = () => busy(b, async () => {
    const l = D.leave.find(x => x.id === b.dataset.lvpaid);
    const {error} = await sb.from("leave_requests").update({paid: !l.paid}).eq("id", l.id);
    if(error){ fail(error, "Couldn’t change"); return; } renderTeamDoctor();
  }));
  $("teamBody").querySelectorAll("[data-lvdel]").forEach(b => b.onclick = () => busy(b, async () => {
    const {error} = await sb.from("leave_requests").delete().eq("id", b.dataset.lvdel);
    if(error){ fail(error, "Couldn’t remove"); return; } toast("Leave removed"); renderTeamDoctor();
  }));
}

function teamPay(D){
  const ym = TEAM.month, rows = D.staff.map(p => ({p, m: monthSummary(p.id, ym, D)})), payOk = Array.isArray(D.pay);
  const tot = rows.reduce((s, r) => s + (r.m.pay?.net || 0), 0);
  $("teamBody").innerHTML = `<div class="panel-head"><div class="actions" style="margin:0;align-items:center"><label for="tpMonth" class="muted" style="margin:0">Month</label><input type="month" id="tpMonth" value="${ym}" max="${today().slice(0, 7)}" style="width:auto"></div>
      <button class="btn ghost small" id="tpPrint">Print month sheet</button></div>
    <div class="scroll"><table class="meds team-t"><thead><tr><th>Staff</th><th>Rostered days</th><th>Present</th><th>Late</th><th>Absent</th><th>Leave</th><th>Salary</th><th>Cut</th><th>Pay</th></tr></thead><tbody>${rows.map(({p, m}) => `<tr>
      <td><button class="linkish" data-tpday="${p.id}"><b>${esc(p.full_name)}</b></button><br><span class="muted">${esc(ROLE_LABEL(p.role))}</span></td>
      <td>${m.rostered}</td><td>${m.present + m.late}${m.extra ? ` <span class="muted">+${m.extra} extra</span>` : ""}</td><td>${m.late}</td><td>${m.absent ? `<b class="fee-due">${m.absent}</b>` : 0}</td>
      <td>${m.leave + m.unpaid}${m.unpaid ? ` <span class="muted">(${m.unpaid} unpaid)</span>` : ""}</td>
      <td>${m.pay ? money(m.pay.salary) : ""} <button class="btn ghost small" data-sal="${p.id}">${m.pay ? "Change" : "Set salary"}</button></td>
      <td>${m.pay?.cut ? `<span class="fee-due">− ${money(m.pay.cut)}</span><br><span class="muted">${m.pay.cutDays} day${m.pay.cutDays === 1 ? "" : "s"}</span>` : m.pay ? "–" : ""}</td>
      <td>${m.pay ? `<b>${money(m.pay.net)}</b>` : ""}</td></tr>`).join("")}</tbody>
      ${tot ? `<tfoot><tr><td colspan="8"><b>Total pay for ${monthLabel(ym)}</b></td><td><b>${money(tot)}</b></td></tr></tfoot>` : ""}</table></div>
    <div class="team-rules">
      <h3>How pay is worked out</h3>
      <p class="muted" style="margin-top:0">Pay for one day = monthly salary ÷ rostered days in the month. Each absent day and each day of unpaid leave is cut.
        Late means checking in more than <b>${D.rules.late_grace_min} min</b> after the shift starts; ${D.rules.lates_per_cut ? `every <b>${D.rules.lates_per_cut}</b> late days cut one day’s pay` : "late days are not cut"}.
        ${ym === today().slice(0, 7) ? "This month is counted up to today." : ""}${D.rules.track_from ? ` Days before ${fmtDate(D.rules.track_from)} aren’t counted as absent.` : ""}</p>
      <div class="grid g2" style="max-width:780px;grid-template-columns:repeat(auto-fit,minmax(200px,1fr))">${"track_from" in D.rules ? `<div><label for="ruFrom">Count attendance from</label><input id="ruFrom" type="date" value="${D.rules.track_from || ""}"></div>` : ""}<div><label for="ruGrace">Late after (minutes)</label><input id="ruGrace" type="number" min="0" max="240" value="${D.rules.late_grace_min}"></div>
        <div><label for="ruCut">Late days that cut one day’s pay</label><input id="ruCut" type="number" min="0" max="31" value="${D.rules.lates_per_cut}"><span class="muted" style="font-size:.82rem">0 = never cut for lateness</span></div></div>
      <div class="actions"><button class="btn ghost small" id="ruSave">Save rules</button></div></div>`;
  $("tpMonth").onchange = () => { if($("tpMonth").value){ TEAM.month = $("tpMonth").value; renderTeamDoctor(); } };
  $("teamBody").querySelectorAll("[data-tpday]").forEach(b => b.onclick = () => { const r = rows.find(x => x.p.id === b.dataset.tpday); monthDetail(r.p, r.m, D); });
  $("teamBody").querySelectorAll("[data-sal]").forEach(b => b.onclick = () => salaryForm(D.staff.find(p => p.id === b.dataset.sal), D));
  $("ruSave").onclick = e => busy(e.currentTarget, async () => {
    const g = parseInt($("ruGrace").value, 10), c = parseInt($("ruCut").value, 10);
    if(!(g >= 0 && g <= 240) || !(c >= 0 && c <= 31)){ toast("Check the numbers", true); return; }
    const upd = {late_grace_min: g, lates_per_cut: c}; if($("ruFrom")?.value) upd.track_from = $("ruFrom").value;
    const {error} = await sb.from("attendance_rules").update(upd).eq("id", 1);
    if(error){ fail(error, "Couldn’t save the rules"); return; }
    toast("Rules saved"); renderTeamDoctor();
  });
  $("tpPrint").onclick = () => printAs("Staff attendance and pay", monthLabel(ym)) || doPrint(`<div style="font-family:Atkinson Hyperlegible,system-ui,sans-serif;color:#111;padding:6mm">
    <h2 style="margin:0">${esc(S.clinic.clinic_name)}: staff attendance and pay</h2><p style="margin:.2rem 0 4mm">${monthLabel(ym)}${ym === today().slice(0, 7) ? ` (up to ${fmtDate(today())})` : ""}</p>
    <table style="width:100%;border-collapse:collapse;font-size:10.5pt" border="1" cellpadding="5"><tr><th align="left">Staff</th><th>Rostered</th><th>Present</th><th>Late</th><th>Absent</th><th>Leave</th><th align="right">Salary</th><th align="right">Cut</th><th align="right">Pay</th></tr>
    ${rows.map(({p, m}) => `<tr><td>${esc(p.full_name)}</td><td align="center">${m.rostered}</td><td align="center">${m.present + m.late}</td><td align="center">${m.late}</td><td align="center">${m.absent}</td><td align="center">${m.leave + m.unpaid}${m.unpaid ? ` (${m.unpaid} unpaid)` : ""}</td>
      <td align="right">${m.pay ? money(m.pay.salary) : "–"}</td><td align="right">${m.pay?.cut ? money(m.pay.cut) : "–"}</td><td align="right"><b>${m.pay ? money(m.pay.net) : "–"}</b></td></tr>`).join("")}
    ${tot ? `<tr><td colspan="8"><b>Total</b></td><td align="right"><b>${money(tot)}</b></td></tr>` : ""}</table>
    <p style="font-size:9pt;margin-top:4mm">Late = check-in more than ${D.rules.late_grace_min} min after shift start. ${D.rules.lates_per_cut ? `Every ${D.rules.lates_per_cut} late days cut one day’s pay. ` : ""}Absent days and unpaid leave are cut at salary ÷ rostered days.</p></div>`);
}
function monthDetail(p, m, D){
  const t = today();
  const {close} = showModal(`<h2 style="margin-top:0">${esc(p.full_name)}: ${monthLabel(TEAM.month)}</h2>
    <div class="scroll"><table class="meds"><thead><tr><th>Day</th><th>Shift</th><th>In</th><th>Out</th><th></th></tr></thead><tbody>${m.days.filter(d => d.iso <= t && d.s !== "off").map(d => `<tr>
      <td>${WEEKDAYS[teamDow(d.iso)]} ${d.iso.slice(8)}</td><td>${d.sh ? `${hm(d.sh.start)} – ${hm(d.sh.end)}` : "–"}</td>
      <td>${d.a?.check_in ? clockTime(d.a.check_in) + (d.late ? ` <span class="fee-due">+${d.late}</span>` : "") : "–"}</td><td>${d.a?.check_out ? clockTime(d.a.check_out) : "–"}</td>
      <td>${dayChip(d.s)} <button class="btn ghost small" data-mday="${d.iso}">Edit</button></td></tr>`).join("") || `<tr><td colspan="5" class="muted">Nothing yet.</td></tr>`}</tbody></table></div>
    <p class="muted">Hours worked: ${durText(m.worked)}.</p>
    <div class="actions"><button class="btn ghost" id="mdClose">Close</button></div>`, "Month detail");
  $("mdClose").onclick = close;
  document.querySelectorAll("[data-mday]").forEach(b => b.onclick = () => { close(); markAttendance(p, b.dataset.mday, D); });
}
function salaryForm(p, D){
  const cur = D.pay?.find(x => x.staff_id === p.id);
  const {close} = showModal(`<h2 style="margin-top:0">Salary: ${esc(p.full_name)}</h2>
    <label for="slAmt">Monthly salary (Rs)</label><input id="slAmt" type="number" min="0" step="100" inputmode="numeric" value="${cur ? Number(cur.monthly_salary) : ""}">
    <p class="muted" style="font-size:.88rem">Only you can see salaries.</p>
    <div class="actions"><button class="btn" id="slGo">Save</button><button class="btn ghost" id="slNo">Cancel</button></div>`, "Salary");
  $("slNo").onclick = close;
  $("slGo").onclick = e => busy(e.currentTarget, async () => {
    const v = Number($("slAmt").value);
    if(!(v >= 0) || $("slAmt").value === ""){ toast("Enter the monthly salary", true); return; }
    const {error} = await sb.from("staff_pay").upsert({staff_id: p.id, monthly_salary: v, updated_at: new Date().toISOString()}, {onConflict: "staff_id"});
    if(error){ fail(error, "Couldn’t save the salary"); return; }
    close(); toast("Salary saved"); renderTeamDoctor();
  });
}

// The printed code on the wall. Making a new one stops old prints from working.
const attQRText = code => `${location.origin}${location.pathname}#att-${code}`;
async function teamQR(){
  const {data, error} = await sb.from("attendance_qr").select("*").maybeSingle();
  if(error || !data){ $("teamBody").innerHTML = error && isMissing(error) ? teamSetup : `<p class="error-box">${esc(error?.message || "No attendance code yet. Run staff.sql in Supabase.")}</p>`; return; }
  $("teamBody").innerHTML = `<div class="att-qr-box">${qrImg(attQRText(data.code), "att-qr")}
      <div><p style="margin-top:0">Print this and put it up at the clinic, near reception. Staff scan it with their phone when they arrive and again when they leave.
        Their phone must be signed in to this app, so each scan is recorded against the right person, with the time from the server.</p>
      <p class="muted" style="font-size:.88rem">Made ${fmtDate(String(data.made_at).slice(0, 10))}. If a photo of the code gets passed around, make a new one: the old print stops working straight away.</p>
      <div class="actions"><button class="btn" id="qrPrint">Print attendance QR</button><button class="btn ghost" id="qrNew">Make a new code</button></div></div></div>
    <p class="muted" style="font-size:.88rem">Later, a biometric (fingerprint or face) machine can send its punches here too; they’ll show alongside the QR scans.</p>`;
  $("qrPrint").onclick = () => printAs("Staff attendance QR code", S.clinic.clinic_name) || doPrint(`<div style="text-align:center;font-family:Atkinson Hyperlegible,system-ui,sans-serif;color:#111;padding-top:15mm">
    <img src="logo-print.png" style="height:22mm" alt=""><h1 style="font-size:26pt;margin:8mm 0 2mm">Staff attendance</h1>
    <p style="font-size:14pt;margin:0 0 8mm">Scan when you arrive and when you leave</p>${qrImg(attQRText(data.code), "").replace("<img ", '<img style="width:110mm;height:110mm" ')}
    <p style="font-size:11pt;margin-top:8mm">Open the camera on your phone and point it at the code.<br>Your phone must be signed in to the clinic app.</p></div>`);
  $("qrNew").onclick = () => {
    const {close} = showModal(`<h2 style="margin-top:0">Make a new attendance code?</h2><p>The QR code you printed before will stop working at once. You’ll need to print and put up the new one.</p>
      <div class="actions"><button class="btn danger" id="qnGo">Make new code</button><button class="btn ghost" id="qnNo">Cancel</button></div>`, "New code");
    $("qnNo").onclick = close;
    $("qnGo").onclick = e => busy(e.currentTarget, async () => {
      const code = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, "0")).join("");
      const {error} = await sb.from("attendance_qr").update({code, made_at: new Date().toISOString()}).eq("id", 1);
      if(error){ fail(error, "Couldn’t make a new code"); return; }
      close(); toast("New code made. Print it and replace the old one."); teamQR();
    });
  };
}

/* ======== scanning the attendance QR ======== */
const attFromScan = raw => (String(raw || "").match(/#att-([a-f0-9]{8,64})/i) || [])[1] || null;
async function attendancePunch(code){
  if(S.me.role === "doctor"){ toast("That’s the staff attendance code. It works on staff phones."); return; }
  const {data, error} = await sb.rpc("attendance_punch", {p_code: code});
  if(error){ toast(isMissing(error) ? "Attendance needs the one-time setup (staff.sql)." : error.message, true); return; }
  const r = data?.[0]; if(!r) return;
  let sh = null;
  try{ const D = await loadTeam(today(), today()); sh = shiftOn(S.me.id, today(), D); TEAM.rules = D.rules; }catch(e){}
  const late = sh ? localMin(r.checked_in) - tMin(sh.start) : null, grace = TEAM.rules?.late_grace_min ?? 15;
  const msg = {
    in: `Checked in at <b>${clockTime(r.at)}</b>.${sh ? late > grace ? ` Your shift started at ${hm(sh.start)}: <b class="fee-due">${late} minutes late</b>.` : ` Your shift starts at ${hm(sh.start)}: on time.` : ""}`,
    already_in: `You checked in at <b>${clockTime(r.checked_in)}</b> just now. Scan again when you leave to check out.`,
    out: `Checked out at <b>${clockTime(r.at)}</b>. You worked <b>${durText((new Date(r.at) - new Date(r.checked_in)) / 60000)}</b> today.`,
    done: `You already checked out today at <b>${clockTime(r.at)}</b>. If that’s wrong, ask the doctor to correct it.`
  }[r.action];
  const {close} = showModal(`<h2 style="margin:0 0 .5rem">${r.action === "out" ? "Goodbye" : r.action === "in" ? "Welcome" : "Attendance"}, ${esc(S.me.full_name)}</h2><p class="att-msg ${r.action}">${msg}</p>
    <div class="actions"><button class="btn" id="apOk">OK</button></div>`, "Attendance");
  $("apOk").onclick = close;
  if(S.view === "team") renderTeam();
}

/* ======== staff ID cards ======== */
const staffNo = n => `${MR_PREFIX}S${String(n ?? "").padStart(3, "0")}`;
const staffQRText = code => `${location.origin}${location.pathname}#staff-${code}`;
const staffFromScan = raw => (String(raw || "").match(/#staff-([a-f0-9]{8,64})/i) || [])[1] || null;
const initials = name => String(name || "").split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join("");
// One card, 85.6 × 54 mm (bank-card size); the same markup is shown on screen and printed
function staffCardHtml(p, c){
  return `<div class="scard">
    <div class="sc-side"><img class="sc-logo" src="logo-on-dark.png" alt="${esc(S.clinic.clinic_name)}">
      <div class="sc-photo">${c.photo ? `<img src="${c.photo}" alt="">` : `<span>${esc(initials(p.full_name))}</span>`}</div><div class="sc-tag">STAFF</div></div>
    <div class="sc-main"><div class="sc-name">${esc(p.full_name)}</div><div class="sc-role">${esc(ROLE_LABEL(p.role))}</div><div class="sc-bar"></div>
      <div class="sc-row"><div class="sc-meta">Staff ID<br><span class="sc-id">${staffNo(c.card_no)}</span>${c.blood_group ? `<br>Blood group ${esc(c.blood_group)}` : ""}<br>Valid until ${fmtDate(c.valid_until)}</div>
        ${window.ClinicQR ? `<img class="sc-qr" alt="QR code" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(ClinicQR.svg(staffQRText(c.code), "L"))}">` : ""}</div></div></div>`;
}
function printStaffCards(list){
  if(!list.length){ toast("Pick at least one card to print", true); return; }
  if(list.length === 1) printAs("Staff ID card", list[0][0].full_name, staffNo(list[0][1].card_no));
  else printAs("Staff ID cards", list.map(([p]) => p.full_name.split(" ")[0]).join(" "), today());
  doPrint(`<div class="scard-sheet">${list.map(([p, c]) => staffCardHtml(p, c)).join("")}</div>
    <p class="scard-note">Cut along the dashed lines. Cards are 85.6 × 54 mm, the size of a bank card, so they fit standard ID holders.</p>`);
}
async function teamCards(D){
  const {data, error} = await sb.from("staff_cards").select("*");
  if(error){ $("teamBody").innerHTML = isMissing(error) ? `<p class="muted">ID cards need a one-time setup: run <b>staff-cards.sql</b> in Supabase (SQL Editor).</p>` : `<p class="error-box">${esc(error.message)}</p>`; return; }
  TEAM.cards = data;
  const card = id => data.find(c => c.staff_id === id), t = today();
  TEAM.pick = TEAM.pick || new Set();
  $("teamBody").innerHTML = `<div class="panel-head"><p class="muted" style="margin:0">Each card has its own QR code. Scan it to check who it belongs to and whether it’s still valid.</p>
      <span class="actions" style="margin:0"><button class="btn ghost small" id="scScan">Scan a staff card</button><button class="btn small" id="scPrint">Print selected</button></span></div>
    <div class="scard-grid">${D.staff.map(p => { const c = card(p.id);
      return c ? `<div class="scard-item"><label class="tick"><input type="checkbox" data-scpick="${p.id}" ${TEAM.pick.has(p.id) ? "checked" : ""}> ${esc(p.full_name)}${c.valid_until < t ? ` <span class="chip s-out">Expired</span>` : ""}</label>
          ${staffCardHtml(p, c)}
          <div class="actions" style="margin:.4rem 0 0"><button class="btn ghost small" data-scedit="${p.id}">Edit</button><button class="btn ghost small" data-scone="${p.id}">Print</button><button class="btn ghost small" data-scnew="${p.id}">Lost card: new QR</button></div></div>`
        : `<div class="scard-item"><b>${esc(p.full_name)}</b> <span class="muted">${esc(ROLE_LABEL(p.role))}</span>
          <div class="scard-empty"><span class="muted">No ID card yet</span><button class="btn small" data-scedit="${p.id}">Make ID card</button></div></div>`; }).join("")}</div>`;
  $("scScan").onclick = () => openScanner({title: "Scan a staff ID card", attendance: true});
  $("scPrint").onclick = () => printStaffCards(D.staff.filter(p => TEAM.pick.has(p.id) && card(p.id)).map(p => [p, card(p.id)]));
  $("teamBody").querySelectorAll("[data-scpick]").forEach(c => c.onchange = () => { c.checked ? TEAM.pick.add(c.dataset.scpick) : TEAM.pick.delete(c.dataset.scpick); });
  $("teamBody").querySelectorAll("[data-scone]").forEach(b => b.onclick = () => { const p = D.staff.find(x => x.id === b.dataset.scone); printStaffCards([[p, card(p.id)]]); });
  $("teamBody").querySelectorAll("[data-scedit]").forEach(b => b.onclick = () => cardForm(D.staff.find(x => x.id === b.dataset.scedit), card(b.dataset.scedit)));
  $("teamBody").querySelectorAll("[data-scnew]").forEach(b => b.onclick = () => {
    const p = D.staff.find(x => x.id === b.dataset.scnew);
    const {close} = showModal(`<h2 style="margin-top:0">New QR for ${esc(p.full_name)}?</h2><p>Use this if the card is lost or was handed back. The old card’s QR stops working at once; print the new card for them.</p>
      <div class="actions"><button class="btn danger" id="snGo">Make new QR</button><button class="btn ghost" id="snNo">Cancel</button></div>`, "New QR");
    $("snNo").onclick = close;
    $("snGo").onclick = e => busy(e.currentTarget, async () => {
      const code = Array.from(crypto.getRandomValues(new Uint8Array(10)), x => x.toString(16).padStart(2, "0")).join("");
      const {error} = await sb.from("staff_cards").update({code, issued_at: today(), updated_at: new Date().toISOString()}).eq("staff_id", p.id);
      if(error){ fail(error, "Couldn’t make a new QR"); return; }
      close(); toast("New QR made. Print the new card."); teamCards(D);
    });
  });
}
// Square-ish passport photo, made small enough to keep with the card
async function cardPhoto(file){
  const bmp = await createImageBitmap(file);
  const W = 300, H = 380, r = Math.max(W / bmp.width, H / bmp.height);
  const sw = W / r, sh = H / r, sx = (bmp.width - sw) / 2, sy = Math.max(0, (bmp.height - sh) * 0.3);
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  c.getContext("2d").drawImage(bmp, sx, sy, sw, sh, 0, 0, W, H);
  return c.toDataURL("image/jpeg", 0.82);
}
function cardForm(p, c){
  let photo = c?.photo || null;
  const t = today(), year = addDays(t, 365);
  const {el, close} = showModal(`<h2 style="margin-top:0">${c ? "Edit" : "Make"} ID card: ${esc(p.full_name)}</h2>
    <div class="sc-edit"><div class="sc-photo big" id="cfPhoto"></div>
      <div><div class="actions" style="margin:0"><label class="btn ghost small lab-pick">Take photo<input type="file" id="cfCam" accept="image/*" capture="user" hidden></label>
        <label class="btn ghost small lab-pick">Choose photo<input type="file" id="cfFile" accept="image/*" hidden></label><button class="btn ghost small" id="cfNoPhoto" type="button">Remove</button></div>
        <p class="muted" style="font-size:.85rem">A face photo against a plain wall works best. Optional.</p></div></div>
    <div class="grid g2"><div><label for="cfBlood">Blood group <span class="muted" style="font-weight:400">(optional)</span></label><select id="cfBlood"><option value="">Not shown</option>${["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map(b => `<option ${c?.blood_group === b ? "selected" : ""}>${b}</option>`).join("")}</select></div>
      <div><label for="cfValid">Valid until</label><input type="date" id="cfValid" min="${t}" value="${c?.valid_until || year}"></div></div>
    <div class="actions"><button class="btn" id="cfGo">${c ? "Save card" : "Make card"}</button><button class="btn ghost" id="cfCancel" type="button">Cancel</button></div>`, "ID card");
  const draw = () => { $("cfPhoto").innerHTML = photo ? `<img src="${photo}" alt="">` : `<span>${esc(initials(p.full_name))}</span>`; $("cfNoPhoto").hidden = !photo; };
  const pick = async e => { const f = e.target.files[0]; e.target.value = ""; if(!f) return;
    try{ photo = await cardPhoto(f); draw(); }catch(err){ toast("Couldn’t read that photo", true); } };
  $("cfCam").onchange = pick; $("cfFile").onchange = pick;
  $("cfNoPhoto").onclick = () => { photo = null; draw(); };
  $("cfCancel").onclick = close;
  draw();
  $("cfGo").onclick = e => busy(e.currentTarget, async () => {
    const valid = $("cfValid").value;
    if(!valid || valid < t){ toast("Pick a valid-until date from today on", true); return; }
    const row = {staff_id: p.id, photo, blood_group: $("cfBlood").value || null, valid_until: valid, updated_at: new Date().toISOString()};
    const {error} = c ? await sb.from("staff_cards").update(row).eq("staff_id", p.id) : await sb.from("staff_cards").insert(row);
    if(error){ fail(error, "Couldn’t save the card"); return; }
    close(); toast(c ? "Card saved" : "ID card made"); TEAM.pick.add(p.id); teamCards(TEAM.D);
  });
}
// Scanning someone's card
async function staffCardScan(code){
  const {data, error} = await sb.rpc("staff_card_lookup", {p_code: code});
  if(error){ toast(isMissing(error) ? "ID cards need the one-time setup (staff-cards.sql)." : error.message, true); return; }
  const x = data?.[0], t = today();
  if(!x){
    const {close} = showModal(`<h2 style="margin-top:0">Card not valid</h2><p class="error-box">This staff card isn’t recognised. It may have been replaced by a new card.</p>
      <div class="actions"><button class="btn ghost" id="ssNo">Close</button></div>`, "Staff card"); $("ssNo").onclick = close; return;
  }
  const status = !x.active ? ["s-out", "Access turned off"] : x.valid_until < t ? ["s-out", `Expired ${fmtDate(x.valid_until)}`] : ["s-done", "Valid card"];
  const isDoc = S.me.role === "doctor";
  const todayLine = !isDoc ? "" : x.on_leave ? "On leave today." : !x.shift_start ? "Not rostered today." + (x.checked_in ? ` Checked in ${clockTime(x.checked_in)}.` : "")
    : x.checked_in ? `Shift ${hm(x.shift_start)} – ${hm(x.shift_end)}. Checked in <b>${clockTime(x.checked_in)}</b>${localMin(x.checked_in) - tMin(x.shift_start) > (TEAM.D?.rules?.late_grace_min ?? 15) ? ` <span class="fee-due">(${localMin(x.checked_in) - tMin(x.shift_start)} min late)</span>` : ""}${x.checked_out ? `, out <b>${clockTime(x.checked_out)}</b>` : ""}.`
    : `Shift ${hm(x.shift_start)} – ${hm(x.shift_end)}. <b>Not checked in yet.</b>`;
  const {close} = showModal(`<div class="sc-scan"><div class="sc-photo big">${x.photo ? `<img src="${x.photo}" alt="">` : `<span>${esc(initials(x.full_name))}</span>`}</div>
      <div><h2 style="margin:0">${esc(x.full_name)}</h2><p style="margin:.2rem 0">${esc(ROLE_LABEL(x.role))} · <b>${staffNo(x.card_no)}</b>${x.blood_group ? ` · blood ${esc(x.blood_group)}` : ""}</p>
        <span class="chip ${status[0]}">${status[1]}</span></div></div>
    ${todayLine ? `<p class="team-today" style="margin-top:.8rem">${todayLine}</p>` : ""}
    <div class="actions">${isDoc ? `<button class="btn" id="ssMark">${x.checked_in ? "Correct today’s times" : "Mark present now"}</button><button class="btn ghost" id="ssStaff">Open Staff</button>` : ""}<button class="btn ghost" id="ssClose">Close</button></div>`, "Staff card");
  $("ssClose").onclick = close;
  if($("ssStaff")) $("ssStaff").onclick = () => { close(); TEAM.tab = "today"; goView("team"); };
  if($("ssMark")) $("ssMark").onclick = async () => {
    close();
    try{ const D = await loadTeam(addDays(t, -1), t); const p = D.staff.find(s => s.id === x.staff_id) || {id: x.staff_id, full_name: x.full_name, role: x.role};
      if(!x.checked_in){ const {error} = await sb.from("attendance").upsert({staff_id: x.staff_id, work_date: t, check_in: new Date().toISOString(), source: "manual", note: "Card scanned by the doctor"}, {onConflict: "staff_id,work_date"});
        if(error){ fail(error, "Couldn’t mark present"); return; } toast(`${x.full_name} marked present at ${clockTime(Date.now())}`); if(S.view === "team") renderTeam(); }
      else markAttendance(p, t, D);
    }catch(e){ fail(e, "Couldn’t open attendance"); }
  };
}


/* ======== WhatsApp messages to staff (doctor) ======== */
const staffPhone = (id, D) => (D.contacts || []).find(c => c.staff_id === id)?.phone || "";
const firstName = n => String(n || "").trim().split(/\s+/)[0] || "";
async function saveStaffPhone(id, phone, D){
  if(!D.contacts){ toast("Staff numbers need the updated staff.sql in Supabase (run it again).", true); return false; }
  if(phone && !waNumber(phone)){ toast("That doesn’t look like a mobile number", true); return false; }
  if((staffPhone(id, D) || "") === (phone || "")) return true;
  const {error} = await sb.from("staff_contacts").upsert({staff_id: id, phone: phone || null, updated_at: new Date().toISOString()}, {onConflict: "staff_id"});
  if(error){ fail(error, "Couldn’t save the number"); return false; }
  const c = D.contacts.find(x => x.staff_id === id); c ? c.phone = phone : D.contacts.push({staff_id: id, phone});
  return true;
}
// Ready-made messages that fit the person's day
function staffTemplates(p, d){
  const n = firstName(p.full_name), me = S.me.full_name, sign = `\n\n${me}`;
  const list = [];
  if(d.s === "notyet" || d.s === "absent") list.push(["Not checked in", `Assalam-o-Alaikum ${n}, your shift started at ${hm(d.sh.start)} and you haven’t checked in yet. Please let me know when you’ll be here.${sign}`]);
  if(d.s === "late") list.push(["Came late", `Assalam-o-Alaikum ${n}, you checked in at ${clockTime(d.a.check_in)} today, ${d.late} minutes after your shift started. Please try to be on time.${sign}`]);
  if(d.a?.check_in && !d.a.check_out) list.push(["Forgot to check out?", `Assalam-o-Alaikum ${n}, please remember to scan the attendance QR when you leave, so your hours are recorded.${sign}`]);
  list.push(["See me", `Assalam-o-Alaikum ${n}, please come and see me when you’re free.${sign}`]);
  const tm = shiftOn(p.id, addDays(today(), 1), TEAM.D || {shifts: [], changes: []});
  if(tm) list.push(["Tomorrow’s shift", `Assalam-o-Alaikum ${n}, a reminder that your shift tomorrow is ${hm(tm.start)} – ${hm(tm.end)}.${sign}`]);
  return list;
}
function staffMessage(p, D){
  const d = dayStatus(p.id, today(), D), tpl = staffTemplates(p, d);
  const {close} = showModal(`<h2 style="margin-top:0">WhatsApp ${esc(p.full_name)}</h2>
    <p class="muted" style="margin-top:0">${esc(ROLE_LABEL(p.role))} · today: ${DAY_CHIP[d.s][1].toLowerCase()}${d.sh ? `, shift ${hm(d.sh.start)} – ${hm(d.sh.end)}` : ""}</p>
    <label for="smPhone">WhatsApp number</label><input id="smPhone" inputmode="tel" value="${esc(staffPhone(p.id, D))}" placeholder="e.g. 0300 1234567" autocomplete="off">
    <label style="margin-top:.6rem">Message</label><div class="picks">${tpl.map(([k], i) => `<button type="button" class="pick" data-tpl="${i}">${esc(k)}</button>`).join("")}</div>
    <textarea id="smText" style="min-height:7rem;margin-top:.4rem" dir="auto">${esc(tpl[0][1])}</textarea>
    <div class="actions"><button class="btn wa" id="smGo">Open WhatsApp</button><button class="btn ghost" id="smNo">Cancel</button></div>`, "WhatsApp staff");
  $("smNo").onclick = close;
  document.querySelectorAll("[data-tpl]").forEach(b => b.onclick = () => { $("smText").value = tpl[+b.dataset.tpl][1]; });
  $("smGo").onclick = async () => {
    const ph = val("smPhone"), text = $("smText").value.trim();
    if(!waNumber(ph)){ toast("Enter their WhatsApp number first", true); $("smPhone").focus(); return; }
    if(!text){ toast("Write a message", true); return; }
    const win = window.open(waLink(ph, text), "_blank", "noopener");   // open first, so the phone doesn't block it
    if(!win) location.href = waLink(ph, text);
    await saveStaffPhone(p.id, ph, D);
    close(); if(TEAM.tab === "today" && S.view === "team") teamToday(D);
  };
}
function staffMessageAll(D){
  const t = today(), rows = D.staff.map(p => ({p, d: dayStatus(p.id, t, D)}));
  const groups = {
    all: ["Everyone", () => true],
    duty: ["On duty today", r => !!r.d.sh && !r.d.lv],
    in: ["In now", r => !!r.d.a?.check_in && !r.d.a.check_out],
    notin: ["Not in yet", r => r.d.s === "notyet" || r.d.s === "absent"]
  };
  const tpls = [
    ["Staff meeting", `Assalam-o-Alaikum {name}, there will be a short staff meeting today at ___. Please be there.\n\n${S.me.full_name}`],
    ["Clinic closed", `Assalam-o-Alaikum {name}, the clinic will be closed on ___. You don’t need to come in that day.\n\n${S.me.full_name}`],
    ["Check in", `Assalam-o-Alaikum {name}, please remember to scan the attendance QR when you arrive and when you leave.\n\n${S.me.full_name}`],
    ["Thank you", `Assalam-o-Alaikum {name}, thank you for your hard work today.\n\n${S.me.full_name}`]
  ];
  let grp = rows.some(groups.notin[1]) ? "notin" : "duty";
  const sent = new Set();
  const {el, close} = showModal(`<h2 style="margin-top:0">Message staff on WhatsApp</h2>
    <label>Send to</label><div class="picks" id="maGrp"></div>
    <label style="margin-top:.6rem">Message <span class="muted" style="font-weight:400">· {name} becomes each person’s first name</span></label>
    <div class="picks">${tpls.map(([k], i) => `<button type="button" class="pick" data-mtpl="${i}">${esc(k)}</button>`).join("")}</div>
    <textarea id="maText" style="min-height:6.5rem;margin-top:.4rem" dir="auto"></textarea>
    <p class="muted" style="font-size:.86rem">WhatsApp sends one chat at a time. Tap <b>Send</b> beside each person: WhatsApp opens with the message ready, send it, then come back for the next.</p>
    <ul class="lab-list" id="maList"></ul>
    <div class="actions"><button class="btn ghost" id="maClose">Done</button></div>`, "Message staff");
  el.querySelector(".panel").classList.add("lab-modal");
  $("maClose").onclick = close;
  $("maText").value = grp === "notin" ? `Assalam-o-Alaikum {name}, your shift has started and you haven’t checked in yet. Please let me know when you’ll be here.\n\n${S.me.full_name}` : tpls[0][1];
  document.querySelectorAll("[data-mtpl]").forEach(b => b.onclick = () => { $("maText").value = tpls[+b.dataset.mtpl][1]; });
  const drawList = () => {
    $("maGrp").innerHTML = Object.entries(groups).map(([k, [l, f]]) => `<button type="button" class="pick" data-grp="${k}" aria-pressed="${grp === k}">${l} (${rows.filter(f).length})</button>`).join("");
    $("maGrp").querySelectorAll("[data-grp]").forEach(b => b.onclick = () => { grp = b.dataset.grp; drawList(); });
    const list = rows.filter(groups[grp][1]);
    $("maList").innerHTML = list.length ? list.map(({p, d}) => { const ph = staffPhone(p.id, D);
      return `<li><span><b>${esc(p.full_name)}</b> ${dayChip(d.s)}<span class="muted">${ph ? esc(ph) : "No WhatsApp number yet"}</span></span>
        <span class="actions" style="margin:0;flex-wrap:nowrap">${ph ? "" : `<input class="ma-ph" data-maph="${p.id}" inputmode="tel" placeholder="0300 1234567" aria-label="WhatsApp number for ${esc(p.full_name)}">`}
          <button class="btn ${sent.has(p.id) ? "ghost" : "wa"} small" data-masend="${p.id}">${sent.has(p.id) ? "Sent ✓" : "Send"}</button></span></li>`; }).join("")
      : `<li class="muted">No one in this group right now.</li>`;
    $("maList").querySelectorAll("[data-masend]").forEach(b => b.onclick = async () => {
      const p = D.staff.find(x => x.id === b.dataset.masend), inp = $("maList").querySelector(`[data-maph="${p.id}"]`);
      const ph = inp ? inp.value.trim() : staffPhone(p.id, D), text = $("maText").value.trim().replaceAll("{name}", firstName(p.full_name));
      if(!waNumber(ph)){ toast(`Enter ${firstName(p.full_name)}’s WhatsApp number first`, true); inp?.focus(); return; }
      if(!text){ toast("Write a message", true); return; }
      const win = window.open(waLink(ph, text), "_blank", "noopener"); if(!win) location.href = waLink(ph, text);
      sent.add(p.id);
      if(inp) await saveStaffPhone(p.id, ph, D);
      drawList();
    });
  };
  drawList();
}
