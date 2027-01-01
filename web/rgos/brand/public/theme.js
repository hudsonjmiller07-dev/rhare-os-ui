// While versions change over, this page can arrive just as its files are taken
// away. The app then never starts, so load once more, at most once a minute.
addEventListener(
  'error',
  (event) => {
    if (event.target?.type !== 'module') return
    const key = 'rgos.start-again.v1'
    try {
      if (Date.now() - Number(sessionStorage.getItem(key)) < 60_000) return
      sessionStorage.setItem(key, String(Date.now()))
    } catch {
      return
    }
    setTimeout(() => location.reload(), 1000)
  },
  true,
)

// Applies the saved theme before the first paint, so opening the app never
// flashes the other one. It mirrors preferences.ts and theme.ts.
;(() => {
  let theme
  try {
    theme = JSON.parse(localStorage.getItem('rgos.preferences.v1')).theme
  } catch {
    // Nothing saved yet: keep the dark default.
  }
  if (theme !== 'light' && (theme !== 'system' || !matchMedia('(prefers-color-scheme: light)').matches)) return
  document.documentElement.dataset.theme = 'light'
  document.querySelector('meta[name=theme-color]').content = '#ffffff'
})()
