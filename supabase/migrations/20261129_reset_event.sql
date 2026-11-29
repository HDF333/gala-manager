-- ============================================================================
-- EVEN MANAGER — Réinitialisation d'un événement (l'événement et son lien public
-- restent identiques : mêmes id, catégories et tables conservées).
-- Idempotente.
-- ============================================================================

create or replace function public.reset_event(
  p_event bigint,
  p_participants boolean default true,
  p_scans boolean default true,
  p_finances boolean default true,
  p_expenses boolean default false,
  p_animations boolean default false,
  p_sms boolean default false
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
    'animations', (select count(*) from public.animations where event_id = p_event)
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
    -- QR -> billets -> participants (les recettes liées suivent en cascade)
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

  return jsonb_build_object('ok', true, 'deleted', v_counts);
end $$;

revoke all on function public.reset_event(bigint, boolean, boolean, boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.reset_event(bigint, boolean, boolean, boolean, boolean, boolean, boolean) to authenticated;
