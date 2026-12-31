-- ============================================================================
-- EVEN MANAGER — Lien court du billet (/t/<code>) pour les SMS
-- Idempotente.
-- ============================================================================

alter table public.qrcodes add column if not exists short_code text;

update public.qrcodes
   set short_code = substr(md5(id::text || '-even'), 1, 6)
 where short_code is null;

create unique index if not exists qrcodes_short_code_uidx
  on public.qrcodes (short_code)
  where short_code is not null;

-- Résolution du billet par code court (en plus du code billet)
create or replace function public.public_ticket(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  q record;
  t record;
  g record;
  e record;
  c record;
  tbl record;
  v_code text := btrim(coalesce(p_code, ''));
begin
  if v_code = '' then
    return jsonb_build_object('ok', false, 'message', 'Code billet manquant.');
  end if;

  select * into q from public.qrcodes where code = v_code limit 1;
  if not found then
    select * into q from public.qrcodes where data->>'ticket_code' = v_code limit 1;
  end if;
  if not found then
    select * into q from public.qrcodes where short_code = v_code limit 1;
  end if;
  if not found then
    return jsonb_build_object('ok', false, 'message', 'Billet introuvable pour ce code.');
  end if;

  select * into t from public.tickets where id = q.ticket_id;
  select * into g from public.guests where id = t.buyer_id;
  select * into e from public.events where id = q.event_id;
  select * into c from public.categories where id = t.category_id;
  select * into tbl from public.tables_placement where id = g.table_number;

  return jsonb_build_object(
    'ok', true,
    'code', q.code,
    'short_code', q.short_code,
    'status', q.status,
    'first_name', g.first_name,
    'last_name', g.last_name,
    'reg_no', g.reg_no,
    'category', c.name,
    'category_price', t.total,
    'people_count', g.people_count,
    'table_number', tbl.number,
    'event_name', e.name,
    'event_date', e.date,
    'event_venue', e.venue,
    'image', q.data->>'imageUrl'
  );
end $$;

revoke all on function public.public_ticket(text) from public;
grant execute on function public.public_ticket(text) to anon, authenticated;
