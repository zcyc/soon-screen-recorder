// Isolated preview backed by in-memory SQLite/R2 fixtures; never connects to Cloudflare.
import { createServer } from 'node:http'
import { setup, login } from './api-fixture.mjs'
const fixture = setup()
const token = await login(fixture)
const invitation = (await fixture.request('/invitations', { method: 'POST', token, body: { title: 'Show us the issue' } })).body
const share = (await fixture.request('/videos/video/shares', { method: 'POST', token, body: { maxOpens: 2 } })).body
const server = createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1:3010')
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Recording-Token, Range')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, PATCH, OPTIONS')
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return }
  if (req.url === '/api/auth/status') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ registrationEnabled: false })); return }
  if (req.url === '/api/auth/login') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ accessToken: token, user: { id: 'owner', name: 'Owner', role: 'user' } })); return }
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const response = await fixture.serve(new Request(`http://localhost${req.url.replace(/^\/api/, '')}`, {
    method: req.method, headers: req.headers,
    ...(chunks.length ? { body: Buffer.concat(chunks) } : {})
  }))
  res.writeHead(response.status, Object.fromEntries(response.headers))
  res.end(Buffer.from(await response.arrayBuffer()))
})
server.listen(8790, '127.0.0.1', () => console.log(JSON.stringify({ invitation: `/invite/${invitation.token}`, share: `/s/${share.token}` })))
