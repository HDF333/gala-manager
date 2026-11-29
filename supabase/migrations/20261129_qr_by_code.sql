-- ============================================================================
-- EVEN MANAGER — Mise à jour du QR par code billet (import Excel)
-- Idempotente.
-- ============================================================================

create or replace function public.update_qr_by_code(p_code text, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id bigint;
begin
  if not (coalesce(public.is_admin(), false) or coalesce(public.app_role(), '') in ('Administrateur', 'Gestionnaire')) then
    return jsonb_build_object('ok', false, 'message', 'Mise à jour réservée à l''organisation.');
  end if;

  update public.qrcodes
     set data = p_data
   where code = p_code
   returning id into v_id;

  if v_id is null then
    return jsonb_build_object('ok', false, 'message', 'QR code introuvable pour ce billet.');
  end if;

  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

revoke all on function public.update_qr_by_code(text, jsonb) from public, anon;
grant execute on function public.update_qr_by_code(text, jsonb) to authenticated;
