/** Famille de catégorie : « Premium Seul », « Premium Couple » -> « premium ». */
export function categoryGroup(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s*[-–(]?\s*(seul|seule|couple|duo)\s*\)?\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Libellé lisible d'une famille : « Premium Seul » -> « Premium ». */
export function groupLabel(name) {
  const raw = String(name || '').replace(/\s*[-–(]?\s*(seul|seule|couple|duo)\s*\)?\s*$/i, '').trim()
  return raw || name || 'Sans catégorie'
}
