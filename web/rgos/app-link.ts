import { failure, request } from './client'
import { blank, inMacWindow, trusted } from './brand/connect-card'
import type { Toolkit } from './integrations'

// Reserve a page in the tap itself. Never put a sign-in URL in navigation
// state, logs or storage. A blocked popup gets a normal link on the detail page.
export type SignIn = ReturnType<typeof startLink>
export function startLink(app: Toolkit, csrf: string) {
  const tab = blank(app.name)
  const controller = new AbortController()
  let opening = true
  const result: Promise<{ link?: string; opened?: boolean; error?: string }> = request<{ url: string }>(
    '/api/integrations', { action: 'connect', slug: app.slug }, csrf,
    AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]),
  ).then(({ url }) => {
    if (controller.signal.aborted) return {}
    const link = trusted(url)
    let opened = false
    try {
      if (inMacWindow()) {
        window.open(link, '_blank', 'noopener,noreferrer')
        opened = true
      } else if (tab && !tab.closed) {
        tab.location.replace(link)
        opened = true
      }
    } catch {
      tab?.close()
    }
    return { link, opened }
  }).catch((error) => {
    tab?.close()
    return { error: failure(error) }
  }).finally(() => { opening = false })
  return {
    result,
    cancel() {
      controller.abort()
      if (opening) tab?.close()
    },
  }
}
