-- ============================================================
--  Charge Arbitre — synchronisation Polar (à exécuter APRÈS schema.sql)
--  Supabase → SQL Editor → New query → coller → Run
-- ============================================================

-- Connexion d'un utilisateur à son compte Polar (jeton d'accès : jamais lisible côté client)
create table if not exists public.polar_connections (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  polar_user_id bigint unique not null,
  access_token text not null,
  connected_at timestamptz not null default now(),
  last_sync timestamptz
);

-- États temporaires du flux OAuth
create table if not exists public.polar_oauth_states (
  state text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Séances récupérées depuis Polar (remplies uniquement par les fonctions serveur)
create table if not exists public.polar_exercises (
  user_id uuid not null references public.profiles (id) on delete cascade,
  polar_id text not null,
  start_time text,                 -- heure locale de début, ex. 2026-09-07T18:30:00
  duration_s integer default 0,
  distance_m integer default 0,
  zone5_s integer default 0,       -- temps en zone 5 FC (secondes)
  vmax_kmh numeric default 0,
  speed_bins jsonb,                -- mètres parcourus par tranche de 1 km/h [0..44]
  hr_avg integer,
  hr_max integer,
  sport text,
  training_load numeric,
  calories integer,
  fetched_at timestamptz not null default now(),
  primary key (user_id, polar_id)
);

-- Secrets applicatifs (clé de signature du webhook) — inaccessibles côté client
create table if not exists public.app_secrets (
  key text primary key,
  value text not null
);

-- ---------- Sécurité ----------
alter table public.polar_connections enable row level security;
alter table public.polar_oauth_states enable row level security;
alter table public.polar_exercises   enable row level security;
alter table public.app_secrets       enable row level security;

-- L'utilisateur (et le coach) peut voir QU'IL est connecté, mais pas le jeton
revoke all on public.polar_connections from anon, authenticated;
grant select (user_id, polar_user_id, connected_at, last_sync) on public.polar_connections to authenticated;
drop policy if exists "polar_connections: lecture" on public.polar_connections;
create policy "polar_connections: lecture" on public.polar_connections for select
  using (user_id = auth.uid() or public.is_coach());

drop policy if exists "polar_exercises: lecture" on public.polar_exercises;
create policy "polar_exercises: lecture" on public.polar_exercises for select
  using (user_id = auth.uid() or public.is_coach());
-- aucune politique d'écriture : seules les fonctions serveur (clé service) écrivent

-- polar_oauth_states et app_secrets : aucune politique → invisibles côté client
