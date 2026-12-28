-- Base d'essai de Mélodie : la structure de la vraie base AVANT serveur/sql/1_limites.sql. Aucune donnée réelle.
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create role authenticator login noinherit; grant anon, authenticated, service_role to authenticator;
create schema auth; create table auth.users(id uuid primary key default gen_random_uuid(), email text);
create schema storage;
create table storage.buckets(id text primary key, file_size_limit bigint); insert into storage.buckets values ('melodie', 157286400), ('photos', 3145728);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, created_at timestamptz default now(), metadata jsonb, unique (bucket_id, name));
create table public.reglages(cle text primary key, valeur jsonb not null);
create table public.envois(id bigint generated always as identity primary key, ip_hash text not null, cible text not null, created_at timestamptz not null default now());
create table public.banque(requete text primary key, resultats jsonb not null, created_at timestamptz not null default now());
create table public.clients(user_id uuid primary key, admin boolean not null default false);
create table public.melodie_comptes(user_id uuid primary key references auth.users(id) on delete cascade, credits int not null default 0, formule text not null default 'essai', credits_mensuels int not null default 0, renouvellement timestamptz, stripe_client text, stripe_abonnement text, avatar_id text, avatar_photo text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), credits_achetes int not null default 0, stripe_attente text[] not null default '{}');
create table public.melodie_essais(cle text primary key, user_id uuid not null, created_at timestamptz not null default now());
create table public.melodie_mouvements(id bigint generated always as identity primary key, user_id uuid not null, delta int not null, raison text not null, ref text, created_at timestamptz not null default now()); create unique index on public.melodie_mouvements(ref) where ref is not null;
create table public.melodie_commandes(id uuid primary key default gen_random_uuid(), demandeur uuid, statut text not null default 'attente', recette jsonb not null, progres int not null default 0, video_url text, erreur text, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.melodie_taches(id text primary key, type text not null, url text, erreur text, cout int, created_at timestamptz not null default now(), user_id uuid, credits int default 0);
create function public.droits(p_user uuid, p_project uuid) returns jsonb language sql security definer as $f$ select jsonb_build_object('admin', coalesce((select admin from public.clients where user_id = p_user), false)) $f$;
create function public.melodie_compter(p_cible text, p_qui text, p_max integer, p_secondes integer, p_nombre integer default 1) returns bigint[] language plpgsql security definer set search_path to 'public' as $f$
declare n int; r bigint[]; begin
  perform pg_advisory_xact_lock(hashtextextended(p_cible || '|' || coalesce(p_qui, ''), 0));
  select count(*) into n from envois where cible = p_cible and (p_qui is null or ip_hash = p_qui) and created_at >= now() - make_interval(secs => p_secondes);
  if n + p_nombre > p_max then return null; end if;
  with a as (insert into envois(ip_hash, cible) select coalesce(p_qui, 'melodie'), p_cible from generate_series(1, p_nombre) returning id) select array_agg(id) into r from a; return r; end $f$;
create function public.melodie_crediter(p_user uuid, p_credits integer, p_raison text, p_ref text) returns integer language plpgsql security definer set search_path to 'public' as $f$
declare v int; begin
  begin insert into melodie_mouvements(user_id, delta, raison, ref) values (p_user, p_credits, p_raison, p_ref); exception when unique_violation then select credits into v from melodie_comptes where user_id = p_user; return v; end;
  update melodie_comptes set credits = credits + p_credits, updated_at = now() where user_id = p_user returning credits into v; return v; end $f$;
create function public.melodie_debiter(p_user uuid, p_credits integer, p_raison text, p_ref text) returns integer language plpgsql security definer set search_path to 'public' as $f$
declare v int; begin
  update melodie_comptes set credits = credits - p_credits, credits_achetes = least(credits_achetes, credits - p_credits), updated_at = now() where user_id = p_user and credits >= p_credits returning credits into v;
  if v is null then return -1; end if; insert into melodie_mouvements(user_id, delta, raison, ref) values (p_user, -p_credits, p_raison, p_ref); return v; end $f$;
create function public.melodie_hebdo(p_user uuid, p_hebdo integer, p_raison text, p_ref text, p_prochain timestamptz) returns integer language plpgsql security definer set search_path to 'public' as $f$
declare v int; begin
  begin insert into melodie_mouvements(user_id, delta, raison, ref) values (p_user, p_hebdo, p_raison, p_ref); exception when unique_violation then select credits into v from melodie_comptes where user_id = p_user; return v; end;
  update melodie_comptes set credits = credits + p_hebdo, renouvellement = p_prochain, updated_at = now() where user_id = p_user returning credits into v; return v; end $f$;
create function public.melodie_recharger(p_user uuid, p_credits integer, p_raison text, p_ref text) returns integer language plpgsql security definer set search_path to 'public' as $f$
declare v int; begin
  begin insert into melodie_mouvements(user_id, delta, raison, ref) values (p_user, p_credits, p_raison, p_ref); exception when unique_violation then select credits into v from melodie_comptes where user_id = p_user; return v; end;
  update melodie_comptes set credits = credits + p_credits, credits_achetes = credits_achetes + p_credits, updated_at = now() where user_id = p_user returning credits into v; return v; end $f$;
grant usage on schema public to service_role, anon; grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role;
