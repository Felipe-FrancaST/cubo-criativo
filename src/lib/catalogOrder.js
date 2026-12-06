const CATEGORY_PRIORITY = Object.freeze({ action: 0, rpg: 1, chaveiros: 2, brincos: 3, outros: 4 })

function normalizeText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
}

// Categorias explícitas prevalecem sobre inferências por nome ou tags.
export function resolveCatalogType(product) {
  const category = normalizeText(product?.category)
  if (category === 'chaveiros' || category === 'chaveiro') return 'chaveiros'
  if (category === 'brincos' || category === 'brinco') return 'brincos'
  if (['action figures', 'action figure', 'action', 'figure action'].includes(category)) return 'action'
  if (['rpg', 'miniatura', 'miniaturas', 'miniatura rpg', 'miniaturas rpg'].includes(category)) return 'rpg'
  if (['outro', 'outros'].includes(category)) return 'outros'
  // Compatibilidade com produtos antigos sem uma categoria reconhecida.
  const typeLabel = normalizeText(product?._typeLabel)
  if (typeLabel.includes('rpg')) return 'rpg'
  if (typeLabel.includes('action')) return 'action'
  return 'outros'
}

function launchTimestamp(product) {
  const date = product?.catalogCreatedAt
  const timestamp = date ? Date.parse(date) : NaN
  return Number.isFinite(timestamp) ? timestamp : -Infinity
}

export function sortCatalogProducts(products) {
  // Não muta o array compartilhado com outras vitrines.
  return [...products].sort((a, b) => {
    const priority = CATEGORY_PRIORITY[resolveCatalogType(a)] - CATEGORY_PRIORITY[resolveCatalogType(b)]
    if (priority !== 0) return priority
    const aDate = launchTimestamp(a)
    const bDate = launchTimestamp(b)
    // Datas iguais ou ausentes conservam a ordem anterior (sort estável).
    return aDate === bDate ? 0 : aDate > bDate ? -1 : 1
  })
}
