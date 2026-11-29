-- ============================================================================
-- EVEN MANAGER — Mise à jour du contenu d'un QR code (actualisation)
-- Idempotente.
-- ============================================================================

create or replace function public.update_qr_data(p_qr bigint, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  q record;
begin
  if not (coalesce(public.is_admin(), false) or coalesce(public.app_role(), '') in ('Administrateur', 'Gestionnaire')) then
    return jsonb_build_object('ok', false, 'message', 'Mise à jour réservée à l''organisation.');
  end if;

  update public.qrcodes
     set data = p_data
   where id = p_qr
   returning id, ticket_id into q;

  if q.id is null then
    return jsonb_build_object('ok', false, 'message', 'QR code introuvable.');
  end if;

  return jsonb_build_object('ok', true, 'id', q.id, 'ticket_id', q.ticket_id);
end $$;

revoke all on function public.update_qr_data(bigint, jsonb) from public, anon;
grant execute on function public.update_qr_data(bigint, jsonb) to authenticated;
