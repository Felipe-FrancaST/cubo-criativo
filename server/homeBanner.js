import { randomUUID } from 'node:crypto'
import { supabaseAdmin } from './supabase.js'
import { requireAdmin, ADMIN_LEVEL } from './admin/adminAuth.js'

import { BUCKET, CONFIG_PATH, DEFAULT_BANNER, missingStorageObject, resolvePublicBanner, readAdminBanner, downloadBannerDirect, storageErrorDetail } from './homeBannerRead.js'
export { DEFAULT_BANNER } from './homeBannerRead.js'
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
export const MAX_BANNER_BYTES = 8 * 1024 * 1024
export function validBannerUrl(value, origin = process.env.SUPABASE_URL) {
  if (Object.values(DEFAULT_BANNER).includes(value)) return true
  try {
    const url = new URL(value)
    return (
      url.origin === new URL(origin).origin &&
      /^\/storage\/v1\/object\/public\/site-assets\/home-banners\/[a-f0-9-]+\.(jpg|png|webp)$/.test(
        url.pathname
      ) &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password
    )
  } catch {
    return false
  }
}
function permitsMime(allowed, mime) {
  return !Array.isArray(allowed) || allowed.length === 0 ||
    allowed.some((type) => type === mime || type === '*/*' || type === `${mime.split('/')[0]}/*`)
}

async function ensureBucket(sb, requiredMime) {
  const { data, error } = await sb.storage.getBucket(BUCKET)
  if (data) {
    if (!data.public)
      throw new Error('O bucket site-assets precisa ser público para exibir os banners.')
    const allowed = data.allowed_mime_types ?? data.allowedMimeTypes
    if (!permitsMime(allowed, requiredMime)) {
      if (requiredMime !== 'application/json') {
        throw new Error(`O bucket site-assets não permite imagens ${requiredMime}. Confira os tipos permitidos no Storage.`)
      }
      // Instalações antigas podem aceitar somente imagens. Acrescenta apenas o
      // formato da configuração, preservando os demais tipos e o limite atual.
      const options = { public: data.public, allowedMimeTypes: [...allowed, requiredMime] }
      const limit = data.file_size_limit ?? data.fileSizeLimit
      if (limit != null) options.fileSizeLimit = limit
      const updated = await sb.storage.updateBucket(BUCKET, options)
      if (updated.error) throw updated.error
    }
    return
  }
  if (error && !missingStorageObject(error)) throw error
  const created = await sb.storage.createBucket(BUCKET, {
    public: true,
    fileSizeLimit: MAX_BANNER_BYTES,
    allowedMimeTypes: [...Object.keys(TYPES), 'application/json'],
  })
  if (created.error) {
    if (!/already exists|duplicate/i.test(created.error.message || '')) throw created.error
    // Outra requisição pode ter criado o bucket entre a leitura e a criação.
    const existing = await sb.storage.getBucket(BUCKET)
    if (existing.error || !existing.data) throw existing.error || created.error
    if (!existing.data.public || !permitsMime(existing.data.allowed_mime_types ?? existing.data.allowedMimeTypes, requiredMime)) {
      throw new Error('A configuração do bucket mudou. Tente novamente.')
    }
  }
}
function adminBannerFailure(res, stage, error) {
  const { status, code, message } = storageErrorDetail(error)
  const detail = [message || 'O armazenamento não retornou detalhes da falha.', status ? `HTTP ${status}` : '', code].filter(Boolean).join(' — ').slice(0, 400)
  console.error('[home-banner/admin]', stage, status || '', code || error?.name || '', detail)
  const messages = {
    read: 'Não foi possível carregar a configuração atual dos banners.',
    bucket: 'Não foi possível preparar o armazenamento dos banners.',
    upload: 'Não foi possível autorizar o envio da imagem.',
    save: 'Não foi possível gravar a configuração dos banners.',
  }
  return res.status(503).json({ error: `${messages[stage]} ${detail}`, stage })
}
async function body(req) {
  if (typeof req.body === 'string') return JSON.parse(req.body)
  return req.body || {}
}
export async function handlePublicHomeBanner(req, res, { getClient = supabaseAdmin, downloadFallback = getClient === supabaseAdmin ? downloadBannerDirect : undefined } = {}) {
  if (req.method !== 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  res.setHeader('Cache-Control', 'no-store')
  // A home é capaz de exibir o banner alternativo mesmo quando o storage falha.
  return res.status(200).json(await resolvePublicBanner(getClient, undefined, { downloadFallback }))
}
export async function handleAdminHomeBanner(
  req,
  res,
  { authorize = requireAdmin, getClient = supabaseAdmin, downloadFallback = getClient === supabaseAdmin ? downloadBannerDirect : undefined } = {}
) {
  if (!['GET', 'POST'].includes(req.method))
    return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authorize(req, ADMIN_LEVEL.MANAGER)
  if (!auth.ok)
    return res.status(auth.status || 403).json({ error: auth.error })
  res.setHeader('Cache-Control', 'no-store')
  let sb
  try { sb = getClient() }
  catch (error) { return adminBannerFailure(res, 'read', error) }
  if (req.method === 'GET') {
    try { return res.status(200).json({ banner: await readAdminBanner(sb, { downloadFallback }) }) }
    catch (error) { return adminBannerFailure(res, 'read', error) }
  }
  let payload
  try { payload = await body(req) }
  catch { return res.status(400).json({ error: 'Solicitação inválida.' }) }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    return res.status(400).json({ error: 'Solicitação inválida.' })
  if (payload.operation === 'upload') {
    const extension = Object.hasOwn(TYPES, payload.contentType)
      ? TYPES[payload.contentType]
      : null
    if (
      !extension ||
      !Number.isInteger(payload.size) ||
      payload.size <= 0 ||
      payload.size > MAX_BANNER_BYTES
    )
      return res
        .status(400)
        .json({ error: 'Envie JPG, PNG ou WebP de até 8 MB.' })
    try { await ensureBucket(sb, payload.contentType) }
    catch (error) { return adminBannerFailure(res, 'bucket', error) }
    const path = `home-banners/${randomUUID()}.${extension}`
    try {
      const result = await sb.storage.from(BUCKET).createSignedUploadUrl(path)
      if (result.error) throw result.error
      if (!result.data?.token) throw new Error('O Storage não retornou a autorização de envio.')
      return res.status(200).json({
        path,
        token: result.data.token,
        bucket: BUCKET,
        publicUrl: sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl,
      })
    } catch (error) { return adminBannerFailure(res, 'upload', error) }
  }
  if (payload.operation !== 'save')
    return res.status(400).json({ error: 'Operação inválida.' })
  // Permit existing legacy values only if unchanged; new values must be our uploaded images.
  let previous
  try { previous = await readAdminBanner(sb, { downloadFallback }) }
  catch (error) { return adminBannerFailure(res, 'read', error) }
  const config = {}
  for (const key of ['image_url', 'mobile_image_url']) {
    const value = String(payload[key] || DEFAULT_BANNER[key]).trim()
    if (!validBannerUrl(value) && value !== previous[key])
      return res
        .status(400)
        .json({ error: 'Escolha uma imagem enviada pelo painel.' })
    config[key] = value
  }
  try { await ensureBucket(sb, 'application/json') }
  catch (error) { return adminBannerFailure(res, 'bucket', error) }
  try {
    const result = await sb.storage.from(BUCKET).upload(CONFIG_PATH, JSON.stringify(config), {
      contentType: 'application/json', upsert: true, cacheControl: '0',
    })
    if (result.error) throw result.error
  } catch (error) { return adminBannerFailure(res, 'save', error) }
  return res.status(200).json({ banner: config })
}
