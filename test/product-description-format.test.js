import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { normalizeProductDescription } from '../src/lib/productDescription.js'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('preserva parágrafos, linhas em branco, espaços, tabulações e acentos', () => {
  const description = '  Peça em resina.\n\nPintura manual.\n  Altura: 15 cm\n\tAcabamento especial.\n'
  assert.equal(normalizeProductDescription(description), description)
})

test('normaliza quebras do Windows e mantém o tratamento de registros vazios antigos', () => {
  assert.equal(normalizeProductDescription('Linha 1\r\n\r\nLinha 2\rLinha 3'), 'Linha 1\n\nLinha 2\nLinha 3')
  for (const value of [null, undefined, '', ' \n\t ', ' EMPTY ']) assert.equal(normalizeProductDescription(value), '')
})

test('admin salva a descrição formatada e valida o conteúdo sem espaços externos', () => {
  const admin = read('src/pages/admin/products/AdminProductsSection.jsx')
  assert.match(admin, /const description = String\(form\.description \|\| ''\)\.replace\(/)
  assert.match(admin, /if \(description\.trim\(\)\.length < 10\)/)
  assert.match(admin, /const payload = \{\s*name,\s*slug,\s*description,/)
})

test('catálogo mantém texto original, SEO continua compacto e a descrição é exibida como texto', () => {
  const app = read('src/App.jsx')
  assert.match(app, /descricao: normalizeProductDescription\(row\?\.description\)/)
  assert.match(app, /const descRaw = String\(found\?\.descricao \|\| ''\)\s*\.replace\(/)
  assert.match(read('src/pages/ProductPage.jsx'), /<p>\{product\.descricao\}<\/p>/)
  assert.match(read('src/styles/product-page.css'), /\.product-copy-card p \{[^}]*white-space: pre-wrap/)
  assert.match(read('src/styles/commerce.css'), /\.product-card-description > p \{[^}]*white-space: pre-wrap/)
  assert.match(read('src/styles/commerce.css'), /\.account-favorite p \{[^}]*white-space: pre-wrap/)
})
