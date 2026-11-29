-- ============================================================================
-- EVEN MANAGER — Tables : remise à niveau après reset + affectation manuelle
-- Idempotente.
-- ============================================================================

-- 1. reset_event accepte la suppression des tables vides (numérotation repart à 001)
create or replace function public.reset_event(
  p_event bigint,
  p_participants boolean default true,
  p_scans boolean default true,
  p_finances boolean default true,
  p_expenses boolean default false,
  p_animations boolean default false,
  p_sms boolean default false,
  p_tables boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_counts jsonb;
begin
  if not coalesce(public.is_admin(), false) then
    return jsonb_build_object('ok', false, 'message', 'Réinitialisation réservée à l''administrateur.');
  end if;

  if p_event is null or not exists (select 1 from public.events where id = p_event) then
    return jsonb_build_object('ok', false, 'message', 'Événement introuvable.');
  end if;

  select jsonb_build_object(
    'guests', (select count(*) from public.guests where event_id = p_event),
    'tickets', (select count(*) from public.tickets where event_id = p_event),
    'qrcodes', (select count(*) from public.qrcodes where event_id = p_event),
    'finances', (select count(*) from public.finances where event_id = p_event),
    'expenses', (select count(*) from public.expenses where event_id = p_event),
    'access_logs', (select count(*) from public.access_logs where event_id = p_event),
    'animations', (select count(*) from public.animations where event_id = p_event),
    'tables', (select count(*) from public.tables_placement where event_id = p_event)
  ) into v_counts;

  if p_scans then
    delete from public.access_logs where event_id = p_event;
  end if;

  if p_sms then
    delete from public.sms_log where event_id = p_event;
  end if;

  if p_animations then
    delete from public.animations where event_id = p_event;
    delete from public.animation_players where event_id = p_event;
  end if;

  if p_participants then
    delete from public.qrcodes where event_id = p_event;
    delete from public.tickets where event_id = p_event;
    delete from public.guests where event_id = p_event;
  end if;

  if p_finances then
    delete from public.finances where event_id = p_event;
  end if;

  if p_expenses then
    delete from public.expenses where event_id = p_event;
  end if;

  -- Tables libres : suppression optionnelle pour repartir de la table n°001
  if p_tables then
    delete from public.tables_placement tp
    where tp.event_id = p_event
      and not exists (
        select 1 from public.guests g
        where g.table_number = tp.id and g.status <> 'cancelled'
      );
  end if;

  return jsonb_build_object('ok', true, 'deleted', v_counts);
end $$;

revoke all on function public.reset_event(bigint, boolean, boolean, boolean, boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.reset_event(bigint, boolean, boolean, boolean, boolean, boolean, boolean, boolean) to authenticated;

drop function if exists public.reset_event(bigint, boolean, boolean, boolean, boolean, boolean, boolean);

-- 2. Affectation manuelle d'un participant à un numéro de table
create or replace function public.assign_guest_table(p_guest bigint, p_number bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  g record;
  t record;
  v_cap bigint;
  v_used bigint;
  v_created boolean := false;
  v_role text := coalesce(public.app_role(), '');
begin
  if not (coalesce(public.is_admin(), false) or v_role in ('Administrateur', 'Gestionnaire')) then
    return jsonb_build_object('ok', false, 'message', 'Modification réservée à l''organisation.');
  end if;

  if p_number is null or p_number < 1 then
    return jsonb_build_object('ok', false, 'message', 'Numéro de table invalide.');
  end if;

  select * into g from public.guests where id = p_guest;
  if not found then
    return jsonb_build_object('ok', false, 'message', 'Participant introuvable.');
  end if;

  select * into t from public.tables_placement
  where event_id = g.event_id and number = p_number
  limit 1;

  if not found then
    select coalesce(seats_per_table, 10) into v_cap from public.events where id = g.event_id;
    insert into public.tables_placement (code, name, capacity, event_id, category_id, number, status)
    values ('T' || g.event_id || '-' || p_number, 'Table ' || p_number, coalesce(v_cap, 10), g.event_id, g.category_id, p_number, 'available')
    returning * into t;
    v_created := true;
  end if;

  select coalesce(sum(people_count), 0) into v_used
  from public.guests
  where table_number = t.id
    and status <> 'cancelled'
    and id <> g.id;

  if v_used + coalesce(g.people_count, 1) > t.capacity then
    return jsonb_build_object('ok', false,
      'message', 'Table n°' || p_number || ' complète (' || v_used || '/' || t.capacity || ' places).');
  end if;

  update public.guests set table_number = t.id where id = g.id;

  return jsonb_build_object('ok', true, 'table_id', t.id, 'table_number', p_number, 'created', v_created);
end $$;

revoke all on function public.assign_guest_table(bigint, bigint) from public, anon;
grant execute on function public.assign_guest_table(bigint, bigint) to authenticated;
