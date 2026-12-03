// Leitura pública independente das operações de upload e da autorização administrativa.
export const BUCKET = 'site-assets'
export const CONFIG_PATH = 'home-banners/config.json'
export const DEFAULT_BANNER = {
  image_url: '/images/banner_base_pc.jpg',
  mobile_image_url: '/images/banner_base.jpg',
}

// O SDK pode devolver erros serializados como "{}" ou encapsular a resposta HTTP.
function usefulMessage(value) {
  return typeof value === 'string' && value.trim() && !/^(\{\s*\}|\[object Object\]|unknown error)$/i.test(value.trim())
    ? value.trim() : ''
}

export function storageErrorDetail(error) {
  const original = error?.originalError || error?.cause
  const status = Number(error?.statusCode || error?.status || original?.statusCode || original?.status) || undefined
  const code = usefulMessage(error?.code) || usefulMessage(error?.error) || usefulMessage(original?.code)
  const message = usefulMessage(error?.message) || usefulMessage(original?.message) || usefulMessage(error?.error) || usefulMessage(error)
  return { status, code, message }
}

export function missingStorageObject(error) {
  const { status, code, message } = storageErrorDetail(error)
  if (status === 401 || status === 403 || status >= 500 || /access denied|permission|unauthori[sz]ed|not authori[sz]ed|forbidden|do not have access|no access/i.test(message)) return false
  const normalizedCode = code.toLowerCase().replace(/[^a-z]/g, '')
  return status === 404 || ['notfound', 'nosuchkey', 'nosuchbucket', 'objectnotfound', 'bucketnotfound'].includes(normalizedCode) ||
    /not found|does not exist|no such (key|bucket)/i.test(message)
}

// Consulta alternativa apenas no servidor. Não usa URL fornecida pelo navegador
// e nunca envia as credenciais ao cliente. Não segue redirecionamentos.
export async function downloadBannerDirect({
  origin = process.env.SUPABASE_URL,
  key = process.env.SUPABASE_SERVICE_ROLE_KEY,
  fetcher = fetch,
} = {}) {
  if (!origin || !key) throw new Error('Configuração de acesso ao Storage ausente.')
  const url = new URL(`/storage/v1/object/authenticated/${BUCKET}/${CONFIG_PATH}`, origin)
  const response = await fetcher(url, {
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Cache-Control': 'no-cache' },
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
  })
  if (response.ok) return { data: await response.blob() }
  let body = {}
  try { body = await response.json() || {} } catch { /* Resposta não JSON. */ }
  // O Storage legado pode responder HTTP 400 com o status real no JSON.
  const status = response.status === 400 ? (Number(body.statusCode) || response.status) : response.status
  return { error: { statusCode: status, code: body.code || body.error, message: usefulMessage(body.message) || usefulMessage(body.error) || `Storage HTTP ${response.status}` } }
}

function isBannerImage(value) {
  return typeof value === 'string' && (Object.values(DEFAULT_BANNER).includes(value) || /^https:\/\//i.test(value))
}

export class InvalidBannerConfig extends Error {}

export async function readBanner(sb, { downloadFallback } = {}) {
  let result
  try { result = await sb.storage.from(BUCKET).download(CONFIG_PATH) }
  catch (error) { result = { error } }
  if (result.error && !missingStorageObject(result.error) && downloadFallback) {
    const { status, message } = storageErrorDetail(result.error)
    // Não contorna uma negativa de acesso explícita. Recupera erros opacos
    // e respostas 400 sem diagnóstico confiável do SDK.
    if ((!status || status === 400) && !/access denied|permission|unauthori[sz]ed|not authori[sz]ed|forbidden|do not have access|no access/i.test(message)) {
      result = await downloadFallback()
    }
  }
  const { data, error } = result
  if (error) {
    if (missingStorageObject(error)) return null
    const { status, message } = storageErrorDetail(error)
    // Caso a resposta continue opaca, confirme a ausência pelo índice do
    // Storage com a service role. Nunca conclua ausência se a listagem falhar
    // ou se o arquivo existir. A pasta pode ainda não ter sido criada.
    if ((!status || status === 400) && !/access denied|permission|unauthori[sz]ed|not authori[sz]ed|forbidden|do not have access|no access/i.test(message)) {
      const bucket = sb.storage.from(BUCKET)
      if (typeof bucket.list === 'function') {
        const listed = await bucket.list('home-banners', { search: 'config.json', limit: 100 })
        if (!listed.error && Array.isArray(listed.data) && listed.data.length < 100 &&
            !listed.data.some((item) => item.name === 'config.json')) return null
      }
    }
    throw error
  }
  if (!data) return null
  // O arquivo é pequeno e contém apenas os dois endereços públicos.
  const raw = await data.text()
  let config
  try { config = JSON.parse(raw.replace(/^\uFEFF/, '')) }
  catch { throw new InvalidBannerConfig('JSON de banner inválido.') }
  if (!config || ![config.image_url, config.mobile_image_url].every(isBannerImage)) {
    throw new InvalidBannerConfig('Configuração de banner inválida.')
  }
  return { image_url: config.image_url, mobile_image_url: config.mobile_image_url }
}

export async function readLegacyBanner(sb) {
  const now = new Date().toISOString()
  const { data, error } = await sb.from('home_banners')
    .select('image_url,mobile_image_url')
    .eq('is_active', true)
    .or(`starts_at.is.null,starts_at.lte.${now}`)
    .or(`ends_at.is.null,ends_at.gte.${now}`)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: false })
    .limit(1).maybeSingle()
  // Instalações novas podem não possuir a tabela legada.
  if (error && !['42P01', 'PGRST205'].includes(error.code)) throw error
  if (!data) return null
  return Object.fromEntries(Object.entries(DEFAULT_BANNER).map(([key, fallback]) => [key, isBannerImage(data[key]) ? data[key] : fallback]))
}

function reportBannerFailure(stage, error) {
  // Não enviar detalhes de infraestrutura ao visitante.
  const { status, code, message } = storageErrorDetail(error)
  console.warn(`[home-banner] ${stage}:`, status || '', code || error?.name || 'unknown', message || 'Sem detalhes do Storage')
}

export async function resolvePublicBanner(getClient, report = reportBannerFailure, options = {}) {
  let degraded = false
  let sb
  try { sb = getClient() }
  catch (error) {
    report('client', error)
    // O frontend ainda pode consultar a tabela pública com sua própria configuração.
    return { banner: null, source: 'client-fallback', degraded: true }
  }
  try {
    const banner = await readBanner(sb, options)
    if (banner) return { banner, source: 'storage', degraded }
  } catch (error) {
    degraded = true
    report('storage', error)
  }
  try {
    const banner = await readLegacyBanner(sb)
    if (banner) return { banner, source: 'legacy', degraded }
  } catch (error) {
    degraded = true
    report('legacy', error)
    return { banner: null, source: 'client-fallback', degraded }
  }
  return { banner: { ...DEFAULT_BANNER }, source: 'default', degraded }
}

export async function readAdminBanner(sb, options = {}) {
  try {
    const config = await readBanner(sb, options)
    if (config) return config
  } catch (error) {
    // Permite reparar uma configuração inválida pelo painel. Erros de acesso
    // reais continuam bloqueando a gravação para não sobrescrever dados válidos.
    if (!(error instanceof InvalidBannerConfig)) throw error
    reportBannerFailure('invalid config (admin)', error)
  }
  return await readLegacyBanner(sb) || { ...DEFAULT_BANNER }
}
