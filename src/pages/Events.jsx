import React, { useState, useEffect } from 'react'
import { useSupabase } from '../hooks/useSupabase'
import { supabase } from '../lib/supabase'
import { getCurrentEvent, setCurrentEvent } from '../lib/currentEvent'
import { sendReminderSms } from '../lib/sms'

export default function Events() {
  const { data: events = [], update: updateEvent, del: deleteEvent, refetch } = useSupabase('events')
  const EVENT_TYPES = [
    { key: 'Gala', color: '#d4af37' },
    { key: 'Mariage', color: '#e06a9f' },
    { key: 'Anniversaire', color: '#7c5cf0' },
    { key: 'Conférence', color: '#1a7ad4' },
    { key: 'Soirée', color: '#e06a2f' },
    { key: 'Séminaire', color: '#1a9a6a' },
    { key: 'Autre', color: '#d4af37' },
  ]
  const [form, setForm] = useState({ name: '', date: '', venue: '', type: 'Gala', tables_count: 100, seats_per_table: 10, budget_recettes: '', budget_depenses: '' })
  const [editing, setEditing] = useState(null)
  const [message, setMessage] = useState('')
  const [creating, setCreating] = useState(false)
  const current = getCurrentEvent()

  // ---- Rappels SMS (SMS MANAGER) ----
  const [reminderMsg, setReminderMsg] = useState('')
  const [smsState, setSmsState] = useState({ running: false, done: 0, total: 0, ok: 0, failed: 0, errors: [], info: '' })

  useEffect(() => {
    const ev = events.find(e => e.id === current)
    if (ev) {
      setReminderMsg(
        `Rappel : ${ev.name || 'Notre événement'}` +
        (ev.date ? ` le ${new Date(ev.date).toLocaleDateString('fr-FR')}` : '') +
        (ev.venue ? ` à ${ev.venue}` : '') +
        `. Nous vous attendons. Merci !`
      )
    }
  }, [current, events])

  const handleSendReminders = async () => {
    setSmsState({ running: true, done: 0, total: 0, ok: 0, failed: 0, errors: [], info: '' })
    try {
      const { data: guests, error } = await supabase
        .from('guests')
        .select('id, first_name, last_name, phone, status')
        .eq('event_id', current)
        .not('phone', 'is', null)
      if (error) throw error
      const targets = (guests || []).filter(g => g.phone && g.status !== 'rejected')
      if (targets.length === 0) {
        setSmsState({ running: false, done: 0, total: 0, ok: 0, failed: 0, errors: [], info: 'Aucun invité avec numéro de téléphone pour cet événement.' })
        return
      }
      let ok = 0
      let failed = 0
      const errors = []
      const ev = events.find(e => e.id === current)
      for (let i = 0; i < targets.length; i++) {
        const guest = targets[i]
        const result = await sendReminderSms({
          guest,
          message: reminderMsg,
          event_name: ev?.name,
          event_date: ev?.date ? new Date(ev.date).toLocaleDateString('fr-FR') : '',
          event_venue: ev?.venue,
        })
        if (result && result.ok) {
          ok++
        } else {
          failed++
          errors.push(`${guest.first_name || ''} ${guest.last_name || ''} : ${result?.error || 'échec'}`)
        }
        setSmsState({ running: true, done: i + 1, total: targets.length, ok, failed, errors, info: '' })
        // Petite pause pour ne pas surcharger le backend.
        await new Promise(r => setTimeout(r, 400))
      }
      setSmsState({ running: false, done: targets.length, total: targets.length, ok, failed, errors, info: `Terminé : ${ok} envoyé(s), ${failed} échec(s).` })
    } catch (err) {
      setSmsState({ running: false, done: 0, total: 0, ok: 0, failed: 0, errors: [], info: 'Erreur : ' + (err.message || 'Envoi impossible') })
    }
  }

  const handleCreate = async (e) => {
    e.preventDefault()
    setCreating(true)
    setMessage('')
    try {
      const { data: newId, error } = await supabase.rpc('create_event', {
        p_name: form.name,
        p_date: form.date || null,
        p_venue: form.venue || null,
        p_tables_count: Number(form.tables_count) || 100,
        p_seats_per_table: Number(form.seats_per_table) || 10,
        p_budget_recettes: form.budget_recettes ? Number(form.budget_recettes) : null,
        p_budget_depenses: form.budget_depenses ? Number(form.budget_depenses) : null
      })
      if (!error) {
        const theme = EVENT_TYPES.find(t => t.key === form.type)?.color || '#d4af37'
        await updateEvent(newId, { type: form.type, theme_color: theme })
      }
      if (error) throw error
      setCurrentEvent(newId)
      setForm({ name: '', date: '', venue: '', tables_count: 100, seats_per_table: 10, budget_recettes: '', budget_depenses: '' })
      setMessage('Événement créé : catégories et 100 tables prêtes. Il est maintenant actif.')
      refetch()
    } catch (err) {
      setMessage('Erreur : ' + (err.message || 'Création impossible'))
    } finally {
      setCreating(false)
    }
  }

  const handleUpdate = async (e) => {
    e.preventDefault()
    setMessage('')
    try {
      await updateEvent(editing, {
        name: form.name,
        date: form.date || null,
        venue: form.venue || null,
        type: form.type,
        theme_color: EVENT_TYPES.find(t => t.key === form.type)?.color || '#d4af37',
        tables_count: Number(form.tables_count) || 100,
        seats_per_table: Number(form.seats_per_table) || 10,
        budget_recettes: form.budget_recettes ? Number(form.budget_recettes) : null,
        budget_depenses: form.budget_depenses ? Number(form.budget_depenses) : null
      })
      setEditing(null)
      setForm({ name: '', date: '', venue: '', tables_count: 100, seats_per_table: 10, budget_recettes: '', budget_depenses: '' })
      setMessage('Événement modifié avec succès')
      refetch()
    } catch (err) {
      setMessage('Erreur : ' + (err.message || 'Modification impossible'))
    }
  }

  // ---- Réinitialisation d'un événement (conserve l'événement et son lien public) ----
  const [resetFor, setResetFor] = useState(null)
  const [resetOpts, setResetOpts] = useState({ participants: true, scans: true, finances: true, expenses: false, animations: false, sms: false, tables: true })
  const [resetBusy, setResetBusy] = useState(false)

  const openReset = (ev) => {
    setResetFor(ev)
    setResetOpts({ participants: true, scans: true, finances: true, expenses: false, animations: false, sms: false, tables: true })
  }

  const handleReset = async () => {
    if (!resetFor) return
    setResetBusy(true)
    setMessage('')
    try {
      const { data, error } = await supabase.rpc('reset_event', {
        p_event: resetFor.id,
        p_participants: resetOpts.participants,
        p_scans: resetOpts.scans,
        p_finances: resetOpts.finances,
        p_expenses: resetOpts.expenses,
        p_animations: resetOpts.animations,
        p_sms: resetOpts.sms,
        p_tables: resetOpts.tables
      })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.message || 'Réinitialisation impossible')
      const d = data.deleted || {}
      setMessage(
        `Événement « ${resetFor.name} » réinitialisé : ${d.guests || 0} participant(s), ${d.tickets || 0} billet(s), ${d.qrcodes || 0} QR, ${d.finances || 0} recette(s) supprimés. ` +
        `Le lien d'inscription reste identique (/inscription-publique?event=${resetFor.id}).`
      )
      setResetFor(null)
      refetch()
    } catch (err) {
      setMessage('Erreur : ' + (err.message || 'Réinitialisation impossible'))
    } finally {
      setResetBusy(false)
    }
  }

  const handleDelete = async (id) => {
    if (confirm('Supprimer cet événement ainsi que toutes ses données (invités, billets, tables, QR) ?')) {
      try {
        await deleteEvent(id)
        if (getCurrentEvent() === id) setCurrentEvent(null)
        setMessage('Événement supprimé')
        refetch()
      } catch (err) {
        setMessage('Erreur : ' + (err.message || 'Suppression impossible'))
      }
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <div className="page-title">Événements</div>
      <div className="page-subtitle">Gérez plusieurs événements : chacun garde ses catégories, invités, billets, tables et QR Codes.</div>

      {message && (
        <div style={{ padding: '1rem', borderRadius: '8px', background: message.includes('Erreur') ? 'rgba(184,26,26,0.1)' : 'rgba(26,122,58,0.1)', color: message.includes('Erreur') ? '#b81a1a' : '#1a7a3a' }}>
          {message}
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">{editing ? 'Modifier l\'événement' : 'Créer un événement'}</h2>
        </div>
        <div className="card-body">
          <form onSubmit={editing ? handleUpdate : handleCreate} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem', alignItems: 'end' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Nom de l\'événement *</label>
              <input className="form-input" placeholder="Ex : Dîner Gala 2027" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Date</label>
              <input className="form-input" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Lieu</label>
              <input className="form-input" placeholder="Ex : Abidjan" value={form.venue} onChange={(e) => setForm({ ...form, venue: e.target.value })} />
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Type d'événement *</label>
              <select className="form-select" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                {EVENT_TYPES.map(t => <option key={t.key} value={t.key}>{t.key}</option>)}
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Nombre de tables</label>
              <input className="form-input" type="number" min="1" value={form.tables_count} onChange={(e) => setForm({ ...form, tables_count: e.target.value })} />
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Places par table</label>
              <input className="form-input" type="number" min="1" value={form.seats_per_table} onChange={(e) => setForm({ ...form, seats_per_table: e.target.value })} />
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Budget recettes (FCFA)</label>
              <input className="form-input" type="number" placeholder="0" value={form.budget_recettes} onChange={(e) => setForm({ ...form, budget_recettes: e.target.value })} />
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Budget dépenses (FCFA)</label>
              <input className="form-input" type="number" placeholder="0" value={form.budget_depenses} onChange={(e) => setForm({ ...form, budget_depenses: e.target.value })} />
            </div>
            <button type="submit" className="btn btn-primary" disabled={creating}>
              {creating ? 'Création...' : editing ? 'Mettre à jour' : 'Créer'}
            </button>
          </form>
          {editing && (
            <button className="btn btn-secondary btn-sm" style={{ marginTop: '0.75rem' }} onClick={() => { setEditing(null); setForm({ name: '', date: '', venue: '' }) }}>
              Annuler la modification
            </button>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Mes événements</h2>
        </div>
        <div className="card-body">
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
            <thead>
              <tr style={{ background: '#141414', color: '#a0a0a0', fontWeight: '600' }}>
                <th style={{ padding: '0.75rem' }}>Nom</th>
                <th style={{ padding: '0.75rem' }}>Type</th>
                <th style={{ padding: '0.75rem' }}>Date</th>
                <th style={{ padding: '0.75rem' }}>Lieu</th>
                <th style={{ padding: '0.75rem' }}>Tables</th>
                <th style={{ padding: '0.75rem' }}>Places/table</th>
                <th style={{ padding: '0.75rem' }}>Budget</th>
                <th style={{ padding: '0.75rem' }}>Statut</th>
                <th style={{ padding: '0.75rem' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {events.map((ev) => (
                <tr key={ev.id} style={{ borderBottom: '1px solid #2a2a2a', background: ev.id === current ? 'rgba(212,175,55,0.06)' : undefined }}>
                  <td style={{ padding: '0.75rem', fontWeight: '600' }}>
                    {ev.name} {ev.id === current && <span className="badge badge-gold">Actif</span>}
                  </td>
                  <td style={{ padding: '0.75rem' }}>
                    <span className="badge" style={{ background: ev.theme_color || '#d4af37', color: '#ffffff', borderRadius: '6px', padding: '0.2rem 0.6rem' }}>{ev.type || 'Gala'}</span>
                  </td>
                  <td style={{ padding: '0.75rem' }}>{ev.date || '-'}</td>
                  <td style={{ padding: '0.75rem' }}>{ev.venue || '-'}</td>
                  <td style={{ padding: '0.75rem' }}>{ev.tables_count ?? 100}</td>
                  <td style={{ padding: '0.75rem' }}>{ev.seats_per_table ?? 10}</td>
                  <td style={{ padding: '0.75rem' }}>
                    {ev.budget_recettes ? 'Recettes ₣ ' + Number(ev.budget_recettes).toLocaleString('fr-FR') : '-'}
                    {ev.budget_depenses ? ' • Dépenses ₣ ' + Number(ev.budget_depenses).toLocaleString('fr-FR') : ''}
                  </td>
                  <td style={{ padding: '0.75rem' }}>
                    <span className={`badge ${ev.status === 'active' ? 'badge-success' : 'badge-muted'}`}>{ev.status}</span>
                  </td>
                  <td style={{ padding: '0.75rem' }}>
                    <button className="btn btn-gold btn-sm" style={{ marginRight: '0.5rem' }} onClick={() => setCurrentEvent(ev.id)}>
                      {ev.id === current ? '✓ En cours' : '▶ Utiliser'}
                    </button>
                    <button className="btn btn-secondary btn-sm" style={{ marginRight: '0.5rem' }} onClick={() => { setEditing(ev.id); setForm({ name: ev.name, date: ev.date || '', venue: ev.venue || '', type: ev.type || 'Gala', tables_count: ev.tables_count ?? 100, seats_per_table: ev.seats_per_table ?? 10, budget_recettes: ev.budget_recettes ?? '', budget_depenses: ev.budget_depenses ?? '' }) }}>
                      ✏️ Modifier
                    </button>
                    <button className="btn btn-secondary btn-sm" style={{ marginRight: '0.5rem' }} onClick={() => openReset(ev)}>
                      ♻️ Réinitialiser
                    </button>
                    <button className="btn btn-danger btn-sm" onClick={() => handleDelete(ev.id)}>
                      🗑️ Supprimer
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Rappels SMS (SMS MANAGER)</h2>
          {current ? (
            <span className="badge badge-gold">Événement actif : {events.find(e => e.id === current)?.name || '—'}</span>
          ) : (
            <span className="badge badge-muted">Aucun événement actif</span>
          )}
        </div>
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <p style={{ color: '#a0a0a0', fontSize: '0.9rem', margin: 0 }}>
            Envoie un rappel par SMS à tous les invités de l'événement actif qui ont un numéro de téléphone.
            L'envoi réel est assuré par votre passerelle SMS MANAGER (téléphone branché).
          </p>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Message du rappel</label>
            <textarea
              className="form-input"
              rows={3}
              value={reminderMsg}
              onChange={(e) => setReminderMsg(e.target.value)}
              disabled={smsState.running}
            />
          </div>
          {smsState.running && (
            <div style={{ color: '#d4af37', fontSize: '0.9rem' }}>
              Envoi en cours… {smsState.done}/{smsState.total}
              {' '}({smsState.ok} ok, {smsState.failed} échec)
            </div>
          )}
          {smsState.info && (
            <div style={{ padding: '0.75rem', borderRadius: '8px', background: 'rgba(26,122,58,0.1)', color: '#1a7a3a', fontSize: '0.9rem' }}>
              {smsState.info}
            </div>
          )}
          {smsState.errors.length > 0 && (
            <div style={{ padding: '0.75rem', borderRadius: '8px', background: 'rgba(184,26,26,0.1)', color: '#b81a1a', fontSize: '0.85rem', maxHeight: '160px', overflow: 'auto' }}>
              {smsState.errors.map((e, i) => <div key={i}>• {e}</div>)}
            </div>
          )}
          <button
            className="btn btn-gold"
            onClick={handleSendReminders}
            disabled={!current || smsState.running}
            style={{ alignSelf: 'flex-start' }}
          >
            {smsState.running ? 'Envoi…' : '📨 Envoyer les rappels SMS'}
          </button>
        </div>
      </div>

      {resetFor && (
        <div className="modal-overlay" onClick={() => { if (!resetBusy) setResetFor(null) }}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 540 }}>
            <h3 className="modal-title">♻️ Réinitialiser « {resetFor.name} »</h3>
            <p style={{ color: 'var(--text-soft)', fontSize: '0.9rem', marginTop: 0 }}>
              L'événement, ses catégories, ses tables et son <strong>lien d'inscription public</strong> sont conservés à l'identique :
              <br />
              <code style={{ fontSize: '0.78rem', background: '#F6F8FE', padding: '0.15rem 0.4rem', borderRadius: 4 }}>
                {typeof window !== 'undefined' ? window.location.origin + '/inscription-publique?event=' + resetFor.id : '/inscription-publique?event=' + resetFor.id}
              </code>
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', margin: '0.75rem 0' }}>
              {[
                ['participants', 'Participants, billets et QR codes', 'Efface les inscriptions et tout ce qui en dépend.'],
                ['scans', 'Journal des scans', 'Efface l\'historique du contrôle d\'accès.'],
                ['finances', 'Recettes', 'Efface les ventes et les recettes manuelles.'],
                ['expenses', 'Dépenses', 'Efface les dépenses réelles saisies.'],
                ['animations', 'Animations', 'Efface quiz, votes, tombolas, joueurs et classements.'],
                ['sms', 'Journal SMS', 'Efface l\'historique des envois SMS (les modèles restent).'],
                ['tables', 'Tables vides', 'Supprime les tables inoccupées : la numérotation repart à la table n°001.']
              ].map(([key, label, desc]) => (
                <label key={key} style={{ display: 'flex', gap: '0.6rem', alignItems: 'flex-start', padding: '0.5rem 0.65rem', border: '1px solid var(--border)', borderRadius: 8, cursor: 'pointer', background: resetOpts[key] ? 'var(--accent-soft)' : '#fff' }}>
                  <input
                    type="checkbox"
                    checked={!!resetOpts[key]}
                    onChange={() => setResetOpts({ ...resetOpts, [key]: !resetOpts[key] })}
                    style={{ marginTop: '0.2rem' }}
                  />
                  <span>
                    <strong style={{ display: 'block', color: 'var(--navy)', fontWeight: 600, fontSize: '0.9rem' }}>{label}</strong>
                    <span style={{ display: 'block', color: 'var(--text-muted)', fontSize: '0.78rem' }}>{desc}</span>
                  </span>
                </label>
              ))}
            </div>

            <div style={{ padding: '0.6rem 0.75rem', borderRadius: 8, background: 'rgba(184,26,26,0.06)', color: 'var(--danger)', fontSize: '0.85rem' }}>
              Cette action est <strong>irréversible</strong>. Les éléments cochés seront définitivement supprimés.
            </div>

            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1rem' }}>
              <button className="btn btn-danger" onClick={handleReset} disabled={resetBusy || !Object.values(resetOpts).some(Boolean)}>
                {resetBusy ? 'Réinitialisation…' : '♻️ Réinitialiser maintenant'}
              </button>
              <button className="btn btn-secondary" onClick={() => setResetFor(null)} disabled={resetBusy}>Annuler</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
