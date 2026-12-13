-- ============================================================================
-- EVEN MANAGER — Correction de la catégorie d'un participant
-- Met à jour la catégorie, le nombre de places, la table si nécessaire,
-- le billet et la ligne de recette correspondante.
-- Idempotente.
-- ============================================================================

create or replace function public.change_guest_category(p_guest bigint, p_category bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  g record;
  c record;
  t record;
  v_table jsonb;
  v_keep boolean := false;
  v_seats bigint;
  v_used bigint;
  v_role text := coalesce(public.app_role(), '');
begin
  if not (coalesce(public.is_admin(), false) or v_role in ('Administrateur', 'Gestionnaire')) then
    return jsonb_build_object('ok', false, 'message', 'Modification réservée à l''organisation.');
  end if;

  select * into g from public.guests where id = p_guest;
  if not found then
    return jsonb_build_object('ok', false, 'message', 'Participant introuvable.');
  end if;

  select * into c from public.categories where id = p_category and event_id = g.event_id;
  if not found then
    return jsonb_build_object('ok', false, 'message', 'Catégorie invalide pour cet événement.');
  end if;

  v_seats := greatest(coalesce(c.seats, 1), 1);

  -- Peut-on garder la table actuelle ? (même famille + capacité suffisante)
  if g.table_number is not null then
    select tp.*, cat.name as cat_name into t
    from public.tables_placement tp
    left join public.categories cat on cat.id = tp.category_id
    where tp.id = g.table_number;

    if found and public.category_group(t.cat_name) = public.category_group(c.name) then
      select coalesce(sum(people_count), 0) into v_used
      from public.guests
      where table_number = t.id and status <> 'cancelled' and id <> g.id;

      if v_used + v_seats <= t.capacity then
        v_keep := true;
      end if;
    end if;
  end if;

  if not v_keep then
    v_table := public.assign_table(v_seats, g.event_id, p_category);
    if v_table is null then
      return jsonb_build_object('ok', false, 'message', 'Aucune table disponible pour cette catégorie.');
    end if;
  end if;

  update public.guests
     set category_id = p_category,
         table_number = case when v_keep then table_number else (v_table->>'id')::bigint end
   where id = g.id;

  update public.tickets
     set category_id = p_category,
         total = coalesce(c.price, 0),
         updated_at = now()
   where buyer_id = g.id;

  update public.finances
     set amount = coalesce(c.price, 0),
         reference = 'Inscription ' || coalesce(g.reg_no::text, g.id::text) || ' — ' || c.name
   where guest_id = g.id and type = 'Vente';

  return jsonb_build_object(
    'ok', true,
    'category', c.name,
    'people_count', v_seats,
    'kept_table', v_keep,
    'table_number', case when v_keep
      then (select number from public.tables_placement where id = g.table_number)
      else (v_table->>'number')::bigint end
  );
end $$;

revoke all on function public.change_guest_category(bigint, bigint) from public, anon;
grant execute on function public.change_guest_category(bigint, bigint) to authenticated;
