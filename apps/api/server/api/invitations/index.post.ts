import { createError, defineEventHandler } from 'h3'
import { getCurrentUser, getEnv, readObjectBody } from '../../utils/cloudflare'
import { hashLinkToken, linkTime, newLinkToken } from '../../utils/links'

export default defineEventHandler(async (event) => {
  const user = await getCurrentUser(event)
  const { DB } = getEnv(event)
  const body = await readObjectBody(event)
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  const expiresAt = linkTime(body.expiresAt, 'Expiry time') ?? Date.now() + 7 * 86400000
  if (!title || title.length > 160 || expiresAt <= Date.now()) {
    throw createError({ statusCode: 400, statusMessage: 'Invitation title or expiry is invalid' })
  }
  const token = newLinkToken()
  const id = crypto.randomUUID()
  await DB.prepare('INSERT INTO recording_invitations (id, user_id, token_hash, title, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, user.id, await hashLinkToken(token), title, expiresAt).run()
  console.info('Recording invitation created', { id, userId: user.id })
  return { id, token }
})
