import { createError, defineEventHandler, getQuery, getRequestHeader, getRouterParam, sendStream, setHeader, setResponseStatus } from 'h3'
import { getEnv } from '../../../utils/cloudflare'
import { hashLinkToken } from '../../../utils/links'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'private, no-store')
  setHeader(event, 'Referrer-Policy', 'no-referrer')
  const env = getEnv(event)
  const now = Date.now()
  const row = await env.DB.prepare(`SELECT v.file_id FROM videos v
    JOIN share_links s ON s.video_id = v.id JOIN share_grants g ON g.share_id = s.id
    WHERE g.token_hash = ? AND g.expires_at > ? AND s.revoked_at IS NULL
    AND (s.expires_at IS NULL OR s.expires_at > ?)`)
    .bind(await hashLinkToken(getRouterParam(event, 'grant') || ''), now, now).first<{ file_id: string }>()
  if (!row) throw createError({ statusCode: 410, statusMessage: 'Playback access has expired or been revoked' })
  const head = await env.MEDIA.head(row.file_id)
  if (!head) throw createError({ statusCode: 404, statusMessage: 'Video not found' })
  const range = getRequestHeader(event, 'range')
  let offset = 0
  let length = head.size
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (!match || (!match[1] && !match[2])) {
      setHeader(event, 'Content-Range', `bytes */${head.size}`)
      throw createError({ statusCode: 416, statusMessage: 'Invalid byte range' })
    }
    offset = match[1] ? Number(match[1]) : Math.max(0, head.size - Number(match[2]))
    const end = match[1] && match[2] ? Math.min(Number(match[2]), head.size - 1) : head.size - 1
    length = end - offset + 1
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset >= head.size || length <= 0) {
      setHeader(event, 'Content-Range', `bytes */${head.size}`)
      throw createError({ statusCode: 416, statusMessage: 'Range is outside the video' })
    }
    setResponseStatus(event, 206)
    setHeader(event, 'Content-Range', `bytes ${offset}-${end}/${head.size}`)
  }
  const object = await env.MEDIA.get(row.file_id, { range: { offset, length } })
  if (!object) throw createError({ statusCode: 404, statusMessage: 'Video not found' })
  setHeader(event, 'Accept-Ranges', 'bytes')
  setHeader(event, 'Content-Length', length)
  setHeader(event, 'Content-Type', head.httpMetadata?.contentType || 'application/octet-stream')
  if (getQuery(event).download === '1') {
    const extension = row.file_id.match(/\.([a-z0-9]{1,8})$/i)?.[1] || 'video'
    setHeader(event, 'Content-Disposition', `attachment; filename="soon-recording.${extension}"`)
  }
  return sendStream(event, object.body)
})
