import test from 'node:test'
import assert from 'node:assert/strict'
import {
  handleAdminHomeBanner,
  validBannerUrl,
  DEFAULT_BANNER,
} from '../server/homeBanner.js'

function response() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v
    },
    status(code) {
      this.statusCode = code
      return this
    },
    json(value) {
      this.body = value
      return this
    },
  }
}
function fakeStorage() {
  let config = { ...DEFAULT_BANNER }
  let writes = 0
  const bucket = {
    async download() {
      return { data: new Blob([JSON.stringify(config)]) }
    },
    async upload(_path, json) {
      writes++
      config = JSON.parse(json)
      return { error: null }
    },
    async createSignedUploadUrl() {
      return { data: { token: 'signed-token' } }
    },
    getPublicUrl(path) {
      return {
        data: {
          publicUrl: `https://project.supabase.co/storage/v1/object/public/site-assets/${path}`,
        },
      }
    },
  }
  return {
    get config() {
      return config
    },
    get writes() {
      return writes
    },
    client: {
      storage: {
        from: () => bucket,
        getBucket: async () => ({ data: { public: true } }),
      },
    },
  }
}
const allowed = async (_req, level) => {
  assert.equal(level, 2)
  return { ok: true }
}

test('banner bloqueia escrita de operador antes de acessar o storage', async () => {
  const res = response()
  await handleAdminHomeBanner(
    { method: 'POST', body: { operation: 'save' } },
    res,
    {
      authorize: async () => ({
        ok: false,
        status: 403,
        error: 'Acesso negado',
      }),
      getClient: () => {
        throw new Error('Não deve acessar storage')
      },
    }
  )
  assert.equal(res.statusCode, 403)
})
test('upload valida formato e tamanho antes de emitir autorização', async () => {
  for (const payload of [
    { contentType: 'image/svg+xml', size: 100 },
    { contentType: 'image/png', size: 9 * 1024 * 1024 },
    { contentType: '__proto__', size: 100 },
  ]) {
    const storage = fakeStorage()
    const res = response()
    await handleAdminHomeBanner(
      { method: 'POST', body: { operation: 'upload', ...payload } },
      res,
      { authorize: allowed, getClient: () => storage.client }
    )
    assert.equal(res.statusCode, 400)
  }
  const storage = fakeStorage()
  const res = response()
  await handleAdminHomeBanner(
    {
      method: 'POST',
      body: { operation: 'upload', contentType: 'image/webp', size: 123 },
    },
    res,
    { authorize: allowed, getClient: () => storage.client }
  )
  assert.equal(res.body.token, 'signed-token')
  assert.match(res.body.path, /^home-banners\/.*\.webp$/)
})
test('salva imagens independentes e rejeita endereço externo', async () => {
  const storage = fakeStorage()
  const res = response()
  await handleAdminHomeBanner(
    { method: 'POST', body: { operation: 'save', ...DEFAULT_BANNER } },
    res,
    { authorize: allowed, getClient: () => storage.client }
  )
  assert.equal(res.statusCode, 200)
  assert.deepEqual(storage.config, DEFAULT_BANNER)
  const rejected = response()
  await handleAdminHomeBanner(
    {
      method: 'POST',
      body: {
        operation: 'save',
        ...DEFAULT_BANNER,
        image_url: 'https://evil.example/x.png',
      },
    },
    rejected,
    { authorize: allowed, getClient: () => storage.client }
  )
  assert.equal(rejected.statusCode, 400)
  assert.equal(storage.writes, 1)
  assert.ok(
    validBannerUrl(
      'https://project.supabase.co/storage/v1/object/public/site-assets/home-banners/abc-123.png',
      'https://project.supabase.co'
    )
  )
  assert.equal(
    validBannerUrl(
      'https://evil.example/storage/v1/object/public/site-assets/home-banners/abc.png',
      'https://project.supabase.co'
    ),
    false
  )
})

test('bucket antigo que permite apenas imagens aceita a configuração JSON sem perder restrições', async () => {
  const storage = fakeStorage()
  const original = { public: true, allowed_mime_types: ['image/*'], file_size_limit: 1234567 }
  const updates = []
  storage.client.storage.getBucket = async () => ({ data: original })
  storage.client.storage.updateBucket = async (name, options) => {
    updates.push({ name, options })
    original.allowed_mime_types = options.allowedMimeTypes
    return { error: null }
  }
  const upload = response()
  await handleAdminHomeBanner({ method: 'POST', body: { operation: 'upload', contentType: 'image/webp', size: 123 } }, upload,
    { authorize: allowed, getClient: () => storage.client })
  assert.equal(upload.statusCode, 200)
  assert.equal(updates.length, 0)
  const originalUpload = storage.client.storage.from().upload
  storage.client.storage.from().upload = async (path, json, opts) => {
    assert.equal(path, 'home-banners/config.json')
    assert.equal(opts.contentType, 'application/json')
    assert.equal(opts.upsert, true)
    assert.ok(original.allowed_mime_types.includes('application/json'))
    return originalUpload(path, json)
  }
  for (let i = 0; i < 2; i++) {
    const save = response()
    await handleAdminHomeBanner({ method: 'POST', body: { operation: 'save', ...DEFAULT_BANNER } }, save,
      { authorize: allowed, getClient: () => storage.client })
    assert.equal(save.statusCode, 200)
  }
  assert.deepEqual(updates, [{ name: 'site-assets', options: { public: true, allowedMimeTypes: ['image/*', 'application/json'], fileSizeLimit: 1234567 } }])
  assert.equal(storage.writes, 2)
})

test('falha real ao gravar configuração não confirma publicação e preserva banner anterior', async () => {
  const storage = fakeStorage()
  storage.client.storage.from().upload = async () => ({ error: { message: 'mime type application/json is not supported', statusCode: '415' } })
  const res = response()
  await handleAdminHomeBanner({ method: 'POST', body: { operation: 'save', ...DEFAULT_BANNER } }, res,
    { authorize: allowed, getClient: () => storage.client })
  assert.equal(res.statusCode, 503)
  assert.equal(res.body.stage, 'save')
  assert.match(res.body.error, /gravar.*mime type/)
  assert.equal(storage.writes, 0)
  assert.deepEqual(storage.config, DEFAULT_BANNER)
})

test('falha de leitura não sobrescreve configuração existente mesmo com mensagem not found', async () => {
  const storage = fakeStorage()
  storage.client.storage.from().download = async () => ({ error: { statusCode: 403, message: 'Object not found or access denied' } })
  for (const method of ['GET', 'POST']) {
    const res = response()
    await handleAdminHomeBanner({ method, body: { operation: 'save', ...DEFAULT_BANNER } }, res,
      { authorize: allowed, getClient: () => storage.client })
    assert.equal(res.statusCode, 503)
    assert.equal(res.body.stage, 'read')
  }
  assert.equal(storage.writes, 0)
})

test('bucket privado não é tornado público automaticamente', async () => {
  const storage = fakeStorage()
  storage.client.storage.getBucket = async () => ({ data: { public: false, allowed_mime_types: ['image/*'] } })
  storage.client.storage.updateBucket = async () => { assert.fail('Não deve mudar a visibilidade') }
  const res = response()
  await handleAdminHomeBanner({ method: 'POST', body: { operation: 'save', ...DEFAULT_BANNER } }, res,
    { authorize: allowed, getClient: () => storage.client })
  assert.equal(res.statusCode, 503)
  assert.equal(res.body.stage, 'bucket')
  assert.equal(storage.writes, 0)
})

test('erro de atualização das permissões não grava nem confirma configuração', async () => {
  const storage = fakeStorage()
  storage.client.storage.getBucket = async () => ({ data: { public: true, allowed_mime_types: ['image/png'] } })
  storage.client.storage.updateBucket = async () => ({ error: { message: 'Bucket update denied' } })
  const res = response()
  await handleAdminHomeBanner({ method: 'POST', body: { operation: 'save', ...DEFAULT_BANNER } }, res,
    { authorize: allowed, getClient: () => storage.client })
  assert.equal(res.statusCode, 503)
  assert.equal(res.body.stage, 'bucket')
  assert.equal(storage.writes, 0)
})

test('configuração ausente com código NoSuchKey permite usar padrão e salvar', async () => {
  const storage = fakeStorage()
  storage.client.storage.from().download = async () => ({ error: { statusCode: 400, code: 'NoSuchKey', message: 'Missing' } })
  const query = { select: () => query, eq: () => query, or: () => query, order: () => query, limit: () => query, maybeSingle: async () => ({ error: { code: 'PGRST205' } }) }
  storage.client.from = () => query
  const res = response()
  await handleAdminHomeBanner({ method: 'POST', body: { operation: 'save', ...DEFAULT_BANNER } }, res,
    { authorize: allowed, getClient: () => storage.client })
  assert.equal(res.statusCode, 200)
  assert.equal(storage.writes, 1)
})

test('salva banners diferentes de desktop e celular e devolve ambos na leitura pública', async () => {
  const { handlePublicHomeBanner } = await import('../server/homeBanner.js')
  const previousOrigin = process.env.SUPABASE_URL
  process.env.SUPABASE_URL = 'https://project.supabase.co'
  try {
    const storage = fakeStorage()
    const config = {
      image_url: 'https://project.supabase.co/storage/v1/object/public/site-assets/home-banners/abc-123.webp',
      mobile_image_url: 'https://project.supabase.co/storage/v1/object/public/site-assets/home-banners/def-456.png',
    }
    const opts = { authorize: allowed, getClient: () => storage.client }
    const saved = response()
    await handleAdminHomeBanner({ method: 'POST', body: { operation: 'save', ...config } }, saved, opts)
    assert.equal(saved.statusCode, 200)
    assert.deepEqual(saved.body.banner, config)
    const loaded = response()
    await handleAdminHomeBanner({ method: 'GET' }, loaded, opts)
    assert.deepEqual(loaded.body.banner, config)
    const published = response()
    await handlePublicHomeBanner({ method: 'GET' }, published, opts)
    assert.deepEqual(published.body, { banner: config, source: 'storage', degraded: false })
  } finally {
    if (previousOrigin === undefined) delete process.env.SUPABASE_URL
    else process.env.SUPABASE_URL = previousOrigin
  }
})

test('erro opaco {} do SDK permite recuperar configuração existente via consulta HTTP', async () => {
  const storage = fakeStorage()
  const original = { ...DEFAULT_BANNER, image_url: 'https://project.supabase.co/storage/v1/object/public/site-assets/home-banners/abc-123.webp' }
  storage.client.storage.from().download = async () => ({ error: new Error('{}') })
  let reads = 0
  const options = { authorize: allowed, getClient: () => storage.client, downloadFallback: async () => {
    reads++
    return { data: new Blob([JSON.stringify(original)]) }
  } }
  const loaded = response()
  await handleAdminHomeBanner({ method: 'GET' }, loaded, options)
  assert.equal(loaded.statusCode, 200)
  assert.deepEqual(loaded.body.banner, original)
  assert.equal(reads, 1)
  const saved = response()
  await handleAdminHomeBanner({ method: 'POST', body: { operation: 'save', ...original } }, saved, options)
  assert.equal(saved.statusCode, 200)
  assert.deepEqual(storage.config, original)
  assert.equal(reads, 2)
})

test('HTTP 400 legado com NoSuchKey/404 permite entrar no painel e salvar', async () => {
  const { downloadBannerDirect } = await import('../server/homeBannerRead.js')
  const storage = fakeStorage()
  storage.client.storage.from().download = async () => ({ error: new Error('{}') })
  const query = { select: () => query, eq: () => query, or: () => query, order: () => query, limit: () => query, maybeSingle: async () => ({ error: { code: 'PGRST205' } }) }
  storage.client.from = () => query
  const downloadFallback = () => downloadBannerDirect({ origin: 'https://project.supabase.co', key: 'test-service-role', fetcher: async (url, init) => {
    assert.equal(url.href, 'https://project.supabase.co/storage/v1/object/authenticated/site-assets/home-banners/config.json')
    assert.equal(init.headers.Authorization, 'Bearer test-service-role')
    assert.equal(init.redirect, 'error')
    return new Response(JSON.stringify({ statusCode: '404', error: 'Not Found', message: 'Object not found' }), { status: 400 })
  } })
  const options = { authorize: allowed, getClient: () => storage.client, downloadFallback }
  const loaded = response()
  await handleAdminHomeBanner({ method: 'GET' }, loaded, options)
  assert.equal(loaded.statusCode, 200)
  assert.deepEqual(loaded.body.banner, DEFAULT_BANNER)
  const saved = response()
  await handleAdminHomeBanner({ method: 'POST', body: { operation: 'save', ...DEFAULT_BANNER } }, saved, options)
  assert.equal(saved.statusCode, 200)
})

test('erro opaco só é tratado como ausência se listagem confirmar que config.json não existe', async () => {
  const { readBanner } = await import('../server/homeBannerRead.js')
  for (const [listed, absent] of [[{ data: [] }, true], [{ data: [{ name: 'config.json' }] }, false], [{ error: new Error('denied') }, false]]) {
    const storage = fakeStorage()
    const bucket = storage.client.storage.from()
    bucket.download = async () => ({ error: new Error('{}') })
    bucket.list = async (folder, opts) => {
      assert.equal(folder, 'home-banners')
      assert.equal(opts.search, 'config.json')
      return listed
    }
    if (absent) assert.equal(await readBanner(storage.client), null)
    else await assert.rejects(readBanner(storage.client), /\{\}/)
  }
})

test('negativa de acesso explícita não usa contingência nem permite sobrescrever', async () => {
  const storage = fakeStorage()
  storage.client.storage.from().download = async () => ({ error: { statusCode: 403, message: '{}' } })
  storage.client.storage.from().list = async () => assert.fail('Não deve listar')
  const res = response()
  await handleAdminHomeBanner({ method: 'POST', body: { operation: 'save', ...DEFAULT_BANNER } }, res, {
    authorize: allowed, getClient: () => storage.client, downloadFallback: async () => assert.fail('Não deve contornar acesso'),
  })
  assert.equal(res.statusCode, 503)
  assert.match(res.body.error, /HTTP 403/)
  assert.doesNotMatch(res.body.error, /\{\}/)
  assert.equal(storage.writes, 0)
})

test('consulta alternativa preserva HTTP 403 mesmo quando corpo indica 404', async () => {
  const { downloadBannerDirect, missingStorageObject } = await import('../server/homeBannerRead.js')
  const result = await downloadBannerDirect({ origin: 'https://project.supabase.co', key: 'test', fetcher: async () => new Response(JSON.stringify({ statusCode: '404', message: 'Object not found' }), { status: 403 }) })
  assert.equal(result.error.statusCode, 403)
  assert.equal(missingStorageObject(result.error), false)
})
