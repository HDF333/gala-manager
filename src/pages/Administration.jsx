import React, { useMemo, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { useSupabase } from '../hooks/useSupabase'
import { supabase } from '../lib/supabase'
import { getCurrentEvent } from '../lib/currentEvent'
import { sendTypedSms, loadSmsSettings } from '../lib/sms'
import { useSortable, SortableTh } from '../lib/sort'

export default function Administration() {
  const { user } = useAuth()
  const { data: guests = [], refetch, error, update: updateGuest } = useSupabase('guests')
  const { data: tickets = [], refetch: refetchTickets } = useSupabase('tickets')
  const { data: categories = [] } = useSupabase('categories')
  const { data: tables = [] } = useSupabase('tables_placement')
  const { data: qrcodes = [], refetch: refetchQRCodes, del: removeQRCode } = useSupabase('qrcodes')

  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('pending')
  const [message, setMessage] = useState('')
  const tableFor = (tableNumber) => {
    if (!tableNumber) return '-'
    const t = tables.find(tb => tb.id === tableNumber)
    if (!t) return 'Table ' + tableNumber
    const catName = t.category_id ? categories.find(c => c.id === t.category_id)?.name || '' : ''
    return 'Table n°' + String(t.number || t.id).padStart(3, '0') + (catName ? ' (' + catName + ')' : '')
  }

  const filteredGuests = guests.filter(g => {
    if (search && !g.first_name?.toLowerCase().includes(search.toLowerCase()) && !g.last_name?.toLowerCase().includes(search.toLowerCase())) {
      return false
    }
    if (categoryFilter !== 'all' && g.category_id?.toString() !== categoryFilter) {
      return false
    }
    if (statusFilter !== 'all' && g.status !== statusFilter) {
      return false
    }
    return true
  })

  // Numérotation par événement (repart à 1 après une réinitialisation)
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

  const rowsWithData = filteredGuests.map(g => ({
    ...g,
    name: `${g.last_name || ''} ${g.first_name || ''}`.trim(),
    cat_name: categories.find(c => c.id === g.category_id)?.name || '—',
    table_label: (() => {
      const t = tables.find(tb => tb.id === g.table_number)
      return t ? String(t.number || t.id).padStart(3, '0') : '—'
    })()
  }))
  const { sorted: tableRows, sort, toggleSort } = useSortable(rowsWithData, { key: 'created_at', dir: 'desc' }, { reg_no: 'number', people_count: 'number', confirmation_date: 'date', created_at: 'date' })

  const guestOfTicket = (t) => guests.find(g => g.id === t?.buyer_id)
  const qrSeq = Object.fromEntries([...qrcodes].sort((a, b) => a.id - b.id).map((q, i) => [q.id, i + 1]))
  const qrRows = qrcodes.map(q => {
    const ticket = tickets.find(x => x.id === q.ticket_id)
    const g = ticket ? guestOfTicket(ticket) : null
    const last = g?.last_name || q.data?.last_name || ''
    const first = g?.first_name || q.data?.first_name || ''
    return {
      ...q,
      seq: qrSeq[q.id],
      participant: last || first ? `${String(last).toUpperCase()} ${first}`.trim() : '—',
      reg_no: g?.reg_no ?? q.data?.reg_no ?? null
    }
  })
  const { sorted: qrSorted, sort: qrSort, toggleSort: qrToggle } = useSortable(qrRows, { key: 'generated_at', dir: 'desc' }, { seq: 'number', reg_no: 'number', generated_at: 'date' })

  const tkSeq = Object.fromEntries([...tickets].sort((a, b) => a.id - b.id).map((t, i) => [t.id, i + 1]))
  const ticketRows = tickets.map(t => {
    const g = guestOfTicket(t)
    const tbl = tables.find(tb => tb.id === g?.table_number)
    return {
      ...t,
      seq: tkSeq[t.id],
      participant: g ? `${String(g.last_name || '').toUpperCase()} ${g.first_name || ''}`.trim() : '—',
      reg_no: g?.reg_no ?? null,
      cat_name: categories.find(c => c.id === t.category_id)?.name || '—',
      table_label: tbl ? String(tbl.number || tbl.id).padStart(3, '0') : '—',
      people: g?.people_count || 1
    }
  })
  const { sorted: ticketSorted, sort: tkSort, toggleSort: tkToggle } = useSortable(ticketRows, { key: 'created_at', dir: 'desc' }, { seq: 'number', reg_no: 'number', total: 'number', people: 'number', created_at: 'date' })

  const renumber = async () => {
    const eventId = getCurrentEvent()
    if (!eventId) return
    if (!window.confirm('Renuméroter les participants de 1 à N (ordre d\'inscription) ?')) return
    try {
      const { data, error } = await supabase.rpc('renumber_event', { p_event: eventId })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.message || 'Renumérotation impossible')
      setMessage(`Numérotation actualisée : ${data.count} participant(s) renumérotés de 1 à ${data.count}.`)
      refetch()
      refetchTickets()
      refetchQRCodes()
    } catch (err) {
      setMessage('Erreur : ' + (err.message || 'Renumérotation impossible'))
    }
  }

  const handleConfirm = async (guestId) => {
    try {
      await updateGuest(guestId, {
        status: 'confirmed',
        confirmation_date: new Date().toISOString()
      })
      // Activer le billet lié à cette catégorie
      await supabase.rpc('activate_tickets_for_guest', { p_buyer: guestId })

      // SMS de confirmation de participation (si le type est actif pour l'événement)
      const guest = guests.find(g => g.id === guestId)
      if (guest?.phone) {
        const eventId = getCurrentEvent()
        const ticket = tickets.find(t => t.buyer_id === guestId)
        const tableNo = tables.find(t => t.id === guest.table_number)?.number ?? null
        const ticketLink = ticket && typeof window !== 'undefined'
          ? window.location.origin + '/ticket?code=' + encodeURIComponent(ticket.ticket_code)
          : ''
        Promise.all([
          loadSmsSettings(eventId),
          supabase.from('events').select('id,name,date,venue').eq('id', eventId).maybeSingle()
        ]).then(([settings, { data: evRow }]) => sendTypedSms({
          type: 'participation_confirmation',
          event: evRow || { id: eventId },
          guest,
          settings,
          categoryName: categories.find(c => c.id === guest.category_id)?.name || '',
          tableNumber: tableNo,
          ticketCode: ticket?.ticket_code || '',
          ticketLink
        })).catch(() => {})
      }

      setMessage('Inscription validée avec succès ! Billet activé.')
      refetch()
      refetchTickets()
    } catch (err) {
      setMessage('Erreur : ' + (err.message || 'Erreur lors de la validation'))
    }
  }

  const handleReject = async (guestId) => {
    if (confirm('Êtes-vous sûr de vouloir rejeter cette inscription ?')) {
      try {
        await updateGuest(guestId, {
          status: 'rejected',
          confirmation_date: new Date().toISOString()
        })
        setMessage('Inscription rejetée')
        refetch()
        refetchTickets()
      } catch (err) {
        setMessage('Erreur : ' + (err.message || 'Erreur lors du rejet'))
      }
    }
  }

  const handleDeleteQR = async (qrId) => {
    if (confirm('Êtes-vous sûr de vouloir supprimer ce QR Code ?')) {
      try {
        await removeQRCode(qrId)
        setMessage('QR Code supprimé avec succès')
        refetchQRCodes()
      } catch (err) {
        setMessage('Erreur : ' + (err.message || 'Erreur de connexion'))
      }
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <div className="page-title">Administration des Inscriptions</div>
      <div className="page-subtitle">
        Validez les inscriptions et gérez les QR Codes.
        <div style={{ marginTop: '0.5rem', fontSize: '0.85rem', color: '#a0a0a0' }}>
          Les invités recevront leur QR Code après validation.
        </div>
      </div>

      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '-0.75rem' }}>
        <button className="btn btn-secondary btn-sm" onClick={renumber}>🔢 Actualiser la numérotation</button>
      </div>

      {message && (
        <div style={{ padding: '1rem', backgroundColor: message.includes('succès') ? 'rgba(26,122,58,0.1)' : 'rgba(184,26,26,0.1)', color: message.includes('succès') ? '#1a7a3a' : '#b81a1a', borderRadius: '8px', marginBottom: '1rem' }}>
          {message}
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Filtres de recherche</h2>
        </div>
        <div className="card-body">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem' }}>
            <input
              type="text"
              placeholder="Rechercher un participant..."
              className="form-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              className="form-select"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="all">Toutes les catégories</option>
              <option value="1">Guest</option>
              <option value="2">Premium</option>
              <option value="3">VIP</option>
            </select>
            <select
              className="form-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="pending">En attente</option>
              <option value="confirmed">Confirmé</option>
              <option value="rejected">Rejeté</option>
            </select>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 className="card-title">Liste des inscriptions</h2>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button className="btn btn-primary">Tout valider</button>
              <button className="btn btn-secondary">Exporter CSV</button>
            </div>
          </div>
        </div>
        <div className="card-body" style={{ overflowX: 'auto', borderRadius: '8px', border: '1px solid #2a2a2a' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
            <thead>
              <tr style={{ background: '#141414', color: '#a0a0a0', fontWeight: '600' }}>
                <SortableTh label="N°" sortKey="reg_no" sort={sort} onSort={toggleSort} style={{ padding: '0.85rem' }} />
                <SortableTh label="Nom" sortKey="name" sort={sort} onSort={toggleSort} style={{ padding: '0.85rem' }} />
                <SortableTh label="Email" sortKey="email" sort={sort} onSort={toggleSort} style={{ padding: '0.85rem' }} />
                <SortableTh label="Personnes" sortKey="people_count" sort={sort} onSort={toggleSort} style={{ padding: '0.85rem' }} />
                <SortableTh label="Table" sortKey="table_label" sort={sort} onSort={toggleSort} style={{ padding: '0.85rem' }} />
                <SortableTh label="Catégorie" sortKey="cat_name" sort={sort} onSort={toggleSort} style={{ padding: '0.85rem' }} />
                <SortableTh label="Statut" sortKey="status" sort={sort} onSort={toggleSort} style={{ padding: '0.85rem' }} />
                <SortableTh label="Dernière mise à jour" sortKey="confirmation_date" sort={sort} onSort={toggleSort} style={{ padding: '0.85rem' }} />
                <th style={{ padding: '0.85rem' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {tableRows.map((g) => (
                <tr key={g.id} style={{ borderBottom: '1px solid #2a2a2a' }}>
                  <td style={{ padding: '0.85rem' }}>{g.reg_no || regNumbers[g.id] || g.id}</td>
                  <td style={{ padding: '0.85rem', fontWeight: '600' }}>{(g.last_name || '—').toUpperCase()} {g.first_name || ''}</td>
                  <td style={{ padding: '0.85rem' }}>{g.email}</td>
                  <td style={{ padding: '0.85rem' }}>{g.people_count || 1}</td>
                  <td style={{ padding: '0.85rem' }}>{tableFor(g.table_number)}</td>
                  <td style={{ padding: '0.85rem' }}>
                    {g.category_id ? categories.find(c => c.id === g.category_id)?.name || 'N/A' : '-'}
                  </td>
                  <td style={{ padding: '0.85rem' }}>
                    <span className={`badge ${g.status === 'confirmed' ? 'badge-success' : g.status === 'pending' ? 'badge-warning' : 'badge-danger'}`}>
                      {g.status}
                    </span>
                  </td>
                  <td style={{ padding: '0.85rem' }}>{g.updated_at ? new Date(g.updated_at).toLocaleString() : '-'}</td>
                  <td style={{ padding: '0.85rem' }}>
                    {g.status === 'pending' && (
                      <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <button className="btn btn-success btn-sm" onClick={() => handleConfirm(g.id)}>
                          ✅ Valider
                        </button>
                        <button className="btn btn-danger btn-sm" onClick={() => handleReject(g.id)}>
                          ❌ Rejeter
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 className="card-title">QR Codes générés</h2>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button className="btn btn-secondary">Exporter CSV</button>
            </div>
          </div>
        </div>
        <div className="card-body" style={{ overflowX: 'auto', borderRadius: '8px', border: '1px solid #2a2a2a' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
            <thead>
              <tr style={{ background: '#141414', color: '#a0a0a0', fontWeight: '600' }}>
                <SortableTh label="N°" sortKey="seq" sort={qrSort} onSort={qrToggle} style={{ padding: '0.85rem' }} />
                <SortableTh label="Participant" sortKey="participant" sort={qrSort} onSort={qrToggle} style={{ padding: '0.85rem' }} />
                <SortableTh label="N° inscription" sortKey="reg_no" sort={qrSort} onSort={qrToggle} style={{ padding: '0.85rem' }} />
                <SortableTh label="Code QR" sortKey="code" sort={qrSort} onSort={qrToggle} style={{ padding: '0.85rem' }} />
                <SortableTh label="Statut" sortKey="status" sort={qrSort} onSort={qrToggle} style={{ padding: '0.85rem' }} />
                <SortableTh label="Généré le" sortKey="generated_at" sort={qrSort} onSort={qrToggle} style={{ padding: '0.85rem' }} />
                <th style={{ padding: '0.85rem' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {qrSorted.map((q) => (
                <tr key={q.id} style={{ borderBottom: '1px solid #2a2a2a' }}>
                  <td style={{ padding: '0.85rem', color: 'var(--text-muted)' }}>{q.seq}</td>
                  <td style={{ padding: '0.85rem', fontWeight: 600 }}>{q.participant}</td>
                  <td style={{ padding: '0.85rem' }}>{q.reg_no ?? '—'}</td>
                  <td style={{ padding: '0.85rem' }}>
                    <code style={{ fontSize: '0.8rem', background: '#2a2a2a', padding: '0.2rem 0.5rem', borderRadius: '4px', color: '#d4af37' }}>
                      {q.code}
                    </code>
                  </td>
                  <td style={{ padding: '0.85rem' }}>
                    <span className={`badge ${q.status === 'confirmed' ? 'badge-success' : q.status === 'used' ? 'badge-info' : 'badge-warning'}`}>
                      {{ pending: 'En attente', confirmed: 'Confirmé', used: 'Utilisé' }[q.status] || q.status}
                    </span>
                  </td>
                  <td style={{ padding: '0.85rem' }}>{q.generated_at ? new Date(q.generated_at).toLocaleString('fr-FR') : '-'}</td>
                  <td style={{ padding: '0.85rem' }}>
                    <button
                      className="btn btn-danger btn-sm"
                      onClick={() => handleDeleteQR(q.id)}
                      disabled={q.status === 'used'}
                    >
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
          <h2 className="card-title">Statistiques QR Codes</h2>
        </div>
        <div className="card-body">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
            <div style={{ padding: '1rem', background: '#1a1a1a', borderRadius: '8px', border: '1px solid #2a2a2a' }}>
              <strong style={{ color: '#d4af37', fontSize: '1.5rem' }}>{qrcodes.length}</strong>
              <p style={{ color: '#6a6a6a', fontSize: '0.9rem' }}>QR Codes totaux</p>
            </div>
            <div style={{ padding: '1rem', background: '#1a1a1a', borderRadius: '8px', border: '1px solid #2a2a2a' }}>
              <strong style={{ color: '#1a7a3a', fontSize: '1.5rem' }}>{qrcodes.filter(q => q.status === 'confirmed').length}</strong>
              <p style={{ color: '#6a6a6a', fontSize: '0.9rem' }}>QR Codes activés</p>
            </div>
            <div style={{ padding: '1rem', background: '#1a1a1a', borderRadius: '8px', border: '1px solid #2a2a2a' }}>
              <strong style={{ color: '#b81a1a', fontSize: '1.5rem' }}>{qrcodes.filter(q => q.status === 'pending').length}</strong>
              <p style={{ color: '#6a6a6a', fontSize: '0.9rem' }}>QR Codes en attente</p>
            </div>
            <div style={{ padding: '1rem', background: '#1a1a1a', borderRadius: '8px', border: '1px solid #2a2a2a' }}>
              <strong style={{ color: '#b81a1a', fontSize: '1.5rem' }}>{qrcodes.filter(q => q.status === 'used').length}</strong>
              <p style={{ color: '#6a6a6a', fontSize: '0.9rem' }}>QR Codes utilisés</p>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Billets</h2>
        </div>
        <div className="card-body" style={{ overflowX: 'auto', borderRadius: '8px', border: '1px solid #2a2a2a' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
            <thead>
              <tr style={{ background: '#141414', color: '#a0a0a0', fontWeight: '600' }}>
                <SortableTh label="N°" sortKey="seq" sort={tkSort} onSort={tkToggle} style={{ padding: '0.85rem' }} />
                <SortableTh label="Participant" sortKey="participant" sort={tkSort} onSort={tkToggle} style={{ padding: '0.85rem' }} />
                <SortableTh label="N° inscription" sortKey="reg_no" sort={tkSort} onSort={tkToggle} style={{ padding: '0.85rem' }} />
                <SortableTh label="Code billet" sortKey="ticket_code" sort={tkSort} onSort={tkToggle} style={{ padding: '0.85rem' }} />
                <SortableTh label="Catégorie" sortKey="cat_name" sort={tkSort} onSort={tkToggle} style={{ padding: '0.85rem' }} />
                <SortableTh label="Personnes" sortKey="people" sort={tkSort} onSort={tkToggle} style={{ padding: '0.85rem' }} />
                <SortableTh label="Table" sortKey="table_label" sort={tkSort} onSort={tkToggle} style={{ padding: '0.85rem' }} />
                <SortableTh label="Total" sortKey="total" sort={tkSort} onSort={tkToggle} style={{ padding: '0.85rem' }} />
                <SortableTh label="Statut" sortKey="status" sort={tkSort} onSort={tkToggle} style={{ padding: '0.85rem' }} />
              </tr>
            </thead>
            <tbody>
              {ticketSorted.map((t) => (
                <tr key={t.id} style={{ borderBottom: '1px solid #2a2a2a' }}>
                  <td style={{ padding: '0.85rem', color: 'var(--text-muted)' }}>{t.seq}</td>
                  <td style={{ padding: '0.85rem', fontWeight: 600 }}>{t.participant}</td>
                  <td style={{ padding: '0.85rem' }}>{t.reg_no ?? '—'}</td>
                  <td style={{ padding: '0.85rem' }}>
                    <code style={{ fontSize: '0.78rem', background: '#2a2a2a', padding: '0.15rem 0.45rem', borderRadius: '4px', color: '#d4af37' }}>{t.ticket_code}</code>
                  </td>
                  <td style={{ padding: '0.85rem' }}>{t.cat_name}</td>
                  <td style={{ padding: '0.85rem' }}>{t.people}</td>
                  <td style={{ padding: '0.85rem' }}>N°{t.table_label}</td>
                  <td style={{ padding: '0.85rem' }}>₣ {Number(t.total || 0).toLocaleString('fr-FR')}</td>
                  <td style={{ padding: '0.85rem' }}>
                    <span className={`badge ${t.status === 'active' ? 'badge-success' : t.status === 'pending' ? 'badge-warning' : t.status === 'used' || t.status === 'redeemed' ? 'badge-info' : 'badge-muted'}`}>
                      {{ active: 'Actif', pending: 'En attente', used: 'Utilisé', redeemed: 'Utilisé' }[t.status] || t.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

