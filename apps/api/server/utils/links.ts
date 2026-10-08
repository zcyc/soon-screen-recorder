import { createError } from 'h3'

export function newLinkToken() {
  return `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll('-', '')
}

export async function hashLinkToken(token: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function linkTime(value: unknown, name: string): number | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    throw createError({ statusCode: 400, statusMessage: `${name} is invalid` })
  }
  return Date.parse(value)
}

export function shareLimits(body: Record<string, unknown>, now = Date.now()) {
  const startsAt = linkTime(body.startsAt, 'Start time')
  const expiresAt = linkTime(body.expiresAt, 'Expiry time')
  const maxOpens = body.maxOpens === undefined || body.maxOpens === null ? null : body.maxOpens
  if (expiresAt !== null && expiresAt <= Math.max(now, startsAt ?? now)) {
    throw createError({ statusCode: 400, statusMessage: 'Expiry must follow the start time and current time' })
  }
  if (maxOpens !== null && (typeof maxOpens !== 'number' || !Number.isSafeInteger(maxOpens) || maxOpens < 1 || maxOpens > 1000000)) {
    throw createError({ statusCode: 400, statusMessage: 'Open limit must be an integer between 1 and 1000000' })
  }
  return { startsAt, expiresAt, maxOpens }
}
