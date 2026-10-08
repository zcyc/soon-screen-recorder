import { createError } from 'h3'
import type { WorkerEnv } from './cloudflare'
import type { InvitationRow } from './invitations'

export async function submitInvitation(env: WorkerEnv, invitation: InvitationRow, details: {
  fileId: string; title: string; quality: string; duration: number; thumbnailFileId: string
}) {
  if (invitation.used_at && invitation.submitted_file_id === details.fileId) {
    return { video: { id: invitation.video_id, title: details.title } }
  }
  if (invitation.used_at || invitation.expires_at <= Date.now()) {
    throw createError({ statusCode: 410, statusMessage: 'Invitation is already used or expired' })
  }
  const id = crypto.randomUUID()
  const extension = details.fileId.match(/\.([a-z0-9]{1,8})$/i)?.[1] || 'video'
  const fileId = `${invitation.user_id}/${id}.${extension}`
  const thumbnailFileId = details.thumbnailFileId ? `${invitation.user_id}/${id}.jpg` : null
  // Copy to owner-only keys so outstanding guest PUT URLs cannot overwrite a submitted recording.
  const copy = async (from: string, to: string) => {
    const object = await env.MEDIA.get(from)
    if (!object) throw createError({ statusCode: 400, statusMessage: 'Uploaded recording is missing' })
    await env.MEDIA.put(to, object.body, { httpMetadata: object.httpMetadata })
  }
  let committed = false
  let commitAttempted = false
  try {
    await copy(details.fileId, fileId)
    if (thumbnailFileId) await copy(details.thumbnailFileId, thumbnailFileId)
    const now = Date.now()
    commitAttempted = true
    const result = await env.DB.batch([
      env.DB.prepare(`INSERT INTO videos (id, title, file_id, quality, user_id, user_name, duration, is_public, is_publish, thumbnail_file_id)
        SELECT ?, ?, ?, ?, u.id, u.account, ?, 0, 0, ? FROM recording_invitations i JOIN users u ON u.id = i.user_id
        WHERE i.id = ? AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ? AND u.is_active = 1`)
        .bind(id, details.title, fileId, details.quality, details.duration, thumbnailFileId, invitation.id, now),
      env.DB.prepare(`UPDATE recording_invitations SET used_at = ?, video_id = ?, submitted_file_id = ?
        WHERE id = ? AND used_at IS NULL AND EXISTS (SELECT 1 FROM videos WHERE id = ?)`)
        .bind(now, id, details.fileId, invitation.id, id)
    ])
    commitAttempted = false
    committed = Boolean(result[0]?.meta.changes)
    if (!committed) {
      const receipt = await env.DB.prepare('SELECT video_id FROM recording_invitations WHERE id = ? AND submitted_file_id = ?')
        .bind(invitation.id, details.fileId).first<{ video_id: string }>()
      if (receipt) return { video: { id: receipt.video_id, title: details.title } }
      throw createError({ statusCode: 409, statusMessage: 'Invitation was used or revoked during upload' })
    }
    console.info('Invited recording submitted', { invitationId: invitation.id, videoId: id })
    // Staging cleanup is best effort; it must never turn a saved recording into a failed submission.
    await env.MEDIA.delete([details.fileId, ...(details.thumbnailFileId ? [details.thumbnailFileId] : [])])
      .catch(error => console.warn('Invitation staging cleanup failed', { invitationId: invitation.id, error }))
    return { video: { id, title: details.title } }
  } finally {
    // Keep copied files if D1's outcome is unknown, to avoid deleting a committed recording.
    if (!committed && !commitAttempted) {
      await env.MEDIA.delete([fileId, ...(thumbnailFileId ? [thumbnailFileId] : [])])
        .catch(error => console.warn('Invitation copy cleanup failed', { invitationId: invitation.id, error }))
    }
  }
}
