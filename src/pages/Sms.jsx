import React, { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { useSupabase } from '../hooks/useSupabase'
import { getCurrentEvent } from '../lib/currentEvent'
import { hasPerm } from '../lib/permissions'
import {
  SMS_TYPES, SMS_AUDIENCES, normalizePhone, splitSms,
  loadSmsSettings, saveSmsSettings, sendSms, logSms, renderSms, smsContext
} from '../lib/sms'

const STATUS_LABEL = {
  queued: { label: 'En file', className: 'badge-warning' },
  sent: { label: 'Envoyé', className: 'badge-success' },
  duplicate: { label: 'Déjà envoyé', className: 'badge-info' },
  failed: { label: 'Échec', className: 'badge-danger' },
  skipped: { label: 'Ignoré', className: 'badge-muted' }
}

// Clé réservée dans le jsonb `templates` pour mémoriser les types personnalisés.
const CUSTOM_TYPES_KEY = '__custom__'

function loadCustomTypes(settings) {
  const arr = settings?.templates?.[CUSTOM_TYPES_KEY]
  return Array.isArray(arr) ? arr : []
}

export default function Sms() {
  const { profile } = useAuth()
  const eventId = getCurrentEvent()
  const { data: events = [] } = useSupabase('events')
  const { data: guests = [] } = useSupabase('guests')
  const { data: categories = [] } = useSupabase('categories')
  const { data: finances = [] } = useSupabase('finances')
  const { data: accessLogs = [] } = useSupabase('access_logs')
  const { data: tickets = [] } = useSupabase('tickets')
  const { data: tables = [] } = useSupabase('tables_placement')
  const { data: qrcodes = [] } = useSupabase('qrcodes')
  const { data: logs = [], refetch: refetchLogs } = useSupabase('sms_log')

  const event = events.find(e => e.id === eventId) || null
  const allowed = hasPerm(profile, 'gerer_sms')

  const [settings, setSettings] = useState(null)
  const [draft, setDraft] = useState({})
  const [audiences, setAudiences] = useState({})
  const [manual, setManual] = useState({})
  const [openType, setOpenType] = useState(null)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [run, setRun] = useState({ type: null, done: 0, total: 0, ok: 0, failed: 0, errors: [] })
  const [customTypes, setCustomTypes] = useState([])
  const [modes, setModes] = useState({})
  const [deleted, setDeleted] = useState([])
  const [picked, setPicked] = useState({})
  const [pickingKey, setPickingKey] = useState(null)

  useEffect(() => {
    let alive = true
    if (!eventId) return
    loadSmsSettings(eventId).then(s => { if (alive) { setSettings(s); setDraft(s.templates); setCustomTypes(loadCustomTypes(s)); setModes(s.modes || {}); setDeleted(s.deleted || []) } })
    return () => { alive = false }
  }, [eventId])

  const catName = (id) => categories.find(c => c.id === id)?.name || ''

  // Variables SMS exactes : n° de table (numéro affiché), code billet et lien de téléchargement
  const smsVarsFor = (guest) => {
    if (!guest || guest.manual) return { tableNumber: null, ticketCode: '', ticketLink: '' }
    const ticket = tickets.find(t => t.buyer_id === guest.id)
    const tableNo = tables.find(t => t.id === guest.table_number)?.number ?? null
    const qr = ticket ? qrcodes.find(q => q.code === ticket.ticket_code) : null
    const ticketLink = ticket && typeof window !== 'undefined'
      ? window.location.origin + (qr?.short_code ? '/t/' + qr.short_code : '/ticket?code=' + encodeURIComponent(ticket.ticket_code))
      : ''
    return { tableNumber: tableNo, ticketCode: ticket?.ticket_code || '', ticketLink }
  }

  const allTypes = useMemo(
    () => [
      ...SMS_TYPES,
      ...customTypes.map(c => ({ ...c, template: settings?.templates?.[c.key] ?? '' }))
    ].filter(t => !deleted.includes(t.key)),
    [customTypes, settings, deleted]
  )
  const typeMap = useMemo(() => allTypes.reduce((acc, t) => ({ ...acc, [t.key]: t }), {}), [allTypes])

  // Journal des envois : le plus récent en haut + filtre de recherche.
  const [journalSearch, setJournalSearch] = useState('')
  const filteredLogs = useMemo(() => {
    const q = journalSearch.trim().toLowerCase()
    const sorted = [...logs].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    if (!q) return sorted
    return sorted.filter(l => {
      const label = typeMap[l.type]?.label || l.type || ''
      const st = (STATUS_LABEL[l.status] || STATUS_LABEL.queued).label
      return [label, l.phone, l.content, st, l.error].some(v => String(v || '').toLowerCase().includes(q))
    })
  }, [logs, journalSearch, typeMap])

  const publicLink = typeof window !== 'undefined' && eventId
    ? window.location.origin + '/inscription-publique?event=' + eventId
    : ''

  const paidGuestIds = useMemo(() => {
    const ids = new Set()
    for (const f of finances) {
      if (f.guest_id && f.status === 'paid') ids.add(f.guest_id)
    }
    return ids
  }, [finances])

  const unpaidGuestIds = useMemo(() => {
    const ids = new Set()
    for (const f of finances) {
      if (f.guest_id && f.status === 'pending') ids.add(f.guest_id)
    }
    return ids
  }, [finances])

  const attendedGuestIds = useMemo(() => {
    const names = new Set(
      accessLogs.filter(l => l.result === 'ok' && l.guest_name).map(l => l.guest_name.trim().toLowerCase())
    )
    const ids = new Set()
    for (const g of guests) {
      const full = `${g.first_name || ''} ${g.last_name || ''}`.trim().toLowerCase()
      if (names.has(full)) ids.add(g.id)
    }
    return ids
  }, [accessLogs, guests])

  const recipientsFor = (audience, typeKey) => {
    if (audience === 'manual') {
      return (manual[typeKey] || '')
        .split(/[\s,;]+/)
        .map(t => t.trim())
        .filter(Boolean)
        .map((phone, i) => ({ id: 'manual-' + i, first_name: 'Cher invité', last_name: '', phone, manual: true }))
    }
    const withPhone = guests.filter(g => g.phone && g.status !== 'rejected')
    switch (audience) {
      case 'confirmed': return withPhone.filter(g => g.status === 'confirmed')
      case 'pending': return withPhone.filter(g => g.status === 'pending')
      case 'paid': return withPhone.filter(g => paidGuestIds.has(g.id))
      case 'unpaid': return withPhone.filter(g => g.status === 'pending' || unpaidGuestIds.has(g.id))
      case 'attended': return withPhone.filter(g => attendedGuestIds.has(g.id))
      default: return withPhone
    }
  }

  const enabledFor = (key) => (settings?.enabled?.[key] !== false)

  // Mode d'envoi d'un type : 'auto' (envoyé par le système) ou 'manual' (admin).
  const modeFor = (key) => modes[key] || (typeMap[key]?.auto ? 'auto' : 'manual')

  const persist = async (patch = {}, msg = '') => {
    if (!settings || !eventId) return
    const enabled = patch.enabled ?? settings.enabled
    const nextModes = patch.modes ?? modes
    const nextDeleted = patch.deleted ?? deleted
    const nextCustom = patch.customTypes ?? customTypes
    const templates = { ...settings.templates, ...draft, [CUSTOM_TYPES_KEY]: nextCustom }
    setSaving(true)
    try {
      await saveSmsSettings(eventId, { enabled, templates, modes: nextModes, deleted: nextDeleted })
      setSettings({ ...settings, enabled, templates })
      if (msg) setMessage(msg)
    } catch (err) {
      setMessage('Erreur : ' + (err.message || 'Enregistrement impossible'))
    } finally {
      setSaving(false)
    }
  }

  const toggleType = async (key) => {
    if (!settings || !eventId) return
    const enabled = { ...settings.enabled, [key]: !enabledFor(key) }
    setSettings({ ...settings, enabled })
    persist({ enabled }, `« ${typeMap[key]?.label || key} » ${enabled[key] ? 'activé' : 'désactivé'} pour cet événement.`)
  }

  const changeMode = (key, value) => {
    const nextModes = { ...modes, [key]: value }
    setModes(nextModes)
    persist({ modes: nextModes }, `« ${typeMap[key]?.label || key} » : envoi ${value === 'auto' ? 'AUTOMATIQUE' : 'MANUEL'}.`)
  }

  const removeType = (key) => {
    if (!settings || !eventId) return
    const def = typeMap[key]
    if (!window.confirm(`Supprimer définitivement le modèle « ${def?.label || key} » ?`)) return
    const nextDeleted = [...new Set([...deleted, key])]
    const nextCustom = customTypes.filter(c => c.key !== key)
    const nextDraft = { ...draft }
    delete nextDraft[key]
    setDraft(nextDraft)
    setCustomTypes(nextCustom)
    setDeleted(nextDeleted)
    persist({ deleted: nextDeleted, customTypes: nextCustom }, `Modèle « ${def?.label || key} » supprimé.`)
  }

  const restoreDeleted = () => {
    if (!deleted.length) return
    setDeleted([])
    persist({ deleted: [] }, 'Types supprimés restaurés.')
  }

  const saveTemplates = async () => {
    if (!settings || !eventId) return
    setSaving(true)
    try {
      const templates = { ...settings.templates, ...draft, [CUSTOM_TYPES_KEY]: customTypes }
      await saveSmsSettings(eventId, { enabled: settings.enabled, templates, modes, deleted })
      setSettings({ ...settings, templates })
      setMessage('Modèles enregistrés pour cet événement.')
    } catch (err) {
      setMessage('Erreur : ' + (err.message || 'Enregistrement impossible'))
    } finally {
      setSaving(false)
    }
  }

  const addCustomType = async () => {
    if (!settings || !eventId) return
    const label = window.prompt('Nom du nouveau type de SMS :', 'Message libre')
    if (!label || !label.trim()) return
    const key = 'custom_' + Date.now().toString(36)
    const type = {
      key,
      label: label.trim(),
      icon: '✉️',
      audience: 'manual',
      hint: 'Type personnalisé — choisissez les numéros ou une audience.',
      custom: true
    }
    const template = 'Bonjour {{prenom}}, votre message ici. {{evenement}} — {{date}}.'
    setCustomTypes([...customTypes, type])
    setDraft({ ...draft, [key]: template })
    setSettings({ ...settings, enabled: { ...settings.enabled, [key]: true } })
    setOpenType(key)
    setMessage(`Type « ${type.label} » ajouté. Modifiez le modèle puis « Enregistrer les modèles ».`)
  }

  const removeCustomType = (key) => {
    if (!window.confirm('Supprimer ce type personnalisé ?')) return
    setCustomTypes(customTypes.filter(c => c.key !== key))
    const nextDraft = { ...draft }
    delete nextDraft[key]
    setDraft(nextDraft)
    setMessage('Type supprimé. Cliquez sur « Enregistrer les modèles » pour confirmer.')
  }

  const preview = (key) => {
    const sample = recipientsFor(audiences[key] || typeMap[key]?.audience, key)[0] ||
      guests.find(g => g.phone) || { first_name: 'Awa', last_name: 'Koné', table_number: 1, company: 'Tribu' }
    const cat = catName(sample.category_id)
    const finance = finances.find(f => f.guest_id === sample.id)
    return renderSms(draft[key] || typeMap[key]?.template || '', smsContext({
      guest: sample, event, categoryName: cat, amount: finance?.amount || 0, lien: publicLink,
      ...smsVarsFor(sample)
    }))
  }

  const selectedFor = (key, audience) => {
    const all = recipientsFor(audience, key)
    const sel = picked[key] || []
    return sel.length ? all.filter(g => sel.includes(g.id)) : all
  }

  const togglePick = (key, id) => {
    const current = picked[key] || []
    setPicked({ ...picked, [key]: current.includes(id) ? current.filter(x => x !== id) : [...current, id] })
  }

  const sendForType = async (key) => {
    const def = typeMap[key]
    if (!def) return
    const audience = audiences[key] || def.audience
    const targets = selectedFor(key, audience)
    if (targets.length === 0) {
      setMessage('Aucun destinataire pour ce message.')
      return
    }
    const template = draft[key] || def.template
    if (!window.confirm(`Envoyer « ${def.label} » à ${targets.length} destinataire(s) ?`)) return

    // runId unique par clic : chaque nouvel envoi n'est plus bloqué comme
    // « doublon » (l'idempotence protège seulement les reprises réseau).
    const runId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
    setRun({ type: key, done: 0, total: targets.length, ok: 0, failed: 0, errors: [] })
    let ok = 0
    let failed = 0
    const errors = []

    for (let i = 0; i < targets.length; i++) {
      const guest = targets[i]
      const finance = finances.find(f => f.guest_id === guest.id)
      const content = renderSms(template, smsContext({
        guest, event, categoryName: catName(guest.category_id),
        amount: finance?.amount || 0, lien: publicLink,
        ...smsVarsFor(guest)
      }))
      const baseRef = guest.manual
        ? `${key}-${eventId}-${normalizePhone(guest.phone)}-${runId}`
        : `${key}-${eventId}-${guest.id}-${runId}`
      // Fractionnement : la passerelle Android n'envoie qu'un seul segment.
      const parts = splitSms(content, 160)

      for (let p = 0; p < parts.length; p++) {
        const reference = parts.length > 1 ? `${baseRef}-p${p + 1}` : baseRef
        const result = await sendSms({ to: guest.phone, content: parts[p], reference })
        if (result.ok) {
          ok++
        } else {
          failed++
          errors.push(`${guest.first_name || ''} ${guest.phone} : ${result.message || result.error || 'échec'}`)
        }
        await logSms({
          eventId,
          type: key,
          guestId: guest.manual ? null : guest.id,
          phone: normalizePhone(guest.phone),
          content: parts[p],
          reference,
          status: result.ok ? (result.duplicate ? 'duplicate' : 'queued') : 'failed',
          error: result.ok ? null : (result.error || result.message || 'error')
        })
        await new Promise(r => setTimeout(r, 450))
      }
      setRun({ type: key, done: i + 1, total: targets.length, ok, failed, errors: [...errors] })
    }

    setRun({ type: null, done: targets.length, total: targets.length, ok, failed, errors })
    setMessage(`« ${def.label} » : ${ok} SMS envoyé(s), ${failed} échec(s).`)
    refetchLogs()
  }

  if (!eventId) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
        <div className="page-title">SMS</div>
        <div className="alert alert-danger">Choisissez d'abord un événement dans le menu Événements.</div>
      </div>
    )
  }

  if (!allowed) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
        <div className="page-title">SMS</div>
        <div className="alert alert-danger">
          L'envoi de SMS est réservé à l'administrateur et aux gestionnaires de l'événement.
        </div>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <div>
        <div className="page-title">Messages SMS</div>
        <div className="page-subtitle" style={{ marginBottom: 0 }}>
          Choisissez, événement par événement, les messages à envoyer via SMS MANAGER.
        </div>
      </div>

      {message && (
        <div className="card" style={{ padding: '0.75rem 1rem', marginBottom: 0, background: 'rgba(26,122,58,0.06)', borderColor: 'rgba(26,122,58,0.35)' }}>
          <strong style={{ color: 'var(--success)', fontWeight: 600 }}>{message}</strong>
        </div>
      )}

      <div className="card" style={{ marginBottom: 0 }}>
        <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div className="kpi-label">Événement actif</div>
            <div style={{ fontWeight: 700, color: 'var(--navy)', fontSize: '1rem' }}>{event?.name || '—'}</div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              {guests.filter(g => g.phone).length} participant(s) avec numéro · {logs.length} SMS journalisé(s)
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <a className="btn btn-secondary btn-sm" href="/events">⚙️ Événements</a>
            <button className="btn btn-secondary btn-sm" onClick={() => refetchLogs()}>↻ Rafraîchir le journal</button>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Types de message</h2>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="badge badge-gold">
              {allTypes.filter(t => enabledFor(t.key)).length} / {allTypes.length} actifs
            </span>
            {deleted.length > 0 && (
              <button className="btn btn-secondary btn-sm" onClick={restoreDeleted} title="Restaurer les types supprimés">
                ↺ Restaurer ({deleted.length})
              </button>
            )}
            <button className="btn btn-secondary btn-sm" onClick={addCustomType}>➕ Nouveau type</button>
          </div>
        </div>

        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.75rem' }}>
          <strong>Auto</strong> = envoyé automatiquement par l'application (inscription, validation) · <strong>Manuel</strong> = envoyé uniquement quand vous cliquez sur « Envoyer ». Le bouton ✕ supprime le modèle pour cet événement (restaurable via « ↺ Restaurer »).
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
          {allTypes.map(t => {
            const audience = audiences[t.key] || t.audience
            const allRecipients = recipientsFor(audience, t.key)
            const chosenList = selectedFor(t.key, audience)
            const count = chosenList.length
            const pickedCount = (picked[t.key] || []).length
            const picking = pickingKey === t.key
            const running = run.type === t.key
            const open = openType === t.key
            return (
              <div key={t.key} style={{ border: '1px solid var(--border)', borderRadius: 12, padding: '0.75rem 0.9rem', background: enabledFor(t.key) ? '#fff' : '#FAFBFE' }}>
                <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', minWidth: 250, flex: 1 }}>
                    <input
                      type="checkbox"
                      checked={enabledFor(t.key)}
                      onChange={() => toggleType(t.key)}
                      disabled={saving || !settings}
                      style={{ width: 18, height: 18, accentColor: '#d4af37' }}
                    />
                    <span style={{ fontWeight: 600, color: 'var(--navy)' }}>{t.icon} {t.label}</span>
                  </label>

                  <select
                    className="form-select"
                    value={modeFor(t.key)}
                    onChange={e => changeMode(t.key, e.target.value)}
                    disabled={saving || !settings}
                    style={{ width: 110 }}
                    title="Mode d'envoi : Auto (système) ou Manuel (admin)"
                  >
                    <option value="auto">Auto</option>
                    <option value="manual">Manuel</option>
                  </select>

                  <select
                    className="form-select"
                    value={audience}
                    onChange={e => {
                      const value = e.target.value
                      setAudiences({ ...audiences, [t.key]: value })
                      setPicked({ ...picked, [t.key]: [] })
                    }}
                    style={{ width: 230 }}
                  >
                    {SMS_AUDIENCES.map(a => <option key={a.key} value={a.key}>{a.label}</option>)}
                  </select>

                  <span className="badge badge-muted">
                    {pickedCount ? `${count} / ${allRecipients.length}` : count} destinataire(s)
                  </span>

                  {audience !== 'manual' && allRecipients.length > 0 && (
                    <button className="btn btn-secondary btn-sm" onClick={() => setPickingKey(picking ? null : t.key)}>
                      👥 {picking ? 'Fermer' : pickedCount ? `Choisir (${pickedCount})` : 'Choisir'}
                    </button>
                  )}

                  <button className="btn btn-secondary btn-sm" onClick={() => setOpenType(open ? null : t.key)}>
                    {open ? 'Fermer' : '✏️ Modèle'}
                  </button>
                  <button className="btn btn-gold btn-sm" onClick={() => sendForType(t.key)} disabled={count === 0 || !!run.type}>
                    {running ? `${run.done}/${run.total}` : '📨 Envoyer'}
                  </button>
                  <button
                    className="btn btn-secondary btn-sm"
                    title="Supprimer ce modèle"
                    onClick={() => removeType(t.key)}
                    disabled={saving || !settings}
                  >✕</button>
                </div>

                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>{t.hint}</div>

                {audience === 'manual' && (
                  <textarea
                    className="form-textarea"
                    style={{ minHeight: 60, marginTop: '0.6rem' }}
                    placeholder="Numéros séparés par des virgules, ex. 0700000001, +225 07 00 00 00 02"
                    value={manual[t.key] || ''}
                    onChange={e => setManual({ ...manual, [t.key]: e.target.value })}
                  />
                )}

                {picking && audience !== 'manual' && (
                  <div style={{ marginTop: '0.65rem', borderTop: '1px dashed var(--border)', paddingTop: '0.65rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.4rem' }}>
                      <strong style={{ fontSize: '0.85rem', color: 'var(--navy)' }}>
                        Choisir les destinataires — {pickedCount ? `${count} sélectionné(s)` : `tous les ${allRecipients.length}`}
                      </strong>
                      <div style={{ display: 'flex', gap: '0.4rem' }}>
                        <button className="btn btn-secondary btn-sm" onClick={() => setPicked({ ...picked, [t.key]: allRecipients.map(g => g.id) })}>
                          Tout cocher
                        </button>
                        <button className="btn btn-secondary btn-sm" onClick={() => setPicked({ ...picked, [t.key]: [] })}>
                          Tout décocher
                        </button>
                      </div>
                    </div>
                    <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8, padding: '0.3rem' }}>
                      {allRecipients.map(g => {
                        const checked = (picked[t.key] || []).includes(g.id)
                        return (
                          <label key={g.id} style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.3rem 0.45rem', cursor: 'pointer', borderRadius: 6, background: checked ? 'var(--accent-soft)' : 'transparent' }}>
                            <input type="checkbox" checked={checked} onChange={() => togglePick(t.key, g.id)} />
                            <span style={{ flex: 1, fontSize: '0.85rem', fontWeight: 600, color: 'var(--navy)' }}>
                              {String(g.last_name || '').toUpperCase()} {g.first_name || ''}
                            </span>
                            <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>{g.phone}</span>
                          </label>
                        )
                      })}
                    </div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '0.3rem' }}>
                      Aucune case cochée = envoi à tous les destinataires de la liste.
                    </div>
                  </div>
                )}

                {open && (
                  <div style={{ marginTop: '0.75rem', borderTop: '1px dashed var(--border)', paddingTop: '0.75rem' }}>
                    <label style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-soft)' }}>
                      Modèle — variables : {'{{prenom}} {{nom}} {{tribu}} {{evenement}} {{date}} {{lieu}} {{categorie}} {{table}} {{montant}} {{billet}} {{lien}} {{lien_ticket}}'}
                    </label>
                    <textarea
                      className="form-textarea"
                      style={{ minHeight: 88, marginTop: '0.35rem' }}
                      value={draft[t.key] ?? t.template}
                      onChange={e => setDraft({ ...draft, [t.key]: e.target.value })}
                    />
                    <div style={{ background: '#F6F8FE', border: '1px solid var(--border)', borderRadius: 8, padding: '0.6rem 0.75rem', fontSize: '0.85rem', color: 'var(--text)', marginTop: '0.5rem' }}>
                      <div style={{ fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: 1, color: 'var(--text-muted)', marginBottom: '0.25rem' }}>Aperçu</div>
                      {preview(t.key)}
                    </div>
                    <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
                      <button className="btn btn-primary btn-sm" onClick={saveTemplates} disabled={saving}>💾 Enregistrer les modèles</button>
                      <button className="btn btn-secondary btn-sm" onClick={() => setDraft({ ...draft, [t.key]: t.template })}>↺ Modèle par défaut</button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {run.errors.length > 0 && (
          <div style={{ marginTop: '0.75rem', padding: '0.75rem', borderRadius: 8, background: 'rgba(184,26,26,0.08)', color: 'var(--danger)', fontSize: '0.82rem', maxHeight: 160, overflow: 'auto' }}>
            {run.errors.map((e, i) => <div key={i}>• {e}</div>)}
          </div>
        )}
      </div>

      <div className="card" style={{ marginBottom: 0 }}>
        <div className="card-header">
          <h2 className="card-title">Journal des envois</h2>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              className="form-input"
              value={journalSearch}
              onChange={e => setJournalSearch(e.target.value)}
              placeholder="🔍 Rechercher (type, numéro, texte, statut…)"
              style={{ width: 280 }}
            />
            <span className="badge badge-muted">{filteredLogs.length} / {logs.length}</span>
          </div>
        </div>
        {logs.length === 0 && <p style={{ color: 'var(--text-muted)', margin: 0 }}>Aucun SMS envoyé pour cet événement.</p>}
        {logs.length > 0 && filteredLogs.length === 0 && <p style={{ color: 'var(--text-muted)', margin: 0 }}>Aucun résultat pour cette recherche.</p>}
        {filteredLogs.slice(0, 50).map(l => {
          const st = STATUS_LABEL[l.status] || STATUS_LABEL.queued
          return (
            <div key={l.id} style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', padding: '0.5rem 0', borderBottom: '1px solid var(--border)', fontSize: '0.85rem', flexWrap: 'wrap' }}>
              <span style={{ minWidth: 130, fontWeight: 600, color: 'var(--navy)' }}>
                {typeMap[l.type]?.icon} {typeMap[l.type]?.label || l.type}
              </span>
              <span style={{ minWidth: 130, color: 'var(--text-soft)' }}>{l.phone}</span>
              <span className={`badge ${st.className}`}>{st.label}</span>
              {l.error && <span style={{ color: 'var(--danger)', fontSize: '0.78rem' }}>{l.error}</span>}
              <span style={{ marginLeft: 'auto', color: 'var(--text-muted)', fontSize: '0.78rem' }}>
                {new Date(l.created_at).toLocaleString('fr-FR')}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
