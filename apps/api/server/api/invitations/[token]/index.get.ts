import { defineEventHandler, getRouterParam, setHeader } from 'h3'
import { getEnv } from '../../../utils/cloudflare'
import { findInvitation } from '../../../utils/invitations'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'private, no-store')
  const row = await findInvitation(getEnv(event), getRouterParam(event, 'token') || '')
  return { title: row.title, expiresAt: row.expires_at }
})
