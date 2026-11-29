-- ============================================================================
-- EVEN MANAGER — Affectation forcée d'une table (import Excel)
-- p_force = true : le numéro de table est appliqué même si la table appartient
-- à une autre catégorie ou si sa capacité est dépassée.
-- Idempotente.
-- ============================================================================

-- Le trigger de capacité doit pouvoir être neutralisé par une affectation forcée
create or replace function public.guests_before_write()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capacity bigint;
  v_seats bigint;
  v_used bigint;
begin
  if tg_op = 'INSERT' or new.category_id is distinct from old.category_id then
    select seats into v_seats from public.categories where id = new.category_id;
    if v_seats is not null then
      new.people_count := greatest(v_seats, 1);
    end if;
  end if;

  new.people_count := greatest(coalesce(new.people_count, 1), 1);

  if new.table_number is not null then
    select capacity into v_capacity from public.tables_placement where id = new.table_number;
    if v_capacity is null then
      raise exception 'Table % inexistante', new.table_number;
    end if;

    select coalesce(sum(people_count), 0) into v_used
    from public.guests
    where table_number = new.table_number
      and status <> 'cancelled'
      and id is distinct from new.id;

    if v_used + new.people_count > v_capacity
       and coalesce(current_setting('app.force_table', true), 'off') <> 'on' then
      raise exception 'Table complète : % places demandées, % déjà occupées sur %',
        new.people_count, v_used, v_capacity
        using hint = 'Choisissez une autre table ou augmentez la capacité.';
    end if;
  end if;

  return new;
end $$;

drop function if exists public.assign_guest_table(bigint, bigint);

create or replace function public.assign_guest_table(
  p_guest bigint,
  p_number bigint,
  p_force boolean default false
)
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
  v_over boolean := false;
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

  v_over := (v_used + coalesce(g.people_count, 1)) > t.capacity;

  if v_over and not p_force then
    return jsonb_build_object('ok', false,
      'message', 'Table n°' || p_number || ' complète (' || v_used || '/' || t.capacity || ' places).');
  end if;

  perform set_config('app.force_table', case when p_force then 'on' else 'off' end, true);
  update public.guests set table_number = t.id where id = g.id;
  perform set_config('app.force_table', 'off', true);

  return jsonb_build_object(
    'ok', true,
    'table_id', t.id,
    'table_number', p_number,
    'created', v_created,
    'over_capacity', v_over,
    'used', v_used + coalesce(g.people_count, 1),
    'capacity', t.capacity
  );
end $$;

revoke all on function public.assign_guest_table(bigint, bigint, boolean) from public, anon;
grant execute on function public.assign_guest_table(bigint, bigint, boolean) to authenticated;
