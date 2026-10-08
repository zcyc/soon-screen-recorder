import { DatabaseSync } from 'node:sqlite'
import { readFileSync, readdirSync, unlinkSync } from 'node:fs'
import { build } from 'esbuild'
import { createApp, createRouter, defineEventHandler, toWebHandler } from 'h3'

const bundlePath = new URL(`./.api-test-bundle-${process.pid}.mjs`, import.meta.url)
const modules = {
  createShare: 'api/videos/[id]/shares/index.post', listShares: 'api/videos/[id]/shares/index.get',
  revokeShare: 'api/videos/[id]/shares/[shareId].delete', openShare: 'api/shares/[token]/open.post',
  media: 'api/shared/[grant]/media.get', createInvitation: 'api/invitations/index.post',
  listInvitations: 'api/invitations/index.get', getInvitation: 'api/invitations/[token]/index.get',
  revokeInvitation: 'api/invitations/manage/[id].delete', saveVideo: 'api/videos.post',
  abortUpload: 'api/uploads/abort.post', privateVideo: 'api/videos/[id].get', privateUrl: 'api/videos/[id]/url.get', session: 'api/auth/session.get', videos: 'api/videos.get', publicVideos: 'api/videos/public.get'
}
await build({
  stdin: { contents: Object.entries(modules).map(([name, file]) => `export { default as ${name} } from './apps/api/server/${file}.ts'`).join('\n') +
    `\nexport { createAccessToken } from './apps/api/server/utils/auth.ts';\nexport { getUploadPrincipal } from './apps/api/server/utils/invitations.ts';\nexport { submitInvitation } from './apps/api/server/utils/submit-invitation.ts';\nexport { shareLimits, hashLinkToken } from './apps/api/server/utils/links.ts';`, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'esm', packages: 'external', outfile: bundlePath.pathname, logLevel: 'silent'
})
export const handlers = await import(bundlePath.href)
unlinkSync(bundlePath)

export function setup(beforeLastMigration) {
  const sqlite = new DatabaseSync(':memory:')
  for (const file of readdirSync('apps/api/migrations').sort()) {
    if (file.startsWith('0005_')) beforeLastMigration?.(sqlite)
    sqlite.exec(readFileSync(`apps/api/migrations/${file}`, 'utf8'))
  }
  sqlite.exec(`INSERT INTO users (id, account, password_hash) VALUES ('owner', 'Owner', 'hash'), ('other', 'Other', 'hash');
    INSERT INTO videos (id, title, file_id, quality, user_id, user_name, duration, is_public)
    VALUES ('video', 'Private recording', 'owner/video.webm', '720p', 'owner', 'Owner', 12, 0);`)
  const prepare = (sql) => {
    let args = []
    return {
      bind(...values) { args = values; return this },
      async first() { return sqlite.prepare(sql).get(...args) ?? null },
      async all() { return { results: sqlite.prepare(sql).all(...args) } },
      async run() { const result = sqlite.prepare(sql).run(...args); return { meta: { changes: Number(result.changes) } } }
    }
  }
  const objects = new Map([['owner/video.webm', { data: new Uint8Array([1, 2, 3, 4, 5]), httpMetadata: { contentType: 'video/webm' } }]])
  let transactionQueue = Promise.resolve()
  const env = {
    AUTH_SESSION_SECRET: 'test-secret-that-is-longer-than-32-bytes',
    DB: { prepare, batch(statements) {
      const transaction = transactionQueue.then(async () => {
        sqlite.exec('BEGIN')
        try { const results = []; for (const statement of statements) results.push(await statement.run()); sqlite.exec('COMMIT'); return results }
        catch (error) { sqlite.exec('ROLLBACK'); throw error }
      })
      transactionQueue = transaction.catch(() => {})
      return transaction
    } },
    MEDIA: {
      async head(key) { const o = objects.get(key); return o ? { size: o.data.length, httpMetadata: o.httpMetadata } : null },
      async get(key, options) {
        const o = objects.get(key)
        if (!o) return null
        const range = options?.range
        const data = range ? o.data.slice(range.offset, range.offset + range.length) : o.data
        return { body: new Blob([data]).stream(), httpMetadata: o.httpMetadata }
      },
      async put(key, body, options) { objects.set(key, { data: new Uint8Array(await new Response(body).arrayBuffer()), httpMetadata: options.httpMetadata }) },
      async delete(keys) { for (const key of Array.isArray(keys) ? keys : [keys]) objects.delete(key) }
    }
  }
  const app = createApp()
  app.use(defineEventHandler(event => { event.context.cloudflare = { env } }))
  const router = createRouter()
  for (const [method, route, name] of [
    ['post', '/videos/:id/shares', 'createShare'], ['get', '/videos/:id/shares', 'listShares'],
    ['delete', '/videos/:id/shares/:shareId', 'revokeShare'], ['post', '/shares/:token/open', 'openShare'],
    ['get', '/shared/:grant/media', 'media'], ['post', '/invitations', 'createInvitation'],
    ['get', '/invitations', 'listInvitations'], ['get', '/invitations/:token', 'getInvitation'],
    ['delete', '/invitations/manage/:id', 'revokeInvitation'], ['post', '/videos', 'saveVideo'],
    ['post', '/uploads/abort', 'abortUpload'], ['get', '/videos/:id', 'privateVideo'], ['get', '/videos/:id/url', 'privateUrl'], ['get', '/auth/session', 'session'], ['get', '/videos', 'videos'], ['get', '/videos/public', 'publicVideos']
  ]) router[method](route, handlers[name])
  router.get('/upload-principal', defineEventHandler(async event => ({ id: (await handlers.getUploadPrincipal(event)).id })))
  app.use(router)
  const serve = toWebHandler(app)
  async function request(path, { method = 'GET', body, token, invitation } = {}) {
    const response = await serve(new Request(`http://localhost${path}`, { method, headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(invitation ? { 'X-Recording-Token': invitation } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {})
    }, ...(body ? { body: JSON.stringify(body) } : {}) }))
    return { status: response.status, body: await response.json() }
  }
  return { env, sqlite, objects, serve, request }
}
export async function login(f, id = 'owner') { return handlers.createAccessToken(f.env, { id, name: id, role: 'user' }) }
export async function invite(f, token) { return (await f.request('/invitations', { method: 'POST', token, body: { title: 'Please reproduce the problem' } })).body }
export function staged(f, id, suffix = 'a') {
  const fileId = `invitations/${id}/${suffix}.webm`
  f.objects.set(fileId, { data: new Uint8Array([9, 8, 7]), httpMetadata: { contentType: 'video/webm' } })
  return { fileId, title: 'Customer recording', duration: 2, quality: '720p', isPublic: true, isPublish: true }
}

