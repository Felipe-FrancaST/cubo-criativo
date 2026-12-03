import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { vipOptionEditPayload } from '../shared/vipOptionEdit.js'
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const body = { id: 'piece-1', title: ' Torre ', description: ' Pedra ', cycle_key: '2026-12', item_type: 'construction', sort_order: 0, gallery_images: ['/back.webp', '/front.webp'] }

test('edita todos os campos e preserva ordem das imagens, construção ocupa vaga boss', () => {
  assert.deepEqual(vipOptionEditPayload(body), { title: 'Torre', description: 'Pedra', cycle_key: '2026-12', sort_order: 0, item_type: 'boss', display_type: 'construction', image_url: '/back.webp', gallery_images: ['/back.webp', '/front.webp'] })
  assert.equal(vipOptionEditPayload({...body, item_type: 'miniature', cycle_key: ''}).cycle_key, null)
  assert.equal(vipOptionEditPayload({...body, item_type: 'miniature'}).display_type, null)
})
test('validação recusa dados inválidos e não aceita substituição de id ou active', () => {
  for (const fields of [{title: ''}, {cycle_key:'2026-13'}, {sort_order: -1}, {sort_order: 1.5}, {sort_order: ''}, {item_type:'invalid'}, {gallery_images: []}]) assert.throws(() => vipOptionEditPayload({...body, ...fields}))
  const patch = vipOptionEditPayload({...body, active: false})
  assert.equal(Object.hasOwn(patch, 'id'), false)
  assert.equal(Object.hasOwn(patch, 'active'), false)
})

// Execute the actual route bodies with a fake Supabase client (no production access).
const api = read('api/admin.js')
const routes = api.slice(api.indexOf('async function vipOptionHasSelections'), api.indexOf('async function handleVipControl'))
function harness({ selected = false, missing = false, denied = false, selectionError = false, currentType = 'boss', currentCycle = '2026-12' } = {}) {
  const writes = []
  const sb = { from(table) {
    let operation = 'read'
    const query = {
      select() { return this }, eq() { return this }, contains(column, value) { assert.equal(table, 'vip_mini_selections'); assert.equal(column, 'selected_option_ids'); assert.deepEqual(value, [body.id]); return this },
      limit() { return Promise.resolve(selectionError ? {error: {code:'other'}} : {data: selected ? [{user_id:'subscriber'}] : []}) },
      update(patch) { operation = 'update'; writes.push({operation, patch}); return this },
      delete() { operation = 'delete'; writes.push({operation}); return this },
      maybeSingle() { return Promise.resolve({ data: missing ? null : { id: body.id, item_type: currentType, cycle_key: currentCycle } }) },
    }
    return query
  } }
  const handlers = new Function('requireAdmin', 'ADMIN_LEVEL', 'readJsonBody', 'supabaseAdmin', 'vipOptionEditPayload', routes + '\nreturn {handleVipUpdateOption,handleVipDeleteOption}')(
    async () => denied ? {ok:false,status:403,error:'Forbidden'} : {ok:true}, {MANAGER:2}, async req => req.body, () => sb, vipOptionEditPayload)
  async function request(handler, data = body, method = 'POST') {
    const res = { status(code) {this.code=code;return this}, json(data) {this.data=data;return this} }
    await handlers[handler]({method,body:data},res)
    return res
  }
  return {writes,request}
}
test('API atualiza uma peça existente mantendo o mesmo ID e permite editar fotos já escolhidas', async () => {
  const h = harness({selected:true})
  assert.equal((await h.request('handleVipUpdateOption')).code, 200)
  assert.deepEqual(h.writes, [{operation:'update', patch:vipOptionEditPayload(body)}])
})
test('API impede alterar vaga ou ciclo de peça já escolhida por assinantes', async () => {
  for (const data of [{...body,item_type:'miniature'}, {...body,cycle_key:'2027-01'}]) {
    const h = harness({selected:true})
    assert.equal((await h.request('handleVipUpdateOption',data)).code,409)
    assert.deepEqual(h.writes,[])
  }
})
test('exclui peça não escolhida e bloqueia exclusão quando há referência ou falha de consulta', async () => {
  const allowed = harness()
  assert.equal((await allowed.request('handleVipDeleteOption')).code,200)
  assert.deepEqual(allowed.writes,[{operation:'delete'}])
  const protectedItem = harness({selected:true})
  assert.equal((await protectedItem.request('handleVipDeleteOption')).code,409)
  assert.deepEqual(protectedItem.writes,[])
  const failed = harness({selectionError:true})
  await assert.rejects(failed.request('handleVipDeleteOption'), /verificar as escolhas/)
  assert.deepEqual(failed.writes,[])
})
test('permissão de gerente, método POST e item inexistente são verificados', async () => {
  const h = harness({denied:true})
  for (const route of ['handleVipUpdateOption','handleVipDeleteOption']) {
    assert.equal((await h.request(route)).code,403)
    assert.equal((await h.request(route,body,'GET')).code,405)
  }
  assert.deepEqual(h.writes,[])
  const missing = harness({missing:true})
  assert.equal((await missing.request('handleVipUpdateOption')).code,404)
  assert.equal((await missing.request('handleVipDeleteOption')).code,404)
})
test('todos os cards filtrados têm edição e exclusão com confirmação, sem limite de 18', () => {
  const section = read('src/pages/admin/vip/AdminVipSection.jsx')
  const editor = read('src/pages/admin/vip/VipPhotoEditor.jsx')
  const page = read('src/pages/AdminOrdersPage.jsx')
  assert.match(section, /libraryItems\.map[\s\S]*setPhotoEditor\(item\)[\s\S]*setDeleteEditor\(item\)/)
  assert.doesNotMatch(section, /\.slice\(0, 18\)/)
  assert.match(editor, /onSave\(item, entries, fields\)/)
  assert.match(editor, /await onDelete\(item\)/)
  assert.match(page, /vip-update-option/)
  assert.match(page, /selected_ids: \(prev.selected_ids \|\| \[\]\).filter/)
  assert.match(api, /action === 'vip-update-option'/)
})
