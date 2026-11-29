// Lecture / écriture Excel (xlsx chargé à la demande pour ne pas alourdir l'application)

async function loadXLSX() {
  const mod = await import('xlsx')
  return mod.default || mod
}

/** Normalise une clé de colonne : sans accents, minuscules, sans espaces superflus. */
export function normalizeKey(key) {
  return String(key || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function pick(row, names) {
  for (const n of names) {
    if (row[n] !== undefined && row[n] !== '') return row[n]
  }
  return ''
}

/** Cherche la première colonne dont le nom contient l'un des fragments. */
function pickContains(row, fragments) {
  for (const [k, v] of Object.entries(row)) {
    if (v !== '' && fragments.some(f => k.includes(f))) return v
  }
  return ''
}

/** Lit un fichier Excel (.xlsx/.xls) et renvoie les lignes normalisées. */
export async function parseExcelFile(file) {
  const XLSX = await loadXLSX()
  const buffer = await file.arrayBuffer()
  const workbook = XLSX.read(buffer, { type: 'array' })
  const sheet = workbook.Sheets[workbook.SheetNames[0]]
  const raw = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false })

  return raw.map((r, index) => {
    const row = {}
    for (const [k, v] of Object.entries(r)) row[normalizeKey(k)] = typeof v === 'string' ? v.trim() : v

    return {
      line: index + 2, // ligne Excel (1 = en-tête)
      last_name: pick(row, ['nom', 'nom de famille', 'name', 'last name', 'lastname']),
      first_name: pick(row, ['prenom', 'prenoms', 'first name', 'firstname']),
      email: pick(row, ['email', 'e mail', 'mail', 'courriel']),
      phone: pick(row, ['telephone', 'tel', 'phone', 'mobile', 'numero']),
      company: pick(row, ['tribu', 'company', 'societe', 'organisation', 'groupe']),
      category: pick(row, ['categorie', 'category', 'type de billet', 'billet']),
      person_type: pick(row, ['type', 'type de personne', 'qualite']),
      table: pick(row, ['numero de table', 'table number', 'n table', 'n de table', 'no de table', 'table']) || pickContains(row, ['table']),
      notes: pick(row, ['notes', 'remarques', 'commentaire', 'observation'])
    }
  }).filter(r => r.last_name || r.first_name || r.phone)
}

/** Télécharge un modèle Excel prêt à remplir. */
export async function downloadGuestTemplate() {
  const XLSX = await loadXLSX()
  const rows = [
    {
      Nom: 'KOUASSI',
      'Prénom': 'Awa',
      Email: 'awa.kouassi@example.com',
      'Téléphone': '0700000001',
      Tribu: 'Tribu Akan',
      'Catégorie': 'Premium Seul',
      Type: 'Participant',
      'N° de table': '',
      Notes: ''
    },
    {
      Nom: 'YAO',
      'Prénom': 'Serge',
      Email: '',
      'Téléphone': '0700000002',
      Tribu: 'Tribu Baoulé',
      'Catégorie': 'Premium Couple',
      Type: 'Invité',
      'N° de table': '',
      Notes: 'Table près de la scène'
    }
  ]
  const sheet = XLSX.utils.json_to_sheet(rows)
  sheet['!cols'] = [{ wch: 16 }, { wch: 14 }, { wch: 26 }, { wch: 16 }, { wch: 18 }, { wch: 18 }, { wch: 14 }, { wch: 12 }, { wch: 26 }]
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Participants')
  XLSX.writeFile(book, 'modele-participants.xlsx')
}
