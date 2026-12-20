import React, { useMemo, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { useSupabase } from '../hooks/useSupabase'
import { supabase } from '../lib/supabase'
import { getCurrentEvent } from '../lib/currentEvent'
import { categoryGroup, groupLabel } from '../lib/tables'
import { refreshEventQrCards } from '../lib/qrRefresh'

export default function Tables() {
  const { user } = useAuth()
  const { data: tables = [], refetch: refetchTables } = useSupabase('tables_placement')
  const { data: categories = [] } = useSupabase('categories')
  const { data: guests = [], refetch: refetchGuests } = useSupabase('guests')
  const [detail, setDetail] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const catOf = (id) => categories.find(c => c.id === id)

  const seatsByTable = {}
  const guestsByTable = {}
  for (const g of guests) {
    if (!g.table_number) continue
    seatsByTable[g.table_number] = (seatsByTable[g.table_number] || 0) + (g.people_count || 1)
    guestsByTable[g.table_number] = (guestsByTable[g.table_number] || 0) + 1
  }

  // Regroupement par famille : « Premium Seul » et « Premium Couple » partagent le même bloc
  const groups = useMemo(() => {
    const map = {}
    for (const t of tables) {
      const catName = catOf(t.category_id)?.name || 'Sans catégorie'
      const key = categoryGroup(catName) || 'sans-categorie'
      if (!map[key]) map[key] = { key, label: groupLabel(catName), tables: [] }
      map[key].tables.push(t)
    }
    Object.values(map).forEach(g => g.tables.sort((a, b) => (a.number || a.id) - (b.number || b.id)))
    return Object.values(map).sort((a, b) => a.label.localeCompare(b.label, 'fr'))
  }, [tables, categories])

  const occupiedTables = tables.filter(t => (seatsByTable[t.id] || 0) > 0).length
  const totalSeats = tables.reduce((s, t) => s + (t.capacity || 0), 0)
  const seatsTaken = guests.reduce((s, g) => s + (g.people_count || 1), 0)

  const togglePriority = async (t) => {
    setBusy(true)
    try {
      const { error } = await supabase.from('tables_placement').update({ priority: !t.priority }).eq('id', t.id)
      if (error) throw error
      setMessage(!t.priority
        ? `Table n°${String(t.number).padStart(3, '0')} : prioritaire pour les prochaines inscriptions.`
        : `Table n°${String(t.number).padStart(3, '0')} : priorité retirée.`)
      await refetchTables()
    } catch (err) {
      setMessage('Erreur : ' + (err.message || 'Modification impossible'))
    } finally {
      setBusy(false)
    }
  }

  const refresh = async () => {
    await Promise.all([refetchTables(), refetchGuests()])
    setMessage('Occupation des tables actualisée.')
  }

  const repack = async () => {
    const eventId = getCurrentEvent()
    if (!eventId) return
    if (!window.confirm('Replacer les participants pour combler les places libres (mêmes familles de catégories) ?')) return
    setBusy(true)
    setMessage('')
    try {
      const { data, error } = await supabase.rpc('repack_tables', { p_event: eventId })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.message || 'Réaffectation impossible')
      // Les numéros de table ont changé : on régénère les cartes QR
      const cards = await refreshEventQrCards(eventId).catch(() => null)
      setMessage(`Tables compactées : ${data.assigned} participant(s) replacés, tables vides supprimées${cards ? ` · ${cards.ok} QR mis à jour` : ''}.`)
      await Promise.all([refetchTables(), refetchGuests()])
    } catch (err) {
      setMessage('Erreur : ' + (err.message || 'Réaffectation impossible'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div>
          <div className="page-title">Tables</div>
          <div className="page-subtitle" style={{ marginBottom: 0 }}>
            Tables occupées : {occupiedTables} / {tables.length} · les catégories d'une même famille partagent les tables
          </div>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button className="btn btn-secondary btn-sm" onClick={refresh}>🔄 Actualiser</button>
          <button className="btn btn-gold btn-sm" onClick={repack} disabled={busy}>
            {busy ? 'Compactage…' : '🧩 Compacter les tables'}
          </button>
        </div>
      </div>

      {message && (
        <div style={{ padding: '0.8rem 1rem', borderRadius: 8, background: message.startsWith('Erreur') ? 'rgba(184,26,26,0.08)' : 'rgba(26,122,58,0.08)', color: message.startsWith('Erreur') ? 'var(--danger)' : 'var(--success)', fontWeight: 600 }}>
          {message}
        </div>
      )}

      <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
        <div className="card" style={{ padding: '1.25rem', marginBottom: 0 }}>
          <div className="kpi-label">Tables occupées</div>
          <div className="kpi-value" style={{ color: '#9a7a12' }}>{occupiedTables}</div>
        </div>
        <div className="card" style={{ padding: '1.25rem', marginBottom: 0 }}>
          <div className="kpi-label">Tables disponibles</div>
          <div className="kpi-value" style={{ color: 'var(--success)' }}>{tables.length - occupiedTables}</div>
        </div>
        <div className="card" style={{ padding: '1.25rem', marginBottom: 0 }}>
          <div className="kpi-label">Tables totales</div>
          <div className="kpi-value">{tables.length}</div>
        </div>
        <div className="card" style={{ padding: '1.25rem', marginBottom: 0 }}>
          <div className="kpi-label">Places occupées</div>
          <div className="kpi-value" style={{ color: 'var(--info)' }}>{seatsTaken} / {totalSeats}</div>
        </div>
      </div>

      {groups.map(group => {
        const groupTables = group.tables
        const cap = groupTables.reduce((s, t) => s + (t.capacity || 0), 0)
        const used = groupTables.reduce((s, t) => s + (seatsByTable[t.id] || 0), 0)
        return (
          <div className="card" key={group.key}>
            <div className="card-header">
              <h2 className="card-title">{group.label}</h2>
              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                <span className="badge badge-gold">{groupTables.length} table(s)</span>
                <span className="badge badge-info">{used} / {cap} places</span>
                <span className="badge badge-muted">{Math.max(0, cap - used)} libre(s)</span>
              </div>
            </div>
            <div className="card-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
              {groupTables.map(t => {
                const seats = seatsByTable[t.id] || 0
                const isFull = seats >= (t.capacity || 10)
                const free = Math.max(0, (t.capacity || 10) - seats)
                return (
                  <div key={t.id} onClick={() => setDetail(t)} style={{ padding: '1rem', background: '#F7F9FE', borderRadius: '10px', border: '1px solid var(--border)', cursor: 'pointer' }} title="Voir les participants">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <strong style={{ color: 'var(--navy)', fontSize: '1.05rem', letterSpacing: '0.3px' }}>Table n°{String(t.number || t.id).padStart(3, '0')}</strong>
                        <p style={{ color: 'var(--text-muted)', fontSize: '0.8rem', margin: '0.15rem 0 0' }}>
                          {catOf(t.category_id)?.name || 'Sans catégorie'}
                        </p>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <button
                          onClick={(e) => { e.stopPropagation(); togglePriority(t) }}
                          disabled={busy}
                          title={t.priority ? 'Retirer la priorité' : 'Rendre cette table prioritaire pour les prochaines inscriptions'}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '1.1rem', lineHeight: 1 }}
                        >
                          {t.priority ? '⭐' : '☆'}
                        </button>
                        <span className={`badge ${isFull ? 'badge-danger' : seats > 0 ? 'badge-warning' : 'badge-success'}`}>
                          {isFull ? 'Complète' : seats > 0 ? 'Occupée' : 'Disponible'}
                        </span>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.75rem', flexWrap: 'wrap' }}>
                      <div style={{ background: '#EEF2FB', border: '1px solid var(--border)', borderRadius: '6px', padding: '0.35rem 0.75rem', fontSize: '0.8rem', color: 'var(--navy)', fontWeight: 600 }}>
                        👥 {guestsByTable[t.id] || 0} invité(s)
                      </div>
                      <div style={{ background: '#FFF3CD', border: '1px solid #F0E2B8', borderRadius: '6px', padding: '0.35rem 0.75rem', fontSize: '0.8rem', color: '#8a6600', fontWeight: 600 }}>
                        🪑 {seats} / {t.capacity || 10} places · {free} libre(s)
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}

      {tables.length === 0 && (
        <div className="card"><p style={{ margin: 0, color: 'var(--text-muted)' }}>Aucune table pour cet événement. Elles sont créées automatiquement à l'inscription.</p></div>
      )}

      {detail && (
        <div className="modal-overlay" onClick={() => setDetail(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Table n°{String(detail.number || detail.id).padStart(3, '0')}</h3>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginTop: 0 }}>
              {seatsByTable[detail.id] || 0} / {detail.capacity || 10} places occupées · {guestsByTable[detail.id] || 0} inscription(s)
            </p>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
              <thead>
                <tr style={{ background: '#EDF2FB' }}>
                  <th style={{ padding: '0.5rem' }}>N°</th>
                  <th style={{ padding: '0.5rem' }}>Participant</th>
                  <th style={{ padding: '0.5rem' }}>Catégorie</th>
                  <th style={{ padding: '0.5rem' }}>Pers.</th>
                  <th style={{ padding: '0.5rem' }}>Statut</th>
                </tr>
              </thead>
              <tbody>
                {guests.filter(g => g.table_number === detail.id).map(g => (
                  <tr key={g.id} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '0.5rem', color: 'var(--text-muted)' }}>{g.reg_no || '—'}</td>
                    <td style={{ padding: '0.5rem', fontWeight: 600 }}>{(g.last_name || '—').toUpperCase()} {g.first_name || ''}</td>
                    <td style={{ padding: '0.5rem' }}>{catOf(g.category_id)?.name || '—'}</td>
                    <td style={{ padding: '0.5rem' }}>{g.people_count || 1}</td>
                    <td style={{ padding: '0.5rem' }}>
                      <span className={`badge ${g.status === 'confirmed' ? 'badge-success' : g.status === 'pending' ? 'badge-warning' : 'badge-danger'}`}>
                        {{ confirmed: 'Confirmé', pending: 'En attente', rejected: 'Rejeté', cancelled: 'Annulé' }[g.status] || g.status}
                      </span>
                    </td>
                  </tr>
                ))}
                {guests.filter(g => g.table_number === detail.id).length === 0 && (
                  <tr><td colSpan="5" style={{ padding: '0.75rem', color: 'var(--text-muted)' }}>Aucun participant sur cette table.</td></tr>
                )}
              </tbody>
            </table>
            <div style={{ marginTop: '1rem' }}>
              <button className="btn btn-secondary" onClick={() => setDetail(null)}>Fermer</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
