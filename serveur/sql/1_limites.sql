-- Mélodie : stockage compté, un seul abonnement, fichiers envoyés effacés après 7 jours.
-- À appliquer AVANT le nouveau serveur : l'ancien serveur marche toujours avec. Rien n'est effacé ici.

-- Un paiement à la fois par compte
alter table public.melodie_comptes add column if not exists verrou timestamptz;

-- Chaque place d'envoi donnée, avec la taille annoncée
create table if not exists public.melodie_depots(
  chemin text primary key, user_id uuid not null references auth.users(id) on delete cascade,
  mo int not null check (mo > 0), arrive boolean not null default false, triche boolean not null default false, created_at timestamptz not null default now());
create index if not exists melodie_depots_user on public.melodie_depots(user_id, created_at);
alter table public.melodie_depots enable row level security;
revoke all on public.melodie_depots from anon, authenticated;
grant all on public.melodie_depots to service_role;

-- Note les fichiers arrivés, et ceux qui sont plus gros qu'annoncé
create or replace function public.melodie_pointer(p_user uuid default null) returns void language sql security definer set search_path to 'public' as $f$
  update melodie_depots d set arrive = true, triche = coalesce((o.metadata->>'size')::bigint, 0) > d.mo * 1000000::bigint
    from storage.objects o where o.bucket_id = 'melodie' and o.name = d.chemin and not d.arrive and (p_user is null or d.user_id = p_user);
$f$;

-- Place totale du stockage, en Mo (900 par défaut ; se change dans reglages, clé « melodie_stockage »)
create or replace function public.melodie_libre() returns int language sql security definer set search_path to 'public' as $f$
  select (coalesce((select (valeur->>'total_mo')::int from reglages where cle = 'melodie_stockage'), 900)
    - (select coalesce(sum((metadata->>'size')::bigint), 0) / 1000000 from storage.objects)
    - (select coalesce(sum(mo), 0) from melodie_depots where not arrive and created_at > now() - interval '2 hours'))::int;
$f$;

-- Réserve la place des fichiers avant de donner les adresses d'envoi. Rend « ok », « jour », « attente », « triche » ou « plein ».
create or replace function public.melodie_deposer(p_user uuid, p_fichiers jsonb, p_max_mo int, p_max_nb int, p_max_attente int) returns text language plpgsql security definer set search_path to 'public' as $f$
declare n int := jsonb_array_length(p_fichiers); m int; dn int; dm int;
begin
  perform pg_advisory_xact_lock(hashtextextended('melodie_deposer', 0));
  perform melodie_pointer(p_user);
  select sum((x->>'mo')::int) into m from jsonb_array_elements(p_fichiers) x;
  if exists (select 1 from melodie_depots where user_id = p_user and triche and created_at > now() - interval '1 day') then return 'triche'; end if;
  select count(*), coalesce(sum(mo), 0) into dn, dm from melodie_depots where user_id = p_user and (arrive or created_at > now() - interval '2 hours') and created_at > now() - interval '1 day';
  if dn + n > p_max_nb or dm + m > p_max_mo then return 'jour'; end if;
  if (select count(*) from melodie_depots where user_id = p_user and not arrive and created_at > now() - interval '2 hours') + n > p_max_attente then return 'attente'; end if;
  if m > melodie_libre() then return 'plein'; end if;
  insert into melodie_depots(chemin, user_id, mo) select x->>'chemin', p_user, (x->>'mo')::int from jsonb_array_elements(p_fichiers) x;
  return 'ok';
end $f$;

-- Fichiers à effacer : plus gros qu'annoncé, ou envoyés il y a plus de 7 jours (jamais pendant une fabrication)
create or replace function public.melodie_a_effacer() returns table(chemin text) language sql security definer set search_path to 'public' as $f$
  select o.name from storage.objects o left join melodie_depots d on d.chemin = o.name
   where o.bucket_id = 'melodie' and (o.name like 'sources/%' or o.name like 'chant/%')
     and (coalesce((o.metadata->>'size')::bigint, 0) > d.mo * 1000000::bigint
       or o.created_at < now() - interval '7 days' and not exists (select 1 from melodie_commandes c where c.demandeur::text = split_part(o.name, '/', 2) and c.statut in ('attente', 'fabrication') and c.updated_at > now() - interval '1 hour'))
   limit 500;
$f$;

-- Les fichiers d'une recette qui ne sont plus dans le stockage
create or replace function public.melodie_absents(p_objets jsonb) returns int language sql security definer set search_path to 'public' as $f$
  select count(*)::int from jsonb_array_elements(p_objets) x where not exists (select 1 from storage.objects o where o.bucket_id = x->>'seau' and o.name = x->>'nom');
$f$;

-- La liste des paiements en attente change sans jamais en perdre un
create or replace function public.melodie_attente(p_user uuid, p_ajoute text, p_retire text[]) returns void language sql security definer set search_path to 'public' as $f$
  update melodie_comptes set stripe_attente = (select coalesce(array_agg(distinct x), '{}') from unnest(stripe_attente || p_ajoute) x where x is not null and x <> all(coalesce(p_retire, '{}'))) where user_id = p_user;
$f$;

-- Pose l'abonnement seulement s'il n'y en a pas déjà un autre. Rend l'abonnement en place.
create or replace function public.melodie_abonner(p_user uuid, p_abonnement text, p_client text, p_formule text, p_credits int, p_remplace text default null) returns text language plpgsql security definer set search_path to 'public' as $f$
declare a text;
begin
  select stripe_abonnement into a from melodie_comptes where user_id = p_user for update;
  if a is null or a = p_abonnement or a = p_remplace then
    update melodie_comptes set formule = p_formule, credits_mensuels = p_credits, stripe_client = p_client, stripe_abonnement = p_abonnement, updated_at = now() where user_id = p_user; return p_abonnement; end if;
  return a;
end $f$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('melodie_pointer','melodie_libre','melodie_deposer','melodie_a_effacer','melodie_absents','melodie_attente','melodie_abonner') loop
    execute format('revoke all on function %s from public, anon, authenticated', f); execute format('grant execute on function %s to service_role', f); end loop; end $$;

-- Aucun fichier de Mélodie ne dépasse 50 Mo (l'appli s'arrête à 45, les clips à 46)
update storage.buckets set file_size_limit = 52428800 where id = 'melodie';
