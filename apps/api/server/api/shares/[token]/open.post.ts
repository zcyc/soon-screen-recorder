import { createError, defineEventHandler, getRouterParam, setHeader } from 'h3'
import { getEnv, mapVideo, type VideoRow } from '../../../utils/cloudflare'
import { hashLinkToken, newLinkToken } from '../../../utils/links'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'private, no-store')
  const { DB } = getEnv(event)
  const now = Date.now()
  const hash = await hashLinkToken(getRouterParam(event, 'token') || '')
  const grant = newLinkToken()
  const grantHash = await hashLinkToken(grant)
  // D1 batches are transactional: admission and the counter increment cannot race.
  const results = await DB.batch([
    DB.prepare('DELETE FROM share_grants WHERE expires_at <= ?').bind(now),
    DB.prepare(`INSERT INTO share_grants (token_hash, share_id, expires_at)
      SELECT ?, id, MIN(COALESCE(expires_at, ?), ?) FROM share_links
      WHERE token_hash = ? AND revoked_at IS NULL AND (starts_at IS NULL OR starts_at <= ?)
      AND (expires_at IS NULL OR expires_at > ?) AND (max_opens IS NULL OR opens < max_opens)
      AND EXISTS (SELECT 1 FROM videos WHERE videos.id = share_links.video_id)`)
      .bind(grantHash, now + 3600000, now + 3600000, hash, now, now),
    DB.prepare(`UPDATE share_links SET opens = opens + 1 WHERE id =
      (SELECT share_id FROM share_grants WHERE token_hash = ?)`).bind(grantHash),
    DB.prepare(`UPDATE videos SET views = views + 1 WHERE id =
      (SELECT s.video_id FROM share_links s JOIN share_grants g ON g.share_id = s.id WHERE g.token_hash = ?)`).bind(grantHash)
  ])
  if (!results[1]?.meta.changes) {
    throw createError({ statusCode: 410, statusMessage: 'Share link is not active, expired, revoked or has reached its open limit' })
  }
  const row = await DB.prepare(`SELECT v.* FROM videos v JOIN share_links s ON s.video_id = v.id
    JOIN share_grants g ON g.share_id = s.id WHERE g.token_hash = ?`).bind(grantHash).first<VideoRow>()
  if (!row) throw createError({ statusCode: 410, statusMessage: 'Video is unavailable' })
  // Do not expose storage keys or a separately usable public playback URL.
  const video = mapVideo(row)
  return { grant, video: { id: video.id, title: video.title, userName: video.userName, duration: video.duration } }
})
