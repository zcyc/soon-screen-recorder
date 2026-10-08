import { defineEventHandler, setHeader } from 'h3'
import { getCurrentUser, getEnv } from '../../utils/cloudflare'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'private, no-store')
  const user = await getCurrentUser(event)
  const { results } = await getEnv(event).DB.prepare(`SELECT id, title, expires_at AS expiresAt,
    revoked_at AS revokedAt, used_at AS usedAt, video_id AS videoId, created_at AS createdAt
    FROM recording_invitations WHERE user_id = ? ORDER BY created_at DESC`).bind(user.id).all()
  return { invitations: results }
})
