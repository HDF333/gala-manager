-- ============================================================================
-- EVEN MANAGER — Table prioritaire
-- Une table marquée « prioritaire » reçoit les prochaines inscriptions
-- (toutes catégories confondues) tant qu'elle a de la place.
-- Idempotente.
-- ============================================================================

alter table public.tables_placement add column if not exists priority boolean not null default false;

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

  perform pg_advisory_xact_lock(hashtext('assign_table:' || p_event::text));

  select coalesce(seats_per_table, 10), coalesce(tables_count, 100)
    into v_capacity, v_max_tables
  from public.events where id = p_event;

  if v_capacity is null then
    raise exception 'Événement % introuvable', p_event;
  end if;

  -- 0. Table(s) prioritaire(s) : reçoivent les prochaines inscriptions en premier
  select tp.id into t_id
  from public.tables_placement tp
  where tp.event_id = p_event
    and tp.priority
    and coalesce((
          select sum(g.people_count) from public.guests g
          where g.table_number = tp.id and g.status <> 'cancelled'
        ), 0) + v_people <= tp.capacity
  order by tp.number, tp.id
  limit 1;

  if t_id is not null then
    return jsonb_build_object('id', t_id, 'number', (select number from public.tables_placement where id = t_id));
  end if;

  select public.category_group(name) into v_group from public.categories where id = p_category;

  -- 1. Première table de la MÊME FAMILLE avec assez de places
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
