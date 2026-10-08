import { createError, getRequestHeader, type H3Event } from 'h3'
import { getCurrentUser, getEnv, type WorkerEnv } from './cloudflare'
import { hashLinkToken } from './links'

export interface InvitationRow {
  id: string
  user_id: string
  title: string
  expires_at: number
  revoked_at: number | null
  used_at: number | null
  video_id: string | null
  submitted_file_id: string | null
}

export async function findInvitation(env: WorkerEnv, token: string, allowUsed = false) {
  const row = await env.DB.prepare(`SELECT i.* FROM recording_invitations i
    JOIN users u ON u.id = i.user_id AND u.is_active = 1 WHERE i.token_hash = ?`)
    .bind(await hashLinkToken(token)).first<InvitationRow>()
  if (!row || row.revoked_at || (!allowUsed && (row.used_at || row.expires_at <= Date.now()))) {
    throw createError({ statusCode: 410, statusMessage: 'Recording invitation is expired, used or revoked' })
  }
  return row
}

// An invitation can only access its own staging prefix, never the owner's objects.
export async function getUploadPrincipal(event: H3Event, allowUsed = false) {
  const token = getRequestHeader(event, 'x-recording-token')
  if (token) {
    const invitation = await findInvitation(getEnv(event), token, allowUsed)
    return { id: `invitations/${invitation.id}`, invitation }
  }
  const user = await getCurrentUser(event)
  return { ...user, invitation: null }
}
