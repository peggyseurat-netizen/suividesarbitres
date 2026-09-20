// Charge Arbitre — récupération des séances Polar (AccessLink)
// Routes :  POST /polar-sync                    (JWT utilisateur) → récupère les séances des 30 derniers jours de l'utilisateur
//           POST /polar-sync                    (en-tête Polar-Webhook-Signature) → notification Polar : nouvelle séance
//           POST /polar-sync/register-webhook   (JWT coach) → crée le webhook Polar (une seule fois)
// À déployer SANS vérification JWT (les notifications Polar n'ont pas de jeton).
import { createClient } from "npm:@supabase/supabase-js@2";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CID = Deno.env.get("POLAR_CLIENT_ID") ?? "";
const CSEC = Deno.env.get("POLAR_CLIENT_SECRET") ?? "";
const API = "https://www.polaraccesslink.com/v3";
const SELF = `${SB_URL}/functions/v1/polar-sync`;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

// ---------- Calculs à partir d'une séance Polar ----------
function parseDur(s: string | undefined): number {
  // ISO 8601 : PT1H2M3.5S
  if (!s) return 0;
  const m = /P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?/.exec(s);
  if (!m) return 0;
  return (+(m[1] ?? 0)) * 86400 + (+(m[2] ?? 0)) * 3600 + (+(m[3] ?? 0)) * 60 + parseFloat(m[4] ?? "0");
}
function metrics(ex: Record<string, unknown>) {
  const duration_s = Math.round(parseDur(ex.duration as string));
  const distance_m = Math.round((ex.distance as number) ?? 0);
  const zones = (ex.heart_rate_zones as Array<Record<string, unknown>>) ?? [];
  const z5 = zones.find((z) => Number(z.index) === 5);
  const zone5_s = z5 ? Math.round(parseDur((z5["in-zone"] ?? z5["in_zone"]) as string)) : 0;
  const samples = (ex.samples as Array<Record<string, unknown>>) ?? [];
  const sp = samples.find((s) => String(s["sample-type"] ?? s["sample_type"]) === "1"); // 1 = vitesse (km/h)
  let vmax = 0;
  const bins = new Array(45).fill(0); // mètres parcourus par tranche de 1 km/h (0..44)
  if (sp) {
    const rate = Number(sp["recording-rate"] ?? sp["recording_rate"] ?? 1) || 1;
    for (const v of String(sp.data ?? "").split(",")) {
      const s = parseFloat(v);
      if (!isFinite(s) || s <= 0 || s > 45) continue; // valeurs GPS aberrantes ignorées
      if (s > vmax) vmax = s;
      bins[Math.min(44, Math.floor(s))] += (s / 3.6) * rate;
    }
  }
  const hr = (ex.heart_rate as Record<string, number>) ?? {};
  return {
    start_time: ex.start_time as string,
    duration_s,
    distance_m,
    zone5_s,
    vmax_kmh: Math.round(vmax * 10) / 10,
    speed_bins: bins.map((b) => Math.round(b)),
    hr_avg: hr.average ?? null,
    hr_max: hr.maximum ?? null,
    sport: (ex.detailed_sport_info as string) || (ex.sport as string) || "",
    training_load: (ex.training_load as number) ?? null,
    calories: (ex.calories as number) ?? null,
  };
}
async function polarGet(token: string, url: string) {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
  if (r.status === 204) return null;
  if (!r.ok) throw new Error(`Polar ${r.status} ${await r.text()}`);
  return await r.json();
}
// deno-lint-ignore no-explicit-any
async function upsertExercises(admin: any, userId: string, list: Array<Record<string, unknown>>) {
  if (!list.length) return 0;
  const rows = list.map((ex) => ({ user_id: userId, polar_id: String(ex.id), ...metrics(ex), fetched_at: new Date().toISOString() }));
  const { error } = await admin.from("polar_exercises").upsert(rows, { onConflict: "user_id,polar_id" });
  if (error) throw error;
  return rows.length;
}
async function hmacHex(secret: string, body: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
  const b64 = btoa(String.fromCharCode(...sig));
  return { hex, b64 };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const admin = createClient(SB_URL, SERVICE);
  const action = new URL(req.url).pathname.split("/").filter(Boolean).pop();

  // ---- Notification Polar (webhook) ----
  const sig = req.headers.get("Polar-Webhook-Signature");
  if (sig) {
    const body = await req.text();
    const { data: sec } = await admin.from("app_secrets").select("value").eq("key", "polar_webhook_secret").maybeSingle();
    if (!sec) return json({ error: "webhook non configuré" }, 500);
    const { hex, b64 } = await hmacHex(sec.value, body);
    if (sig.toLowerCase() !== hex && sig !== b64) return json({ error: "signature invalide" }, 401);
    let ev: Record<string, unknown> = {};
    try { ev = JSON.parse(body); } catch { return json({ ok: true }); }
    if (ev.event !== "EXERCISE") return json({ ok: true }); // PING ou autre évènement
    const { data: c } = await admin.from("polar_connections").select("*").eq("polar_user_id", ev.user_id).maybeSingle();
    if (!c) return json({ ok: true });
    try {
      const ex = await polarGet(c.access_token, `${ev.url}?samples=true&zones=true`);
      if (ex) await upsertExercises(admin, c.user_id, [ex]);
    } catch (e) { console.error("webhook fetch", e); }
    return json({ ok: true });
  }

  // ---- Actions authentifiées ----
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: { user } } = await admin.auth.getUser(jwt);
  if (!user) return json({ error: "Non authentifié" }, 401);

  if (action === "register-webhook") {
    const { data: me } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
    if (!me || me.role !== "coach") return json({ error: "Réservé au coach" }, 403);
    if (!CID || !CSEC) return json({ error: "Secrets POLAR_CLIENT_ID / POLAR_CLIENT_SECRET manquants" }, 500);
    const basic = { Authorization: "Basic " + btoa(`${CID}:${CSEC}`), Accept: "application/json", "Content-Type": "application/json" };
    // Un seul webhook par application : on supprime l'existant puis on recrée (le secret n'est donné qu'à la création)
    const list = await fetch(`${API}/webhooks`, { headers: basic });
    if (list.ok) {
      const j = await list.json();
      for (const w of (j?.data ?? [])) await fetch(`${API}/webhooks/${w.id}`, { method: "DELETE", headers: basic });
    }
    const cr = await fetch(`${API}/webhooks`, { method: "POST", headers: basic, body: JSON.stringify({ events: ["EXERCISE"], url: SELF }) });
    if (!cr.ok) return json({ error: `Polar ${cr.status} ${await cr.text()}` }, 500);
    const j = await cr.json();
    const secret = j?.data?.signature_secret_key ?? j?.signature_secret_key;
    if (!secret) return json({ error: "Secret de signature absent de la réponse Polar" }, 500);
    const { error } = await admin.from("app_secrets").upsert({ key: "polar_webhook_secret", value: secret });
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true, url: SELF });
  }

  // Synchronisation manuelle (30 derniers jours)
  const { data: c } = await admin.from("polar_connections").select("*").eq("user_id", user.id).maybeSingle();
  if (!c) return json({ error: "Montre Polar non connectée" }, 400);
  try {
    const list = await polarGet(c.access_token, `${API}/exercises?samples=true&zones=true`);
    const n = await upsertExercises(admin, user.id, Array.isArray(list) ? list : []);
    await admin.from("polar_connections").update({ last_sync: new Date().toISOString() }).eq("user_id", user.id);
    return json({ ok: true, imported: n });
  } catch (e) {
    const msg = String((e as Error).message ?? e);
    if (/Polar 401|Polar 403/.test(msg)) {
      await admin.from("polar_connections").delete().eq("user_id", user.id);
      return json({ error: "Autorisation Polar expirée ou révoquée : reconnecte ta montre." }, 401);
    }
    console.error(e);
    return json({ error: msg }, 500);
  }
});
