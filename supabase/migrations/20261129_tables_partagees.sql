-- ============================================================================
-- EVEN MANAGER — Tables partagées par famille de catégories
-- « Premium Seul » et « Premium Couple » (idem VIP, Invité) partagent les mêmes
-- tables : on remplit les places libres avant d'ouvrir une nouvelle table.
-- Idempotente.
-- ============================================================================

-- Clé de famille : « Premium Seul », « Premium Couple », « Premium - couple » -> « premium »
create or replace function public.category_group(p_name text)
returns text
language sql
immutable
as $$
  select btrim(
    regexp_replace(
      regexp_replace(
        lower(translate(coalesce(p_name, ''), 'àâäãáéèêëíìîïóòôöõúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn')),
        '\s*[-–(]?\s*(seul|seule|couple|duo)\s*\)?\s*$', ''),
      '\s+', ' ', 'g')
  )
$$;

create or replace function public.assign_table(p_people bigint, p_event bigint, p_category bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capacity bigint;
  v_max_tables bigint;
  v_people bigint := greatest(coalesce(p_people, 1), 1);
  v_group text;
  v_next bigint;
  t_id bigint;
begin
  if p_event is null then
    raise exception 'Événement manquant';
  end if;

  -- sérialise les attributions concurrentes du même événement
  perform pg_advisory_xact_lock(hashtext('assign_table:' || p_event::text));

  select coalesce(seats_per_table, 10), coalesce(tables_count, 100)
    into v_capacity, v_max_tables
  from public.events where id = p_event;

  if v_capacity is null then
    raise exception 'Événement % introuvable', p_event;
  end if;

  select public.category_group(name) into v_group from public.categories where id = p_category;

  -- 1. Première table de la MÊME FAMILLE (Premium Seul + Premium Couple...) avec assez de places
  select tp.id into t_id
  from public.tables_placement tp
  join public.categories c on c.id = tp.category_id
  where tp.event_id = p_event
    and (tp.category_id = p_category or public.category_group(c.name) = v_group)
    and coalesce((
          select sum(g.people_count) from public.guests g
          where g.table_number = tp.id and g.status <> 'cancelled'
        ), 0) + v_people <= tp.capacity
  order by tp.number, tp.id
  limit 1;

  if t_id is not null then
    return jsonb_build_object('id', t_id, 'number', (select number from public.tables_placement where id = t_id));
  end if;

  -- 2. Sinon, nouvelle table pour cette catégorie (numérotation globale)
  if (select count(*) from public.tables_placement
      where event_id = p_event and category_id = p_category) >= v_max_tables then
    return null;
  end if;

  select coalesce(max(number), 0) + 1 into v_next
  from public.tables_placement where event_id = p_event;

  insert into public.tables_placement (code, name, capacity, event_id, category_id, number, status)
  values ('T' || p_event || '-' || v_next, 'Table ' || v_next, v_capacity, p_event, p_category, v_next, 'available')
  returning id into t_id;

  return jsonb_build_object('id', t_id, 'number', v_next);
end $$;

-- Compactage : réaffecte les participants pour combler les places libres d'une famille
create or replace function public.repack_tables(p_event bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text := coalesce(public.app_role(), '');
  g record;
  v_table jsonb;
  v_moved int := 0;
begin
  if not (coalesce(public.is_admin(), false) or v_role in ('Administrateur', 'Gestionnaire')) then
    return jsonb_build_object('ok', false, 'message', 'Réaffectation réservée à l''organisation.');
  end if;

  perform pg_advisory_xact_lock(hashtext('assign_table:' || p_event::text));

  -- Libère les tables puis réaffecte dans l'ordre d'inscription (familles respectées)
  update public.guests set table_number = null where event_id = p_event and status <> 'cancelled';

  for g in
    select id, category_id, people_count
    from public.guests
    where event_id = p_event and status <> 'cancelled'
    order by reg_no nulls last, created_at, id
  loop
    v_table := public.assign_table(coalesce(g.people_count, 1), p_event, g.category_id);
    if v_table is not null then
      perform set_config('app.force_table', 'on', true);
      update public.guests set table_number = (v_table->>'id')::bigint where id = g.id;
      perform set_config('app.force_table', 'off', true);
      v_moved := v_moved + 1;
    end if;
  end loop;

  -- Supprime les tables devenues vides
  delete from public.tables_placement tp
  where tp.event_id = p_event
    and not exists (
      select 1 from public.guests gg
      where gg.table_number = tp.id and gg.status <> 'cancelled'
    );

  -- Renumérote les tables restantes 1..N (sans collision d'index unique)
  update public.tables_placement set number = number + 1000000 where event_id = p_event;
  with ranked as (
    select id, row_number() over (order by number, id) as rn
    from public.tables_placement where event_id = p_event
  )
  update public.tables_placement t
     set number = r.rn,
         code = 'T' || p_event || '-' || r.rn,
         name = 'Table ' || r.rn
    from ranked r
   where t.id = r.id;

  return jsonb_build_object('ok', true, 'assigned', v_moved);
end $$;

revoke all on function public.repack_tables(bigint) from public, anon;
grant execute on function public.repack_tables(bigint) to authenticated;
