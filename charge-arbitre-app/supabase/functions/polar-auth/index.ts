// Charge Arbitre — connexion d'une montre Polar (OAuth2 Polar AccessLink)
// Routes :  /polar-auth/start       (JWT utilisateur)  → renvoie l'URL d'autorisation Polar
//           /polar-auth/callback    (retour Polar)     → échange le code, enregistre l'utilisateur, redirige vers l'app
//           /polar-auth/disconnect  (JWT utilisateur)  → supprime la connexion
// À déployer SANS vérification JWT (le callback vient de Polar, sans jeton).
import { createClient } from "npm:@supabase/supabase-js@2";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CID = Deno.env.get("POLAR_CLIENT_ID") ?? "";
const CSEC = Deno.env.get("POLAR_CLIENT_SECRET") ?? "";
const APP_URL = (Deno.env.get("APP_URL") ?? "").replace(/\/$/, "");
const SELF = `${SB_URL}/functions/v1/polar-auth`;
const CALLBACK = `${SELF}/callback`;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const redirect = (to: string) => new Response(null, { status: 302, headers: { Location: to } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!CID || !CSEC || !APP_URL) return json({ error: "Secrets POLAR_CLIENT_ID / POLAR_CLIENT_SECRET / APP_URL manquants" }, 500);
  const admin = createClient(SB_URL, SERVICE);
  const path = new URL(req.url).pathname;
  const action = path.split("/").filter(Boolean).pop();

  // ---- Retour de Polar après autorisation ----
  if (action === "callback") {
    const u = new URL(req.url);
    const code = u.searchParams.get("code");
    const state = u.searchParams.get("state");
    if (!code || !state) return redirect(`${APP_URL}/#polar=refused`);
    const { data: st } = await admin.from("polar_oauth_states").select("*").eq("state", state).maybeSingle();
    if (!st) return redirect(`${APP_URL}/#polar=error`);
    await admin.from("polar_oauth_states").delete().eq("state", state);

    const tok = await fetch("https://polarremote.com/v2/oauth2/token", {
      method: "POST",
      headers: {
        Authorization: "Basic " + btoa(`${CID}:${CSEC}`),
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json;charset=UTF-8",
      },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: CALLBACK }),
    });
    if (!tok.ok) {
      console.error("token", tok.status, await tok.text());
      return redirect(`${APP_URL}/#polar=error`);
    }
    const t = await tok.json(); // { access_token, token_type, x_user_id, expires_in }

    // Enregistrement de l'utilisateur côté Polar (409 = déjà enregistré : normal)
    const reg = await fetch("https://www.polaraccesslink.com/v3/users", {
      method: "POST",
      headers: { Authorization: `Bearer ${t.access_token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ "member-id": st.user_id }),
    });
    if (!reg.ok && reg.status !== 409) {
      console.error("register", reg.status, await reg.text());
      return redirect(`${APP_URL}/#polar=error`);
    }
    const { error } = await admin.from("polar_connections").upsert({
      user_id: st.user_id,
      polar_user_id: t.x_user_id,
      access_token: t.access_token,
      connected_at: new Date().toISOString(),
    });
    if (error) {
      console.error(error);
      return redirect(`${APP_URL}/#polar=error`);
    }
    return redirect(`${APP_URL}/#polar=connected`);
  }

  // ---- Actions authentifiées (jeton de l'utilisateur connecté) ----
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: { user } } = await admin.auth.getUser(jwt);
  if (!user) return json({ error: "Non authentifié" }, 401);

  if (action === "start") {
    const state = crypto.randomUUID();
    await admin.from("polar_oauth_states").delete().lt("created_at", new Date(Date.now() - 3600e3).toISOString());
    const { error } = await admin.from("polar_oauth_states").insert({ state, user_id: user.id });
    if (error) return json({ error: error.message }, 500);
    const url = `https://flow.polar.com/oauth2/authorization?response_type=code&client_id=${encodeURIComponent(CID)}` +
      `&redirect_uri=${encodeURIComponent(CALLBACK)}&state=${state}&scope=accesslink.read_all`;
    return json({ url });
  }

  if (action === "disconnect") {
    const { data: c } = await admin.from("polar_connections").select("*").eq("user_id", user.id).maybeSingle();
    if (c) {
      await fetch(`https://www.polaraccesslink.com/v3/users/${c.polar_user_id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${c.access_token}` },
      }).catch(() => {});
      await admin.from("polar_connections").delete().eq("user_id", user.id);
    }
    return json({ ok: true });
  }

  return json({ error: "Action inconnue" }, 404);
});
