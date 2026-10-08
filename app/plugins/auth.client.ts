export default defineNuxtPlugin(() => {
  const auth = useAuth()
  // Keep the initial client render consistent with the anonymous SSR state.
  onNuxtReady(() => {
    void auth.restoreSession()
    window.addEventListener('storage', (event) => {
      if (event.key === 'soon-auth-token' || event.key === null) void auth.restoreSession()
    })
  })
})
