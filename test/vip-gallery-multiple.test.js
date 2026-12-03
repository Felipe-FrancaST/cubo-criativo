import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { vipGalleryImages, vipGalleryPayload, VIP_MAX_PHOTOS } from '../shared/vipGallery.js'
import { vipItemStorage } from '../shared/vipItemCategory.js'
const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

test('cada categoria mantém várias fotos, ordem e capa sem alterar a vaga', () => {
  for (const category of ['miniature', 'boss', 'construction']) {
    const piece = { ...vipItemStorage(category), ...vipGalleryPayload(['/back.webp', '/front.webp', '/side.webp']) }
    assert.equal(piece.image_url, '/back.webp')
    assert.deepEqual(vipGalleryImages(piece), ['/back.webp', '/front.webp', '/side.webp'])
    assert.equal(piece.item_type, category === 'miniature' ? 'miniature' : 'boss')
  }
})
test('galeria antiga com capa única e fotos duplicadas continuam funcionando', () => {
  assert.deepEqual(vipGalleryImages({ image_url: '/cover.webp' }), ['/cover.webp'])
  assert.deepEqual(vipGalleryImages({ image_url: ' /a ', gallery_images: ['/a', '/b', null, 123, ''] }), ['/a', '/b'])
  assert.deepEqual(vipGalleryImages({ gallery_images: ['/a', '/b'] }), ['/a', '/b'])
  assert.deepEqual(vipGalleryImages(null), [])
  assert.deepEqual(vipGalleryImages({ image_url: '/a', gallery_images: 'invalid' }), ['/a'])
})
test('aceita 12 fotos e recusa excesso ou entradas inválidas sem descartar silenciosamente', () => {
  const photos = Array.from({ length: VIP_MAX_PHOTOS }, (_, i) => `/photo-${i}`)
  assert.deepEqual(vipGalleryPayload(photos).gallery_images, photos)
  for (const bad of [[], null, [''], [null], [...photos, '/extra']]) assert.throws(() => vipGalleryPayload(bad))
})
test('API de cadastro não possui fallback que elimina galeria; edição só modifica fotos e exige gerente', () => {
  const api = source('api/admin.js')
  const create = api.split('async function handleVipCreateOption')[1].split('async function handleVipUpdateGallery')[0]
  const edit = api.split('async function handleVipUpdateGallery')[1].split('async function handleVipDeleteOption')[0]
  assert.match(create, /\.insert\(payload\)[\s\S]*\.select\('[^']*gallery_images/)
  assert.doesNotMatch(create, /fallbackPayload|delete .*gallery_images/)
  assert.match(edit, /requireAdmin\(req, ADMIN_LEVEL\.MANAGER\)/)
  assert.match(edit, /\.update\(photos\)\.eq\('id', id\)/)
  assert.match(edit, /vipGalleryPayload\(body\?\.gallery_images\)/)
  assert.match(api, /action === 'vip-update-gallery'/)
  assert.match(api.split('async function fetchVipMiniLibrary')[1].split('function groupVipCyclesFromLibrary')[0], /image_url,gallery_images/)
  assert.match(source('server/api_handlers/vip-cycle.js'), /image_url,gallery_images/)
})
test('cadastro e edição usam o seletor múltiplo sem truncar a seleção e preservam a ordem', () => {
  const admin = source('src/pages/admin/vip/AdminVipSection.jsx')
  const picker = source('src/pages/admin/vip/VipPhotoEditor.jsx')
  assert.match(admin, /<VipPhotoPicker entries=\{vipMiniFiles\}/)
  assert.match(admin, /<VipPhotoEditor/)
  assert.match(picker, /accept="image\/\*" multiple/)
  assert.match(picker, /onChange\(\[\.\.\.entries, \.\.\.files\]\)/)
  assert.match(picker, /onDragStart=/)
  assert.match(picker, /onDrop=/)
  assert.match(source('src/pages/AdminOrdersPage.jsx'), /body: JSON\.stringify\(\{ \.\.\.fields, id: item\.id, gallery_images: urls \}\)/)
})
test('página pública exibe uma peça por card, foto selecionada e navegação independente', () => {
  const page = source('src/pages/VipRpgPage.jsx')
  const card = source('src/components/vip-area/VipCollectionCard.jsx')
  const modal = source('src/components/vip-area/VipGalleryModal.jsx')
  assert.match(page, /visibleCollection\.map\(\(item, index\) => <VipCollectionCard/)
  assert.match(page, /initialIndex=\{previewPhoto\}/)
  assert.match(card, /onPreview\(item, current\)/)
  assert.match(card, /src=\{images\[current\]\}/)
  assert.match(modal, /!collectionPreview && canBrowse &&/)
  assert.match(modal, /mobileLayout=\{collectionPreview \? "fullscreen"/)
  assert.match(modal, /aria-label="Próxima peça"/)
  assert.match(modal, /onPointerUp=/)
})
test('migração é aditiva e não sobrescreve galerias anteriores', () => {
  const sql = source('supabase/migrations/20261202_vip_galeria.sql')
  assert.match(sql, /add column if not exists gallery_images text\[\]/)
  assert.doesNotMatch(sql, /\b(update|delete|drop)\s/i)
})
