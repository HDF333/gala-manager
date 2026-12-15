import { supabase } from './supabase'
import { buildQrAssets } from '../utils/qrPayload'

async function refreshOne(guest, ticket, categoryName, tableNumber, event, status) {
  const { payload, card } = await buildQrAssets({
    code: ticket.ticket_code,
    guest,
    event: event || {},
    categoryName: categoryName || '',
    tableNumber: tableNumber ?? null
  })
  if (!card) return false
  const { data, error } = await supabase.rpc('update_qr_by_code', {
    p_code: ticket.ticket_code,
    p_data: { ...payload, imageUrl: card, status: status || 'pending' }
  })
  return !error && !!data?.ok
}

/** Régénère la carte QR (nom, table, catégorie…) d'un participant — le QR encodé reste identique. */
export async function refreshGuestQrCard(guestId) {
  const { data: guest } = await supabase.from('guests').select('*').eq('id', guestId).maybeSingle()
  if (!guest) return false

  const { data: ticket } = await supabase.from('tickets').select('*').eq('buyer_id', guestId).maybeSingle()
  if (!ticket) return false

  const { data: cat } = await supabase.from('categories').select('name').eq('id', guest.category_id).maybeSingle()
  const { data: tbl } = guest.table_number
    ? await supabase.from('tables_placement').select('number').eq('id', guest.table_number).maybeSingle()
    : { data: null }
  const { data: ev } = await supabase.from('events').select('*').eq('id', guest.event_id).maybeSingle()
  const { data: qr } = await supabase.from('qrcodes').select('status').eq('code', ticket.ticket_code).maybeSingle()

  return refreshOne(guest, ticket, cat?.name || '', tbl?.number ?? null, ev, qr?.status)
}

/** Régénère les cartes QR de tout l'événement (après un déplacement de tables, un renommage…). */
export async function refreshEventQrCards(eventId) {
  const [{ data: guests }, { data: tickets }, { data: cats }, { data: tables }, { data: ev }, { data: qrs }] = await Promise.all([
    supabase.from('guests').select('*').eq('event_id', eventId),
    supabase.from('tickets').select('*').eq('event_id', eventId),
    supabase.from('categories').select('*').eq('event_id', eventId),
    supabase.from('tables_placement').select('*').eq('event_id', eventId),
    supabase.from('events').select('*').eq('id', eventId).maybeSingle(),
    supabase.from('qrcodes').select('code,status').eq('event_id', eventId)
  ])

  let ok = 0
  let total = 0
  for (const g of guests || []) {
    const t = (tickets || []).find(x => x.buyer_id === g.id)
    if (!t) continue
    total++
    const cat = (cats || []).find(c => c.id === g.category_id)
    const tbl = (tables || []).find(x => x.id === g.table_number)
    const q = (qrs || []).find(x => x.code === t.ticket_code)
    try {
      if (await refreshOne(g, t, cat?.name || '', tbl?.number ?? null, ev, q?.status)) ok++
    } catch { /* on continue */ }
  }

  return { ok, total }
}
