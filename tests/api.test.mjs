import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, login, invite, staged, handlers } from './api-fixture.mjs'

test('migration removes subtitle column and preserves existing video rows', () => {
  const f = setup(sqlite => sqlite.exec(`INSERT INTO videos (id, title, file_id, user_id, user_name, subtitle_file_id)
    VALUES ('legacy', 'Existing recording', 'owner/legacy.webm', 'owner', 'Owner', 'owner/legacy.vtt')`))
  assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM videos').get().n, 2)
  assert.equal(f.sqlite.prepare("SELECT file_id FROM videos WHERE id = 'legacy'").get().file_id, 'owner/legacy.webm')
  assert.equal(f.sqlite.prepare('PRAGMA table_info(videos)').all().some(c => c.name === 'subtitle_file_id'), false)
})
test('share validation rejects invalid times and limits', () => {
  for (const body of [{ maxOpens: 0 }, { maxOpens: 1.5 }, { maxOpens: '2' }, { expiresAt: 'invalid' }, { expiresAt: '2020-01-01' }, { startsAt: '2100-01-02', expiresAt: '2100-01-01' }]) {
    assert.throws(() => handlers.shareLimits(body), error => error.statusCode === 400)
  }
})
test('private video shares enforce opens, range playback and revocation', async () => {
  const f = setup(), token = await login(f)
  const link = await f.request('/videos/video/shares', { method: 'POST', token, body: { maxOpens: 1 } })
  assert.equal(link.status, 200)
  assert.equal((await f.request('/videos/video')).status, 404)
  assert.equal((await f.request('/videos/video/url')).status, 404)
  const admitted = await f.request(`/shares/${link.body.token}/open`, { method: 'POST' })
  assert.equal(admitted.status, 200)
  assert.equal(admitted.body.video.fileId, undefined)
  assert.equal((await f.request(`/shares/${link.body.token}/open`, { method: 'POST' })).status, 410)
  assert.equal(f.sqlite.prepare('SELECT opens FROM share_links').get().opens, 1)
  const url = `http://localhost/shared/${admitted.body.grant}/media`
  let response = await f.serve(new Request(url, { headers: { Range: 'bytes=1-3' } }))
  assert.equal(response.status, 206)
  assert.equal(response.headers.get('Content-Range'), 'bytes 1-3/5')
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [2, 3, 4])
  response = await f.serve(new Request(url + '?download=1'))
  assert.equal(response.status, 200)
  assert.match(response.headers.get('Content-Disposition'), /attachment/)
  assert.equal((await f.serve(new Request(url, { headers: { Range: 'bytes=99-' } }))).status, 416)
  assert.equal((await f.serve(new Request(url, { headers: { Range: 'bytes=-0' } }))).status, 416)
  const other = await login(f, 'other')
  assert.equal((await f.request(`/videos/video/shares/${link.body.id}`, { method: 'DELETE', token: other })).status, 404)
  await f.request(`/videos/video/shares/${link.body.id}`, { method: 'DELETE', token })
  assert.equal((await f.serve(new Request(url))).status, 410)
})
test('scheduled and expired shares cannot open; expiry also ends existing playback', async () => {
  const f = setup(), token = await login(f)
  const link = (await f.request('/videos/video/shares', { method: 'POST', token, body: { startsAt: '2100-01-01T00:00:00Z' } })).body
  assert.equal((await f.request(`/shares/${link.token}/open`, { method: 'POST' })).status, 410)
  f.sqlite.prepare('UPDATE share_links SET starts_at = NULL').run()
  const admitted = (await f.request(`/shares/${link.token}/open`, { method: 'POST' })).body
  f.sqlite.prepare('UPDATE share_links SET expires_at = 1').run()
  assert.equal((await f.request(`/shares/${link.token}/open`, { method: 'POST' })).status, 410)
  assert.equal((await f.serve(new Request(`http://localhost/shared/${admitted.grant}/media`))).status, 410)
})
test('invitation submissions are private, immutable, one-time and safe to retry', async () => {
  const f = setup(), owner = await login(f), invitation = await invite(f, owner)
  assert.equal((await f.request(`/invitations/${invitation.token}`)).status, 200)
  assert.equal((await f.request('/upload-principal', { invitation: invitation.token })).body.id, `invitations/${invitation.id}`)
  const body = staged(f, invitation.id)
  const saved = await f.request('/videos', { method: 'POST', invitation: invitation.token, body })
  assert.equal(saved.status, 200)
  const row = f.sqlite.prepare('SELECT * FROM videos WHERE id = ?').get(saved.body.video.id)
  assert.equal(row.user_id, 'owner')
  assert.equal(row.is_public, 0)
  assert.equal(row.is_publish, 0)
  assert.ok(row.file_id.startsWith('owner/'))
  assert.deepEqual([...f.objects.get(row.file_id).data], [9, 8, 7])
  assert.equal((await f.request('/videos', { method: 'POST', invitation: invitation.token, body })).body.video.id, row.id)
  assert.equal((await f.request('/videos', { method: 'POST', invitation: invitation.token, body: staged(f, invitation.id, 'second') })).status, 410)
  assert.equal((await f.request(`/invitations/${invitation.token}`)).status, 410)
  assert.equal((await f.request('/upload-principal', { invitation: invitation.token })).status, 410)
  f.objects.set(body.fileId, { data: new Uint8Array([0]), httpMetadata: { contentType: 'video/webm' } })
  assert.deepEqual([...f.objects.get(row.file_id).data], [9, 8, 7], 'guest upload URLs cannot overwrite owner copies')
})
test('invitation cannot submit or abort an owner object; only owner can revoke', async () => {
  const f = setup(), owner = await login(f), invitation = await invite(f, owner)
  const body = { ...staged(f, invitation.id), fileId: 'owner/video.webm' }
  assert.equal((await f.request('/videos', { method: 'POST', invitation: invitation.token, body })).status, 400)
  assert.equal((await f.request('/uploads/abort', { method: 'POST', invitation: invitation.token, body })).status, 400)
  assert.equal((await f.request(`/invitations/manage/${invitation.id}`, { method: 'DELETE', token: await login(f, 'other') })).status, 404)
  assert.equal((await f.request(`/invitations/manage/${invitation.id}`, { method: 'DELETE', token: owner })).status, 200)
  assert.equal((await f.request('/upload-principal', { invitation: invitation.token })).status, 410)
})
test('expired or disabled-account invitations reject uploads and submissions', async () => {
  const f = setup(), owner = await login(f), invitation = await invite(f, owner)
  f.sqlite.prepare('UPDATE recording_invitations SET expires_at = 1').run()
  assert.equal((await f.request('/upload-principal', { invitation: invitation.token })).status, 410)
  assert.equal((await f.request('/videos', { method: 'POST', invitation: invitation.token, body: staged(f, invitation.id) })).status, 410)
  f.sqlite.prepare('UPDATE recording_invitations SET expires_at = ?').run(Date.now() + 60000)
  f.sqlite.prepare("UPDATE users SET is_active = 0 WHERE id = 'owner'").run()
  assert.equal((await f.request(`/invitations/${invitation.token}`)).status, 410)
})

test('concurrent opens never exceed a share limit', async () => {
  const f = setup(), token = await login(f)
  const link = (await f.request('/videos/video/shares', { method: 'POST', token, body: { maxOpens: 3 } })).body
  const results = await Promise.all(Array.from({ length: 20 }, () => f.request(`/shares/${link.token}/open`, { method: 'POST' })))
  assert.equal(results.filter(r => r.status === 200).length, 3)
  assert.equal(results.filter(r => r.status === 410).length, 17)
  assert.equal(f.sqlite.prepare('SELECT opens FROM share_links').get().opens, 3)
})
test('concurrent customer submissions save exactly one recording', async () => {
  const f = setup(), token = await login(f), invitation = await invite(f, token)
  const results = await Promise.all(['first', 'second'].map(suffix => f.request('/videos', {
    method: 'POST', invitation: invitation.token, body: staged(f, invitation.id, suffix)
  })))
  assert.equal(results.filter(r => r.status === 200).length, 1)
  assert.equal(results.filter(r => r.status === 409 || r.status === 410).length, 1)
  assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM videos').get().n, 2)
  assert.equal([...f.objects.keys()].filter(key => key.startsWith('owner/')).length, 2)
})

test('atomic invitation commit rejects a competing submission with a stale invitation snapshot', async () => {
  const f = setup(), token = await login(f), invitation = await invite(f, token)
  const snapshot = f.sqlite.prepare('SELECT * FROM recording_invitations WHERE id = ?').get(invitation.id)
  const results = await Promise.allSettled(['first', 'second'].map(suffix => handlers.submitInvitation(f.env, snapshot, {
    ...staged(f, invitation.id, suffix), thumbnailFileId: ''
  })))
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  const failure = results.find(r => r.status === 'rejected')
  assert.equal(failure.reason.statusCode, 409)
  assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM videos').get().n, 2)
  assert.equal([...f.objects.keys()].filter(key => key.startsWith('owner/')).length, 2)
})
