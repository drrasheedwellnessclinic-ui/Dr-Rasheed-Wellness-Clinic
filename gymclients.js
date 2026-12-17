/* ======== Gym clients: Giants Gym members' "Clinic consultation" requests ========
   The gym app sends nothing here by itself: with the link key (Settings → Giants Gym link, run gym-link.sql)
   this screen reads the requests from the gym's database and answers them. The reply appears in the
   member's gym app. Doctor only (the requests carry members' phone numbers). */

const GC = {key: undefined, client: null, data: null, filter: "new", setup: false, timer: null};
const GC_TOPIC = /^(Nutrition|Training advice|Pain or injury|Other):\s*/;

async function gcKey(force){
  if(GC.key !== undefined && !force) return GC.key;
  const {data, error} = await sb.from("gym_link").select("gym_key, saved_at").maybeSingle();
  GC.setup = !!error && /gym_link|schema cache|relation/i.test(error.message);
  GC.key = error ? null : (data?.gym_key || null);
  GC.savedAt = data?.saved_at || null;
  return GC.key;
}
function gcClient(){
  return GC.client || (GC.client = window.supabase.createClient(GYM_SRC.url, GYM_SRC.key, {auth: {persistSession: false, autoRefreshToken: false, storageKey: "drw-gym-link"}}));
}
async function gcFetch(status, key){
  const k = key || await gcKey();
  if(!k) return {error: {message: GC.setup ? "setup" : "nokey"}};
  return Promise.race([gcClient().rpc("clinic_consults", {p_key: k, p_status: status}),
                       new Promise(r => setTimeout(() => r({error: {message: "The gym app didn’t answer. Check the internet and try again."}}), 12000))]);
}

// "Gym clients 3" on the menu
async function gymBadge(){
  if(S.me?.role !== "doctor") return;
  const label = n => { const b = app.querySelector('[data-view="gym"]'); if(!b) return; const l = b.querySelector(".tl") || b; l.innerHTML = n ? `Gym clients <span class="badge">${n}</span>` : "Gym clients"; placeInd(false); };
  if(GC.lastAt && Date.now() - GC.lastAt < 60000){ label(GC.lastN || 0); return; }   // menu redraws: reuse the last count
  GC.lastAt = Date.now();
  const res = await gcFetch("new").catch(() => ({error: true}));
  const n = res.error ? 0 : Number(res.data?.new || 0);
  label(n);
  if(n && GC.lastN != null && n > GC.lastN) toast(`New consultation request from a Giants Gym member`);
  GC.lastN = n;
  clearTimeout(GC.timer); GC.timer = setTimeout(() => { GC.lastAt = 0; gymBadge(); }, 3 * 60 * 1000);
}

async function renderGymClients(){
  $("left").innerHTML = `<h2>Gym clients</h2><p class="muted" style="margin-top:0">Giants Gym members asking the clinic for nutrition, training or health advice from their gym app.</p>
    <div class="fu-filters" id="gcf"></div><p class="muted" style="font-size:.85rem" id="gc-note"></p>`;
  $("right").innerHTML = `<p class="muted">Loading…</p>`;
  const res = await gcFetch(GC.filter === "answered" ? "all" : GC.filter);
  if(res.error){
    const m = res.error.message;
    $("right").innerHTML = m === "setup" ? `<div class="empty">One-time setup: run <b>gym-link.sql</b> in Supabase, then reload the app.</div>`
      : m === "nokey" ? `<div class="empty">Link the gym app first.<br><span class="muted">In the gym app: Settings → Giants Plus → <b>Link the clinic app</b>, copy the key, then paste it here in Settings → <b>Giants Gym link</b>.</span><div class="actions" style="justify-content:center;margin-top:.8rem"><button class="btn" id="gc-goset">Open Giants Gym link</button></div></div>`
      : `<div class="empty">${esc(/not recognised/i.test(m) ? "The gym link key doesn’t work any more (it was replaced or unlinked in the gym app). Paste the new key in Settings → Giants Gym link." : m)}</div>`;
    $("gc-goset")?.addEventListener("click", () => { setTab = "gym"; goView("settings"); });
    return;
  }
  GC.data = res.data;
  let items = res.data.items || [];
  if(GC.filter === "answered") items = items.filter(x => x.status !== "new");
  const nNew = Number(res.data.new || 0);
  GC.lastN = nNew; GC.lastAt = Date.now();
  $("gcf").innerHTML = [["new", "Waiting", nNew, "s-waiting"], ["answered", "Answered", null, "s-done"], ["all", "All", null, ""]]
    .map(([k, l, n, cls]) => `<button data-f="${k}" aria-pressed="${GC.filter === k}"><span>${l}</span>${n != null ? `<span class="n chip ${cls}">${n}</span>` : ""}</button>`).join("");
  $("gcf").querySelectorAll("[data-f]").forEach(b => b.onclick = () => { GC.filter = b.dataset.f; renderGymClients(); });
  $("gc-note").textContent = "Your reply shows in the member’s gym app. Phone numbers are visible only to you.";
  const when = ts => new Date(ts).toLocaleString("en-GB", {day: "numeric", month: "short", hour: "numeric", minute: "2-digit"});
  const planTxt = m => m.plan ? `${esc(m.plan)}${m.plan_status === "expired" ? " (ended)" : m.days_left != null && m.days_left >= 0 ? ` · ${m.days_left} day${m.days_left === 1 ? "" : "s"} left` : ""}` : "No plan";
  $("right").innerHTML = `<h2>${GC.filter === "new" ? "Waiting for you" : GC.filter === "answered" ? "Answered" : "All requests"}</h2>` + (items.length ? items.map(r => {
    const m = r.member || {}, topic = (String(r.note || "").match(GC_TOPIC) || [])[1], text = String(r.note || "").replace(GC_TOPIC, "");
    const h = m.health || {}, bmi = m.weight && m.height ? (m.weight / ((m.height / 100) ** 2)).toFixed(1) : null;
    const wa = waLink(m.phone, `Assalam-o-Alaikum ${String(m.name || "").split(" ")[0]}, this is ${S.clinic.clinic_name} about your consultation request from Giants Gym: `);
    return `<article class="visit gc-card" data-gc="${r.id}">
      <div class="visit-head"><b>${esc(m.name || "Member")}</b><span class="mr" style="margin:0">${esc(m.code || "")}</span>
        ${topic ? `<span class="chip s-pharmacy">${esc(topic)}</span>` : ""}
        ${r.status === "new" ? `<span class="chip s-waiting">Waiting</span>` : r.status === "done" ? `<span class="chip s-done">Answered</span>` : `<span class="chip s-out">Declined</span>`}</div>
      <p class="muted">${[m.age ? `${m.age} y` : "", m.gender ? esc(m.gender[0].toUpperCase() + m.gender.slice(1)) : "", m.section ? (m.section === "ladies" ? "Ladies section" : "Gents section") : "", planTxt(m), m.pt ? "Personal training" : "", m.visits_30d != null ? `${m.visits_30d} gym visits in 30 days` : ""].filter(Boolean).join(" · ")}</p>
      ${m.weight || m.height ? `<p class="muted">${m.weight ? `Weight <b>${esc(m.weight)} kg</b>` : ""}${m.height ? ` · height ${esc(m.height)} cm` : ""}${bmi ? ` · BMI <b>${bmi}</b>` : ""}${m.weighed_on ? ` (${fmtDate(m.weighed_on)})` : ""}</p>` : ""}
      ${Object.keys(h).length ? `<p class="gc-health">${[h.conditions && `Conditions: ${esc(h.conditions)}`, h.bp && `BP ${esc(h.bp)}`, h.injuries && `Injuries: ${esc(h.injuries)}`, h.medications && `Medicines: ${esc(h.medications)}`].filter(Boolean).join(" · ")}</p>` : ""}
      <blockquote class="gc-note" dir="auto">${esc(text)}</blockquote>
      <p class="muted" style="font-size:.85rem">Asked ${when(r.created_at)}${r.handled_at ? ` · answered ${when(r.handled_at)}` : ""}</p>
      ${r.reply ? `<p class="gc-reply"><b>Your reply:</b> ${esc(r.reply)}</p>` : ""}
      <div class="actions" style="margin-top:.5rem">
        ${m.phone ? `<a class="btn ghost small" href="tel:${esc(m.phone)}">Call ${esc(m.phone)}</a>` : ""}
        ${wa ? `<a class="btn wa small" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ""}
        ${r.status === "new" ? `<button class="btn small" data-reply>Reply &amp; mark answered</button><button class="btn ghost small" data-decline>Decline</button>`
          : `<button class="btn ghost small" data-reopen>Move back to waiting</button>`}
      </div></article>`;
  }).join("") : `<div class="empty">${GC.filter === "new" ? "No requests waiting. When a gym member asks for a consultation, it appears here." : "Nothing here yet."}</div>`);
  $("right").querySelectorAll("[data-gc]").forEach(card => {
    const r = items.find(x => x.id === card.dataset.gc);
    card.querySelector("[data-reply]")?.addEventListener("click", () => gcReply(r, "done"));
    card.querySelector("[data-decline]")?.addEventListener("click", () => gcReply(r, "declined"));
    card.querySelector("[data-reopen]")?.addEventListener("click", () => gcSet(r, "new", null));
  });
  gymBadge();
}

async function gcSet(r, status, reply){
  const {error} = await gcClient().rpc("clinic_consult_update", {p_key: await gcKey(), p_id: r.id, p_status: status, p_reply: reply});
  if(error){ fail(error, "Couldn’t update the request"); return false; }
  toast(status === "done" ? "Answered. The member sees your reply in the gym app." : status === "declined" ? "Declined" : "Moved back to waiting");
  GC.lastAt = 0; renderGymClients();
  return true;
}
function gcReply(r, status){
  const first = String(r.member?.name || "").split(" ")[0];
  const quick = status === "done"
    ? [`Please visit the clinic for your consultation. Call ${S.clinic.phone || "the clinic"} to book a time.`, "We will call you today to discuss it.", "Please come to the clinic on your next gym day and bring any reports you have."]
    : ["Please book a regular clinic appointment for this.", "This needs an in-person check-up. Please visit the clinic."];
  const {el, close} = showModal(`<h2 style="margin-top:0">${status === "done" ? "Reply to" : "Decline"} ${esc(r.member?.name || "the member")}</h2>
    <p class="muted" style="margin-top:0">${first} sees this in the Giants Gym app.</p>
    <div class="gc-quick">${quick.map((q, i) => `<button type="button" class="btn ghost small" data-q="${i}">${esc(q.length > 60 ? q.slice(0, 57) + "…" : q)}</button>`).join("")}</div>
    <textarea id="gc-text" rows="4" maxlength="500" dir="auto" placeholder="${status === "done" ? "Your advice or next step" : "Reason (optional)"}"></textarea>
    <div class="actions"><button class="btn" id="gc-send">${status === "done" ? "Send reply" : "Decline"}</button><button class="btn ghost" id="gc-cancel">Cancel</button></div>`, "Reply");
  el.querySelectorAll("[data-q]").forEach(b => b.onclick = () => { $("gc-text").value = quick[b.dataset.q]; $("gc-text").focus(); });
  $("gc-cancel").onclick = close;
  $("gc-text").focus();
  $("gc-send").onclick = () => busy($("gc-send"), async () => {
    const t = $("gc-text").value.trim();
    if(status === "done" && t.length < 2){ toast("Write a short reply for the member", true); return; }
    if(await gcSet(r, status, t || null)) close();
  });
}

// Settings → Giants Gym link
async function renderGymLinkSettings(){
  $("right").innerHTML = `<div class="panel grid"><p class="muted">Loading…</p></div>`;
  const key = await gcKey(true);
  if(GC.setup){ $("right").innerHTML = `<div class="panel"><h2 style="margin-top:0">Giants Gym link</h2><p>One-time setup: run <b>gym-link.sql</b> in Supabase, then reload the app.</p></div>`; return; }
  let status = "";
  if(key){
    const res = await gcFetch("new", key);
    status = res.error ? `<p class="bad-text">⚠ ${esc(/not recognised/i.test(res.error.message) ? "This key no longer works. Make a new one in the gym app and paste it below." : res.error.message)}</p>`
      : `<p style="color:var(--green)">● Linked to ${esc(res.data.gym || "the gym")} · ${Number(res.data.new || 0)} request${Number(res.data.new) === 1 ? "" : "s"} waiting</p>`;
  }
  $("right").innerHTML = `<div class="panel grid">
    <h2 style="margin:0">Giants Gym link</h2>
    <p class="muted" style="margin:0">Members of Giants Gym can ask the clinic for nutrition, training or health advice from their gym app. With this link their requests come to <b>Gym clients</b> here, with age, membership, weight and health notes, and your reply goes back to their app. Only you can see this.</p>
    ${status}
    <div><label for="gl-key">${key ? "Replace the link key" : "Link key from the gym app"} <span class="muted">(gym app → Settings → Giants Plus → Link the clinic app)</span></label>
      <input id="gl-key" type="password" autocomplete="off" spellcheck="false" placeholder="${key ? "•••••••••••• " + esc(key.slice(-4)) : "gc_…"}"></div>
    <div class="actions" style="margin:0"><button class="btn" id="gl-save">Save and test</button>${key ? `<button class="btn ghost" id="gl-del">Unlink</button><button class="btn ghost" id="gl-open">Open Gym clients</button>` : ""}</div>
  </div>`;
  $("gl-save").onclick = () => busy($("gl-save"), async () => {
    const k = $("gl-key").value.trim();
    if(!/^gc_[a-f0-9]{30,}$/i.test(k)){ toast("Paste the whole key from the gym app (it starts with gc_)", true); return; }
    const res = await gcFetch("new", k);
    if(res.error){ toast(/not recognised/i.test(res.error.message) ? "The gym app doesn’t recognise this key. Make a new one there and paste it again." : res.error.message, true); return; }
    const {error} = await sb.from("gym_link").upsert({id: 1, gym_key: k, saved_at: new Date().toISOString(), saved_by: S.me.id});
    if(error){ fail(error, "Couldn’t save the key"); return; }
    GC.key = k; GC.lastAt = 0; toast(`Linked to ${res.data.gym || "the gym"}`); renderGymLinkSettings(); gymBadge();
  });
  $("gl-del")?.addEventListener("click", () => busy($("gl-del"), async () => {
    if(!confirm("Unlink the gym app? Gym clients will stop showing here.")) return;
    const {error} = await sb.from("gym_link").delete().eq("id", 1);
    if(error){ fail(error, "Couldn’t unlink"); return; }
    GC.key = null; GC.lastAt = 0; toast("Unlinked"); renderGymLinkSettings(); gymBadge();
  }));
  $("gl-open")?.addEventListener("click", () => goView("gym"));
}
