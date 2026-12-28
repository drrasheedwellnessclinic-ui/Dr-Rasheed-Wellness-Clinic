/* ======== Settings → Public page → Website photos and video ========
   Photos of the clinic for the public page, checked for size, light and sharpness before upload.
   The first photo is the big one at the top (unless a video is switched on). Kept in
   clinic_settings.public_info.photos as [{p: big file, s: small file, w, h, k: what it shows}],
   in the public "site-media" store (public-page.sql). */

const WM_MAX = 16;
const WM_KIND = {reception: "Reception", room: "Consultation room", daycare: "Daycare", pharmacy: "Pharmacy", lab: "Lab", waiting: "Waiting area", outside: "Entrance", team: "Our team", other: "No caption"};
const wmUrl = p => sb.storage.from("site-media").getPublicUrl ? sb.storage.from("site-media").getPublicUrl(p).data?.publicUrl || "" : "";
// always onto the newest saved details, so photos and the form never undo each other
async function wmSave(patch){
  const {data, error} = await sb.from("clinic_settings").select("id, public_info").order("id").limit(1).maybeSingle();
  if(error || !data) return error || {message: "Clinic details not found"};
  const v = {...(data.public_info || {}), ...(typeof patch === "function" ? patch(data.public_info || {}) : patch)};
  const r = await sb.from("clinic_settings").update({public_info: v}).eq("id", data.id);
  if(r.error) return r.error;
  S.clinic = {...S.clinic, public_info: v}; WM.info = v; return null;
}
const WM = {info: {}};
async function wmRead(file){
  const url = URL.createObjectURL(file);
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("can’t be opened")); i.src = url; });
  return {img, url, w: img.naturalWidth, h: img.naturalHeight};
}
const wmDraw = (img, w, h, max) => { const k = Math.min(1, max / Math.max(w, h)), c = document.createElement("canvas"); c.width = Math.round(w * k); c.height = Math.round(h * k);
  const g = c.getContext("2d", {willReadFrequently: true}); g.drawImage(img, 0, 0, c.width, c.height); return c; };
// size, light and sharpness, measured on this device. It can't judge what is in the picture: that stays with a person.
function wmCheck({img, w, h}){
  const c = wmDraw(img, w, h, 640), W = c.width, H = c.height, d = c.getContext("2d").getImageData(0, 0, W, H).data, g = new Float32Array(W * H);
  let sum = 0, hi = 0;
  for(let i = 0; i < g.length; i++){ const v = g[i] = .299 * d[i * 4] + .587 * d[i * 4 + 1] + .114 * d[i * 4 + 2]; sum += v; if(v > 250) hi++; }
  const cell = Math.max(24, Math.round(W / 8)), V = [];
  for(let y0 = 1; y0 + cell < H; y0 += cell) for(let x0 = 1; x0 + cell < W; x0 += cell){
    let s = 0, q = 0, n = 0;
    for(let y = y0; y < y0 + cell; y++) for(let x = x0; x < x0 + cell; x++){ const i = y * W + x, l = g[i - 1] + g[i + 1] + g[i - W] + g[i + W] - 4 * g[i]; s += l; q += l * l; n++; }
    V.push(q / n - (s / n) ** 2);
  }
  V.sort((a, b) => b - a); const top = V.slice(0, Math.max(1, V.length >> 2)), sharp = top.reduce((a, b) => a + b, 0) / top.length;
  const mean = sum / g.length, long = Math.max(w, h), bad = [], so = [];
  if(long < 800) bad.push("Too small. Use the original from your gallery, not a screenshot"); else if(long < 1300) so.push("A bit small for the top of the page");
  if(mean < 48) bad.push("Too dark. Switch on all the lights and take it again"); else if(mean < 75) so.push("A little dark");
  if(mean > 215 || hi / g.length > .3) so.push("Very bright: don’t point at a window or a light");
  if(sharp < 60) bad.push("Blurry. Wipe the lens, hold still and tap to focus"); else if(sharp < 170) so.push("A little soft");
  const wide = w / h >= 1.2; if(!wide) so.push("Upright: fine for the gallery, but the top needs a sideways picture");
  return {bad, so, wide, best: !bad.length && !so.length};
}
const wmVerdict = k => k.bad.length ? ["bad", "Take it again"] : k.best ? ["good", "Good for the top of the page"] : ["ok", "Fine for the gallery"];

function wmPanelHtml(){ return `<div class="panel" id="wmPanel"></div>`; }
function wireWebMedia(info){
  WM.info = info || {};
  const box = $("wmPanel"); if(!box) return;
  const draw = () => {
    const P = WM.info.photos || [], V = WM.info.video;
    box.innerHTML = `<div class="panel-head"><h2>Website photos and video</h2><span class="muted">${P.length} of ${WM_MAX}</span></div>
      <p class="muted" style="margin-top:0">Pictures of the clinic on the public page. The first is the big one at the top. <b>Never</b> include patients, their files or screens with their details.</p>
      ${P.length ? `<ol class="wm-list">${P.map((x, i) => `<li><img src="${esc(wmUrl(x.s || x.p))}" alt="${esc(WM_KIND[x.k] || "Photo")}" loading="lazy">${i ? "" : `<b class="wm-top">Top of the page</b>`}
        <select data-wk="${i}" aria-label="What it shows">${Object.entries(WM_KIND).map(([k, l]) => `<option value="${k}" ${k === (x.k || "other") ? "selected" : ""}>${l}</option>`).join("")}</select>
        <div class="wm-row">${i ? `<button type="button" class="btn ghost small" data-wt="${i}">Use at the top</button><button type="button" class="btn ghost small" data-wu="${i}" aria-label="Move earlier">↑</button>` : ""}<button type="button" class="btn ghost small danger" data-wd="${i}">Remove</button></div></li>`).join("")}</ol>`
        : `<p class="muted">No photos yet. Until you add some, the top of the page shows the clinic’s logo.</p>`}
      <details class="wm-tips"><summary>How to take good pictures</summary><ul><li>Hold the phone <b>sideways</b>, at chest height, from a corner of the room.</li><li>Switch on every light. Stand with windows behind you.</li><li>Tidy up first: no clutter, bins or cables.</li><li>Good ones: reception, consultation room, daycare beds, pharmacy shelves, the entrance from the street.</li></ul></details>
      <div class="actions"><label class="btn ${P.length >= WM_MAX ? "disabled" : ""}" style="cursor:pointer"><input type="file" accept="image/*" multiple id="wmFile" hidden ${P.length >= WM_MAX ? "disabled" : ""}>Add photos</label></div>
      <h3 style="margin-top:1.2rem">Video at the top <span class="muted" style="font-weight:400">(optional)</span></h3>
      <p class="muted" style="margin-top:0">A short silent walk-through of 10–20 seconds, filmed sideways. MP4, up to 25 MB. It plays on repeat, without sound; phones on data saver see the photo instead.</p>
      ${V?.p ? `<div class="wm-vid"><video src="${esc(wmUrl(V.p))}" muted playsinline controls preload="metadata"></video>
        <label class="tick"><input type="checkbox" id="wmVidOn" ${WM.info.show_video === false ? "" : "checked"}> Show the video at the top of the page</label>
        <div class="actions" style="margin:.4rem 0 0"><button type="button" class="btn ghost small danger" id="wmVidDel">Remove video</button></div></div>`
        : `<div class="actions"><label class="btn ghost" style="cursor:pointer"><input type="file" accept="video/mp4,video/webm" id="wmVidFile" hidden>Add a video</label></div>`}`;
    const change = async (fn, msg) => { box.classList.add("wm-busy"); const e = await wmSave(v => ({photos: fn([...(v.photos || [])])})); box.classList.remove("wm-busy");
      if(e) fail(e, "Couldn’t save"); else if(msg) toast(msg); draw(); };
    const at = (A, x) => A.findIndex(y => y.p === x.p);
    box.querySelectorAll("[data-wk]").forEach(s => s.onchange = () => { const x = P[s.dataset.wk]; change(A => A.map(y => y.p === x.p ? {...y, k: s.value} : y)); });
    box.querySelectorAll("[data-wt]").forEach(b => b.onclick = () => { const x = P[b.dataset.wt]; change(A => { const i = at(A, x); if(i > 0) A.unshift(...A.splice(i, 1)); return A; }, "Now at the top of the page"); });
    box.querySelectorAll("[data-wu]").forEach(b => b.onclick = () => { const x = P[b.dataset.wu]; change(A => { const i = at(A, x); if(i > 0) A.splice(i - 1, 0, ...A.splice(i, 1)); return A; }); });
    box.querySelectorAll("[data-wd]").forEach(b => b.onclick = async () => {
      if(b.dataset.sure !== "1"){ b.dataset.sure = "1"; b.textContent = "Tap again to remove"; return; }
      const x = P[b.dataset.wd]; await change(A => A.filter(y => y.p !== x.p), "Photo removed");
      sb.storage.from("site-media").remove([x.p, x.s].filter(Boolean)).catch(() => {});
    });
    const pf = $("wmFile"); if(pf) pf.onchange = e => { const f = [...e.target.files]; e.target.value = ""; if(f.length) wmReview(f, WM_MAX - (WM.info.photos || []).length, draw); };
    const vf = $("wmVidFile"); if(vf) vf.onchange = async e => {
      const f = e.target.files[0]; e.target.value = ""; if(!f) return;
      if(f.size > 25 * 1024 * 1024){ toast("That video is over 25 MB. Make it shorter, or send it to yourself on WhatsApp first (that shrinks it).", true); return; }
      const lbl = vf.closest("label"); lbl.textContent = "Uploading the video…";
      const path = `site/video-${Date.now()}.${/webm/.test(f.type) ? "webm" : "mp4"}`;
      const {error} = await sb.storage.from("site-media").upload(path, f, {contentType: f.type || "video/mp4", upsert: false});
      if(error){ fail(error, /bucket/i.test(error.message) ? "Run public-page.sql in Supabase first" : "Couldn’t upload the video"); draw(); return; }
      // a still frame for while it loads
      let poster = null;
      try{ const url = URL.createObjectURL(f), v = document.createElement("video"); v.muted = true; v.src = url; await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = no; });
        v.currentTime = Math.min(1, v.duration / 3); await new Promise(ok => v.onseeked = ok);
        const c = wmDraw(v, v.videoWidth, v.videoHeight, 1280), blob = await new Promise(r => c.toBlob(r, "image/jpeg", .8));
        poster = path.replace(/\.\w+$/, "-poster.jpg"); const r = await sb.storage.from("site-media").upload(poster, blob, {contentType: "image/jpeg"}); if(r.error) poster = null; URL.revokeObjectURL(url);
      }catch(_){ poster = null; }
      const old = WM.info.video;
      const e2 = await wmSave({video: {p: path, poster}, show_video: true});
      if(e2){ fail(e2, "Couldn’t save"); } else { toast("Video is on the website"); if(old?.p) sb.storage.from("site-media").remove([old.p, old.poster].filter(Boolean)).catch(() => {}); }
      draw();
    };
    const von = $("wmVidOn"); if(von) von.onchange = async () => { const e = await wmSave({show_video: von.checked}); if(e) fail(e, "Couldn’t save"); else toast(von.checked ? "Video shows at the top" : "Video hidden"); };
    const vd = $("wmVidDel"); if(vd) vd.onclick = async () => {
      if(vd.dataset.sure !== "1"){ vd.dataset.sure = "1"; vd.textContent = "Tap again to remove"; return; }
      const old = WM.info.video; const e = await wmSave({video: null}); if(e){ fail(e, "Couldn’t save"); return; }
      if(old?.p) sb.storage.from("site-media").remove([old.p, old.poster].filter(Boolean)).catch(() => {});
      toast("Video removed"); draw();
    };
  };
  draw();
}
// before anything is uploaded: every picture with what is good or wrong about it
async function wmReview(files, room, done){
  const X = [], bad0 = [];
  const {el, close} = showModal(`<div id="wmChk"><h2 style="margin-top:0">Check the photos</h2><p class="muted">Checking size, light and sharpness…</p></div>`, "Check the photos");
  for(const f of files.slice(0, 20)){ try{ const x = await wmRead(f); x.chk = wmCheck(x); X.push(x); }catch(_){ bad0.push(f.name); } await new Promise(r => setTimeout(r)); }
  const body = $("wmChk"); if(!body) return;
  body.innerHTML = `<h2 style="margin-top:0">Check the photos</h2>${bad0.length ? `<p class="muted">${bad0.length === 1 ? "One file" : bad0.length + " files"} couldn’t be opened. Save as JPG and try again.</p>` : ""}
    ${X.length ? `<ul class="wm-chk">${X.map((x, i) => { const [c, l] = wmVerdict(x.chk), why = [...x.chk.bad, ...x.chk.so];
      return `<li class="${c}"><img src="${x.url}" alt=""><div><b class="wm-v">${l}</b>${why.length ? `<small>${why.map(esc).join(". ")}.</small>` : ""}
        <label class="tick"><input type="checkbox" data-on="${i}" ${c === "bad" ? "" : "checked"}> Use it</label>
        <select data-kd="${i}" aria-label="What it shows">${Object.entries(WM_KIND).map(([k, v]) => `<option value="${k}" ${k === "other" ? "selected" : ""}>${v}</option>`).join("")}</select></div></li>`; }).join("")}</ul>
      <label class="tick"><input type="checkbox" id="wmOk"> No patients, patient files or screens with patients’ details can be seen, and any staff shown have agreed.</label>` : ""}
    <p class="error-box" id="wmErr" hidden></p>
    <div class="actions"><button type="button" class="btn ghost" id="wmCancel">Cancel</button>${X.length ? `<button type="button" class="btn" id="wmGo">Add photos</button>` : ""}</div>`;
  $("wmCancel").onclick = () => { X.forEach(x => URL.revokeObjectURL(x.url)); close(); };
  const go = $("wmGo"); if(!go) return;
  const err = t => { const e = $("wmErr"); e.textContent = t; e.hidden = !t; };
  const n = () => { const k = body.querySelectorAll("[data-on]:checked").length; go.textContent = k ? `Add ${k} photo${k === 1 ? "" : "s"}` : "Add photos"; err(""); };
  n(); body.addEventListener("change", n);
  go.onclick = () => busy(go, async () => {
    const pick = X.map((x, i) => ({...x, i})).filter(x => body.querySelector(`[data-on="${x.i}"]`).checked);
    if(!pick.length) return err("Tick at least one photo.");
    if(pick.length > room) return err(`There is room for ${room} more. Untick some, or remove old ones first.`);
    if(!$("wmOk").checked) return err("Please confirm the line about patients first.");
    const put = []; let e1 = null;
    for(const x of pick){
      const id = `site/photo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, o = {p: `${id}.jpg`, s: `${id}-s.jpg`, k: body.querySelector(`[data-kd="${x.i}"]`).value};
      for(const [path, max, q] of [[o.p, 1920, .82], [o.s, 760, .8]]){
        const c = wmDraw(x.img, x.w, x.h, max), blob = await new Promise(r => c.toBlob(r, "image/jpeg", q));
        if(path === o.p){ o.w = c.width; o.h = c.height; }
        const r = await sb.storage.from("site-media").upload(path, blob, {contentType: "image/jpeg", upsert: false});
        if(r.error){ e1 = r.error; break; }
      }
      if(e1) break; put.push({o, best: x.chk.best, wide: x.chk.wide}); go.textContent = `Uploading ${put.length} of ${pick.length}…`;
    }
    if(put.length){
      // the best sideways picture goes to the top when there is none yet
      const e2 = await wmSave(v => { const A = v.photos || [], add = put.map(x => x.o);
        if(!A.length){ const b = put.find(x => x.best) || put.find(x => x.wide); if(b) add.sort((a, c) => (c === b.o) - (a === b.o)); }
        return {photos: [...A, ...add]}; });
      if(e2) e1 = e2;
    }
    done();
    if(e1) return err(`${put.length ? put.length + " added, then it stopped: " : ""}${/bucket/i.test(e1.message || "") ? "Run public-page.sql in Supabase first." : e1.message}`);
    X.forEach(x => URL.revokeObjectURL(x.url)); close(); toast(put.length === 1 ? "Photo is on the website" : `${put.length} photos are on the website`);
  });
}
