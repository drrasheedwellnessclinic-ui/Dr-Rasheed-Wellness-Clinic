// staff-admin: lets the doctor add a new staff login from the app's Settings.
//
// Creating a login needs Supabase's secret service key. It lives only here,
// inside Supabase, and never in the app. Supabase provides it to this
// function automatically, so there is nothing to paste in.
//
// Deploy: Supabase → Edge Functions → Deploy a new function → Via Editor,
// name it  staff-admin , paste this whole file, Deploy.

import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply({ error: "Use POST" }, 405);
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Who is asking? Only a doctor whose access is on.
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: who, error: whoErr } = await admin.auth.getUser(token);
    if (whoErr || !who?.user) return reply({ error: "Please sign in again." }, 401);
    const { data: me } = await admin.from("profiles").select("role, active").eq("id", who.user.id).maybeSingle();
    if (!me || me.role !== "doctor" || me.active === false) return reply({ error: "Only the doctor can add staff." }, 403);

    const body = await req.json().catch(() => ({}));
    if (body.action !== "create") return reply({ error: "Unknown request" }, 400);

    const email = String(body.email || "").trim().toLowerCase();
    const fullName = String(body.full_name || "").trim().replace(/\s+/g, " ");
    const role = String(body.role || "");
    const password = String(body.password || "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ error: "Enter a valid email address." }, 400);
    if (!fullName) return reply({ error: "Enter the staff member’s name." }, 400);
    if (!["receptionist", "pharmacist", "nurse", "consultant"].includes(role)) return reply({ error: "Choose reception, pharmacy, daycare nurse or doctor." }, 400);
    if (password.length < 8) return reply({ error: "The password must be at least 8 characters." }, 400);

    const { data: made, error: makeErr } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (makeErr || !made?.user) {
      const taken = /already|registered|exists/i.test(makeErr?.message || "");
      return reply({ error: taken
        ? "This email already has a login. If it belongs to someone who left, turn their access back on in the staff list."
        : "Couldn’t create the login: " + (makeErr?.message || "unknown error") }, 400);
    }

    const { error: profErr } = await admin.from("profiles").insert({ id: made.user.id, full_name: fullName, role, email, active: true });
    if (profErr) {
      await admin.auth.admin.deleteUser(made.user.id);  // don't leave a login with no staff record
      return reply({ error: "Couldn’t save the staff record: " + profErr.message }, 500);
    }
    return reply({ ok: true, id: made.user.id });
  } catch (e) {
    return reply({ error: "Something went wrong: " + (e instanceof Error ? e.message : String(e)) }, 500);
  }
});
