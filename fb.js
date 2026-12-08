/* Feedback & complaints (doctor only): dashboard card, the full list, the public page details
   and the QR poster that leads to feedback.html. Database rules: supabase/feedback.sql */

const FB = {filter: "open", tab: "list"};
const FB_KIND = {feedback: ["Feedback", "s-ready"], complaint: ["Complaint", "s-out"], suggestion: ["Suggestion", "s-waiting"], compliment: ["Compliment", "s-done"]};
const FB_STATUS = {new: ["New", "s-waiting"], in_progress: ["In progress", "s-ready"], resolved: ["Resolved", "s-done"]};
const fbPageUrl = () => location.origin + location.pathname.replace(/[^/]*$/, "") + "feedback.html";
const fbStars = n => n ? `<span class="fb-stars" aria-label="${n} out of 5 stars">${"★".repeat(n)}<span>${"★".repeat(5 - n)}</span></span>` : "";
const fbSetup = `<p class="muted">Feedback needs a one-time setup: run <b>feedback.sql</b> in Supabase (SQL Editor).</p>`;
const fbWhen = ts => new Date(ts).toLocaleString("en-GB", {timeZone: CLINIC_TIME_ZONE, day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true});

async function loadFeedback(limit = 500){
  const {data, error} = await sb.from("feedback").select("*").order("created_at", {ascending: false}).limit(limit);
  if(error) return {error};
  return {list: data};
}
// The topics people tap most, split into what went well and what didn't (last 30 days)
function fbTopics(list){
  const since = Date.now() - 30 * 864e5, good = new Map(), bad = new Map();
  list.filter(f => new Date(f.created_at) >= since).forEach(f => (f.tags || []).forEach(t => {
    const m = f.kind === "complaint" || (f.rating && f.rating <= 3) ? bad : f.kind === "suggestion" ? null : good;
    if(m) m.set(t, (m.get(t) || 0) + 1);
  }));
  const top = m => [...m].sort((a, b) => b[1] - a[1]).slice(0, 4);
  return {good: top(good), bad: top(bad)};
}
const fbTopicLine = tp => `${tp.bad.length ? `<p class="fb-tops"><b class="fee-due">Needs work:</b> ${tp.bad.map(([t, n]) => `<span class="fb-tag bad">${esc(t)} ×${n}</span>`).join(" ")}</p>` : ""}${tp.good.length ? `<p class="fb-tops"><b style="color:var(--green)">Going well:</b> ${tp.good.map(([t, n]) => `<span class="fb-tag">${esc(t)} ×${n}</span>`).join(" ")}</p>` : ""}`;
function fbSummary(list){
  const since = Date.now() - 30 * 864e5, recent = list.filter(f => new Date(f.created_at) >= since), rated = recent.filter(f => f.rating);
  return {avg: rated.length ? rated.reduce((s, f) => s + f.rating, 0) / rated.length : null, rated: rated.length, recent: recent.length,
    fresh: list.filter(f => f.status === "new").length, openComplaints: list.filter(f => f.kind === "complaint" && f.status !== "resolved").length};
}

/* ---- dashboard card ---- */
async function drawHomeFeedback(){
  const box = $("hFeedback"); if(!box) return;
  const r = await loadFeedback(200);
  if(!box.isConnected) return;
  if(r.error){ box.innerHTML = `<h2>Feedback & complaints</h2>${fbSetup}`; return; }
  const s = fbSummary(r.list), latest = r.list.slice(0, 3);
  box.innerHTML = `<div class="panel-head"><h2>Feedback & complaints</h2><button class="btn ghost small" id="hfOpen">Open</button></div>
    <div class="fb-kpis">
      <div><b>${s.avg != null ? s.avg.toFixed(1) : "–"}</b><span class="muted">${s.avg != null ? `${fbStars(Math.round(s.avg))}<br>${s.rated} rating${s.rated === 1 ? "" : "s"}, last 30 days` : "No ratings yet"}</span></div>
      <div><b>${s.fresh}</b><span class="muted">new to read</span></div>
      <div><b class="${s.openComplaints ? "fee-due" : ""}">${s.openComplaints}</b><span class="muted">open complaint${s.openComplaints === 1 ? "" : "s"}</span></div>
    </div>
    ${fbTopicLine(fbTopics(r.list))}
    ${latest.length ? `<ul class="lab-list">${latest.map(f => `<li><span><span class="chip ${FB_KIND[f.kind][1]}">${FB_KIND[f.kind][0]}</span> ${fbStars(f.rating)}
      <span class="muted">${esc(f.message.slice(0, 110))}${f.message.length > 110 ? "…" : ""} · ${fbWhen(f.created_at)}</span></span>${f.status === "new" ? `<span class="chip s-waiting">New</span>` : ""}</li>`).join("")}</ul>`
      : `<p class="muted">Nothing yet. Put the QR poster up at reception so patients can scan it.</p>`}
    <div class="actions"><button class="btn ghost small" id="hfPoster">Print QR poster</button></div>`;
  $("hfOpen").onclick = () => goView("feedback");
  $("hfPoster").onclick = printFeedbackPoster;
}

/* ---- full page ---- */
async function renderFeedback(){
  $("left").hidden = true; $("left").innerHTML = "";
  const tabs = [["list", "Feedback & complaints"], ["page", "Public page & QR"]];
  $("right").innerHTML = `<div class="panel"><div class="panel-head"><h2>Feedback & complaints</h2><a class="btn ghost small" href="${esc(fbPageUrl())}" target="_blank" rel="noopener">Open the public page</a></div>
    <div class="team-tabs" role="group" aria-label="Feedback section">${tabs.map(([k, l]) => `<button class="btn ghost small" data-fbt="${k}" aria-pressed="${FB.tab === k}">${l}</button>`).join("")}</div>
    <div id="fbBody"><p class="muted">Loading…</p></div></div>`;
  $("right").querySelectorAll("[data-fbt]").forEach(b => b.onclick = () => { FB.tab = b.dataset.fbt; renderFeedback(); });
  FB.tab === "page" ? fbPublicPage() : fbList();
}
async function fbList(){
  const r = await loadFeedback();
  const box = $("fbBody"); if(!box) return;
  if(r.error){ box.innerHTML = fbSetup; return; }
  FB.list = r.list;
  const s = fbSummary(r.list);
  const filters = {open: ["Open", f => f.status !== "resolved"], new: ["New", f => f.status === "new"], complaint: ["Complaints", f => f.kind === "complaint"],
    praise: ["Compliments", f => f.kind === "compliment"], resolved: ["Resolved", f => f.status === "resolved"], all: ["All", () => true]};
  const shown = r.list.filter(filters[FB.filter][1]);
  const dist = [5, 4, 3, 2, 1].map(n => [n, r.list.filter(f => f.rating === n).length]), maxD = Math.max(1, ...dist.map(d => d[1]));
  box.innerHTML = `<div class="fb-top">
      <div class="fb-kpis">
        <div><b>${s.avg != null ? s.avg.toFixed(1) : "–"}</b><span class="muted">${s.avg != null ? `${fbStars(Math.round(s.avg))}<br>average, last 30 days` : "No ratings yet"}</span></div>
        <div><b>${s.recent}</b><span class="muted">messages, last 30 days</span></div>
        <div><b>${s.fresh}</b><span class="muted">new to read</span></div>
        <div><b class="${s.openComplaints ? "fee-due" : ""}">${s.openComplaints}</b><span class="muted">open complaints</span></div>
      </div>
      ${r.list.some(f => f.rating) ? `<div class="fb-dist" aria-label="Ratings">${dist.map(([n, c]) => `<div><span>${n}★</span><i><em style="width:${Math.round(c / maxD * 100)}%"></em></i><span>${c}</span></div>`).join("")}</div>` : ""}
    </div>
    ${fbTopicLine(fbTopics(r.list))}
    <div class="picks" style="margin:.8rem 0">${Object.entries(filters).map(([k, [l, f]]) => `<button type="button" class="pick" data-fbf="${k}" aria-pressed="${FB.filter === k}">${l} (${r.list.filter(f).length})</button>`).join("")}</div>
    ${shown.length ? `<ul class="fb-list">${shown.map(f => `<li class="${f.status === "new" ? "fresh" : ""}">
      <div class="fb-line"><span class="chip ${FB_KIND[f.kind][1]}">${FB_KIND[f.kind][0]}</span>${fbStars(f.rating)}<span class="chip ${FB_STATUS[f.status][1]}">${FB_STATUS[f.status][0]}</span><span class="muted">${fbWhen(f.created_at)}</span></div>
      ${(f.tags || []).length ? `<div class="fb-tagrow">${f.tags.map(t => `<span class="fb-tag ${f.kind === "complaint" || (f.rating && f.rating <= 3) ? "bad" : ""}">${esc(t)}</span>`).join("")}</div>` : ""}
      ${f.message && f.message !== (f.tags || []).join(", ") ? `<p dir="auto">${esc(f.message)}</p>` : ""}
      <div class="muted fb-who">${[f.name ? esc(f.name) : "No name given", f.phone ? esc(f.phone) : "", f.mr ? `MR ${esc(f.mr)}` : "", f.visit_date ? `visit ${fmtDate(f.visit_date)}` : ""].filter(Boolean).join(" · ")}</div>
      ${f.doctor_note ? `<div class="fb-note"><b>Your note:</b> ${esc(f.doctor_note)}</div>` : ""}
      <div class="actions" style="margin:.5rem 0 0">
        ${f.status === "new" ? `<button class="btn ghost small" data-fbs="${f.id}|in_progress">Looking into it</button>` : ""}
        ${f.status !== "resolved" ? `<button class="btn small" data-fbs="${f.id}|resolved">Mark resolved</button>` : `<button class="btn ghost small" data-fbs="${f.id}|in_progress">Reopen</button>`}
        <button class="btn ghost small" data-fbn="${f.id}">${f.doctor_note ? "Edit note" : "Add note"}</button>
        ${f.phone && waLink(f.phone, "") ? `<button class="btn wa small" data-fbwa="${f.id}">Reply on WhatsApp</button>` : ""}
        ${f.mr && mrFromScan(f.mr) != null ? `<button class="btn ghost small" data-fbmr="${f.id}">Open patient</button>` : ""}
        <button class="btn ghost small" data-fbdel="${f.id}">Delete</button>
      </div></li>`).join("")}</ul>`
      : `<p class="muted">${r.list.length ? "Nothing here." : `No feedback yet. Print the QR poster (Public page & QR) and put it up at reception.`}</p>`}`;
  box.querySelectorAll("[data-fbf]").forEach(b => b.onclick = () => { FB.filter = b.dataset.fbf; fbList(); });
  const find = id => FB.list.find(f => f.id === id);
  box.querySelectorAll("[data-fbs]").forEach(b => b.onclick = () => busy(b, async () => {
    const [id, st] = b.dataset.fbs.split("|");
    const {error} = await sb.from("feedback").update({status: st}).eq("id", id);
    if(error){ fail(error, "Couldn’t update"); return; }
    toast(st === "resolved" ? "Marked resolved" : "Marked in progress"); fbList();
  }));
  box.querySelectorAll("[data-fbn]").forEach(b => b.onclick = () => {
    const f = find(b.dataset.fbn);
    const {close} = showModal(`<h2 style="margin-top:0">Note</h2><p class="muted" style="margin-top:0">For your own record: what was done about it.</p>
      <textarea id="fbNote" style="min-height:6rem" dir="auto">${esc(f.doctor_note || "")}</textarea>
      <div class="actions"><button class="btn" id="fbnGo">Save note</button><button class="btn ghost" id="fbnNo">Cancel</button></div>`, "Note");
    $("fbnNo").onclick = close;
    $("fbnGo").onclick = e => busy(e.currentTarget, async () => {
      const {error} = await sb.from("feedback").update({doctor_note: $("fbNote").value.trim() || null, status: f.status === "new" ? "in_progress" : f.status}).eq("id", f.id);
      if(error){ fail(error, "Couldn’t save"); return; }
      close(); toast("Note saved"); fbList();
    });
  });
  box.querySelectorAll("[data-fbwa]").forEach(b => b.onclick = () => {
    const f = find(b.dataset.fbwa), who = f.name ? " " + f.name.split(/\s+/)[0] : "";
    const text = f.kind === "complaint"
      ? `Assalam-o-Alaikum${who}, this is ${S.me.full_name} from ${S.clinic.clinic_name}. Thank you for telling us about your experience. I’m sorry it happened. `
      : `Assalam-o-Alaikum${who}, this is ${S.me.full_name} from ${S.clinic.clinic_name}. Thank you for your ${f.kind === "compliment" ? "kind words" : f.kind}. `;
    window.open(waLink(f.phone, text), "_blank", "noopener");
    if(f.status === "new") sb.from("feedback").update({status: "in_progress"}).eq("id", f.id).then(() => fbList());
  });
  box.querySelectorAll("[data-fbmr]").forEach(b => b.onclick = () => showCheckin(find(b.dataset.fbmr).mr));
  box.querySelectorAll("[data-fbdel]").forEach(b => b.onclick = () => {
    const {close} = showModal(`<h2 style="margin-top:0">Delete this message?</h2><p>It will be removed for good.</p>
      <div class="actions"><button class="btn danger" id="fbdGo">Delete</button><button class="btn ghost" id="fbdNo">Cancel</button></div>`, "Delete");
    $("fbdNo").onclick = close;
    $("fbdGo").onclick = e => busy(e.currentTarget, async () => {
      const {error} = await sb.from("feedback").delete().eq("id", b.dataset.fbdel);
      if(error){ fail(error, "Couldn’t delete"); return; }
      close(); toast("Deleted"); fbList();
    });
  });
}
// What the public page shows besides the clinic details in Settings
async function fbPublicPage(){
  const box = $("fbBody");
  const {data, error} = await sb.from("clinic_settings").select("*").order("id").limit(1).maybeSingle();
  if(error || !data){ box.innerHTML = `<p class="error-box">${esc(error?.message || "Clinic details not found")}</p>`; return; }
  if(!("public_hours" in data)){ box.innerHTML = fbSetup; return; }
  const url = fbPageUrl();
  box.innerHTML = `<div class="att-qr-box">${qrImg(url, "att-qr")}
      <div><p style="margin-top:0">Patients scan this to open the clinic page: your details, timings, call, WhatsApp, directions, and the feedback & complaints form (English and Urdu). No login needed.</p>
        <p class="muted" style="font-size:.88rem;word-break:break-all">${esc(url)}</p>
        <div class="actions"><button class="btn" id="fpPoster">Print QR poster</button><a class="btn ghost" href="${esc(url)}" target="_blank" rel="noopener">Open the page</a></div></div></div>
    <h3>What the page shows</h3>
    <p class="muted" style="margin-top:0">Clinic name, doctor, qualifications, address, phone and WhatsApp come from <b>Settings → Clinic details</b>. Add the rest here.</p>
    <label for="fpHours">Timings</label><textarea id="fpHours" style="min-height:4rem" dir="auto" placeholder="e.g. Monday to Saturday, 9 am – 9 pm&#10;Sunday closed">${esc(data.public_hours || "")}</textarea>
    <label for="fpAbout" style="margin-top:.6rem">About the clinic</label><textarea id="fpAbout" style="min-height:4rem" dir="auto" placeholder="A few lines for patients">${esc(data.public_about || "")}</textarea>
    <label for="fpSvc" style="margin-top:.6rem">Services <span class="muted" style="font-weight:400">(one per line or comma-separated)</span></label><textarea id="fpSvc" style="min-height:4rem" dir="auto" placeholder="General consultation, Daycare & drips, Wound dressing, Lab tests, Pharmacy">${esc(data.public_services || "")}</textarea>
    <label for="fpReview" style="margin-top:.6rem">Google review link <span class="muted" style="font-weight:400">(optional; shown to patients who tap a happy face)</span></label><input id="fpReview" value="${esc(data.public_review || "")}" placeholder="https://g.page/r/…/review" autocomplete="off">
    <label for="fpMap" style="margin-top:.6rem">Google Maps link <span class="muted" style="font-weight:400">(optional; otherwise the address is used)</span></label><input id="fpMap" value="${esc(data.public_map || "")}" placeholder="https://maps.app.goo.gl/…" autocomplete="off">
    <div class="actions"><button class="btn" id="fpSave">Save</button></div>`;
  $("fpPoster").onclick = printFeedbackPoster;
  $("fpSave").onclick = e => busy(e.currentTarget, async () => {
    const map = val("fpMap"), review = val("fpReview");
    if([map, review].some(x => x && !/^https?:\/\//i.test(x))){ toast("Links should start with https://", true); return; }
    const {error} = await sb.from("clinic_settings").update({public_hours: val("fpHours") || null, public_about: val("fpAbout") || null, public_services: val("fpSvc") || null, public_map: map || null, ...("public_review" in data ? {public_review: review || null} : {})}).eq("id", data.id);
    if(error){ fail(error, "Couldn’t save"); return; }
    toast("Saved. The public page shows it now.");
  });
}
function printFeedbackPoster(){
  const c = S.clinic;
  printAs("Feedback QR poster", c.clinic_name);
  doPrint(`<div class="fb-poster">
    <img src="logo-print.png" alt="" class="fbp-logo">
    <h1>How was your visit?</h1>
    <p class="fbp-ur" dir="rtl" lang="ur">آپ کا وزٹ کیسا رہا؟</p>
    <p class="fbp-sub">Scan to share feedback, a suggestion or a complaint.<br>It goes straight to the doctor.</p>
    <div class="fbp-qr">${qrImg(fbPageUrl(), "")}</div>
    <p class="fbp-sub">Clinic timings, contact and directions are there too.</p>
    <p class="fbp-ur small" dir="rtl" lang="ur">رائے، تجویز یا شکایت کے لیے اسکین کریں</p>
    <p class="fbp-foot">${esc(c.clinic_name)}${c.phone ? " · " + esc(c.phone) : ""}</p></div>`);
}
