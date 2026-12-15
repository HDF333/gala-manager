import QRCode from 'qrcode'
import { buildQRCard } from './qrcard'

/**
 * Construit le contenu d'un QR (payload) + l'image du QR + la carte personnalisée.
 * Utilisé à l'inscription, à l'import Excel et pour l'actualisation depuis le menu QR Codes.
 */
export async function buildQrAssets({ code, guest = {}, event = {}, categoryName = '', tableNumber = null }) {
  const payload = {
    code,
    ticket_code: code,
    reg_no: guest.reg_no ?? null,
    first_name: guest.first_name || '',
    last_name: guest.last_name || '',
    email: guest.email || '',
    phone: guest.phone || '',
    tribu: guest.company || '',
    category: categoryName || guest.category || '',
    category_id: guest.category_id ?? null,
    people_count: guest.people_count || 1,
    table_number: tableNumber ?? guest.table_number ?? null,
    event_name: event.name || '',
    event_date: event.date || null,
    event_venue: event.venue || '',
    event_id: event.id ?? null
  }

  // Le QR encode UNIQUEMENT le code billet : l'image ne change plus quand les
  // informations du participant évoluent (nom, table, catégorie...).
  const qrDataUrl = await QRCode.toDataURL(code, {
    width: 480,
    margin: 1,
    errorCorrectionLevel: 'M'
  })

  const card = await buildQRCard({
    eventName: payload.event_name,
    eventDate: payload.event_date,
    eventVenue: payload.event_venue,
    guestName: `${String(payload.last_name || '').toUpperCase()} ${payload.first_name || ''}`.trim(),
    category: payload.category,
    tableNumber: payload.table_number,
    qrDataUrl
  }).catch(() => qrDataUrl)

  return { payload, qrDataUrl, card }
}
