/* ======== The clinic's public page (clinic.html) ========
   Settings → Public page fills it in; the dashboard card shares it (QR, link, WhatsApp, poster). */

const pubUrl = () => clinicPageUrl();
const PUB_DAYS = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]];
const pubSetup = `<p class="muted">The public page needs a one-time setup: run <b>public-page.sql</b> in Supabase (SQL Editor), then reload.</p>`;

// Dashboard "Public page" button: what the page is, and ways to share it
async function openPublicPage(){
  const url = pubUrl();
  const {close} = showModal(`<div class="pub-modal"><div class="panel-head" style="margin:0"><h2 style="margin:0">Public page</h2><a class="btn ghost small" href="${esc(url)}" target="_blank" rel="noopener">Open ↗</a></div>
    <div id="pubSetup"></div>
    <div class="pub-card">
      <button class="pub-qr" id="pubQr" title="Print the QR poster" aria-label="Print the QR poster">${qrImg(url, "")}</button>
      <div class="pub-txt"><p style="margin:0">Timings with open-now, call, WhatsApp, directions, your doctors, services, Giants Gym and the feedback form. Anyone can open it, no login.</p>
        <p class="muted pub-link">${esc(url.replace(/^https?:\/\//, ""))}</p></div>
    </div>
    <div class="actions" style="margin:.8rem 0 0;flex-wrap:wrap">
      <button class="btn small" id="pubCopy">Copy link</button>
      <a class="btn ghost small" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`${S.clinic?.clinic_name || "Our clinic"}: timings, doctors, services and directions\n${url}`)}">Share on WhatsApp</a>
      <button class="btn ghost small" id="pubPoster">Print QR poster</button>
      <button class="btn ghost small" id="pubEdit">Edit page</button>
    </div></div>`, "Public page");
  $("pubCopy").onclick = async e => { const b = e.currentTarget; try{ await navigator.clipboard.writeText(url); b.textContent = "Copied ✓"; setTimeout(() => b.textContent = "Copy link", 1600); }catch(_){ toast(url); } };
  $("pubPoster").onclick = $("pubQr").onclick = () => { close(); printPublicPoster(); };
  $("pubEdit").onclick = () => { close(); setTab = "public"; goView("settings"); };
  const {error} = await sb.rpc("public_clinic_page");
  if(error && $("pubSetup")) $("pubSetup").innerHTML = pubSetup;
}

function printPublicPoster(){
  const c = S.clinic;
  printAs("Clinic page QR poster", c.clinic_name);
  doPrint(`<div class="fb-poster">
    <img src="logo-print.png" alt="" class="fbp-logo">
    <h1>Scan for our clinic</h1>
    <p class="fbp-ur" dir="rtl" lang="ur">ہمارے کلینک کی معلومات کے لیے اسکین کریں</p>
    <p class="fbp-sub">Timings, call, WhatsApp, directions,<br>our doctors and services.</p>
    <div class="fbp-qr">${qrImg(pubUrl(), "")}</div>
    <p class="fbp-sub">Share it with family and friends.</p>
    <p class="fbp-foot">${esc(c.clinic_name)}${c.phone ? " · " + esc(c.phone) : ""}</p></div>`);
}

const gymPartsPicked = () => Object.fromEntries([...document.querySelectorAll("[data-gpart]")].map(x => [x.dataset.gpart, x.checked]));
// Settings → Public page
async function renderPublicSettings(){
  const box = $("right");
  box.innerHTML = `<div class="panel"><p class="muted">Loading…</p></div>`;
  const {data: c, error} = await sb.from("clinic_settings").select("*").order("id").limit(1).maybeSingle();
  if(error || !c){ box.innerHTML = `<div class="panel"><p class="error-box">${esc(error?.message || "Clinic details not found")}</p></div>`; return; }
  if(!("public_info" in c)){ box.innerHTML = `<div class="panel"><h2>Public page</h2>${pubSetup}</div>`; return; }
  const I = c.public_info || {}, days = new Set(Array.isArray(I.days) ? I.days.map(Number) : [1, 2, 3, 4, 5, 6]);
  const sh = Array.isArray(I.shifts) ? I.shifts : [];
  const url = pubUrl();
  box.innerHTML = `<div class="panel">
    <div class="panel-head"><h2>Public page</h2><a class="btn ghost small" href="${esc(url)}" target="_blank" rel="noopener">Open the page ↗</a></div>
    <p class="muted" style="margin-top:0">What anyone sees at <b>${esc(url.replace(/^https?:\/\//, ""))}</b>. Clinic name, doctor, qualifications, address, phone and WhatsApp come from <b>Clinic details</b>. The feedback form (patient QR codes) links here after a patient sends feedback.</p>

    <h3>The top of the page</h3>
    <p class="muted" style="margin-top:0;font-size:.9rem">Leave empty to use the suggested wording. In Urdu the page always uses its own Urdu wording.</p>
    <label for="pp-h1">Headline</label><input id="pp-h1" maxlength="70" value="${esc(I.headline || "")}" placeholder="Your family doctor, close to home" autocomplete="off">
    <label for="pp-sub" style="margin-top:.5rem">Line under it</label><textarea id="pp-sub" maxlength="200" style="min-height:3rem" placeholder="General medicine, pain management and rehab. Daycare, pharmacy and lab tests under one roof.">${esc(I.subline || "")}</textarea>
    <label class="tick" style="margin-top:.5rem"><input type="checkbox" id="pp-visit" ${I.show_visit === false ? "" : "checked"}> Show “Book a visit on WhatsApp” (patients choose a day, time and reason; WhatsApp opens with the message ready)</label>
    <label for="pp-reg" style="margin-top:.5rem">PMDC registration no. <span class="muted" style="font-weight:400">(shown under “Why patients choose us”)</span></label>
    <input id="pp-reg" maxlength="30" value="${esc(I.reg_no || "")}" placeholder="e.g. 12345-P" autocomplete="off">

    <h3>Why patients choose us</h3>
    <p class="muted" style="margin-top:0;font-size:.9rem">Three short points. Plain and factual works best: avoid words like “cure” or “guaranteed”.</p>
    ${[0, 1, 2].map(i => { const w = (Array.isArray(I.why) ? I.why : [])[i] || {}; const ph = [["A qualified doctor, every visit", "You are seen by the doctor, with time to explain and ask questions."], ["Pain, rehab and everyday illness", "From fever and blood pressure to back and joint pain, with a plan you can follow at home."], ["Everything in one place", "Daycare drips and procedures, pharmacy and lab tests without running around."]][i];
      return `<div class="pub-why"><input id="pp-w${i}t" maxlength="60" value="${esc(w.t || "")}" placeholder="${esc(ph[0])}" aria-label="Point ${i + 1}" autocomplete="off"><input id="pp-w${i}d" maxlength="140" value="${esc(w.d || "")}" placeholder="${esc(ph[1])}" aria-label="Point ${i + 1}, one line" autocomplete="off"></div>`; }).join("")}

    <h3>Timings</h3>
    <p class="muted" style="margin-top:0;font-size:.9rem">Used for the “Open now / Closed” sign at the top of the page.</p>
    <div class="pub-days" role="group" aria-label="Days open">${PUB_DAYS.map(([k, l]) => `<label class="tick pub-day"><input type="checkbox" data-pday="${k}" ${days.has(k) ? "checked" : ""}> ${l}</label>`).join("")}</div>
    <div class="pub-shifts">
      <div><label>Morning / first timing</label><span class="pub-tt"><input type="time" id="pp-o1" value="${esc(sh[0]?.[0] || "09:00")}"> to <input type="time" id="pp-c1" value="${esc(sh[0]?.[1] || "14:00")}"></span></div>
      <div><label>Evening / second timing <span class="muted" style="font-weight:400">(leave empty if none)</span></label><span class="pub-tt"><input type="time" id="pp-o2" value="${esc(sh[1]?.[0] || "")}"> to <input type="time" id="pp-c2" value="${esc(sh[1]?.[1] || "")}"></span></div>
    </div>
    <label for="pp-hours" style="margin-top:.6rem">Note under the timings <span class="muted" style="font-weight:400">(optional)</span></label>
    <textarea id="pp-hours" style="min-height:3rem" dir="auto" placeholder="e.g. Closed on public holidays. Daycare by appointment.">${esc(c.public_hours || "")}</textarea>

    <h3>About and services</h3>
    <label for="pp-about">About the clinic</label><textarea id="pp-about" style="min-height:4rem" dir="auto" placeholder="A few lines for patients">${esc(c.public_about || "")}</textarea>
    <p class="muted" style="font-size:.9rem;margin:.6rem 0 .3rem">Services switched on in <b>Settings → Services</b> are listed automatically.</p>
    <label class="tick"><input type="checkbox" id="pp-prices" ${I.show_prices ? "checked" : ""}> Show service prices</label>
    <label class="tick"><input type="checkbox" id="pp-docs" ${I.show_doctors === false ? "" : "checked"}> Show the doctors (names and qualifications)</label>
    <label for="pp-svc" style="margin-top:.6rem">Other services to list <span class="muted" style="font-weight:400">(one per line or comma-separated)</span></label>
    <textarea id="pp-svc" style="min-height:3.5rem" dir="auto" placeholder="General consultation, Daycare & drips, Wound dressing, Lab tests, Pharmacy">${esc(c.public_services || "")}</textarea>

    <h3>Giants Gym on this page</h3>
    <label class="tick"><input type="checkbox" id="pp-showgym" ${I.show_gym === false ? "" : "checked"}> Show the Giants Gym card: gents and ladies timings with open-now, plans and fees, call, WhatsApp and directions (read live from the gym app)</label>

    <h3>Giants Gym advert on prescriptions</h3>
    <p class="muted" style="margin-top:0;font-size:.9rem">A small band at the bottom of each prescription with the gym’s gents and ladies timings and plans, taken live from the gym app. Prices show only if “show prices” is on in the gym app’s public page.</p>
    <label class="tick ga-master"><input type="checkbox" id="pp-gymad" ${I.gym_ad === false ? "" : "checked"}> <b>Print the Giants Gym advert on prescriptions</b></label>
    <fieldset class="ga-parts" id="ppGymParts" ${I.gym_ad === false ? "disabled" : ""}><legend>What to show</legend>
      ${GYMAD_PARTS.map(([k, l]) => `<label class="tick"><input type="checkbox" data-gpart="${k}" ${((I.gym_ad_parts || {})[k]) === false ? "" : "checked"}> ${l}</label>`).join("")}
      <label for="pp-gymnote" style="margin-top:.4rem;grid-column:1/-1">Offer line <span class="muted" style="font-weight:400">(optional)</span></label>
      <input id="pp-gymnote" style="grid-column:1/-1" value="${esc(I.gym_ad_note || "")}" maxlength="120" placeholder="e.g. Clinic patients get the admission fee waived" autocomplete="off">
    </fieldset>
    <p class="muted" style="font-size:.85rem;margin:.6rem 0 .2rem">Preview (updates as you tick):</p>
    <div id="ppGymBox"><p class="muted">Loading the gym’s details…</p></div>

    <h3>Links</h3>
    <div class="pub-links">
      <div><label for="pp-gym">Giants Gym page</label><input id="pp-gym" value="${esc(I.gym_url || "")}" placeholder="https://…/gym.html" autocomplete="off" inputmode="url"><small class="muted">Open the gym’s public page, copy the address bar, paste here. Shown on this page and after feedback is sent.</small></div>
      <div><label for="pp-map">Google Maps</label><input id="pp-map" value="${esc(c.public_map || "")}" placeholder="https://maps.app.goo.gl/…" autocomplete="off" inputmode="url"></div>
      <div><label for="pp-review">Google review link</label><input id="pp-review" value="${esc(c.public_review || "")}" placeholder="https://g.page/r/…/review" autocomplete="off" inputmode="url"><small class="muted">Offered to patients who tap a happy face on the feedback form.</small></div>
      <div><label for="pp-ig">Instagram</label><input id="pp-ig" value="${esc(I.instagram || "")}" placeholder="https://instagram.com/…" autocomplete="off" inputmode="url"></div>
      <div><label for="pp-fbk">Facebook</label><input id="pp-fbk" value="${esc(I.facebook || "")}" placeholder="https://facebook.com/…" autocomplete="off" inputmode="url"></div>
      <div><label for="pp-tt">TikTok</label><input id="pp-tt" value="${esc(I.tiktok || "")}" placeholder="https://tiktok.com/@…" autocomplete="off" inputmode="url"></div>
      <div><label for="pp-yt">YouTube</label><input id="pp-yt" value="${esc(I.youtube || "")}" placeholder="https://youtube.com/@…" autocomplete="off" inputmode="url"></div>
    </div>
    <div class="actions"><button class="btn" id="ppSave">Save</button><a class="btn ghost" href="${esc(url)}" target="_blank" rel="noopener">See the page</a></div>
  </div>
  ${wmPanelHtml()}`;
  wireWebMedia(I);
  // live preview of the advert with what's ticked
  const drawGymPrev = () => {
    const keep = S.clinic.public_info;
    S.clinic.public_info = {...(keep || {}), gym_ad: true, gym_ad_note: val("pp-gymnote") || null, gym_url: val("pp-gym") || null, gym_ad_parts: gymPartsPicked()};
    const html = gymAdHtml(); S.clinic.public_info = keep;
    $("ppGymBox").innerHTML = !$("pp-gymad").checked ? `<p class="muted">The advert is off: prescriptions print without it.</p>`
      : html ? `<div class="sheet gymad-prev">${html}</div>` : `<p class="error-box">Couldn’t reach the gym app just now. Check the internet and reload.</p>`;
  };
  $("pp-gymad").onchange = () => { $("ppGymParts").disabled = !$("pp-gymad").checked; drawGymPrev(); };
  $("ppGymParts").addEventListener("change", drawGymPrev);
  $("pp-gymnote").oninput = drawGymPrev; $("pp-gym").addEventListener("input", drawGymPrev);
  (GYMAD.data ? Promise.resolve() : loadGymAd()).then(drawGymPrev);
  $("ppSave").onclick = e => busy(e.currentTarget, async () => {
    const links = {gym_url: val("pp-gym"), instagram: val("pp-ig"), facebook: val("pp-fbk"), tiktok: val("pp-tt"), youtube: val("pp-yt"), map: val("pp-map"), review: val("pp-review")};
    const bad = Object.entries(links).find(([, v]) => v && !/^https?:\/\/[^\s<>"]+$/i.test(v));
    if(bad){ toast("Links should start with https:// (check " + bad[0].replace("_url", "").replace("fbk", "Facebook") + ")", true); return; }
    const shifts = [];
    for(const n of [1, 2]){
      const o = val("pp-o" + n), cl = val("pp-c" + n);
      if(o && cl){ if(o === cl){ toast("Opening and closing times can’t be the same", true); return; } shifts.push([o, cl]); }
      else if(o || cl){ toast(`Fill both times for the ${n === 1 ? "first" : "second"} timing, or clear both`, true); return; }
    }
    const pdays = [...document.querySelectorAll("[data-pday]:checked")].map(x => +x.dataset.pday);
    const why = [0, 1, 2].map(i => ({t: val(`pp-w${i}t`), d: val(`pp-w${i}d`)})).filter(w => w.t);
    const patch = {headline: val("pp-h1") || null, subline: val("pp-sub") || null, show_visit: $("pp-visit").checked, reg_no: val("pp-reg") || null, why: why.length ? why : null,
      days: pdays, shifts, show_prices: $("pp-prices").checked, show_doctors: $("pp-docs").checked,
      show_gym: $("pp-showgym").checked, gym_ad: $("pp-gymad").checked, gym_ad_note: val("pp-gymnote") || null, gym_ad_parts: gymPartsPicked(),
      gym_url: links.gym_url || null, instagram: links.instagram || null, facebook: links.facebook || null, tiktok: links.tiktok || null, youtube: links.youtube || null};
    const e1 = await wmSave(patch);   // onto the newest saved details, so photos added meanwhile stay
    if(e1){ fail(e1, "Couldn’t save"); return; }
    const info = WM.info;
    const {error} = await sb.from("clinic_settings").update({public_hours: val("pp-hours") || null, public_about: val("pp-about") || null,
      public_services: val("pp-svc") || null, public_map: links.map || null, public_review: links.review || null}).eq("id", c.id);
    if(error){ fail(error, "Couldn’t save"); return; }
    S.clinic = {...S.clinic, public_info: info};
    toast("Saved. The public page shows it now.");
  });
}
