-- ============================================================================
-- EVEN MANAGER — Actualisation des informations des QR (image inchangée)
-- Recalcule qrcodes.data depuis les tables réelles (participant, catégorie,
-- table, événement) sans toucher à l'image du QR.
-- Idempotente.
-- ============================================================================

create or replace function public.refresh_qr_event(p_event bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text := coalesce(public.app_role(), '');
  v_count int := 0;
begin
  if not (coalesce(public.is_admin(), false) or v_role in ('Administrateur', 'Gestionnaire')) then
    return jsonb_build_object('ok', false, 'message', 'Actualisation réservée à l''organisation.');
  end if;

  update public.qrcodes q
     set data = coalesce(q.data, '{}'::jsonb) || jsonb_build_object(
       'code', q.code,
       'ticket_code', q.code,
       'reg_no', g.reg_no,
       'first_name', g.first_name,
       'last_name', g.last_name,
       'email', g.email,
       'phone', g.phone,
       'tribu', g.company,
       'category', c.name,
       'category_id', g.category_id,
       'people_count', g.people_count,
       'table_number', tbl.number,
       'event_name', e.name,
       'event_date', e.date,
       'event_venue', e.venue,
       'event_id', e.id,
       'status', q.status
     )
    from public.tickets t
    left join public.guests g on g.id = t.buyer_id
    left join public.categories c on c.id = g.category_id
    left join public.tables_placement tbl on tbl.id = g.table_number
    left join public.events e on e.id = t.event_id
   where q.event_id = p_event
     and q.ticket_id = t.id;

  get diagnostics v_count = row_count;

  return jsonb_build_object('ok', true, 'updated', v_count);
end $$;

revoke all on function public.refresh_qr_event(bigint) from public, anon;
grant execute on function public.refresh_qr_event(bigint) to authenticated;
