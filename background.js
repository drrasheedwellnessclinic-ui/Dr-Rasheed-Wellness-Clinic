/* ======== Comorbidities and allergies (the patient's medical background) ========
   Kept on the patient record, so they show on every visit. The doctor ticks or types them in the
   consultation; they save by themselves. Allergies show in red at the top of the consultation,
   on the prescription and in the patient record, and adding a medicine that matches one asks first. */

const BG_COMORBID = ["Diabetes", "Hypertension", "Ischaemic heart disease", "Heart failure", "Asthma", "COPD", "Hypothyroidism", "Hyperthyroidism",
  "Chronic kidney disease", "Chronic liver disease", "Hepatitis B", "Hepatitis C", "Epilepsy", "Stroke", "Tuberculosis (past)", "Dyslipidaemia",
  "Arthritis", "Depression / anxiety", "Peptic ulcer", "Pregnant", "Breastfeeding", "Smoker"];
const BG_ALLERGY = ["Penicillin", "Sulfa drugs", "NSAIDs", "Aspirin", "Cephalosporins", "Quinolones", "Macrolides", "Metronidazole", "Tetracyclines",
  "Codeine / opioids", "Paracetamol", "Iodine / contrast", "Latex", "Eggs", "Peanuts", "Seafood", "Dust / pollen"];
// What each allergy means for medicines (lower-case pieces of medicine names)
const BG_DRUGS = {
  "penicillin": ["penicillin", "amoxicillin", "amoxil", "ampicillin", "co-amoxiclav", "augmentin", "amoclan", "cloxacillin", "flucloxacillin", "piperacillin", "tazobactam", "benzathine", "procaine pen"],
  "sulfa": ["sulfa", "sulpha", "co-trimoxazole", "cotrimoxazole", "septran", "bactrim", "sulfamethoxazole", "sulfasalazine"],
  "nsaid": ["ibuprofen", "brufen", "diclofenac", "voltral", "dicloran", "naproxen", "mefenamic", "ponstan", "ketorolac", "toradol", "piroxicam", "aceclofenac", "indomethacin", "etoricoxib", "celecoxib", "meloxicam", "aspirin", "disprin", "loxoprofen", "nimesulide"],
  "aspirin": ["aspirin", "disprin", "loprin", "ascard", "acetylsalicylic"],
  "cephalosporin": ["cef", "ceph", "ceftriaxone", "cefixime", "cefuroxime", "cephalexin", "cefaclor", "cefotaxime", "cefoperazone", "cefepime"],
  "quinolone": ["floxacin", "cipro", "levo", "moxi", "oflox"],
  "macrolide": ["azithromycin", "azomax", "clarithromycin", "klaricid", "erythromycin"],
  "metronidazole": ["metronidazole", "flagyl", "tinidazole"],
  "tetracycline": ["tetracycline", "doxycycline", "vibramycin", "minocycline"],
  "codeine": ["codeine", "tramadol", "tramal", "morphine", "nalbuphine", "pethidine", "fentanyl", "oxycodone", "tapentadol"],
  "opioid": ["codeine", "tramadol", "tramal", "morphine", "nalbuphine", "pethidine", "fentanyl", "oxycodone", "tapentadol"],
  "paracetamol": ["paracetamol", "panadol", "calpol", "acetaminophen", "tylenol"],
  "iodine": ["iodine", "povidone", "betadine", "contrast"],
  "latex": []
};
const BG_OPEN = new Set();   // which lists are opened with "More…"
const bgOk = p => p && Array.isArray(p.allergies) && Array.isArray(p.comorbidities);
const bgAllergyText = p => bgOk(p) ? (p.allergies.length ? p.allergies.join(", ") : p.nkda ? "No known allergies" : "") : "";
const bgComorbidText = p => bgOk(p) ? (p.comorbidities.length ? p.comorbidities.join(", ") : p.no_comorbid ? "None known" : "") : "";

// Which of the patient's allergies a medicine name runs into
function bgAllergyHits(p, medicine){
  if(!bgOk(p) || !p.allergies.length) return [];
  const m = String(medicine || "").toLowerCase();
  return p.allergies.filter(a => {
    const al = a.toLowerCase();
    const keys = Object.keys(BG_DRUGS).filter(k => al.includes(k));
    const words = keys.flatMap(k => BG_DRUGS[k]);
    if(!keys.length) words.push(...al.split(/[\s,/()]+/).filter(w => w.length >= 4));   // something typed: match its own words
    return words.some(w => w && m.includes(w));
  });
}

// The red line at the top of the consultation
function bgBanner(p){
  if(!bgOk(p)) return "";
  if(p.allergies.length) return `<div class="bg-banner" role="alert"><b>⚠ Allergic to:</b> ${esc(p.allergies.join(", "))}</div>`;
  return "";
}

// The section in the consultation
function bgBox(p, canEdit){
  if(!bgOk(p)) return S.me.role === "doctor" ? `<p class="muted" style="font-size:.88rem">Comorbidities and allergies need a one-time setup: run <b>background.sql</b> in Supabase.</p>` : "";
  const sel = new Set(p.comorbidities.map(x => x.toLowerCase())), aSel = new Set(p.allergies.map(x => x.toLowerCase()));
  const extraC = p.comorbidities.filter(x => !BG_COMORBID.some(c => c.toLowerCase() === x.toLowerCase()));
  const extraA = p.allergies.filter(x => !BG_ALLERGY.some(c => c.toLowerCase() === x.toLowerCase()));
  // the ones ticked first, then the most common; the rest behind "More…"
  const chips = (list, set, kind) => {
    const one = x => `<button type="button" class="pick" data-bg="${kind}" data-v="${esc(x)}" aria-pressed="${set.has(x.toLowerCase())}" ${canEdit ? "" : "disabled"}>${esc(x)}</button>`;
    const on = list.filter(x => set.has(x.toLowerCase())), off = list.filter(x => !set.has(x.toLowerCase()));
    const shown = off.slice(0, 8), more = off.slice(8), open = BG_OPEN.has(kind);
    return on.map(one).join("") + shown.map(one).join("") + (more.length ? `<span class="more" ${open ? "" : "hidden"}>${more.map(one).join("")}</span><button type="button" class="pick pick-more" data-bgmore="${kind}">${open ? "Fewer" : "More…"}</button>` : "");
  };
  const who = p.background_at ? `<span class="muted bg-when">updated ${fmtDate(String(p.background_at).slice(0, 10))}</span>` : "";
  return `<div class="bg-box" id="bgBox">
    <div class="bg-sec ${p.comorbidities.length ? "has" : ""}">
      <div class="bg-h"><h3>Comorbidities</h3>${canEdit ? `<label class="tick bg-none"><input type="checkbox" id="bgNoC" ${p.no_comorbid && !p.comorbidities.length ? "checked" : ""}> None known</label>` : ""}</div>
      ${!canEdit ? `<p class="bg-ro">${esc(bgComorbidText(p) || "Not recorded")}</p>` : `<div class="picks bg-picks">${chips([...BG_COMORBID, ...extraC], sel, "c")}</div>
      <div class="bg-add"><input id="bgCNew" placeholder="Other, e.g. Rheumatoid arthritis" autocomplete="off"><button type="button" class="btn ghost small" id="bgCAdd">Add</button></div>`}
    </div>
    <div class="bg-sec al ${p.allergies.length ? "has" : ""}">
      <div class="bg-h"><h3>Allergies</h3>${canEdit ? `<label class="tick bg-none"><input type="checkbox" id="bgNoA" ${p.nkda && !p.allergies.length ? "checked" : ""}> No known allergies</label>` : ""}</div>
      ${!canEdit ? `<p class="bg-ro">${esc(bgAllergyText(p) || "Not recorded")}</p>` : `<div class="picks bg-picks">${chips([...BG_ALLERGY, ...extraA], aSel, "a")}</div>
      <div class="bg-add"><input id="bgANew" placeholder="Other, e.g. Ciprofloxacin (rash)" autocomplete="off"><button type="button" class="btn ghost small" id="bgAAdd">Add</button></div>`}
    </div>
    ${who}
  </div>`;
}

// Wire the section; changes save on their own (onSaved gets the updated patient)
function wireBg(p, onSaved){
  const box = $("bgBox"); if(!box || !bgOk(p)) return;
  let t = null, busySave = false, again = false;
  const save = async () => {
    if(busySave){ again = true; return; }
    busySave = true;
    const {data, error} = await sb.from("patients").update({comorbidities: p.comorbidities, allergies: p.allergies, no_comorbid: p.no_comorbid, nkda: p.nkda})
      .eq("id", p.id).select("comorbidities, allergies, no_comorbid, nkda, background_at").single();
    busySave = false;
    if(error){ fail(error, /background|comorbid|allerg/i.test(error.message) && /column|schema/i.test(error.message) ? "Run background.sql in Supabase first" : "Couldn’t save the comorbidities and allergies"); return; }
    Object.assign(p, data); onSaved?.(p);
    const w = box.querySelector(".bg-when"); if(w) w.textContent = "saved ✓"; else box.insertAdjacentHTML("beforeend", `<span class="muted bg-when">saved ✓</span>`);
    if(again){ again = false; save(); }
  };
  const later = () => { clearTimeout(t); t = setTimeout(save, 500); };
  const toggle = (kind, v) => {
    const key = kind === "c" ? "comorbidities" : "allergies", list = p[key], i = list.findIndex(x => x.toLowerCase() === v.toLowerCase());
    if(i >= 0) list.splice(i, 1); else list.push(v);
    if(list.length){ if(kind === "c") p.no_comorbid = false; else p.nkda = false; }
    redraw(); later();
  };
  const redraw = () => { box.outerHTML = bgBox(p, true); wireBg(p, onSaved); const b = $("bgBanner"); if(b) b.innerHTML = bgBanner(p); };
  box.querySelectorAll("[data-bg]").forEach(b => b.onclick = () => toggle(b.dataset.bg, b.dataset.v));
  box.querySelectorAll("[data-bgmore]").forEach(b => b.onclick = () => { const k = b.dataset.bgmore, m = b.previousElementSibling;
    if(BG_OPEN.has(k)) BG_OPEN.delete(k); else BG_OPEN.add(k); m.hidden = !BG_OPEN.has(k); b.textContent = BG_OPEN.has(k) ? "Fewer" : "More…"; });
  const add = kind => { const inp = $(kind === "c" ? "bgCNew" : "bgANew"), v = inp.value.trim(); if(!v) return;
    const key = kind === "c" ? "comorbidities" : "allergies"; if(!p[key].some(x => x.toLowerCase() === v.toLowerCase())) toggle(kind, v); };
  $("bgCAdd").onclick = () => add("c"); $("bgAAdd").onclick = () => add("a");
  $("bgCNew").onkeydown = e => { if(e.key === "Enter"){ e.preventDefault(); add("c"); } };
  $("bgANew").onkeydown = e => { if(e.key === "Enter"){ e.preventDefault(); add("a"); } };
  $("bgNoC").onchange = e => { p.no_comorbid = e.target.checked; if(e.target.checked) p.comorbidities = []; redraw(); later(); };
  $("bgNoA").onchange = e => { p.nkda = e.target.checked; if(e.target.checked) p.allergies = []; redraw(); later(); };
}

// Asks before adding a medicine that matches an allergy; resolves true to go ahead
function bgCheckMedicine(p, medicine){
  const hits = bgAllergyHits(p, medicine);
  if(!hits.length) return Promise.resolve(true);
  return new Promise(res => {
    const {close} = showModal(`<div class="bg-warn"><h2>⚠ Allergy warning</h2>
      <p><b>${esc(p.full_name)}</b> is recorded as allergic to <b>${esc(hits.join(", "))}</b>.</p>
      <p><b>${esc(medicine)}</b> may belong to that group. Prescribe it anyway?</p>
      <div class="actions" style="margin:0"><button class="btn" type="button" id="bgNo">Don’t add</button><button class="btn ghost danger" type="button" id="bgYes">Add anyway</button></div></div>`, "Allergy warning");
    $("bgNo").onclick = () => { close(); res(false); };
    $("bgYes").onclick = () => { close(); res(true); };
  });
}

// Lines for printouts (prescription, record)
function bgPrint(p){
  if(!bgOk(p)) return "";
  const a = bgAllergyText(p), c = bgComorbidText(p);
  if(!a && !c) return "";
  return `<div class="bgp">${c ? `<span><span class="lbl">Comorbidities</span>${esc(c)}</span>` : ""}${a ? `<span class="${p.allergies.length ? "al" : ""}"><span class="lbl">Allergies</span>${p.allergies.length ? "<b>" + esc(a) + "</b>" : esc(a)}</span>` : ""}</div>`;
}
