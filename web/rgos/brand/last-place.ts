declare const __BRANDED__: boolean

// Stable destinations only, not an empty search box or a new-chat form. Never
// persist editor fields, search terms, actions, account details,
// pending confirmations or microphone / capture requests.
const panels = [
  'settings', 'connections', 'vault', 'routines', 'team-routines', 'members',
  'news', 'about', 'help', 'hidden',
] as const
type Panel = (typeof panels)[number]
export type Section = 'settings' | 'connections' | 'details' | 'bot' | 'tool' | 'rail'
type Page = { name: string; top: number }
type View = {
  id: string
  drawer: boolean
  modal?: Panel
  details: boolean
  bot?: string
}
type Place = Partial<View> & { pages?: Partial<Record<Section, Page>> }
const key = 'rhare.place.v1'
const id = (s: unknown): s is string => typeof s === 'string' && /^[\w-]{1,128}$/.test(s)
const panel = (s?: string) => panels.find(name => name === s)
function read(storage: 'sessionStorage' | 'localStorage'): Place {
  try {
    const saved = JSON.parse(window[storage].getItem(key) ?? 'null')
    if (saved && id(saved.id)) return saved
  } catch { /* A restricted browser can still use the app. */ }
  return {}
}

// A reload belongs to this window, even when another tab has been active.
// A fresh / launch belongs to the device. Explicit links always win.
export function lastPlace(direct?: string): Place {
  if (!__BRANDED__ || location.hash || new URLSearchParams(location.search).has('connect')) return {}
  if (!direct) return read('localStorage')
  const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
  if (navigation?.type !== 'reload' && navigation?.type !== 'back_forward' && !history.state?.layer) return {}
  const tab = read('sessionStorage')
  // A link can open the app just as an update reloads it, before anything is
  // drawn. This window then has no place yet, and the link still wins.
  const updating = !!navigation && new URL(navigation.name).searchParams.has('rgos_reload')
  const saved = tab.id || updating ? tab : read('localStorage')
  return saved.id === direct ? saved : {}
}

export function devicePlace(direct: string, threads: { id: string; group: boolean; botIds: string[] }[], hidden: Record<string, string>) {
  const saved = lastPlace(direct)
  const thread = threads.find(t => t.id === saved.id && hidden[t.id] !== 'hidden')
  const initial = thread ? saved : {}
  const modal = panel(initial.modal)
  const pages: NonNullable<Place['pages']> = {}
  for (const section of ['settings', 'connections', 'details', 'bot', 'tool', 'rail'] as const) {
    if ((section === 'settings' || section === 'connections') && modal !== section) continue
    if (section === 'details' && !initial.details) continue
    if (section === 'bot' && !initial.bot) continue
    const item = initial.pages?.[section]
    if (typeof item?.name === 'string' && item.name.length <= 64 && Number.isFinite(item.top) && item.top >= 0)
      pages[section] = { name: item.name, top: Math.min(1e7, item.top) }
  }
  let view: View | undefined
  // Signing out unmounts all the panels at once. Keep their positions for
  // the next successful login instead of saving their unmount cleanups.
  function leave() {
    view = undefined
  }
  function save() {
    if (!__BRANDED__ || !view) return
    const data = JSON.stringify({ ...view, pages })
    try { window.sessionStorage.setItem(key, data) } catch { /* optional */ }
    if (!document.hidden) {
      try { window.localStorage.setItem(key, data) } catch { /* optional */ }
    }
  }
  return {
    first: {
      id: thread?.id,
      drawer: initial.drawer === true,
      modal: (modal === 'routines' && thread?.group) || (modal === 'members' && !thread?.group) ? undefined : modal,
      bot: thread && !thread.group && thread.botIds[0] === initial.bot ? initial.bot : undefined,
      details: initial.details === true && thread ? { id: thread.id } : undefined,
    },
    pages, save, leave,
    update(next: Omit<View, 'modal'> & { modal?: string }) {
      view = { ...next, modal: panel(next.modal) }
      save()
    },
  }
}
