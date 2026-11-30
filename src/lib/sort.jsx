import React, { useMemo, useState } from 'react'

/** Détecte le type d'une colonne à partir des valeurs. */
function detectType(rows, key) {
  const sample = rows.map(r => r?.[key]).filter(v => v !== null && v !== undefined && v !== '')
  if (sample.length === 0) return 'text'
  if (sample.every(v => typeof v === 'number' || /^-?\d+([.,]\d+)?$/.test(String(v)))) return 'number'
  if (sample.every(v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v))) return 'date'
  return 'text'
}

export function sortRows(rows, sort, types = {}) {
  if (!sort?.key) return rows
  const dir = sort.dir === 'desc' ? -1 : 1
  const type = types[sort.key] || detectType(rows, sort.key)

  return [...rows].sort((a, b) => {
    const va = a?.[sort.key]
    const vb = b?.[sort.key]

    if (type === 'number') {
      const na = va === null || va === undefined || va === '' ? -Infinity : Number(va)
      const nb = vb === null || vb === undefined || vb === '' ? -Infinity : Number(vb)
      return (na - nb) * dir
    }

    if (type === 'date') {
      const da = va ? new Date(va).getTime() : -Infinity
      const db = vb ? new Date(vb).getTime() : -Infinity
      return (da - db) * dir
    }

    const sa = String(va ?? '')
    const sb = String(vb ?? '')
    return sa.localeCompare(sb, 'fr', { sensitivity: 'base', numeric: true }) * dir
  })
}

/** État de tri + lignes triées. */
export function useSortable(rows, initialSort = { key: null, dir: 'asc' }, types = {}) {
  const [sort, setSort] = useState(initialSort)

  const toggleSort = (key) => {
    setSort(current => current.key === key
      ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
      : { key, dir: 'asc' })
  }

  const sorted = useMemo(() => sortRows(rows, sort, types), [rows, sort, types])

  return { sorted, sort, toggleSort }
}

/** En-tête de colonne cliquable avec triangles de tri. */
export function SortableTh({ label, sortKey, sort, onSort, align = 'left', style, title }) {
  const active = sort?.key === sortKey
  return (
    <th
      onClick={() => onSort(sortKey)}
      title={title || 'Trier'}
      style={{
        cursor: 'pointer',
        userSelect: 'none',
        textAlign: align,
        whiteSpace: 'nowrap',
        ...style
      }}
    >
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <span>{label}</span>
        {active ? (
          <span style={{ fontSize: '0.7em', lineHeight: 1 }}>{sort.dir === 'asc' ? '▲' : '▼'}</span>
        ) : (
          <span style={{ fontSize: '0.62em', lineHeight: 1, opacity: 0.35 }}>▲▼</span>
        )}
      </span>
    </th>
  )
}

export default SortableTh
