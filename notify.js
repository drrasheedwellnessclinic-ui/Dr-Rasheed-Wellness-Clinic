/* Notifications: the bell beside the light/dark button.
   Notifications are made by the database when things happen (supabase/notifications.sql).
   The app shows them, keeps the unread count, chimes for new ones and, if allowed,
   shows a pop-up from the browser while the app is in the background. */

const NOTIF = {list: [], ok: null, seen: new Set(), first: true, timer: null, dueAt: 0};
const BELL = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>`;
// kind → [name, when it is sent, who it goes to when it isn't set by role]
const NOTIF_KINDS = {
  patient_waiting:    ["New patient in the queue", "Reception adds a patient to today’s queue"],
  sent_to_pharmacy:   ["Prescription at the pharmacy", "The doctor sends a prescription to the pharmacy"],
  ready_to_discharge: ["Ready to discharge", "The pharmacy has dispensed and been paid, so reception can print and discharge"],
  daycare_due:        ["Daycare time is up", "A daycare patient’s stay has ended but daycare isn’t completed"],
  daycare_completed:  ["Daycare completed", "Reception, the nurse or the doctor marks daycare completed"],
  lab_report:         ["New lab report", "Reception or the nurse adds a lab report"],
  low_stock:          ["Stock running low", "A medicine falls to its minimum level or runs out"],
  staff_late:         ["Staff arrived late", "Someone checks in later than their shift start plus the grace minutes"],
  staff_not_in:       ["Not checked in yet", "Someone rostered hasn’t checked in 30 minutes after their shift started"],
  leave_request:      ["Leave request", "A staff member asks for leave"],
  followups_due:      ["Follow-ups due today", "Once a day, from 8 am, if any patients are due back"],
  payment_to_verify:  ["Payment to check", "A payment by JazzCash, Easypaisa, bank or card arrives; tick it in Payments → Online check once it shows in the account"],
  fee_waiver:         ["Leave out the consultation fee?", "Reception asks to check a patient in without the consultation fee; you approve or decline", "The doctor"],
  service_sold:       ["Service booked", "Reception books a service for a patient, such as a diet plan or training plan"],
  refund_request:     ["Refund waiting for you", "Reception or pharmacy asks to return money to a patient"],
  drawer_short:       ["Cash drawer short or extra", "Someone closes their drawer and the counted cash doesn’t match"],
  feedback:           ["Feedback or complaint", "Someone sends feedback, a complaint or a compliment from the clinic’s QR page"],
  task_assigned:      ["New task", "A task is given to someone", "The person the task is for"],
  task_done:          ["Task done", "A task is marked done", "The person who set the task"],
  task_due:           ["Task due or overdue", "From 8 am on the due date; once overdue, daily until done", "The person the task is for; overdue ones also to whoever set it"],
  leave_decided:      ["Leave approved or declined", "The doctor decides a leave request", "The person who asked"]
};
const NOTIF_ROLES = [["doctor", "Doctor (you)"], ["consultant", "Other doctors"], ["receptionist", "Reception"], ["pharmacist", "Pharmacy"], ["nurse", "Daycare nurse"]];

// this device's own choices
const notifPrefs = () => { try{ return {sound: true, popup: false, ...JSON.parse(localStorage.getItem("drw.notif") || "{}")}; }catch(e){ return {sound: true, popup: false}; } };
const setNotifPrefs = p => { try{ localStorage.setItem("drw.notif", JSON.stringify({...notifPrefs(), ...p})); }catch(e){} };

function chime(){
  try{
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [[880, 0], [1320, .14]].forEach(([f, t]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + t + .02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + .35);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + .4);
    });
    setTimeout(() => ctx.close?.(), 900);
  }catch(e){}
}
function notifAgo(ts){
  const m = Math.round((Date.now() - new Date(ts)) / 60000);
  if(m < 1) return "just now"; if(m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if(h < 24) return `${h} h ago`;
  return fmtDate(new Date(ts).toLocaleDateString("en-CA", {timeZone: CLINIC_TIME_ZONE}));
}

async function loadNotifs(){
  if(!S.me) return;
  const {data, error} = await sb.from("notifications").select("*").order("created_at", {ascending: false}).limit(40);
  if(error){ NOTIF.ok = !/notifications|schema cache|does not exist/i.test(error.message) && NOTIF.ok; drawBell(); return; }
  NOTIF.ok = true;
  const fresh = data.filter(n => !n.read_at && !NOTIF.seen.has(n.id));
  data.forEach(n => NOTIF.seen.add(n.id));
  NOTIF.list = data;
  drawBell();
  if($("notifPanel")) drawNotifList();
  if(!NOTIF.first && fresh.length) announce(fresh);
  NOTIF.first = false;
}
function announce(list){
  const p = notifPrefs(), n = list[0];
  if(p.sound) chime();
  showNotifPop(n, list.length);
  if(p.popup && document.hidden && "Notification" in window && Notification.permission === "granted"){
    const title = list.length > 1 ? `${list.length} new notifications` : n.title, body = list.length > 1 ? list.map(x => x.title).join(", ") : (n.body || "");
    const opts = {body, icon: "icon-192.png", badge: "favicon.png", tag: "drw-" + n.id};
    navigator.serviceWorker?.getRegistration?.().then(reg => reg ? reg.showNotification(title, opts) : new Notification(title, opts)).catch(() => { try{ new Notification(title, opts); }catch(e){} });
  }
}
function showNotifPop(n, count){
  document.querySelector(".notif-pop")?.remove();
  const el = document.createElement("button");
  el.className = "notif-pop"; el.type = "button";
  el.innerHTML = `<span class="np-ic">${BELL}</span><span><b>${esc(n.title)}</b>${n.body ? `<span>${esc(n.body)}</span>` : ""}${count > 1 ? `<span class="muted">and ${count - 1} more</span>` : ""}</span>`;
  el.onclick = () => { el.remove(); count > 1 ? openNotifs() : openNotif(n); };
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add("on"));
  setTimeout(() => { el.classList.remove("on"); setTimeout(() => el.remove(), 400); }, 7000);
}
function drawBell(){
  const b = $("bellBtn"); if(!b) return;
  b.hidden = NOTIF.ok === false && S.me.role !== "doctor";
  const n = NOTIF.list.filter(x => !x.read_at).length;
  b.innerHTML = BELL + (n ? `<span class="bell-n">${n > 9 ? "9+" : n}</span>` : "");
  const label = n ? `Notifications, ${n} unread` : "Notifications";
  b.title = label; b.setAttribute("aria-label", label);
  b.onclick = e => { e.stopPropagation(); $("notifPanel") ? closeNotifs() : openNotifs(); };
}

function openNotifs(){
  closeNotifs(); document.querySelector(".notif-pop")?.remove();
  const b = $("bellBtn"); if(!b) return;
  const el = document.createElement("div");
  el.id = "notifPanel"; el.className = "notif-panel"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Notifications");
  document.body.appendChild(el);
  drawNotifList();
  placeNotifs();
  setTimeout(() => document.addEventListener("click", outside), 0);
  document.addEventListener("keydown", escClose);
}
// the path is fixed when the click starts, so buttons that redraw the list don't count as "outside"
// Keep the panel on screen: under the bell on a computer, full width on a phone
function placeNotifs(){
  const el = $("notifPanel"), b = $("bellBtn"); if(!el || !b) return;
  const r = b.getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = innerHeight;
  const top = Math.max(8, Math.min(r.bottom + 8, vh - 200));
  el.style.top = top + "px"; el.style.right = "auto";
  el.style.maxHeight = Math.max(200, vh - top - 12) + "px";
  if(vw < 560){ el.style.left = "8px"; el.style.width = (vw - 16) + "px"; return; }
  el.style.width = "";
  const w = el.offsetWidth;
  el.style.left = Math.min(Math.max(8, r.right - w), vw - w - 8) + "px";
}
addEventListener("resize", () => placeNotifs());
const outside = e => { const p = $("notifPanel"), path = e.composedPath(); if(p && !path.includes(p) && !path.includes($("bellBtn"))) closeNotifs(); };
const escClose = e => { if(e.key === "Escape") closeNotifs(); };
function closeNotifs(){ $("notifPanel")?.remove(); document.removeEventListener("click", outside); document.removeEventListener("keydown", escClose); }

function drawNotifList(){
  const el = $("notifPanel"); if(!el) return;
  const p = notifPrefs(), unread = NOTIF.list.filter(x => !x.read_at).length;
  el.innerHTML = `<div class="np-head"><b>Notifications</b>${unread ? `<button class="btn ghost small" id="npAll">Mark all read</button>` : ""}</div>
    ${NOTIF.ok === false ? `<p class="muted np-empty">Notifications need a one-time setup: run <b>notifications.sql</b> in Supabase.</p>`
      : NOTIF.list.length ? `<ul class="np-list">${NOTIF.list.map(n => `<li class="${n.read_at ? "" : "unread"}"><button type="button" data-np="${n.id}">
          <b>${esc(n.title)}</b>${n.body ? `<span>${esc(n.body)}</span>` : ""}<small>${notifAgo(n.created_at)}</small></button></li>`).join("")}</ul>`
      : `<p class="muted np-empty">Nothing yet. New patients, prescriptions, lab reports, stock and staff alerts will appear here.</p>`}
    <div class="np-foot">
      <label class="tick"><input type="checkbox" id="npSound" ${p.sound ? "checked" : ""}> Sound</label>
      ${"Notification" in window ? `<label class="tick"><input type="checkbox" id="npPop" ${p.popup && Notification.permission === "granted" ? "checked" : ""}> Pop-ups when the app is in the background</label>` : ""}
      ${NOTIF.list.some(n => n.read_at) ? `<button class="btn ghost small" id="npClear">Clear read</button>` : ""}
      ${S.me.role === "doctor" ? `<button class="btn ghost small" id="npSet">Settings</button>` : ""}
    </div>`;
  el.querySelectorAll("[data-np]").forEach(b => b.onclick = () => openNotif(NOTIF.list.find(n => n.id === b.dataset.np)));
  if($("npAll")) $("npAll").onclick = () => markRead(NOTIF.list.filter(n => !n.read_at).map(n => n.id));
  $("npSound").onchange = e => { setNotifPrefs({sound: e.target.checked}); if(e.target.checked) chime(); };
  if($("npPop")) $("npPop").onchange = e => setPopups(e.target);
  if($("npClear")) $("npClear").onclick = e => busy(e.currentTarget, async () => {
    const {error} = await sb.from("notifications").delete().not("read_at", "is", null);
    if(error){ fail(error, "Couldn’t clear"); return; }
    await loadNotifs();
  });
  if($("npSet")) $("npSet").onclick = () => { closeNotifs(); setTab = "notif"; goView("settings"); };
}
async function setPopups(box){
  if(!box.checked){ setNotifPrefs({popup: false}); return; }
  let perm = Notification.permission;
  if(perm === "default") perm = await Notification.requestPermission();
  if(perm !== "granted"){ box.checked = false; toast("Pop-ups are blocked for this site. Allow notifications in the browser’s site settings.", true); return; }
  setNotifPrefs({popup: true}); toast("Pop-ups turned on for this device");
}
async function markRead(ids){
  if(!ids.length) return;
  const now = new Date().toISOString();
  NOTIF.list.forEach(n => { if(ids.includes(n.id)) n.read_at = now; });
  drawBell(); drawNotifList();
  const {error} = await sb.from("notifications").update({read_at: now}).in("id", ids);
  if(error) fail(error, "Couldn’t mark as read");
}
// Open what the notification is about
function openNotif(n){
  if(!n) return;
  if(!n.read_at) markRead([n.id]);
  closeNotifs();
  const [where, id] = String(n.link || "").split(":");
  const mine = VIEWS[S.me.role].map(v => v[0]);
  if(where === "patient" && id && mine.includes("patients")) return goRecord(id);
  if(where === "home" || !where) return goView("home");
  if(where === "feedback" && S.me.role === "doctor") return goView("feedback");
  if(where === "waiver" && S.me.role === "doctor") return answerFeeWaiver(id);
  if(mine.includes(where)) goView(where);
}

function startNotifs(){
  stopNotifs();
  NOTIF.first = true; NOTIF.seen.clear(); NOTIF.list = [];
  loadNotifs();
  const tick = () => {
    loadNotifs();
    if(Date.now() - NOTIF.dueAt > 55000){ NOTIF.dueAt = Date.now(); sb.rpc("notify_due").then(() => {}, () => {}); }
  };
  NOTIF.timer = setInterval(tick, 30000);
  setTimeout(() => { NOTIF.dueAt = Date.now(); sb.rpc("notify_due").then(() => loadNotifs(), () => {}); }, 3000);
}
function stopNotifs(){ clearInterval(NOTIF.timer); NOTIF.timer = null; closeNotifs(); document.querySelector(".notif-pop")?.remove(); }

/* ---- Settings → Notifications (doctor) ---- */
async function renderNotifSettings(){
  $("right").innerHTML = `<div class="panel" id="nsPanel"><h2>Notifications</h2><p class="muted">Loading…</p></div>`;
  const {data, error} = await sb.from("notification_settings").select("*");
  const box = $("nsPanel"); if(!box) return;
  if(error){ box.innerHTML = `<h2>Notifications</h2><p class="muted">Notifications need a one-time setup: run <b>notifications.sql</b> in Supabase (SQL Editor).</p>`; return; }
  const set = Object.fromEntries(data.map(r => [r.kind, r])), p = notifPrefs();
  const perm = "Notification" in window ? Notification.permission : "unsupported";
  const missing = Object.keys(NOTIF_KINDS).filter(k => !set[k]);
  box.innerHTML = `<h2>Notifications</h2>
    <div class="ns-status">
      <div><span class="ns-dot ok"></span><b>Notifications are on.</b> <span class="muted">The bell updates by itself while the app is open.</span></div>
      ${missing.length ? `<div><span class="ns-dot warn"></span><b>${missing.length} newer alert${missing.length === 1 ? " isn’t" : "s aren’t"} connected yet.</b> <span class="muted">Run <b>notifications.sql</b> again in Supabase (it’s safe to run again) to connect: ${missing.map(k => esc(NOTIF_KINDS[k][0])).join(", ")}.</span></div>` : ""}
      <div><span class="ns-dot ${p.sound ? "ok" : "off"}"></span>Sound on this device: <b>${p.sound ? "on" : "off"}</b></div>
      <div><span class="ns-dot ${perm === "granted" && p.popup ? "ok" : "off"}"></span>Pop-ups on this device: <b>${perm === "granted" && p.popup ? "on" : perm === "denied" ? "blocked by the browser" : "off"}</b>${perm === "denied" ? ` <span class="muted">(allow notifications for this site in the browser settings)</span>` : ""}</div>
      <div class="actions" style="margin:.4rem 0 0"><button class="btn small" id="nsSend">Send me a test notification</button></div>
    </div>
    <p class="muted">Choose what is announced and who hears about it. Nobody is told about something they did themselves.</p>
    <div class="scroll"><table class="meds ns-t"><thead><tr><th>Notification</th><th>On</th>${NOTIF_ROLES.map(r => `<th>${r[1]}</th>`).join("")}</tr></thead><tbody>
      ${Object.entries(NOTIF_KINDS).filter(([k]) => set[k]).map(([k, [name, when, who]]) => `<tr class="${set[k].enabled ? "" : "ns-off"}">
        <td><b>${esc(name)}</b><br><span class="muted">${esc(when)}</span></td>
        <td><input type="checkbox" data-nson="${k}" ${set[k].enabled ? "checked" : ""} aria-label="${esc(name)} on"></td>
        ${who ? `<td colspan="${NOTIF_ROLES.length}" class="muted">${esc(who)}</td>`
          : NOTIF_ROLES.map(([r, rl]) => `<td><input type="checkbox" data-nsrole="${k}|${r}" ${set[k].roles.includes(r) ? "checked" : ""} ${set[k].enabled ? "" : "disabled"} aria-label="${esc(name)}: ${rl}"></td>`).join("")}</tr>`).join("")}
    </tbody></table></div>
    <h3>This device</h3>
    <p class="muted" style="margin-top:0">Each person sets these on their own phone or computer, from the bell.</p>
    <label class="tick"><input type="checkbox" id="nsSound" ${p.sound ? "checked" : ""}> Play a sound for new notifications</label>
    ${"Notification" in window ? `<label class="tick" style="margin-top:.4rem"><input type="checkbox" id="nsPop" ${p.popup && Notification.permission === "granted" ? "checked" : ""}> Show a pop-up when the app is open in the background</label>` : ""}
    <div class="actions"><button class="btn ghost small" id="nsTest">Play the sound</button></div>`;
  const save = async (k, upd, el) => {
    el.disabled = true;
    const {error} = await sb.from("notification_settings").update(upd).eq("kind", k);
    el.disabled = false;
    if(error){ fail(error, "Couldn’t save"); renderNotifSettings(); return; }
    Object.assign(set[k], upd); toast("Saved");
  };
  box.querySelectorAll("[data-nson]").forEach(c => c.onchange = async () => {
    const k = c.dataset.nson; await save(k, {enabled: c.checked}, c);
    c.closest("tr").classList.toggle("ns-off", !c.checked);
    c.closest("tr").querySelectorAll("[data-nsrole]").forEach(x => x.disabled = !c.checked);
  });
  box.querySelectorAll("[data-nsrole]").forEach(c => c.onchange = () => {
    const [k, r] = c.dataset.nsrole.split("|");
    const roles = NOTIF_ROLES.map(x => x[0]).filter(x => x === r ? c.checked : set[k].roles.includes(x));
    save(k, {roles}, c);
  });
  $("nsSound").onchange = e => setNotifPrefs({sound: e.target.checked});
  if($("nsPop")) $("nsPop").onchange = e => setPopups(e.target);
  $("nsTest").onclick = chime;
  $("nsSend").onclick = e => busy(e.currentTarget, async () => {
    const {error} = await sb.rpc("notify_test");
    if(error){ fail(error, /notify_test|schema cache|does not exist|could not find/i.test(error.message) ? "Run the updated notifications.sql in Supabase first" : "Couldn’t send"); return; }
    await loadNotifs(); toast("Sent. Check the bell ↑");
  });
}
