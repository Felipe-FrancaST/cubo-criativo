import { vipGalleryPayload } from './vipGallery.js'
import { vipItemStorage } from './vipItemCategory.js'

export function vipOptionEditPayload(body) {
  const title = String(body?.title ?? '').trim()
  const cycle = String(body?.cycle_key ?? '').trim()
  const sort = Number(body?.sort_order)
  if (title.length < 2) throw new Error('Informe um nome válido para a peça.')
  if (cycle && !/^\d{4}-(0[1-9]|1[0-2])$/.test(cycle)) throw new Error('Informe um ciclo válido.')
  if (body?.sort_order === '' || body?.sort_order == null || !Number.isSafeInteger(sort) || sort < 0 || sort > 2147483647) throw new Error('Informe uma ordem inteira não negativa.')
  return {
    title,
    description: String(body?.description ?? '').trim(),
    cycle_key: cycle || null,
    sort_order: sort,
    ...vipItemStorage(body?.item_type),
    ...vipGalleryPayload(body?.gallery_images),
  }
}
