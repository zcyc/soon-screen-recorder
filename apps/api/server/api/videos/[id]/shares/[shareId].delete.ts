import { createError, defineEventHandler, getRouterParam } from 'h3'
import { getCurrentUser, getEnv } from '../../../../utils/cloudflare'

export default defineEventHandler(async (event) => {
  const user = await getCurrentUser(event)
  const { DB } = getEnv(event)
  const result = await DB.prepare(`UPDATE share_links SET revoked_at = ? WHERE id = ? AND video_id = ?
    AND video_id IN (SELECT id FROM videos WHERE user_id = ?)`)
    .bind(Date.now(), getRouterParam(event, 'shareId') || '', getRouterParam(event, 'id') || '', user.id).run()
  if (!result.meta.changes) throw createError({ statusCode: 404, statusMessage: 'Share link not found' })
  return { success: true }
})
