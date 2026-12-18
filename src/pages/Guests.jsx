import React, { useMemo, useRef, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { useSupabase } from '../hooks/useSupabase'
import { supabase } from '../lib/supabase'
import { getCurrentEvent } from '../lib/currentEvent'
import { downloadCSV } from '../utils/export'
import { parseExcelFile, downloadGuestTemplate, normalizeKey } from '../utils/excel'
import { buildQrAssets } from '../utils/qrPayload'
import { useSortable, SortableTh } from '../lib/sort'
import { refreshGuestQrCard } from '../lib/qrRefresh'

const STATUS_LABEL = { confirmed: 'Confirmé', pending: 'En attente', rejected: 'Rejeté', cancelled: 'Annulé' }

export default function Guests() {
  const { user } = useAuth()
  const { data: guests = [], update: updateGuest, del: deleteGuest } = useSupabase('guests')
  const { data: tables = [] } = useSupabase('tables_placement')
  const { data: categories = [] } = useSupabase('categories')
  const { data: events = [] } = useSupabase('events')
  const [editing, setEditing] = useState(null)
  const [editForm, setEditForm] = useState({})
  const [search, setSearch] = useState('')
  const [catFilter, setCatFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [importing, setImporting] = useState(null)
  const fileInputRef = useRef(null)

  const catName = (cid) => categories.find(c => c.id === cid)?.name || '—'
  const typeLabel = (t) => (t === 'invite' ? 'Invité' : 'Participant')

  // Numérotation des participants par événement : repart à 1 après une réinitialisation
  const regNumbers = useMemo(() => {
    const sorted = [...guests].sort((a, b) => {
      const da = a.created_at ? new Date(a.created_at).getTime() : 0
      const db = b.created_at ? new Date(b.created_at).getTime() : 0
      return da - db || a.id - b.id
    })
    const map = {}
    sorted.forEach((g, i) => { map[g.id] = i + 1 })
    return map
  }, [guests])

  const filteredGuests = guests.filter(g => {
    if (catFilter !== 'all' && String(g.category_id) !== String(catFilter)) return false
    if (statusFilter !== 'all' && g.status !== statusFilter) return false
    if (!search) return true
    const q = search.toLowerCase()
    return (g.first_name || '').toLowerCase().includes(q) ||
      (g.last_name || '').toLowerCase().includes(q) ||
      (g.email || '').toLowerCase().includes(q) ||
      (g.phone || '').toLowerCase().includes(q) ||
      (g.company || '').toLowerCase().includes(q)
  })

  const withDerived = filteredGuests.map(g => ({
    ...g,
    cat_name: catName(g.category_id),
    table_no: tables.find(t => t.id === g.table_number)?.number ?? null
  }))
  const { sorted: rows, sort, toggleSort } = useSortable(withDerived, { key: 'created_at', dir: 'desc' }, { reg_no: 'number', table_no: 'number', people_count: 'number', created_at: 'date' })

  const removeGuest = async (id) => {
    if (confirm('Supprimer cet invité ?')) {
      try {
        await deleteGuest(id)
      } catch (err) {
        alert('Erreur : ' + (err.message || 'Suppression impossible'))
      }
    }
  }

  // ---- Import Excel ----
  const findCategory = (name) => {
    const n = normalizeKey(name)
    if (!n) return null
    return categories.find(c => normalizeKey(c.name) === n)
      || categories.find(c => normalizeKey(c.name).includes(n) || n.includes(normalizeKey(c.name)))
      || null
  }

  const importExcel = async (file) => {
    if (!file) return
    const eventId = getCurrentEvent()
    if (!eventId) {
      alert('Sélectionnez d\'abord un événement actif.')
      return
    }

    let rows = []
    try {
      rows = await parseExcelFile(file)
    } catch (err) {
      alert('Fichier illisible : ' + (err.message || 'format non reconnu'))
      return
    }

    if (rows.length === 0) {
      alert('Aucune ligne exploitable. Utilisez le modèle Excel fourni (colonnes Nom, Prénom, Téléphone, Catégorie...).')
      return
    }

    const fallbackCat = categories.find(c => !c.admin_only) || categories[0]
    let ok = 0
    let dup = 0
    let failed = 0
    const errors = []
    setImporting({ running: true, done: 0, total: rows.length, ok: 0, dup: 0, failed: 0, errors: [] })

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      const category = findCategory(r.category) || fallbackCat

      if (!r.last_name || !r.first_name) {
        failed++
        errors.push(`Ligne ${r.line} : nom et prénom obligatoires`)
      } else if (!category) {
        failed++
        errors.push(`Ligne ${r.line} : aucune catégorie disponible`)
      } else {
        const { data, error } = await supabase.rpc('register_guest', {
          p_payload: {
            event_id: eventId,
            category_id: category.id,
            first_name: r.first_name,
            last_name: r.last_name,
            email: r.email || null,
            phone: r.phone || null,
            company: r.company || null,
            notes: r.notes || null,
            person_type: normalizeKey(r.person_type).startsWith('invit') ? 'invite' : 'participant'
          }
        })

        if (error) {
          failed++
          errors.push(`Ligne ${r.line} : ${error.message}`)
        } else if (!data?.ok) {
          if (data?.duplicate) dup++
          else {
            failed++
            errors.push(`Ligne ${r.line} : ${data?.message || 'inscription refusée'}`)
          }
        } else {
          ok++
          let finalTable = data.table_number
          const tableNo = Number(String(r.table || '').replace(/[^0-9]/g, ''))
          if (tableNo) {
            const { data: assign, error: assignError } = await supabase.rpc('assign_guest_table', {
              p_guest: data.guest_id,
              p_number: tableNo,
              p_force: true
            })
            if (assignError || !assign?.ok) {
              errors.push(`Ligne ${r.line} : table n°${tableNo} non appliquée — ${assign?.message || assignError?.message || 'erreur inconnue'}`)
            } else {
              finalTable = tableNo
            }
          }

          // QR code du participant créé automatiquement (image + carte prêtes à envoyer)
          try {
            const ev = events.find(e => e.id === eventId) || { id: eventId }
            const { payload, card } = await buildQrAssets({
              code: data.ticket_code,
              guest: {
                first_name: r.first_name,
                last_name: r.last_name,
                email: r.email,
                phone: r.phone,
                company: r.company,
                reg_no: data.reg_no,
                category_id: category.id,
                people_count: data.people_count,
                table_number: finalTable
              },
              event: ev,
              categoryName: category.name,
              tableNumber: finalTable
            })
            if (card) {
              await supabase.rpc('update_qr_by_code', {
                p_code: data.ticket_code,
                p_data: { ...payload, imageUrl: card, status: 'pending' }
              })
            }
          } catch (qrErr) {
            errors.push(`Ligne ${r.line} : QR non généré — ${qrErr?.message || 'erreur'} (utilisez « Actualiser les QR »).`)
          }
        }
      }

      setImporting({ running: true, done: i + 1, total: rows.length, ok, dup, failed, errors: [...errors] })
    }

    setImporting({ running: false, done: rows.length, total: rows.length, ok, dup, failed, errors })
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const exportCSV = () => {
    downloadCSV('invites.csv', filteredGuests.map(g => ({
      Numero: regNumbers[g.id],
      Nom: g.last_name,
      Prenom: g.first_name,
      Email: g.email,
      Telephone: g.phone,
      Tribu: g.company,
      Type: typeLabel(g.person_type),
      Categorie: catName(g.category_id),
      Personnes: g.people_count || 1,
      Table: tableFor(g.table_number),
      Statut: STATUS_LABEL[g.status] || g.status
    })))
  }

  const openEdit = (g) => {
    setEditing(g.id)
    const currentTable = tables.find(t => t.id === g.table_number)
    setEditForm({
      first_name: g.first_name || '',
      last_name: g.last_name || '',
      email: g.email || '',
      phone: g.phone || '',
      company: g.company || '',
      status: g.status || 'confirmed',
      category_id: g.category_id || '',
      table_number: currentTable ? String(currentTable.number) : ''
    })
  }

  const saveEdit = async () => {
    try {
      const guest = guests.find(g => g.id === editing)
      const currentNumber = tables.find(t => t.id === guest?.table_number)?.number
      const desired = Number(editForm.table_number)

      // Changement de catégorie : la table, le billet et la recette sont corrigés par la base
      if (editForm.category_id && Number(editForm.category_id) !== Number(guest?.category_id)) {
        const { data, error } = await supabase.rpc('change_guest_category', {
          p_guest: editing,
          p_category: Number(editForm.category_id)
        })
        if (error) throw error
        if (!data?.ok) throw new Error(data?.message || 'Changement de catégorie impossible')
      } else if (desired && desired !== currentNumber) {
        const { data, error } = await supabase.rpc('assign_guest_table', { p_guest: editing, p_number: desired })
        if (error) throw error
        if (!data?.ok) throw new Error(data?.message || 'Table indisponible')
      }

      await updateGuest(editing, {
        first_name: editForm.first_name,
        last_name: editForm.last_name,
        email: editForm.email,
        phone: editForm.phone,
        company: editForm.company,
        status: editForm.status
      })

      // La carte QR est régénérée avec les nouvelles informations (le QR encodé reste le même)
      try { await refreshGuestQrCard(editing) } catch { /* carte à régénérer via QR Codes */ }

      setEditing(null)
    } catch (err) {
      alert('Erreur : ' + (err.message || 'Modification impossible'))
    }
  }

  const tableFor = (tableNumber) => {
    if (!tableNumber) return '-'
    const t = tables.find(tb => tb.id === tableNumber)
    return t ? 'Table n°' + String(t.number || t.id).padStart(3, '0') : 'Table ' + tableNumber
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <div>
        <div className="page-title">Participants</div>
        <div className="page-subtitle" style={{ marginBottom: 0 }}>
          {guests.length} participant(s) enregistré(s) · {filteredGuests.length} affiché(s)
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Liste des participants</h2>
          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
            <button className="btn btn-secondary btn-sm" onClick={downloadGuestTemplate}>📄 Modèle Excel</button>
            <button className="btn btn-gold btn-sm" onClick={() => fileInputRef.current?.click()} disabled={!!importing?.running}>
              {importing?.running ? `Import ${importing.done}/${importing.total}…` : '⬆️ Importer Excel'}
            </button>
            <button className="btn btn-secondary btn-sm" onClick={exportCSV}>⬇️ Export CSV</button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls"
              style={{ display: 'none' }}
              onChange={(e) => importExcel(e.target.files?.[0])}
            />
          </div>
        </div>

        {importing && (
          <div style={{
            padding: '0.75rem 1rem', borderRadius: 8, marginBottom: '0.9rem',
            background: importing.failed > 0 ? 'rgba(201,151,0,0.08)' : 'rgba(26,122,58,0.08)',
            border: '1px solid ' + (importing.failed > 0 ? 'rgba(201,151,0,0.35)' : 'rgba(26,122,58,0.35)')
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
              <strong style={{ color: 'var(--navy)' }}>
                {importing.running
                  ? `Import en cours… ${importing.done}/${importing.total}`
                  : `Import terminé : ${importing.ok} ajouté(s), ${importing.dup} doublon(s) ignoré(s), ${importing.failed} erreur(s).`}
              </strong>
              {!importing.running && (
                <button className="btn btn-secondary btn-sm" onClick={() => setImporting(null)}>Fermer</button>
              )}
            </div>
            {importing.errors.length > 0 && (
              <div style={{ marginTop: '0.4rem', fontSize: '0.82rem', color: 'var(--danger)', maxHeight: 140, overflowY: 'auto' }}>
                {importing.errors.slice(0, 30).map((e, i) => <div key={i}>• {e}</div>)}
                {importing.errors.length > 30 && <div>… et {importing.errors.length - 30} autre(s)</div>}
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.9rem' }}>
          <input
            type="text"
            className="form-input"
            placeholder="Rechercher un nom, un email, une tribu..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ minWidth: 240, flex: 1 }}
          />
          <select className="form-select" value={catFilter} onChange={(e) => setCatFilter(e.target.value)} style={{ width: 200 }}>
            <option value="all">Toutes les catégories</option>
            {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select className="form-select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ width: 180 }}>
            <option value="all">Tous les statuts</option>
            <option value="confirmed">Confirmé</option>
            <option value="pending">En attente</option>
            <option value="rejected">Rejeté</option>
            <option value="cancelled">Annulé</option>
          </select>
          {(search || catFilter !== 'all' || statusFilter !== 'all') && (
            <button className="btn btn-secondary btn-sm" onClick={() => { setSearch(''); setCatFilter('all'); setStatusFilter('all') }}>
              Réinitialiser les filtres
            </button>
          )}
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
            <thead>
              <tr style={{ background: '#F6F8FE', color: 'var(--text-soft)', fontWeight: 600 }}>
                <SortableTh label="N°" sortKey="reg_no" sort={sort} onSort={toggleSort} style={{ padding: '0.7rem' }} />
                <SortableTh label="Nom" sortKey="last_name" sort={sort} onSort={toggleSort} style={{ padding: '0.7rem' }} />
                <SortableTh label="Prénom" sortKey="first_name" sort={sort} onSort={toggleSort} style={{ padding: '0.7rem' }} />
                <SortableTh label="Email" sortKey="email" sort={sort} onSort={toggleSort} style={{ padding: '0.7rem' }} />
                <SortableTh label="Téléphone" sortKey="phone" sort={sort} onSort={toggleSort} style={{ padding: '0.7rem' }} />
                <SortableTh label="Tribu" sortKey="company" sort={sort} onSort={toggleSort} style={{ padding: '0.7rem' }} />
                <SortableTh label="Type" sortKey="person_type" sort={sort} onSort={toggleSort} style={{ padding: '0.7rem' }} />
                <SortableTh label="Catégorie" sortKey="cat_name" sort={sort} onSort={toggleSort} style={{ padding: '0.7rem' }} />
                <SortableTh label="Table" sortKey="table_no" sort={sort} onSort={toggleSort} style={{ padding: '0.7rem' }} />
                <SortableTh label="Statut" sortKey="status" sort={sort} onSort={toggleSort} style={{ padding: '0.7rem' }} />
                <th style={{ padding: '0.7rem', textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredGuests.length === 0 && (
                <tr><td colSpan="11" style={{ padding: '0.9rem', color: 'var(--text-muted)' }}>Aucun participant ne correspond aux filtres.</td></tr>
              )}
              {rows.map((g, i) => (
                <tr key={g.id || i} style={{ borderBottom: '1px solid var(--border)' }}>
                  <td style={{ padding: '0.7rem', color: 'var(--text-muted)' }}>{g.reg_no || regNumbers[g.id] || i + 1}</td>
                  <td style={{ padding: '0.7rem', fontWeight: 700, color: 'var(--navy)' }}>{(g.last_name || '—').toUpperCase()}</td>
                  <td style={{ padding: '0.7rem' }}>{g.first_name || '—'}</td>
                  <td style={{ padding: '0.7rem' }}>{g.email || '—'}</td>
                  <td style={{ padding: '0.7rem' }}>{g.phone || '—'}</td>
                  <td style={{ padding: '0.7rem' }}>{g.company || '—'}</td>
                  <td style={{ padding: '0.7rem' }}>
                    <span className={`badge ${g.person_type === 'invite' ? 'badge-gold' : 'badge-info'}`}>{typeLabel(g.person_type)}</span>
                  </td>
                  <td style={{ padding: '0.7rem' }}>{catName(g.category_id)}</td>
                  <td style={{ padding: '0.7rem' }}>{tableFor(g.table_number)}</td>
                  <td style={{ padding: '0.7rem' }}>
                    <span className={`badge ${g.status === 'confirmed' ? 'badge-success' : g.status === 'pending' ? 'badge-warning' : 'badge-danger'}`}>
                      {STATUS_LABEL[g.status] || g.status}
                    </span>
                  </td>
                  <td style={{ padding: '0.7rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button className="btn btn-secondary btn-sm" style={{ marginRight: '0.4rem' }} onClick={() => openEdit(g)}>✏️</button>
                    <button className="btn btn-danger btn-sm" onClick={() => removeGuest(g.id)}>🗑️</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <div className="modal-overlay" onClick={() => setEditing(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Modifier l'invité</h3>
            <div className="form-group">
              <label>Nom</label>
              <input className="form-input" value={editForm.last_name} onChange={(e) => setEditForm({ ...editForm, last_name: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Prénom</label>
              <input className="form-input" value={editForm.first_name} onChange={(e) => setEditForm({ ...editForm, first_name: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Email</label>
              <input className="form-input" type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Téléphone</label>
              <input className="form-input" value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Tribu</label>
              <input className="form-input" value={editForm.company} onChange={(e) => setEditForm({ ...editForm, company: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Catégorie</label>
              <select
                className="form-select"
                value={editForm.category_id || ''}
                onChange={(e) => setEditForm({ ...editForm, category_id: e.target.value })}
              >
                <option value="">—</option>
                {categories.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name} — {Number(c.price || 0).toLocaleString('fr-FR')} FCFA{c.seats > 1 ? ' (2 pers.)' : ''}
                  </option>
                ))}
              </select>
              <small style={{ color: 'var(--text-muted)', fontSize: '0.78rem' }}>
                Corrige une erreur d'inscription : le billet, la recette et la table sont mis à jour automatiquement.
              </small>
            </div>
            <div className="form-group">
              <label>N° de table</label>
              <input
                className="form-input"
                type="number"
                min="1"
                list="tables-disponibles"
                value={editForm.table_number ?? ''}
                onChange={(e) => setEditForm({ ...editForm, table_number: e.target.value })}
                placeholder="Ex : 12"
              />
              <datalist id="tables-disponibles">
                {tables.map(t => <option key={t.id} value={t.number}>{'Table ' + String(t.number).padStart(3, '0') + ' — ' + catName(t.category_id)}</option>)}
              </datalist>
              <small style={{ color: 'var(--text-muted)', fontSize: '0.78rem' }}>
                Saisir un numéro existant y place le participant ; un numéro libre crée la table avec la capacité de l'événement.
              </small>
            </div>
            <div className="form-group">
              <label>Statut</label>
              <select className="form-select" value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}>
                <option value="confirmed">Confirmé</option>
                <option value="pending">En attente</option>
                <option value="cancelled">Annulé</option>
              </select>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button className="btn btn-primary" onClick={saveEdit}>Enregistrer</button>
              <button className="btn btn-secondary" onClick={() => setEditing(null)}>Annuler</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
