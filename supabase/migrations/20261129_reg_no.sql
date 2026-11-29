-- ============================================================================
-- EVEN MANAGER — Numéro d'inscription persistant par événement
-- (affiché dans tous les menus, repart à 1 après une réinitialisation)
-- Idempotente.
-- ============================================================================

alter table public.guests add column if not exists reg_no bigint;

-- Rattrapage : numérotation chronologique par événement
with ranked as (
  select id, row_number() over (partition by event_id order by created_at, id) as rn
  from public.guests
  where reg_no is null
)
update public.guests g
set reg_no = r.rn
from ranked r
where g.id = r.id;

create unique index if not exists guests_event_regno_uidx
  on public.guests (event_id, reg_no)
  where reg_no is not null;

-- Attribution automatique si un insert ne fournit pas le numéro
create or replace function public.guests_assign_reg_no()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.reg_no is null then
    select coalesce(max(g.reg_no), 0) + 1 into new.reg_no
    from public.guests g
    where g.event_id = new.event_id;
  end if;
  return new;
end $$;

drop trigger if exists guests_assign_reg_no on public.guests;
create trigger guests_assign_reg_no
  before insert on public.guests
  for each row execute function public.guests_assign_reg_no();

-- Inscription : numéro persistant + référence de recette basée dessus
create or replace function public.register_guest(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event bigint := (p_payload->>'event_id')::bigint;
  v_cat bigint := (p_payload->>'category_id')::bigint;
  v_people bigint;
  v_ptype text := coalesce(nullif(p_payload->>'person_type', ''), 'participant');
  v_cat_name text;
  v_cat_price bigint;
  v_seats bigint;
  v_ev_name text;
  v_first text := btrim(coalesce(p_payload->>'first_name', ''));
  v_last text := btrim(coalesce(p_payload->>'last_name', ''));
  v_email text := nullif(btrim(coalesce(p_payload->>'email', '')), '');
  v_phone text := nullif(btrim(coalesce(p_payload->>'phone', '')), '');
  v_key text;
  v_dup record;
  v_assigned jsonb;
  v_table_id bigint;
  v_table_num bigint;
  v_guest bigint;
  v_ticket bigint;
  v_code text;
  v_reg bigint;
begin
  if v_event is null or v_cat is null then
    return jsonb_build_object('ok', false, 'message', 'Événement ou catégorie manquant');
  end if;

  if v_first = '' or v_last = '' then
    return jsonb_build_object('ok', false, 'message', 'Le prénom et le nom sont obligatoires');
  end if;

  select name, price, seats into v_cat_name, v_cat_price, v_seats
  from public.categories where id = v_cat and event_id = v_event;

  if v_cat_name is null then
    return jsonb_build_object('ok', false, 'message', 'Catégorie introuvable pour cet événement');
  end if;

  v_people := greatest(coalesce(v_seats, 1), 1);
  v_key := public.guest_dedupe_key(v_first, v_last, v_email, v_phone);

  select id, first_name, last_name, reg_no into v_dup
  from public.guests
  where event_id = v_event
    and status <> 'cancelled'
    and public.guest_dedupe_key(first_name, last_name, email, phone) = v_key
  limit 1;

  if found then
    return jsonb_build_object(
      'ok', false,
      'duplicate', true,
      'message', 'Doublon : ' || v_dup.first_name || ' ' || v_dup.last_name
                 || ' est déjà inscrit(e) pour cet événement (inscription n°' || coalesce(v_dup.reg_no::text, '?') || ').'
    );
  end if;

  select name into v_ev_name from public.events where id = v_event;

  v_assigned := public.assign_table(v_people, v_event, v_cat);
  if v_assigned is null then
    return jsonb_build_object('ok', false, 'message', 'Toutes les tables de cette catégorie sont complètes');
  end if;

  v_table_id := (v_assigned->>'id')::bigint;
  v_table_num := (v_assigned->>'number')::bigint;

  -- Le verrou d'attribution (advisory lock par événement) est déjà tenu : numéro stable
  select coalesce(max(reg_no), 0) + 1 into v_reg from public.guests where event_id = v_event;

  insert into public.guests (first_name, last_name, email, phone, company, category_id, status, notes,
                             people_count, table_number, event_id, person_type, reg_no)
  values (v_first, v_last, v_email, v_phone, p_payload->>'company', v_cat, 'pending', p_payload->>'notes',
          v_people, v_table_id, v_event, v_ptype, v_reg)
  returning id into v_guest;

  v_code := 'EVEN-' || v_event || '-' || to_char(now(), 'YYYYMMDDHH24MISS') || '-' || v_reg;

  insert into public.tickets (ticket_code, category_id, quantity, total, status, buyer_id, event_id)
  values (v_code, v_cat, 1, v_cat_price, 'pending', v_guest, v_event)
  returning id into v_ticket;

  insert into public.qrcodes (ticket_id, code, data, status, event_id)
  values (v_ticket, v_code, jsonb_build_object(
    'code', v_code, 'ticket_code', v_code, 'reg_no', v_reg,
    'first_name', v_first, 'last_name', v_last,
    'email', v_email, 'phone', v_phone, 'tribu', p_payload->>'company',
    'category', v_cat_name, 'category_id', v_cat, 'people_count', v_people,
    'person_type', v_ptype,
    'table_number', v_table_num,
    'table_code', (select code from public.tables_placement where id = v_table_id),
    'event_name', v_ev_name, 'event_id', v_event,
    'status', 'pending', 'imageUrl', p_payload->>'image_url'
  ), 'pending', v_event);

  insert into public.finances (event_id, type, amount, status, payment_date, reference, qr_code, ticket_code, guest_id)
  values (v_event, 'Vente', v_cat_price, 'pending', now(),
          'Inscription ' || v_reg || ' — ' || v_cat_name, v_code, v_code, v_guest);

  return jsonb_build_object('ok', true, 'guest_id', v_guest, 'reg_no', v_reg, 'ticket_code', v_code,
                            'table_number', v_table_num, 'table_id', v_table_id,
                            'category', v_cat_name, 'people_count', v_people,
                            'person_type', v_ptype, 'imageUrl', p_payload->>'image_url');
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'duplicate', true,
      'message', 'Ce participant est déjà inscrit pour cet événement.');
end $$;
