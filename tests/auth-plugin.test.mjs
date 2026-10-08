import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

test('restores auth after hydration and continues synchronizing storage events', () => {
  let restoreCount = 0
  const hooks = new Map(), listeners = new Map()
  const source = readFileSync(new URL('../app/plugins/auth.client.ts', import.meta.url), 'utf8')
  const context = vm.createContext({
    defineNuxtPlugin: plugin => plugin(),
    onNuxtReady: callback => hooks.set('ready', callback),
    useAuth: () => ({ restoreSession: () => { restoreCount++ } }),
    window: { addEventListener: (name, callback) => listeners.set(name, callback) }
  })
  const compiled = ts.transpileModule(source.replace('export default ', ''), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  vm.runInContext(compiled, context)
  assert.equal(restoreCount, 0, 'session state must match the server until hydration completes')
  hooks.get('ready')()
  assert.equal(restoreCount, 1)
  listeners.get('storage')({ key: 'soon-auth-token' })
  assert.equal(restoreCount, 2)
  listeners.get('storage')({ key: 'unrelated' })
  assert.equal(restoreCount, 2)
})

test('restoring auth from a storage event does not require an active Nuxt setup context', async () => {
  let setupActive = true
  const state = new Map()
  const source = readFileSync(new URL('../app/composables/useAuth.ts', import.meta.url), 'utf8')
    .replace(/export /g, '').replaceAll('import.meta.client', 'true').replaceAll('import.meta.dev', 'true')
  const context = vm.createContext({
    useState: (key, initial) => { if (!state.has(key)) state.set(key, { value: initial() }); return state.get(key) },
    useRuntimeConfig: () => { if (!setupActive) throw new Error('Nuxt setup context is unavailable'); return { public: { apiBase: 'http://test-api' } } },
    localStorage: { getItem: () => 'test-token', removeItem() {} },
    console: { warn() {}, error() {} },
    $fetch: async () => ({ id: 'owner', name: 'Owner', role: 'user' })
  })
  vm.runInContext(ts.transpileModule(source + '\nglobalThis.auth = useAuth();', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  setupActive = false
  await context.auth.restoreSession()
  assert.equal(context.auth.user.value?.id, 'owner')
})
