/* ======== Giants Gym advert at the bottom of prescriptions ========
   The gym's timings (gents and ladies), plans and contact come live from the gym app's own public page data,
   so whatever is changed in the gym app shows on the next prescription. Turn it off or add a line of your own
   in Settings → Public page → Giants Gym. */

const GYM_SRC = {url: "https://jvqrkimwvlfqkeopsdbl.supabase.co", key: "sb_publishable_-nqMsILciKpT58sdfOhF4Q_x8PkKGyu"};
const GYMAD = {data: null, client: null};

async function loadGymAd(){
  try{ GYMAD.data = JSON.parse(localStorage.getItem("drw.gymad") || "null"); }catch(_){}
  try{
    GYMAD.client = GYMAD.client || window.supabase.createClient(GYM_SRC.url, GYM_SRC.key, {auth: {persistSession: false, autoRefreshToken: false, storageKey: "drw-gym-pub"}});
    const res = await Promise.race([GYMAD.client.rpc("public_gym_info"), new Promise(r => setTimeout(() => r({error: {message: "timeout"}}), 8000))]);
    if(!res.error && res.data){ GYMAD.data = res.data; try{ localStorage.setItem("drw.gymad", JSON.stringify(res.data)); }catch(_){} }
  }catch(_){}
}

const gymAdOn = () => (S.clinic?.public_info || {}).gym_ad !== false;
// What goes on the advert: each part can be switched off in Settings → Public page
const GYMAD_PARTS = [["logo", "Gym logo"], ["tagline", "Gents & ladies · medical supervision line"], ["gents", "Gents timings"], ["ladies", "Ladies timings"],
  ["plans", "Plans and prices"], ["offer", "Your offer line"], ["phone", "Phone / WhatsApp"], ["address", "Address"], ["qr", "QR code to the gym page"]];
const gymPart = k => ((S.clinic?.public_info || {}).gym_ad_parts || {})[k] !== false;
const gymT = hm => { const [h, m] = String(hm).split(":").map(Number); if(isNaN(h)) return ""; return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""}${h >= 12 ? "pm" : "am"}`; };
const gymSlots = sl => (Array.isArray(sl) ? sl : []).filter(x => Array.isArray(x) && x[0] && x[1]).map(x => `${gymT(x[0])}–${gymT(x[1])}`).join(", ");
const gymRs = n => "Rs " + Number(n).toLocaleString("en-PK", {maximumFractionDigits: 0});
function gymPlanLen(p){
  if(p.months) return p.months === 1 ? "1 month" : `${p.months} months`;
  if(p.days) return p.days === 1 ? "1 day" : p.days % 30 === 0 ? `${p.days / 30} months` : `${p.days} days`;
  return "";
}

// The band printed above the prescription's footer ("" when off or nothing is known yet)
function gymAdHtml(){
  if(!gymAdOn()) return "";
  const g = GYMAD.data, I = S.clinic?.public_info || {};
  if(!g) return "";
  const info = g.info || {}, sl = g.slots || {};
  const gents = gymPart("gents") ? gymSlots(sl.gents) : "", ladies = gymPart("ladies") ? gymSlots(sl.ladies) : "";
  const plans = gymPart("plans") && Array.isArray(g.plans) ? g.plans.filter(p => Number(p.price) > 0) : [];
  const pick = sec => plans.filter(p => !p.section || p.section === sec).sort((a, b) => a.price - b.price).slice(0, 3)
    .map(p => `${esc(p.name)}${p.pt && !/\bpt\b|train/i.test(p.name) ? " + PT" : ""} <b>${esc(gymRs(p.price))}</b>`).join(" · ");
  const pg = pick("gents"), pl = pick("ladies");
  const url = gymPart("qr") && /^https?:\/\//i.test(I.gym_url || "") ? I.gym_url : "";
  const phone = gymPart("phone") ? info.whatsapp || g.phone || "" : "", addr = gymPart("address") ? g.address || "" : "";
  const showG = gents || pg, showL = ladies || pl;
  const sup = g.supervisor?.name ? `under the medical supervision of ${esc(g.supervisor.name)}` : `under our doctor's medical supervision`;
  return `<div class="gymad">
    ${gymPart("logo") ? `<img class="ga-logo" src="gym-logo.jpg" alt="">` : ""}
    <div class="ga-body">
      <div class="ga-h"><b>GIANTS GYM</b>${gymPart("tagline") ? ` <span>Separate gents &amp; ladies sections · training ${sup}</span>` : ""}</div>
      ${showG || showL ? `<div class="ga-grid">
        ${showG ? `<div class="ga-sec"><span class="ga-tag">Gents</span>${gents ? `<span>${esc(gents)}</span>` : ""}${pg ? `<span class="ga-pl">${pg}</span>` : ""}</div>` : ""}
        ${showL ? `<div class="ga-sec"><span class="ga-tag la">Ladies</span>${ladies ? `<span>${esc(ladies)}</span>` : ""}${pl ? `<span class="ga-pl">${pl}</span>` : ""}</div>` : ""}
      </div>` : ""}
      ${gymPart("plans") && !pg && !pl ? `<div class="ga-note">Monthly memberships, personal training and nutrition plans. Ask us for fees.</div>` : ""}
      ${gymPart("offer") && I.gym_ad_note ? `<div class="ga-note"><b>${esc(I.gym_ad_note)}</b></div>` : ""}
      ${phone || addr ? `<div class="ga-c">${[phone ? "📞 " + esc(phone) : "", esc(addr)].filter(Boolean).join(" · ")}</div>` : ""}
    </div>
    ${url ? `<div class="ga-qr">${qrImg(url, "")}<span>Scan for the gym</span></div>` : ""}
  </div>`;
}
