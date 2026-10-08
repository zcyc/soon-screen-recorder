import { createError, defineEventHandler, getRouterParam } from 'h3'
import { getCurrentUser, getEnv } from '../../../utils/cloudflare'

export default defineEventHandler(async (event) => {
  const user = await getCurrentUser(event)
  const result = await getEnv(event).DB.prepare('UPDATE recording_invitations SET revoked_at = ? WHERE id = ? AND user_id = ? AND used_at IS NULL')
    .bind(Date.now(), getRouterParam(event, 'id') || '', user.id).run()
  if (!result.meta.changes) throw createError({ statusCode: 404, statusMessage: 'Unused invitation not found' })
  return { success: true }
})
