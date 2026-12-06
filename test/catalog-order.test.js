import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolveCatalogType, sortCatalogProducts } from '../src/lib/catalogOrder.js'

const product = (id, category, date, extra = {}) => ({ id, category, catalogCreatedAt: date, ...extra })
const ids = rows => rows.map(row => row.id)

test('catálogo agrupa categorias e ordena cada grupo do lançamento mais recente ao mais antigo', () => {
  const rows = [
    product('outro', 'outros', '2026-12-06'),
    product('brinco', 'brincos', '2026-12-05'),
    product('rpg-antigo', 'rpg', '2026-01-01'),
    product('action-antiga', 'action figures', '2025-01-01', { sort_order: 1 }),
    product('chaveiro', 'chaveiros', '2026-12-05'),
    product('rpg-novo', 'rpg', '2026-12-03'),
    product('action-nova', 'action figures', '2026-12-01', { sort_order: 1000 }),
  ]
  const original = ids(rows)
  assert.deepEqual(ids(sortCatalogProducts(rows)), ['action-nova', 'action-antiga', 'rpg-novo', 'rpg-antigo', 'chaveiro', 'brinco', 'outro'])
  assert.deepEqual(ids(rows), original)
})

test('categoria explícita tem prioridade sobre classificação inferida e aceita nomes antigos', () => {
  for (const [category, expected] of [['Action Figure','action'], ['Miniaturas RPG','rpg'], ['Chaveiro','chaveiros'], ['Brinco','brincos'], ['Outros','outros']]) {
    assert.equal(resolveCatalogType({ category, _typeLabel: 'Miniatura RPG Action Figure' }), expected)
  }
  assert.equal(resolveCatalogType({ _typeLabel: 'Action Figure' }), 'action')
  assert.equal(resolveCatalogType({ _typeLabel: 'Miniatura RPG' }), 'rpg')
  assert.equal(resolveCatalogType({}), 'outros')
})

test('datas iguais mantêm ordem anterior e datas ausentes ou inválidas ficam no final do grupo', () => {
  const rows = [product('sem-data','rpg',null), product('igual-a','rpg','2026-12-01'), product('invalida','rpg','invalid'), product('igual-b','rpg','2026-12-01'), product('nova','rpg','2026-12-02')]
  assert.deepEqual(ids(sortCatalogProducts(rows)), ['nova','igual-a','igual-b','sem-data','invalida'])
  assert.deepEqual(sortCatalogProducts([]), [])
})

test('ordem é aplicada apenas à lista de catálogo antes dos filtros e da grade', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
  const catalog = readFileSync(new URL('../src/pages/CatalogPage.jsx', import.meta.url), 'utf8')
  assert.match(app, /catalogCreatedAt: row\?\.created_at \?\? null/)
  assert.match(app, /const catalogoItems = React\.useMemo\([\s\S]*?sortCatalogProducts\(allCatalogItems\.filter/)
  assert.match(app, /<CatalogPage\s+items=\{catalogoItems\}/)
  assert.match(catalog, /return products\.filter\(/)
  assert.match(catalog, /products=\{filtered\}/)
})
