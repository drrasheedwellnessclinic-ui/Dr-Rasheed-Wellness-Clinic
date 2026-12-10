/* ======== Other doctors (role "consultant") ========
   The owner is role "doctor" and keeps everything. Other doctors see patients:
   Consultation, Patients & records, Follow-ups, Daycare, their own tasks and staff page.
   Reception picks the doctor at check-in; each doctor sees only their own queue. */

const DOCS = {ok: null, list: [], details: new Map()};
const isClin = () => ["doctor", "consultant"].includes(S.me?.role);
const isCons = () => S.me?.role === "consultant";

async function loadDoctors(){
  const [pr, dd] = await Promise.all([
    sb.from("profiles").select("id, full_name, role, active").in("role", ["doctor", "consultant"]).order("role").order("full_name"),
    sb.from("doctor_details").select("*")
  ]);
  DOCS.ok = !dd.error;
  DOCS.list = (pr.data || []).filter(p => p.active !== false).sort((a, b) => (a.role === "doctor" ? 0 : 1) - (b.role === "doctor" ? 0 : 1));
  DOCS.details = new Map((dd.data || []).map(d => [d.staff_id, d]));
}
const docName = id => { const p = DOCS.list.find(x => x.id === id); const d = DOCS.details.get(id); return d?.print_name || p?.full_name || ""; };
// Show the doctor picker only when there is more than one doctor
const hasOtherDoctors = () => DOCS.ok && DOCS.list.some(p => p.role === "consultant");

function docPickHtml(){
  if(!hasOtherDoctors() || !["receptionist", "doctor"].includes(S.me.role)) return "";
  const owner = DOCS.list.find(p => p.role === "doctor");
  return `<div><label for="ciDoc">Doctor</label><select id="ciDoc">
    ${DOCS.list.map(p => `<option value="${p.role === "doctor" ? "" : p.id}" ${p === owner ? "selected" : ""}>${esc(docName(p.id))}${p.role === "doctor" ? "" : DOCS.details.get(p.id)?.specialty ? " · " + esc(DOCS.details.get(p.id).specialty) : ""}</option>`).join("")}</select></div>`;
}
async function assignDoctor(visitId){
  const sel = $("ciDoc"); if(!sel || !visitId || !sel.value) return;
  const {error} = await sb.from("visits").update({doctor_id: sel.value}).eq("id", visitId);
  if(error) toast("Checked in, but couldn’t set the doctor: " + error.message, true);
}
// A small chip on queue rows saying which doctor the patient is for
function docChip(v){
  if(!hasOtherDoctors() || isCons() || !v.doctor_id) return "";
  const p = DOCS.list.find(x => x.id === v.doctor_id); if(!p || p.role === "doctor") return "";
  return ` · <b class="doc-chip">${esc(docName(v.doctor_id))}</b>`;
}
// Reception or the owner hands a waiting patient to another doctor
function changeDoctor(v, after){
  const {close} = showModal(`<form id="cdForm" class="grid" style="gap:.7rem"><h2 style="margin:0">Which doctor?</h2>
    <p style="margin:0"><b>${esc(v.patients?.full_name || "")}</b> · token ${esc(v.token)}</p>
    <select id="cdDoc">${DOCS.list.map(p => { const val = p.role === "doctor" ? "" : p.id; return `<option value="${val}" ${(v.doctor_id || "") === val ? "selected" : ""}>${esc(docName(p.id))}</option>`; }).join("")}</select>
    <div class="actions" style="margin:0"><button class="btn" type="submit" id="cdOk">Save</button><button class="btn ghost" type="button" id="cdCancel">Cancel</button></div></form>`, "Change doctor");
  $("cdCancel").onclick = close;
  $("cdForm").onsubmit = e => { e.preventDefault(); busy($("cdOk"), async () => {
    const {error} = await sb.from("visits").update({doctor_id: $("cdDoc").value || null}).eq("id", v.id);
    if(error){ fail(error, "Couldn’t change the doctor"); return; }
    close(); toast("Doctor changed"); after?.();
  }); };
}

// Whose name, qualifications and signature go on a prescription
function rxDoctor(v){
  const id = v?.doctor_id, p = id && DOCS.list.find(x => x.id === id);
  const d = id && DOCS.details.get(id);
  if(!p || p.role === "doctor" || !d) return null;   // the owner: clinic details
  return {name: d.print_name || p.full_name, quals: [d.qualifications, d.specialty].filter(Boolean).join(" · "), reg: d.reg_no, sig: d.signature};
}

// The doctor's own printed details: name, qualifications, PMDC number, signature
function doctorDetailsForm(staffId, after){
  const p = DOCS.list.find(x => x.id === staffId) || (staffId === S.me.id ? S.me : null);
  const d = DOCS.details.get(staffId) || {};
  let sig = d.signature || null;
  const {el, close} = showModal(`<form id="ddForm" class="grid" style="gap:.7rem"><h2 style="margin:0">${staffId === S.me.id ? "My details" : "Doctor details: " + esc(p?.full_name || "")}</h2>
    <p class="muted" style="margin:0;font-size:.9rem">Printed at the top and bottom of prescriptions this doctor writes.</p>
    <div><label for="dd-name">Name as printed</label><input id="dd-name" value="${esc(d.print_name || p?.full_name || "")}" placeholder="e.g. Dr Ali Khan" autocomplete="off"></div>
    <div><label for="dd-q">Qualifications</label><input id="dd-q" value="${esc(d.qualifications || "")}" placeholder="e.g. MBBS, FCPS (Medicine)" autocomplete="off"></div>
    <div><label for="dd-sp">Speciality</label><input id="dd-sp" value="${esc(d.specialty || "")}" placeholder="e.g. Family medicine" autocomplete="off"></div>
    <div><label for="dd-reg">PMDC registration no.</label><input id="dd-reg" value="${esc(d.reg_no || "")}" autocomplete="off"></div>
    <div><label>Signature</label><div id="ddSig" class="sig-preview"></div>
      <div class="actions" style="margin:.4rem 0 0"><label class="btn ghost small" for="ddFile" style="margin:0;cursor:pointer">Choose photo</label><input type="file" id="ddFile" accept="image/*" hidden>
      <button class="btn ghost small" type="button" id="ddNoSig">Remove</button></div>
      <p class="muted" style="margin:.3rem 0 0;font-size:.85rem">Sign on plain white paper with a dark pen and take a clear photo. The paper is removed automatically.</p></div>
    <div class="actions" style="margin:0"><button class="btn" type="submit" id="ddSave">Save</button><button class="btn ghost" type="button" id="ddCancel">Cancel</button></div></form>`, "Doctor details");
  const drawSig = () => { $("ddSig").innerHTML = sig ? `<img src="${sig}" alt="Signature">` : `<p class="muted" style="margin:0">No signature yet.</p>`; $("ddNoSig").hidden = !sig; };
  drawSig();
  $("ddCancel").onclick = close;
  $("ddNoSig").onclick = () => { sig = null; drawSig(); };
  $("ddFile").onchange = async e => {
    const f = e.target.files[0]; if(!f) return;
    try{ sig = await cleanSignature(f); drawSig(); }catch(err){ toast(err.message || "Couldn’t read that photo. Try another one.", true); }
  };
  $("ddForm").onsubmit = e => { e.preventDefault(); busy($("ddSave"), async () => {
    const row = {staff_id: staffId, print_name: val("dd-name"), qualifications: val("dd-q"), specialty: val("dd-sp"), reg_no: val("dd-reg"), signature: sig};
    if(!row.print_name){ toast("Enter the name as it should print", true); return; }
    const {error} = await sb.from("doctor_details").upsert(row, {onConflict: "staff_id"});
    if(error){ fail(error, /doctor_details/.test(error.message) ? "Run doctors.sql in Supabase first" : "Couldn’t save"); return; }
    await loadDoctors(); close(); toast("Saved"); after?.();
  }); };
}
