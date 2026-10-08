import { createError, defineEventHandler, getRouterParam, setHeader } from 'h3'
import { getCurrentUser, getEnv } from '../../../../utils/cloudflare'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'private, no-store')
  const user = await getCurrentUser(event)
  const { DB } = getEnv(event)
  const id = getRouterParam(event, 'id') || ''
  if (!await DB.prepare('SELECT id FROM videos WHERE id = ? AND user_id = ?').bind(id, user.id).first()) {
    throw createError({ statusCode: 404, statusMessage: 'Video not found' })
  }
  const { results } = await DB.prepare(`SELECT id, starts_at AS startsAt, expires_at AS expiresAt,
    max_opens AS maxOpens, opens, revoked_at AS revokedAt FROM share_links WHERE video_id = ? ORDER BY created_at DESC`).bind(id).all()
  return { links: results }
})
