import { createError, defineEventHandler, getRouterParam } from 'h3'
import { getCurrentUser, getEnv, readObjectBody } from '../../../../utils/cloudflare'
import { hashLinkToken, newLinkToken, shareLimits } from '../../../../utils/links'

export default defineEventHandler(async (event) => {
  const user = await getCurrentUser(event)
  const env = getEnv(event)
  const videoId = getRouterParam(event, 'id') || ''
  const video = await env.DB.prepare('SELECT id FROM videos WHERE id = ? AND user_id = ?').bind(videoId, user.id).first()
  if (!video) throw createError({ statusCode: 404, statusMessage: 'Video not found' })
  const { startsAt, expiresAt, maxOpens } = shareLimits(await readObjectBody(event))
  const id = crypto.randomUUID()
  const token = newLinkToken()
  await env.DB.prepare(`INSERT INTO share_links (id, video_id, token_hash, starts_at, expires_at, max_opens)
    VALUES (?, ?, ?, ?, ?, ?)`).bind(id, videoId, await hashLinkToken(token), startsAt, expiresAt, maxOpens).run()
  console.info('Share link created', { id, videoId, userId: user.id })
  return { id, token }
})
