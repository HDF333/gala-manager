-- ============================================================================
-- EVEN MANAGER — Renumérotation des participants d'un événement
-- Compacte les numéros d'inscription (1..N) après des suppressions.
-- Idempotente.
-- ============================================================================

create or replace function public.renumber_event(p_event bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text := coalesce(public.app_role(), '');
  v_count bigint;
begin
  if not (coalesce(public.is_admin(), false) or v_role in ('Administrateur', 'Gestionnaire')) then
    return jsonb_build_object('ok', false, 'message', 'Renumérotation réservée à l''organisation.');
  end if;

  if p_event is null then
    return jsonb_build_object('ok', false, 'message', 'Événement manquant.');
  end if;

  -- Décale pour éviter toute collision avec l'index unique (event_id, reg_no)
  update public.guests set reg_no = reg_no + 1000000 where event_id = p_event and reg_no is not null;

  with ranked as (
    select id, row_number() over (order by created_at, id) as rn
    from public.guests
    where event_id = p_event
  )
  update public.guests g
     set reg_no = r.rn
    from ranked r
   where g.id = r.id;

  select count(*) into v_count from public.guests where event_id = p_event;

  return jsonb_build_object('ok', true, 'count', v_count);
end $$;

revoke all on function public.renumber_event(bigint) from public, anon;
grant execute on function public.renumber_event(bigint) to authenticated;
