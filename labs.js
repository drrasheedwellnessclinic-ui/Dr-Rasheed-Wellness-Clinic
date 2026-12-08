/* Lab reports in the patient's chart.
   • Tests the doctor advised at a visit show as "waiting for results" until a report answers them.
   • A report can be typed in, attached as photos / PDF, or both. A photo can be read
     automatically (text recognition in the browser) to fill in the values, which staff then check.
   • Only the doctor sees results and pictures; reception and the daycare nurse see what was added
     and can fix their own entries on the same day. The database enforces this (labs.sql). */

const LAB = {ok: null, bucket: "lab-reports", ocrUrl: "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js"};

// name, unit, normal range (adult; [female, male] where they differ), other names seen on reports
const LAB_TESTS = [
  ["Haemoglobin", "g/dL", [[12, 15.5], [13.5, 17.5]], ["hb", "hgb", "haemoglobin", "hemoglobin", "haemoglobin (hb)", "hemoglobin (hb)"]],
  ["TLC (white cells)", "×10³/µL", [4, 11], ["tlc", "wbc", "wbc count", "total leucocyte count", "total leukocyte count", "total wbc count", "white blood cells", "white cell count", "leucocytes", "leukocytes"]],
  ["Platelets", "×10³/µL", [150, 400], ["platelets", "platelet count", "platelet", "plt"]],
  ["RBC", "×10⁶/µL", [[4.1, 5.1], [4.5, 5.9]], ["rbc", "rbc count", "red blood cells", "red cell count", "total rbc"]],
  ["Haematocrit (HCT)", "%", [[36, 46], [41, 53]], ["hct", "pcv", "haematocrit", "hematocrit", "packed cell volume"]],
  ["MCV", "fL", [80, 100], ["mcv", "mean corpuscular volume"]],
  ["MCH", "pg", [27, 33], ["mch", "mean corpuscular haemoglobin", "mean corpuscular hemoglobin"]],
  ["MCHC", "g/dL", [32, 36], ["mchc"]],
  ["Neutrophils", "%", [40, 75], ["neutrophils", "neutrophil", "polymorphs", "neut"]],
  ["Lymphocytes", "%", [20, 45], ["lymphocytes", "lymphocyte", "lymph"]],
  ["Monocytes", "%", [2, 10], ["monocytes", "monocyte"]],
  ["Eosinophils", "%", [1, 6], ["eosinophils", "eosinophil"]],
  ["ESR", "mm/hr", [[0, 20], [0, 15]], ["esr", "erythrocyte sedimentation rate"]],
  ["CRP", "mg/L", [0, 5], ["crp", "c-reactive protein", "c reactive protein"]],
  ["Fasting blood sugar", "mg/dL", [70, 100], ["fasting blood sugar", "fbs", "fasting glucose", "glucose fasting", "fasting plasma glucose", "blood sugar fasting", "blood glucose fasting", "bsf"]],
  ["Random blood sugar", "mg/dL", [70, 140], ["random blood sugar", "rbs", "random glucose", "glucose random", "blood sugar random", "blood glucose random", "bsr"]],
  ["HbA1c", "%", [4, 5.6], ["hba1c", "hb a1c", "hbalc", "hb alc", "hbaic", "glycated haemoglobin", "glycated hemoglobin", "glycosylated haemoglobin", "glycosylated hemoglobin", "a1c"]],
  ["Urea", "mg/dL", [15, 45], ["urea", "blood urea", "serum urea", "bun", "blood urea nitrogen"]],
  ["Creatinine", "mg/dL", [[0.6, 1.1], [0.7, 1.3]], ["creatinine", "serum creatinine", "s. creatinine", "s.creatinine"]],
  ["Sodium", "mmol/L", [135, 145], ["sodium", "serum sodium", "na+", "s. sodium"]],
  ["Potassium", "mmol/L", [3.5, 5.1], ["potassium", "serum potassium", "k+", "s. potassium"]],
  ["Chloride", "mmol/L", [98, 107], ["chloride", "serum chloride", "cl-"]],
  ["Bicarbonate", "mmol/L", [22, 29], ["bicarbonate", "hco3", "hco3-", "total co2"]],
  ["Total bilirubin", "mg/dL", [0.1, 1.2], ["total bilirubin", "bilirubin total", "bilirubin (total)", "serum bilirubin", "s. bilirubin", "bilirubin"]],
  ["Direct bilirubin", "mg/dL", [0, 0.3], ["direct bilirubin", "bilirubin direct", "bilirubin (direct)", "conjugated bilirubin"]],
  ["ALT (SGPT)", "U/L", [0, 40], ["alt", "sgpt", "alt (sgpt)", "sgpt (alt)", "alanine aminotransferase", "alanine transaminase"]],
  ["AST (SGOT)", "U/L", [0, 40], ["ast", "sgot", "ast (sgot)", "sgot (ast)", "aspartate aminotransferase", "aspartate transaminase"]],
  ["ALP", "U/L", [40, 130], ["alp", "alkaline phosphatase", "alk. phosphatase", "alk phos"]],
  ["GGT", "U/L", [0, 55], ["ggt", "gamma gt", "gamma glutamyl transferase", "gamma-gt"]],
  ["Albumin", "g/dL", [3.5, 5], ["albumin", "serum albumin", "s. albumin"]],
  ["Total protein", "g/dL", [6, 8.3], ["total protein", "total proteins", "serum protein"]],
  ["Total cholesterol", "mg/dL", [0, 200], ["total cholesterol", "cholesterol", "serum cholesterol", "cholesterol total"]],
  ["Triglycerides", "mg/dL", [0, 150], ["triglycerides", "triglyceride", "tg", "serum triglycerides"]],
  ["HDL cholesterol", "mg/dL", [40, 999], ["hdl", "hdl cholesterol", "hdl-c", "hdl-cholesterol"]],
  ["LDL cholesterol", "mg/dL", [0, 100], ["ldl", "ldl cholesterol", "ldl-c", "ldl-cholesterol"]],
  ["TSH", "µIU/mL", [0.4, 4], ["tsh", "thyroid stimulating hormone", "s. tsh"]],
  ["Free T4", "ng/dL", [0.8, 1.8], ["free t4", "ft4", "f t4", "free thyroxine"]],
  ["Free T3", "pg/mL", [2.3, 4.2], ["free t3", "ft3", "f t3"]],
  ["Uric acid", "mg/dL", [[2.4, 6], [3.4, 7]], ["uric acid", "serum uric acid", "s. uric acid"]],
  ["Calcium", "mg/dL", [8.5, 10.5], ["calcium", "serum calcium", "s. calcium", "total calcium"]],
  ["Vitamin D", "ng/mL", [30, 100], ["vitamin d", "vit d", "25-oh vitamin d", "25 oh vitamin d", "25(oh) vitamin d", "25-hydroxy vitamin d", "vitamin d3", "25(oh)d"]],
  ["Vitamin B12", "pg/mL", [200, 900], ["vitamin b12", "vit b12", "b12", "cobalamin"]],
  ["Ferritin", "ng/mL", [[15, 150], [30, 400]], ["ferritin", "serum ferritin", "s. ferritin"]],
  // positive / negative tests
  ["HBsAg", "", null, ["hbsag", "hepatitis b surface antigen"]],
  ["Anti-HCV", "", null, ["anti-hcv", "anti hcv", "hcv antibody", "hcv ab"]],
  ["Dengue NS1", "", null, ["dengue ns1", "ns1 antigen", "ns1"]],
  ["Dengue IgM", "", null, ["dengue igm"]],
  ["Dengue IgG", "", null, ["dengue igg"]],
  ["Malaria parasite", "", null, ["malaria parasite", "mp", "malaria ict", "mp ict"]],
  ["Typhidot", "", null, ["typhidot", "typhi dot"]],
  ["H. pylori", "", null, ["h. pylori", "h pylori", "helicobacter pylori", "h. pylori stool antigen"]],
  ["Pregnancy test", "", null, ["urine pregnancy test", "pregnancy test", "beta hcg urine", "upt"]]
].map(([name, unit, range, aliases]) => ({name, unit, range, aliases, qual: !range}));

// Tests advised as a group → the results to expect
const LAB_PANELS = [
  [/\bcbc\b|blood count/i, ["Haemoglobin", "TLC (white cells)", "Platelets", "Neutrophils", "Lymphocytes"]],
  [/\blft/i, ["Total bilirubin", "ALT (SGPT)", "AST (SGOT)", "ALP"]],
  [/\brft|renal function/i, ["Urea", "Creatinine"]],
  [/electrolyte/i, ["Sodium", "Potassium", "Chloride"]],
  [/lipid/i, ["Total cholesterol", "Triglycerides", "HDL cholesterol", "LDL cholesterol"]],
  [/thyroid|tft/i, ["TSH", "Free T4"]],
  [/dengue igm\s*\/\s*igg/i, ["Dengue IgM", "Dengue IgG"]]
];

const labKey = s => String(s || "").toLowerCase().replace(/[µμ]/g, "u").replace(/\s+/g, " ").trim();
const LAB_ALIAS = LAB_TESTS.flatMap(t => t.aliases.concat(t.name.toLowerCase()).map(a => ({a, t})))
  .sort((x, y) => y.a.length - x.a.length)
  .map(x => ({...x, re: new RegExp("(^|[^a-z0-9])" + x.a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![a-z0-9])", "i")}));
function labFind(name){
  const k = labKey(name).replace(/\s*\(.*?\)\s*$/, "");
  return LAB_TESTS.find(t => labKey(t.name) === labKey(name) || t.aliases.includes(labKey(name)) || t.aliases.includes(k)) || null;
}
const labName = name => labFind(name)?.name || String(name || "").trim();
function labDefault(t, sex){
  if(!t || !t.range) return null;
  const r = Array.isArray(t.range[0]) ? t.range[sex === "M" ? 1 : 0] : t.range;
  return r;
}
const labRangeText = (t, sex) => { const r = labDefault(t, sex); return !r ? "" : r[1] >= 999 ? `> ${r[0]}` : r[0] === 0 ? `< ${r[1]}` : `${r[0]} – ${r[1]}`; };
const labUnitKey = u => labKey(u).replace(/[×x*]\s*10\^?\s*/g, "x10^").replace(/³/g, "3").replace(/⁶/g, "6").replace(/\s/g, "");
function labNum(s){ const m = String(s ?? "").replace(/,/g, "").match(/-?\d+(?:\.\d+)?/); return m ? parseFloat(m[0]) : null; }
// H (high), L (low), A (positive / abnormal) or "" — the report's own range wins over ours
function labFlag(it, sex){
  const t = labFind(it.test), v = String(it.value ?? "").trim();
  if(!v) return "";
  if(t?.qual || /^(pos|neg|reactive|non|detected|not)/i.test(v)){
    return /^(positive|reactive|detected|\+)/i.test(v) && !/^non/i.test(v) ? "A" : "";
  }
  const x = labNum(v); if(x == null) return "";
  let lo = null, hi = null;
  const rg = String(it.range || "");
  let m = rg.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)/i);
  if(m){ lo = +m[1]; hi = +m[2]; }
  else if((m = rg.replace(/,/g, "").match(/([<>]|up to|upto|less than|more than)\s*=?\s*(\d+(?:\.\d+)?)/i))){ if(/[<]|up|less/i.test(m[1])) hi = +m[2]; else lo = +m[2]; }
  else if(!rg.trim() && t){
    const d = labDefault(t, sex);
    if(d && (!it.unit || labUnitKey(it.unit) === labUnitKey(t.unit))){ lo = d[0]; hi = d[1] >= 999 ? null : d[1]; }
  }
  if(hi != null && x > hi) return "H";
  if(lo != null && x < lo) return "L";
  return "";
}
const LAB_FLAG = {H: ["lab-h", "High"], L: ["lab-l", "Low"], A: ["lab-h", "Positive"]};
const labFlagChip = f => f ? `<span class="lab-flag ${LAB_FLAG[f][0]}">${LAB_FLAG[f][1]}</span>` : "";

/* ---- reading values off a photo ---- */
const LAB_UNIT_RE = /^(%|g\/dl|g\/l|mg\/dl|mg\/l|mmol\/l|umol\/l|µmol\/l|u\/l|iu\/l|iu\/ml|fl|pg|mm\/hr|mm\/1st\s?hr|mm\/h|ng\/ml|ng\/dl|pg\/ml|[µu]iu\/ml|miu\/l|miu\/ml|meq\/l|sec|secs|(?:[x×*]?\s*10\^?[0-9³⁶]+\s*)?\/(?:cumm|cmm|ul|µl|mm3|mm³|l|hpf)|(?:x|×)10\^?[0-9³⁶]+\/(?:ul|µl|l))/i;
function labParse(text, sex){
  const out = [], seen = new Set();
  for(const raw of String(text || "").split(/\r?\n/)){
    const line = raw.replace(/[|_]+/g, " ").replace(/[“”"]/g, "").replace(/\s+/g, " ").trim();
    if(line.length < 3 || !/[a-z]/i.test(line)) continue;
    for(const {re, t} of LAB_ALIAS){
      const m = re.exec(line); if(!m) continue;
      const at = m.index + m[0].length;
      if(m.index > Math.max(18, line.length * 0.45)) continue;   // the test name sits at the start of a row
      if(seen.has(t.name)) break;
      const rest = line.slice(at);
      let value = "", unit = "", range = "";
      if(t.qual){
        const q = rest.match(/\b(non[- ]?reactive|reactive|negative|positive|not detected|detected)\b/i);
        if(!q) break;
        value = q[1][0].toUpperCase() + q[1].slice(1).toLowerCase();
      } else {
        const n = rest.match(/(?:^|[^\d.\-–])(\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?![\d])/);
        if(!n) break;
        const after = rest.slice(n.index + n[0].length);
        if(/^\s*(?:-|–|to)\s*\d/.test(after)) break;            // that was the normal range, not the result
        value = n[1].replace(/,/g, "");
        const u = after.trim().match(/^\S+(?:\s?\/\s?\S+)?/);
        if(u){ const cand = u[0].replace(/\s/g, ""); const um = cand.match(LAB_UNIT_RE); if(um) unit = um[0]; }
        const r = after.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)/i) || after.match(/((?:<|>|up ?to|less than|more than)\s*=?\s*\d+(?:\.\d+)?)/i);
        if(r) range = r[2] ? `${r[1]} – ${r[2]}` : r[1];
      }
      seen.add(t.name);
      const it = {test: t.name, value, unit: unit || (range ? "" : t.unit), range, scanned: true};
      it.flag = labFlag(it, sex);
      out.push(it);
      break;
    }
  }
  return out;
}
// Larger, grey and evenly lit text reads much better
async function labPrepImage(file){
  const bmp = await createImageBitmap(file);
  const scale = Math.min(2.5, Math.max(1, 2200 / Math.max(bmp.width, bmp.height)));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  const g = c.getContext("2d"); g.filter = "grayscale(1) contrast(1.25)"; g.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}
async function labOcr(file, onProgress){
  if(!window.Tesseract) await loadScript(LAB.ocrUrl);
  const img = await labPrepImage(file);
  const worker = await Tesseract.createWorker("eng", 1, {logger: m => { if(m.status === "recognizing text") onProgress?.(Math.round(m.progress * 100)); }});
  try{ await worker.setParameters?.({preserve_interword_spaces: "1"}); const {data} = await worker.recognize(img); return data.text || ""; }
  finally { worker.terminate?.(); }
}

/* ---- files ---- */
async function labShrink(file){
  if(!/^image\//.test(file.type)) return file;
  try{
    const bmp = await createImageBitmap(file), s = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(ok => c.toBlob(ok, "image/jpeg", 0.82));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", {type: "image/jpeg"}) : file;
  }catch(e){ return file; }
}
async function labUpload(pid, files){
  const done = [];
  for(const f of files){
    const small = await labShrink(f);
    const ext = small.type === "application/pdf" ? "pdf" : small.type === "image/png" ? "png" : "jpg";
    const path = `${pid}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const {error} = await sb.storage.from(LAB.bucket).upload(path, small, {contentType: small.type || "image/jpeg", upsert: false});
    if(error){ await labRemoveFiles(done.map(x => x.path)); throw error; }
    done.push({path, name: f.name || "report", type: small.type, size: small.size});
  }
  return done;
}
async function labRemoveFiles(paths){ if(paths.length) try{ await sb.storage.from(LAB.bucket).remove(paths); }catch(e){} }
async function labViewFiles(files, title){
  const {el, close} = showModal(`<h2 style="margin-top:0">${esc(title)}</h2><div id="lvBox"><p class="muted">Opening…</p></div>
    <div class="actions"><button class="btn ghost" id="lvClose">Close</button></div>`, "Lab report files");
  $("lvClose").onclick = close;
  const urls = [];
  for(const f of files){
    const {data, error} = await sb.storage.from(LAB.bucket).createSignedUrl(f.path, 600);
    urls.push({f, url: error ? null : data?.signedUrl});
  }
  if(!el.isConnected) return;
  $("lvBox").innerHTML = urls.map(({f, url}) => !url ? `<p class="error-box">Couldn’t open ${esc(f.name)}.</p>`
    : /pdf/.test(f.type) ? `<p><a class="btn ghost" href="${esc(url)}" target="_blank" rel="noopener">Open PDF: ${esc(f.name)}</a></p>`
    : `<a href="${esc(url)}" target="_blank" rel="noopener"><img class="lab-img" src="${esc(url)}" alt="${esc(f.name)}"></a>`).join("");
}

/* ---- loading ---- */
const labSplit = s => String(s || "").split(/[,;\n]+/).map(x => x.trim()).filter(Boolean);
async function loadLabs(pid){
  const isDoc = S.me.role === "doctor";
  const [rep, vis] = await Promise.all([
    isDoc ? sb.from("lab_reports").select("*").eq("patient_id", pid).order("report_date", {ascending: false}).order("created_at", {ascending: false})
          : sb.rpc("lab_report_list", {p_patient: pid}),
    sb.from("visits").select("id, visit_date, investigations").eq("patient_id", pid).order("visit_date", {ascending: false}).limit(30)
  ]);
  if(rep.error){
    if(/lab_report|schema cache|does not exist/i.test(rep.error.message)){ LAB.ok = false; return null; }
    throw rep.error;
  }
  LAB.ok = true;
  const reports = rep.data || [];
  const done = new Set(reports.map(r => r.visit_id).filter(Boolean));
  const ordered = (vis.data || []).filter(v => labSplit(v.investigations).length)
    .map(v => ({id: v.id, date: v.visit_date, tests: labSplit(v.investigations), done: done.has(v.id)}));
  return {reports, ordered};
}

/* ---- the Labs section ---- */
async function drawLabs(box, p, opt = {}){
  if(!box) return;
  const isDoc = S.me.role === "doctor";
  box.innerHTML = `<div class="lab-head"><h3>Labs</h3></div><p class="muted">Loading…</p>`;
  let L;
  try{ L = await loadLabs(p.id); }catch(e){ box.innerHTML = `<h3>Labs</h3><p class="error-box">Couldn’t load lab reports: ${esc(e.message || e)}</p>`; return; }
  if(!box.isConnected) return;
  if(!L){ box.innerHTML = isDoc ? `<h3>Labs</h3><p class="muted">Lab reports need a one-time setup: run <b>labs.sql</b> in Supabase.</p>` : ""; return; }
  const redraw = () => drawLabs(box, p, opt);
  const waiting = L.ordered.filter(o => !o.done);
  const head = `<div class="lab-head"><h3>Labs</h3><button class="btn small" data-labadd>Add lab report</button></div>`;
  const waitHtml = waiting.length ? `<div class="lab-wait"><b>Waiting for results</b><ul>${waiting.slice(0, 6).map(o =>
      `<li><span><span class="muted">${fmtDate(o.date)}:</span> ${o.tests.map(esc).join(", ")}</span><button class="btn ghost small" data-labfor="${o.id}">Add results</button></li>`).join("")}</ul></div>` : "";
  if(!isDoc){
    box.innerHTML = head + waitHtml + (L.reports.length ? `<ul class="lab-list">${L.reports.map(r => {
      const canFix = r.mine && Date.now() - new Date(r.created_at) < 864e5;
      return `<li><span><b>${fmtDate(r.report_date)}</b> · ${r.kind === "previous" ? "older report" : r.visit_id ? "results of advised tests" : "new report"}${r.lab_name ? " · " + esc(r.lab_name) : ""}
        <span class="muted">${r.tests ? `${r.tests} test${r.tests === 1 ? "" : "s"}` : ""}${r.tests && r.files ? " · " : ""}${r.files ? `${r.files} file${r.files === 1 ? "" : "s"}` : ""} · added by ${esc(r.added_by)}</span></span>
        ${canFix ? `<span class="actions" style="margin:0"><button class="btn ghost small" data-labedit="${r.id}">Fix</button><button class="btn ghost small" data-labdel="${r.id}">Remove</button></span>` : ""}</li>`; }).join("")}</ul>
        <p class="muted" style="font-size:.85rem">Results are shown to the doctor only.</p>` : waiting.length ? "" : `<p class="muted">No lab reports yet.</p>`);
  } else {
    // latest value of each test, with the one before it
    const byTest = new Map();
    L.reports.forEach(r => (r.items || []).forEach(it => {
      if(!String(it.value ?? "").trim()) return;
      const k = labName(it.test); if(!byTest.has(k)) byTest.set(k, []);
      byTest.get(k).push({...it, date: r.report_date, rid: r.id, flag: labFlag(it, p.sex)});
    }));
    byTest.forEach(a => a.sort((x, y) => y.date.localeCompare(x.date)));
    const order = LAB_TESTS.map(t => t.name);
    const tests = [...byTest.keys()].sort((a, b) => ((order.indexOf(a) + 1) || 999) - ((order.indexOf(b) + 1) || 999) || a.localeCompare(b));
    const trend = (a, b) => { const x = labNum(a.value), y = labNum(b?.value); return x == null || y == null || x === y ? "" : x > y ? "↑" : "↓"; };
    const unseen = L.reports.filter(r => !r.reviewed_at);
    const showAll = opt.compact ? 8 : 99;
    box.innerHTML = head + (unseen.length ? `<div class="lab-new"><b>New, not reviewed yet:</b> ${unseen.map(r => `${fmtDate(r.report_date)}${r.lab_name ? " " + esc(r.lab_name) : ""}`).join(", ")}
        <button class="btn small" data-labseen>Mark reviewed</button></div>` : "") + waitHtml
      + (tests.length ? `<div class="scroll"><table class="meds lab-t"><thead><tr><th>Test</th><th>Latest</th><th>Before</th><th>Normal</th></tr></thead><tbody>${tests.slice(0, showAll).map(k => {
          const a = byTest.get(k), x = a[0], y = a[1];
          return `<tr><td><button class="linkish" data-labtrend="${esc(k)}">${esc(k)}</button>${a.length > 2 ? ` <span class="muted">(${a.length})</span>` : ""}</td>
            <td><b>${esc(x.value)}</b> ${esc(x.unit || "")} ${labFlagChip(x.flag)}<br><span class="muted">${fmtDate(x.date)}</span></td>
            <td>${y ? `${esc(y.value)} <span class="muted">${trend(x, y)} ${fmtDate(y.date)}</span>` : "<span class='muted'>–</span>"}</td>
            <td class="muted">${esc(x.range || labRangeText(labFind(k), p.sex))}</td></tr>`; }).join("")}</tbody></table></div>
          ${tests.length > showAll ? `<p class="muted" style="font-size:.85rem">${tests.length - showAll} more tests in the reports below.</p>` : ""}` : "")
      + (L.reports.length ? `<details class="lab-reps" ${opt.compact ? "" : "open"}><summary>All lab reports (${L.reports.length})</summary><ul class="lab-list">${L.reports.map(r => `<li>
          <span><b>${fmtDate(r.report_date)}</b> · ${r.kind === "previous" ? "older report" : r.visit_id ? `results of tests advised ${fmtDate((L.ordered.find(o => o.id === r.visit_id) || {}).date) || ""}` : "new report"}${r.lab_name ? " · " + esc(r.lab_name) : ""}
            ${r.reviewed_at ? "" : `<span class="lab-flag lab-l">New</span>`}
            <span class="muted">${(r.items || []).map(it => `${esc(labName(it.test))} ${esc(it.value)}${labFlag(it, p.sex) ? "*" : ""}`).join(", ") || "photo only"}${r.notes ? ` · ${esc(r.notes)}` : ""}</span></span>
          <span class="actions" style="margin:0">${(r.files || []).length ? `<button class="btn ghost small" data-labfiles="${r.id}">View ${r.files.length === 1 ? (/pdf/.test(r.files[0].type) ? "PDF" : "photo") : r.files.length + " files"}</button>` : ""}
            <button class="btn ghost small" data-labedit="${r.id}">Edit</button><button class="btn ghost small" data-labdel="${r.id}">Delete</button></span></li>`).join("")}</ul></details>`
        : waiting.length ? "" : `<p class="muted">No lab reports yet. Add one when results come in, or add an older report the patient brings.</p>`);
    box.querySelectorAll("[data-labtrend]").forEach(b => b.onclick = () => labTrend(b.dataset.labtrend, byTest.get(b.dataset.labtrend), p));
    box.querySelectorAll("[data-labfiles]").forEach(b => b.onclick = () => { const r = L.reports.find(x => x.id === b.dataset.labfiles); labViewFiles(r.files, `${p.full_name}: report of ${fmtDate(r.report_date)}`); });
    if(box.querySelector("[data-labseen]")) box.querySelector("[data-labseen]").onclick = e => busy(e.currentTarget, async () => {
      const {error} = await sb.from("lab_reports").update({reviewed_at: new Date().toISOString()}).in("id", unseen.map(r => r.id));
      if(error){ fail(error, "Couldn’t mark reviewed"); return; }
      toast("Marked as reviewed"); redraw(); opt.onChange?.();
    });
  }
  box.querySelector("[data-labadd]").onclick = () => openLabForm(p, {ordered: L.ordered, onSaved: redraw});
  box.querySelectorAll("[data-labfor]").forEach(b => b.onclick = () => openLabForm(p, {ordered: L.ordered, visitId: b.dataset.labfor, onSaved: redraw}));
  box.querySelectorAll("[data-labedit]").forEach(b => b.onclick = e => busy(e.currentTarget, async () => {
    const {data, error} = await sb.from("lab_reports").select("*").eq("id", b.dataset.labedit).single();
    if(error){ fail(error, "Couldn’t open the report"); return; }
    openLabForm(p, {ordered: L.ordered, report: data, onSaved: redraw});
  }));
  box.querySelectorAll("[data-labdel]").forEach(b => b.onclick = () => labDelete(b.dataset.labdel, redraw));
}
function labDelete(id, after){
  const {close} = showModal(`<h2 style="margin-top:0">Delete this lab report?</h2><p>Its values and any attached photos are removed. This can’t be undone.</p>
    <div class="actions"><button class="btn danger" id="ldGo">Delete</button><button class="btn ghost" id="ldNo">Cancel</button></div>`, "Delete lab report");
  $("ldNo").onclick = close;
  $("ldGo").onclick = e => busy(e.currentTarget, async () => {
    const {data: r} = await sb.from("lab_reports").select("files").eq("id", id).maybeSingle();
    const {error} = await sb.from("lab_reports").delete().eq("id", id);
    if(error){ fail(error, "Couldn’t delete"); return; }
    await labRemoveFiles((r?.files || []).map(f => f.path));
    close(); toast("Lab report deleted"); after?.();
  });
}
function labTrend(name, rows, p){
  const t = labFind(name), nums = rows.map(r => ({...r, n: labNum(r.value)})).filter(r => r.n != null).reverse();
  let chart = "";
  if(nums.length >= 2){
    const W = 320, H = 120, pad = 16, xs = nums.map((_, i) => pad + i * (W - 2 * pad) / (nums.length - 1));
    const lo = Math.min(...nums.map(r => r.n)), hi = Math.max(...nums.map(r => r.n)), span = hi - lo || 1;
    const ys = nums.map(r => H - pad - (r.n - lo) / span * (H - 2 * pad));
    chart = `<svg viewBox="0 0 ${W} ${H}" class="lab-spark" role="img" aria-label="${esc(name)} over time">
      <polyline fill="none" stroke="var(--s1)" stroke-width="2" points="${xs.map((x, i) => x + "," + ys[i]).join(" ")}"/>
      ${xs.map((x, i) => `<circle cx="${x}" cy="${ys[i]}" r="4.5" fill="${nums[i].flag ? "var(--red)" : "var(--s1)"}" stroke="var(--paper)" stroke-width="2"><title>${fmtDate(nums[i].date)}: ${nums[i].value}</title></circle>`).join("")}</svg>`;
  }
  const {close} = showModal(`<h2 style="margin-top:0">${esc(name)}: ${esc(p.full_name)}</h2>
    ${t && !t.qual ? `<p class="muted" style="margin:0 0 .5rem">Usual adult range ${esc(labRangeText(t, p.sex))} ${esc(t.unit)}</p>` : ""}${chart}
    <table class="meds"><thead><tr><th>Date</th><th>Result</th><th>Normal range on report</th></tr></thead><tbody>${rows.map(r =>
      `<tr><td>${fmtDate(r.date)}</td><td><b>${esc(r.value)}</b> ${esc(r.unit || "")} ${labFlagChip(r.flag)}</td><td class="muted">${esc(r.range || "")}</td></tr>`).join("")}</tbody></table>
    <div class="actions"><button class="btn ghost" id="ltClose">Close</button></div>`, name + " over time");
  $("ltClose").onclick = close;
}

/* ---- add or fix a report ---- */
async function openLabForm(p, o = {}){
  const isDoc = S.me.role === "doctor", r = o.report;
  let ordered = o.ordered;
  if(!ordered){ try{ ordered = (await loadLabs(p.id))?.ordered || []; }catch(e){ ordered = []; } if(LAB.ok === false){ toast("Lab reports need a one-time setup: run labs.sql in Supabase.", true); return; } }
  const F = {
    rows: r ? (r.items || []).map(x => ({...x})) : [],
    keep: r ? [...(r.files || [])] : [],   // files already saved
    add: [],                               // new files picked now
    drop: []
  };
  const choice = r ? (r.kind === "previous" ? "prev" : r.visit_id || "new") : o.visitId || (ordered.find(x => !x.done && x.date === today())?.id) || (ordered.find(x => !x.done)?.id) || "prev";
  const opts = ordered.slice(0, 8).map(x => `<option value="${x.id}" ${choice === x.id ? "selected" : ""}>Results of tests advised ${fmtDate(x.date)}: ${esc(x.tests.join(", ").slice(0, 70))}${x.done && choice !== x.id ? " (already has a report)" : ""}</option>`).join("");
  const {el, close} = showModal(`<h2 style="margin-top:0">${r ? "Fix lab report" : "Add lab report"}: ${esc(p.full_name)}</h2>
    <label for="lfFor">What is this report?</label>
    <select id="lfFor">${opts}<option value="new" ${choice === "new" ? "selected" : ""}>A new report (tests not advised here)</option><option value="prev" ${choice === "prev" ? "selected" : ""}>An older report the patient brought</option></select>
    <div class="grid g2" style="margin-top:.6rem">
      <div><label for="lfDate">Report date</label><input id="lfDate" type="date" max="${today()}" value="${esc(r?.report_date || today())}"></div>
      <div><label for="lfLab">Laboratory <span class="muted" style="font-weight:400">(optional)</span></label><input id="lfLab" value="${esc(r?.lab_name || "")}" placeholder="e.g. Chughtai Lab" autocomplete="off"></div>
    </div>
    <h3 style="margin-bottom:.3rem">Report photo or PDF</h3>
    <div class="actions" style="margin:0">
      <label class="btn ghost small lab-pick">Take photo<input type="file" id="lfCam" accept="image/*" capture="environment" hidden></label>
      <label class="btn ghost small lab-pick">Choose file<input type="file" id="lfFile" accept="image/*,application/pdf" multiple hidden></label>
      <button class="btn small" id="lfScan" type="button" disabled>Read values from photo</button>
    </div>
    <div id="lfFiles" class="lab-files"></div>
    <p class="muted" id="lfScanMsg" style="font-size:.88rem;margin:.3rem 0 0">Take a clear, straight photo in good light; the values it reads are filled in below for you to check.</p>
    <h3 style="margin-bottom:.3rem">Results</h3>
    <div class="scroll"><table class="meds lab-edit"><thead><tr><th>Test</th><th>Result</th><th>Unit</th><th>Normal range</th><th></th></tr></thead><tbody id="lfRows"></tbody></table></div>
    <datalist id="lfTests">${LAB_TESTS.map(t => `<option value="${esc(t.name)}">`).join("")}</datalist>
    <div class="actions" style="margin:.4rem 0 0"><button class="btn ghost small" id="lfAddRow" type="button">Add a test</button><span id="lfPanels"></span></div>
    <label for="lfNotes" style="margin-top:.6rem">Notes <span class="muted" style="font-weight:400">(optional)</span></label>
    <textarea id="lfNotes" style="min-height:2.6rem" placeholder="e.g. X-ray: no active lung lesion">${esc(r?.notes || "")}</textarea>
    ${isDoc ? "" : `<p class="muted" style="font-size:.85rem">Once saved, the results go to the doctor. You can fix or remove this report today.</p>`}
    <div class="actions"><button class="btn" id="lfSave">${r ? "Save changes" : "Save report"}</button><button class="btn ghost" id="lfCancel" type="button">Cancel</button></div>`, "Lab report");
  el.querySelector(".panel").classList.add("lab-modal");
  let closing = false;
  $("lfCancel").onclick = () => { closing = true; close(); };

  const drawRows = () => {
    $("lfRows").innerHTML = F.rows.length ? F.rows.map((x, i) => `<tr${x.scanned ? ` class="lab-scanned"` : ""}>
      <td><input data-f="test" data-i="${i}" list="lfTests" value="${esc(x.test)}" aria-label="Test" placeholder="Test name" autocomplete="off"></td>
      <td><input data-f="value" data-i="${i}" value="${esc(x.value)}" aria-label="Result" placeholder="Result" autocomplete="off" inputmode="decimal" class="lab-val"></td>
      <td><input data-f="unit" data-i="${i}" value="${esc(x.unit || "")}" aria-label="Unit" placeholder="Unit" autocomplete="off" class="lab-unit"></td>
      <td><input data-f="range" data-i="${i}" value="${esc(x.range || "")}" aria-label="Normal range" placeholder="${esc(labRangeText(labFind(x.test), p.sex) || "Normal range")}" autocomplete="off" class="lab-unit"></td>
      <td><span class="lab-fl" data-fl="${i}">${labFlagChip(labFlag(x, p.sex))}</span><button class="btn danger small" data-rm="${i}" type="button" aria-label="Remove">×</button></td></tr>`).join("")
      : `<tr><td colspan="5" class="muted">No values yet. Read them from a photo, add tests below, or just attach the report.</td></tr>`;
  };
  $("lfRows").oninput = e => {
    const i = e.target.dataset.i; if(i === undefined) return;
    const x = F.rows[+i]; x[e.target.dataset.f] = e.target.value; x.scanned = false;
    e.target.closest("tr").classList.remove("lab-scanned");
    if(e.target.dataset.f === "test"){ const t = labFind(e.target.value); if(t && !x.unit){ x.unit = t.unit; e.target.closest("tr").querySelector('[data-f="unit"]').value = t.unit; } }
    $("lfRows").querySelector(`[data-fl="${i}"]`).innerHTML = labFlagChip(labFlag(x, p.sex));
  };
  $("lfRows").onclick = e => { const i = e.target.dataset.rm; if(i !== undefined){ F.rows.splice(+i, 1); drawRows(); } };
  const addTests = names => {
    const have = new Set(F.rows.map(x => labName(x.test)));
    names.filter(n => !have.has(labName(n))).forEach(n => { const t = labFind(n); F.rows.push({test: t?.name || n, value: "", unit: t?.unit || "", range: ""}); });
    drawRows();
  };
  $("lfAddRow").onclick = () => { F.rows.push({test: "", value: "", unit: "", range: ""}); drawRows(); $("lfRows").querySelector(`[data-i="${F.rows.length - 1}"]`).focus(); };
  // the tests advised at the chosen visit, ready to fill in
  const drawPanels = () => {
    const v = ordered.find(x => x.id === $("lfFor").value);
    const groups = v ? v.tests.map(tn => { const pn = LAB_PANELS.find(([re]) => re.test(tn)); return [tn, pn ? pn[1] : labFind(tn) ? [labFind(tn).name] : null]; }).filter(x => x[1]) : [];
    $("lfPanels").innerHTML = groups.length ? `<button class="btn ghost small" id="lfPrefill" type="button">Fill in rows for ${esc(groups.map(g => g[0]).join(", ").slice(0, 50))}</button>` : "";
    if($("lfPrefill")) $("lfPrefill").onclick = () => addTests(groups.flatMap(g => g[1]));
  };
  $("lfFor").onchange = () => { drawPanels(); if($("lfFor").value === "prev" && $("lfDate").value === today()) $("lfDate").focus(); };

  const drawFiles = () => {
    const all = F.keep.map((f, i) => ({f, k: "keep", i})).concat(F.add.map((f, i) => ({f, k: "add", i})));
    $("lfFiles").innerHTML = all.map(({f, k, i}) => `<span class="lab-file">${/pdf/.test(f.type) ? "PDF" : "Photo"}: ${esc((f.name || "report").slice(0, 28))}
      <button type="button" class="btn ghost small" data-fk="${k}" data-fi="${i}" aria-label="Remove file">×</button></span>`).join("");
    $("lfScan").disabled = !F.add.some(f => /^image\//.test(f.type));
  };
  $("lfFiles").onclick = e => { const b = e.target.closest("[data-fk]"); if(!b) return;
    if(b.dataset.fk === "keep") F.drop.push(F.keep.splice(+b.dataset.fi, 1)[0]); else F.add.splice(+b.dataset.fi, 1); drawFiles(); };
  const pick = e => {
    for(const f of e.target.files){
      if(!/^image\/|application\/pdf/.test(f.type)){ toast(`${f.name}: only photos and PDFs`, true); continue; }
      if(f.size > 25e6){ toast(`${f.name} is too big`, true); continue; }
      F.add.push(f);
    }
    e.target.value = ""; drawFiles();
    if(F.add.some(f => /^image\//.test(f.type)) && !F.rows.some(x => x.value)) $("lfScanMsg").textContent = "Photo added. Tap “Read values from photo” to fill in the results.";
  };
  $("lfCam").onchange = pick; $("lfFile").onchange = pick;
  $("lfScan").onclick = e => busy(e.currentTarget, async () => {
    const imgs = F.add.filter(f => /^image\//.test(f.type));
    const msg = $("lfScanMsg"); let found = [];
    try{
      for(const [n, f] of imgs.entries()){
        msg.textContent = `Reading photo ${imgs.length > 1 ? n + 1 + " of " + imgs.length : ""}… (the first time takes a little longer)`;
        const text = await labOcr(f, pc => { if(msg.isConnected) msg.textContent = `Reading photo${imgs.length > 1 ? ` ${n + 1} of ${imgs.length}` : ""}… ${pc}%`; });
        found = found.concat(labParse(text, p.sex).filter(x => !found.some(y => y.test === x.test)));
      }
    }catch(err){
      console.error(err);
      msg.textContent = "Couldn’t read the photo. Check the internet connection, or type the values in.";
      return;
    }
    if(!el.isConnected) return;
    if(!found.length){ msg.textContent = "No values could be read from this photo. Try a sharper, straighter photo, or type them in."; return; }
    let added = 0, changed = 0;
    found.forEach(x => {
      const ex = F.rows.find(y => labName(y.test) === x.test);
      if(ex && !String(ex.value).trim()){ Object.assign(ex, {value: x.value, unit: x.unit || (x.range ? "" : ex.unit), range: x.range || ex.range, scanned: true}); changed++; }
      else if(!ex){ F.rows.push(x); added++; }
    });
    drawRows();
    msg.innerHTML = `<b>${added + changed} value${added + changed === 1 ? "" : "s"} read from the photo</b>, highlighted in yellow. Check each one against the report before saving.`;
  });

  drawRows(); drawFiles(); drawPanels();

  $("lfSave").onclick = e => busy(e.currentTarget, async () => {
    const items = F.rows.map(x => ({test: labName(x.test), value: String(x.value || "").trim(), unit: String(x.unit || "").trim(), range: String(x.range || "").trim()}))
      .filter(x => x.test && x.value).map(x => ({...x, flag: labFlag(x, p.sex)}));
    const blank = F.rows.filter(x => String(x.test || "").trim() && !String(x.value || "").trim()).length;
    if(!items.length && !F.keep.length && !F.add.length){ toast("Add at least one result or a photo of the report", true); return; }
    const date = $("lfDate").value || today();
    if(date > today()){ toast("The report date can’t be in the future", true); return; }
    const forV = $("lfFor").value;
    let files = [];
    try{ files = await labUpload(p.id, F.add); }
    catch(err){ fail(err, /bucket|not found/i.test(err.message || "") ? "Photos need the one-time setup (labs.sql)" : "Couldn’t upload the photo"); return; }
    const row = {kind: forV === "prev" ? "previous" : "result", visit_id: forV === "prev" || forV === "new" ? null : forV,
      report_date: date, lab_name: val("lfLab") || null, items, files: F.keep.concat(files), notes: val("lfNotes") || null};
    const q = r ? sb.from("lab_reports").update(row).eq("id", r.id) : sb.from("lab_reports").insert({...row, patient_id: p.id});
    const {error} = await q;
    if(error){ await labRemoveFiles(files.map(f => f.path)); fail(error, "Couldn’t save the lab report"); return; }
    await labRemoveFiles(F.drop.map(f => f.path));
    closing = true; close();
    toast(`Lab report saved${items.length ? `: ${items.length} result${items.length === 1 ? "" : "s"}` : ""}${blank ? ` (${blank} empty row${blank === 1 ? "" : "s"} left out)` : ""}`);
    o.onSaved?.();
  });
}

/* ---- doctor's home: reports added by staff that he hasn't looked at ---- */
async function drawHomeLabs(){
  const box = $("hLabs"); if(!box) return;
  const {data, error} = await sb.from("lab_reports").select("id, patient_id, report_date, lab_name, items, patients(full_name, mr_number, sex)").is("reviewed_at", null).order("created_at", {ascending: false}).limit(20);
  if(error || !data?.length || !box.isConnected){ box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = `<h2>Lab reports to review <span class="muted" style="font-weight:400;font-size:.95rem">(${data.length})</span></h2><ul class="lab-list">${data.map(r => {
    const ab = (r.items || []).filter(it => labFlag(it, r.patients?.sex)).length;
    return `<li><button class="linkish" data-labpat="${r.patient_id}"><b>${esc(r.patients?.full_name || "Patient")}</b></button>
      <span class="muted">${fmtDate(r.report_date)}${r.lab_name ? " · " + esc(r.lab_name) : ""} · ${(r.items || []).length ? `${r.items.length} result${r.items.length === 1 ? "" : "s"}` : "photo"}</span>
      ${ab ? `<span class="lab-flag lab-h">${ab} outside range</span>` : ""}</li>`; }).join("")}</ul>`;
  box.querySelectorAll("[data-labpat]").forEach(b => b.onclick = () => goRecord(b.dataset.labpat));
}
