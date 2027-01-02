// Some web views send an ordinary navigation even when asked to reload.
// The updater can explicitly mark that request without changing its chat.
export function isAppReload({ request, url, sameOrigin }: { request: Request; url: URL; sameOrigin: boolean }) {
  return sameOrigin && request.method === 'GET' && request.mode === 'navigate' &&
    /^\/(?:n\/[\w-]+)?$/.test(url.pathname) &&
    (request.cache === 'reload' || request.cache === 'no-cache' || url.searchParams.has('rgos_reload'))
}

export async function freshPage(
  request: Request,
  cached: (path: string) => Promise<Response | undefined>,
  network = fetch,
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const response = await network(request, { cache: 'no-store', signal: controller.signal })
    // Preserve redirects and access checks. Only a server outage or an
    // unavailable network should turn an explicit reload into offline mode.
    if (response.status < 500) return response
    return (await cached('/index.html')) ?? response
  } catch (error) {
    const shell = await cached('/index.html')
    if (shell) return shell
    throw error
  } finally {
    clearTimeout(timer)
  }
}
