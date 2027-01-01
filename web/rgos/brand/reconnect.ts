import { request, type Snapshot } from '../client'

// A dropped connection usually returns within seconds. Until then the screen
// stays as it is, without a notice.
export const grace = 4000

// fetch() failed or ran out of time. Any answer from a server, even an error
// page, is not a drop: that is what a phone sees after its access has ended.
export const dropped = (error: unknown) => error instanceof TypeError || error instanceof DOMException

/**
 * How long a paired phone may show its chats without an answer. It counts from
 * the start of the first request that gets none. Only an answer ends it, so no
 * event, retry or hanging request gives the screen more time.
 */
export function createLimit(expire: () => void) {
  let until = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let stop = new AbortController()
  function answered() {
    clearTimeout(timer)
    until = 0
  }
  function end() {
    if (!until) return
    answered()
    stop.abort(new DOMException('No answer in time.', 'TimeoutError'))
    stop = new AbortController()
    expire()
  }
  // Timers stand still while a phone sleeps. The clock does not.
  function check() {
    if (until && Date.now() >= until) end()
  }
  function start() {
    check()
    if (!until) {
      until = Date.now() + grace
      timer = setTimeout(end, grace)
    }
    return stop.signal
  }
  return { start, check, answered }
}

const marker = 'rgos.signed-out.v1'
const signOuts = () => {
  try {
    return localStorage.getItem(marker) ?? ''
  } catch {
    return undefined
  }
}
/** Every login that ended here, in any tab, ends the screens that used it. */
export function noteSignOut() {
  try {
    localStorage.setItem(marker, crypto.randomUUID())
  } catch {
    /* Without storage every new login starts a fresh screen. */
  }
}

async function ownerOf({ csrf }: Snapshot) {
  try {
    // The tag only tells whose login this is. The key beside it is not kept.
    const { owner } = await request<{ owner?: string }>(
      '/api/draft-recovery',
      { action: 'unlock' },
      csrf,
      AbortSignal.timeout(8000),
    )
    return owner
  } catch {
    return undefined
  }
}

/**
 * Names the screen a login belongs to. A restart gives this browser a new
 * login. The same owner keeps the screen, and only then. Another owner, a
 * sign-out in between or any doubt starts a fresh one.
 */
export function createSeats() {
  let seat = 'local'
  let csrf: string | undefined
  let ends: string | undefined
  let owner: Promise<string | undefined> = Promise.resolve(undefined)
  return async (state: Snapshot) => {
    if (!state.remote) {
      csrf = undefined
      return (seat = 'local')
    }
    if (state.csrf === csrf) return seat
    const paired = state.phoneAlerts !== undefined
    const known = csrf !== undefined
    const next = paired ? Promise.resolve(undefined) : ownerOf(state)
    const [before, now] = known ? await Promise.all([owner, next]) : []
    const same = known && !!before && before === now && ends !== undefined && ends === signOuts()
    csrf = state.csrf
    ends = signOuts()
    owner = next
    return same ? seat : (seat = state.csrf)
  }
}
