import React, { useEffect, useState } from 'react'
import { supabasePublic } from '../lib/supabasePublic'

export default function TicketPublic() {
  const params = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '')
  const pathCode = typeof window !== 'undefined' && window.location.pathname.startsWith('/t/')
    ? decodeURIComponent(window.location.pathname.slice(3))
    : ''
  const code = params.get('code') || pathCode

  const [ticket, setTicket] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    ;(async () => {
      if (!code) {
        setError('Lien incomplet : code billet manquant.')
        setLoading(false)
        return
      }
      const { data, error: rpcError } = await supabasePublic.rpc('public_ticket', { p_code: code })
      if (!alive) return
      if (rpcError) setError(rpcError.message)
      else if (!data?.ok) setError(data?.message || 'Billet introuvable.')
      else setTicket(data)
      setLoading(false)
    })()
    return () => { alive = false }
  }, [code])

  const card = {
    background: '#fff',
    border: '1px solid #E3E9F7',
    borderRadius: 16,
    padding: '1.1rem',
    boxShadow: '0 4px 18px rgba(1,11,38,0.06)'
  }

  return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(160deg,#010B26 0%,#011A43 45%,#0a1f4d 100%)', padding: '1rem', fontFamily: "'Segoe UI', system-ui, sans-serif" }}>
      <div style={{ maxWidth: 460, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
        <div style={{ textAlign: 'center', padding: '0.75rem 0 0.25rem' }}>
          <div style={{ fontSize: '1.6rem' }}>🎫</div>
          <h1 style={{ color: '#fff', fontSize: '1.15rem', margin: '0.25rem 0' }}>Votre billet</h1>
        </div>

        {loading && <div style={{ ...card, textAlign: 'center', color: '#5A6B8C' }}>Chargement…</div>}

        {!loading && error && (
          <div style={{ ...card, textAlign: 'center' }}>
            <div style={{ fontSize: '1.6rem' }}>⚠️</div>
            <p style={{ color: '#b81a1a', margin: '0.4rem 0 0', fontSize: '0.95rem' }}>{error}</p>
          </div>
        )}

        {ticket && (
          <div style={card}>
            <div style={{ textAlign: 'center', borderBottom: '1px dashed #E3E9F7', paddingBottom: '0.6rem', marginBottom: '0.6rem' }}>
              <div style={{ fontWeight: 700, color: '#011A43', fontSize: '1rem' }}>{ticket.event_name}</div>
              <div style={{ color: '#5A6B8C', fontSize: '0.82rem' }}>
                {ticket.event_date ? new Date(ticket.event_date + 'T00:00:00').toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' }) : ''}
                {ticket.event_venue ? ' · ' + ticket.event_venue : ''}
              </div>
            </div>

            <div style={{ textAlign: 'center', marginBottom: '0.5rem' }}>
              <div style={{ fontSize: '1.05rem', fontWeight: 700, color: '#011A43' }}>
                {String(ticket.last_name || '').toUpperCase()} {ticket.first_name || ''}
              </div>
              <div style={{ color: '#5A6B8C', fontSize: '0.85rem' }}>
                {ticket.category}{ticket.people_count > 1 ? ` · ${ticket.people_count} personnes` : ''} · Table n°{String(ticket.table_number || '—').padStart(3, '0')}
              </div>
              {ticket.reg_no && <div style={{ color: '#8A97B3', fontSize: '0.78rem', marginTop: '0.15rem' }}>Inscription n°{ticket.reg_no}</div>}
            </div>

            {ticket.image ? (
              <img src={ticket.image} alt="QR code du billet" style={{ width: '100%', borderRadius: 12, border: '1px solid #E3E9F7', background: '#fff' }} />
            ) : (
              <div style={{ textAlign: 'center', color: '#8A97B3', padding: '1rem', border: '1px dashed #E3E9F7', borderRadius: 12 }}>
                Le QR code n'est pas encore disponible. Contactez l'organisation.
              </div>
            )}

            {ticket.image && (
              <a
                className="btn btn-gold"
                href={ticket.image}
                download={'billet-' + ticket.code + '.png'}
                style={{ display: 'block', textAlign: 'center', marginTop: '0.8rem', padding: '0.75rem' }}
              >
                ⬇️ Télécharger le billet
              </a>
            )}

            <div style={{ marginTop: '0.7rem', textAlign: 'center', fontSize: '0.78rem', color: '#8A97B3' }}>
              Code : {ticket.code}
              {ticket.status === 'pending' && <div style={{ color: '#c99700', marginTop: '0.2rem' }}>En attente de validation par l'organisation</div>}
              {ticket.status === 'used' && <div style={{ color: '#1a5a8a', marginTop: '0.2rem' }}>Billet déjà utilisé</div>}
            </div>
          </div>
        )}

        <p style={{ textAlign: 'center', color: '#6E80A6', fontSize: '0.72rem', margin: '0.5rem 0 1rem' }}>
          EVEN MANAGER · billet officiel
        </p>
      </div>
    </div>
  )
}
