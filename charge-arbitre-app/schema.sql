-- ============================================================
--  Charge Arbitre — schéma de base de données (Supabase / Postgres)
--  À coller dans Supabase → SQL Editor → New query → Run
--  ⚠️  Remplace l'adresse e-mail du coach ligne 14 avant d'exécuter.
-- ============================================================

-- ---------- 1. Liste des coachs (les autres comptes sont des arbitres) ----------
create table if not exists public.coach_emails (
  email text primary key
);
insert into public.coach_emails (email) values
  ('peggyseurat@gmail.com')       -- ← e-mail du coach (adresse utilisée pour créer son compte)
on conflict do nothing;

-- ---------- 2. Tables ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  nom text not null default '',
  prenom text not null default '',
  categorie text not null default 'FFE2',
  saison text not null default '2026 - 2027',
  role text not null default 'arbitre' check (role in ('arbitre','coach')),
  settings jsonb not null default '{}'::jsonb,   -- paramètres, tests VMA, objectifs…
  updated_at timestamptz not null default now()
);

create table if not exists public.weeks (
  user_id uuid not null references public.profiles (id) on delete cascade,
  week_key date not null,                          -- lundi de la semaine
  data jsonb not null default '{}'::jsonb,         -- séances, Polar, remarques, évaluation
  updated_at timestamptz not null default now(),
  primary key (user_id, week_key)
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,   -- arbitre concerné
  author_id uuid not null references public.profiles (id) on delete cascade, -- qui écrit (coach ou arbitre)
  week_key date,                                                             -- null = commentaire général
  body text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists comments_user_idx on public.comments (user_id, created_at desc);

-- ---------- 3. Création automatique du profil à l'inscription ----------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, nom, prenom, categorie, role)
  values (
    new.id, new.email,
    coalesce(new.raw_user_meta_data->>'nom', ''),
    coalesce(new.raw_user_meta_data->>'prenom', ''),
    coalesce(new.raw_user_meta_data->>'categorie', 'FFE2'),
    case when exists (select 1 from public.coach_emails c where lower(c.email) = lower(new.email)) then 'coach' else 'arbitre' end
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- ---------- 4. Fonctions utilitaires ----------
create or replace function public.is_coach()
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'coach');
$$;

-- Un arbitre ne peut pas changer son propre rôle
create or replace function public.protect_role()
returns trigger language plpgsql as $$
begin
  if new.role is distinct from old.role and not public.is_coach() then
    new.role := old.role;
  end if;
  return new;
end $$;
drop trigger if exists profiles_protect_role on public.profiles;
create trigger profiles_protect_role before update on public.profiles
  for each row execute procedure public.protect_role();

-- L'évaluation du suivi athlétique (data->'eval') n'est modifiable que par un coach :
-- une écriture d'arbitre conserve l'évaluation déjà enregistrée.
create or replace function public.protect_eval()
returns trigger language plpgsql as $$
begin
  if not public.is_coach() then
    if tg_op = 'INSERT' then
      new.data := new.data - 'eval';
    else
      new.data := jsonb_set(new.data, '{eval}', coalesce(old.data->'eval', '{}'::jsonb), true);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists weeks_protect_eval on public.weeks;
create trigger weeks_protect_eval before insert or update on public.weeks
  for each row execute procedure public.protect_eval();

-- ---------- 5. Sécurité (Row Level Security) ----------
alter table public.profiles enable row level security;
alter table public.weeks    enable row level security;
alter table public.comments enable row level security;
alter table public.coach_emails enable row level security;   -- lisible par personne côté client

drop policy if exists "profiles: lecture" on public.profiles;
create policy "profiles: lecture" on public.profiles for select
  using (id = auth.uid() or public.is_coach());
drop policy if exists "profiles: modification" on public.profiles;
create policy "profiles: modification" on public.profiles for update
  using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "weeks: lecture" on public.weeks;
create policy "weeks: lecture" on public.weeks for select
  using (user_id = auth.uid() or public.is_coach());
drop policy if exists "weeks: écriture arbitre" on public.weeks;
create policy "weeks: écriture arbitre" on public.weeks for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "weeks: évaluation coach" on public.weeks;
create policy "weeks: évaluation coach" on public.weeks for all
  using (public.is_coach()) with check (public.is_coach());

drop policy if exists "comments: lecture" on public.comments;
create policy "comments: lecture" on public.comments for select
  using (user_id = auth.uid() or author_id = auth.uid() or public.is_coach());
drop policy if exists "comments: écriture" on public.comments;
create policy "comments: écriture" on public.comments for insert
  with check (author_id = auth.uid() and (user_id = auth.uid() or public.is_coach()));
drop policy if exists "comments: lu" on public.comments;
create policy "comments: lu" on public.comments for update
  using (user_id = auth.uid() or public.is_coach()) with check (user_id = auth.uid() or public.is_coach());
drop policy if exists "comments: suppression" on public.comments;
create policy "comments: suppression" on public.comments for delete
  using (author_id = auth.uid());

-- ---------- 6. Passer un compte existant en coach (si besoin, plus tard) ----------
-- update public.profiles set role = 'coach' where email = 'adresse@exemple.fr';
