// The secure Vault form that opens over a chat, either because a bot asked or
// because the owner typed, pasted or chose to add a credential.
//
// The secret lives in one uncontrolled password field and in the single POST
// to /api/vault. It is never React state, an attribute, a draft or a message.
import {
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { rememberVault } from './vault-names'
import { Check, Eye, EyeOff, LoaderCircle, X } from 'lucide-react'
import { assignment, chatSecret, keySpots, kinds, plainWord, secretEnd, spokenSecret, unfinishedSecret, visible } from '../../../rgos/server/secret-text.mjs'
import { failure, request, type Action, type Message } from '../client'

type Kind = 'env' | 'login'
type Entry = {
  id: string
  kind: string
  label: string
  fields: Record<string, string>
  server: string
  project?: boolean
  revision: number
}

// ---- Finding a credential in the owner's words -------------------------
export type Found = {
  value: string
  /** The owner's other words, all of them, and where the value stood. */
  rest: string
  at: number
  /** What stands on either side of the value, to put it back exactly. */
  around: [before: string, after: string]
  /** Nothing is left but an introduction such as "my key is". */
  bare?: boolean
  name?: string
  variable?: string
  login?: boolean
  site?: string
  username?: string
  several?: boolean
  /** Recognised only by what stood before it in the message box. */
  loose?: boolean
}
const credential = chatSecret
// "My Stripe API key is", right before the secret itself.
const lead = new RegExp(
  '(?:([\\w.-]+)[ \\t]+)?\\b(' +
    kinds +
    '|key)["\']?[ \\t]*(?::|=|\\bis\\b)?[ \\t]*(?:Bearer[ \\t]+)?[\'"]?$',
  'i',
)
const filler =
  /^(?:my|the|our|your|a|an|new|old|this|that|is|and|with|here|here's|use|using|its?|for|of|to|s)$/i
// "…and here is my" says nothing once the rest of the sentence is gone.
const dangling =
  /(?:[\s,;:=-]*\b(?:and|with|use|using|my|the|our|a|an|new|this|here(?:['’]?s)?|is)\b)*[\s,;:=-]*$/i
const known: Record<string, string> = {
  COMPOSIO_API_KEY: 'Composio API key',
  GITHUB_TOKEN: 'GitHub token',
  SLACK_TOKEN: 'Slack token',
  ANTHROPIC_API_KEY: 'Anthropic API key',
  GOOGLE_API_KEY: 'Google API key',
  WEBHOOK_SECRET: 'Webhook secret',
}
const shapes: [RegExp, string][] = [
  [/^sk_(?:live|test)_/, 'Stripe key'],
  [/^sk-proj-/, 'OpenAI API key'],
  [/^AKIA/, 'AWS access key'],
]
const nameFor = (value: string, variable?: string) =>
  (variable && known[variable]) || shapes.find(([shape]) => shape.test(value))?.[1]

/** What the words just before a secret call it. */
function introduce(before: string, spoken?: { index: number; kind: string }) {
  let [index, called, kind] = [0, '', '']
  if (spoken) {
    ;({ index, kind } = spoken)
    const [word, name] = /([\w.-]+)[ \t]+["'*`]*$/.exec(before.slice(0, index)) ?? []
    if (word) [index, called] = [index - word.length, name]
  } else {
    const said = lead.exec(before)
    if (!said) return { words: before }
    ;({ index } = said)
    ;[, called, kind] = said
  }
  // "The password for the shop" names its place last.
  const [, plain, place] = /^(\S+)[ \t]+(?:for|to)[ \t]+(?:(?:the|my|our|a)[ \t]+)?(.+)$/i.exec(kind) ?? []
  const about = place ?? (called && !filler.test(called) ? called : undefined)
  const type = (plain ?? kind).toLowerCase().replace(/[ _-]+/g, ' ').replace(/^api\b/, 'API')
  return {
    about,
    name: about && about[0].toUpperCase() + about.slice(1) + ' ' + type,
    words: before.slice(0, index),
  }
}
type Spot = Omit<Found, 'rest' | 'at' | 'around' | 'bare' | 'several'> & {
  start: number
  end: number
  /** Text up to here may still belong to it. */
  far: number
  unsure?: boolean
}

/** The first credential in the text and where it stands. */
function locate(text: string): Spot | undefined {
  const pair = assignment.exec(text)
  const spot = (value: string, from: number) => {
    const start = text.indexOf(value, from)
    // A closing quote says where the value ends. Other words may follow it.
    const [quoted, , inside] = /^(["'])([^"']+)\1[}\]),;.]*(?=\s[^"']*$|$)/.exec(value) ?? []
    const end = start + (quoted ?? value).length
    const far = secretEnd(text, end)
    // A quote that isn't closed goes on after this line.
    const open = /^["'`]/.test(value) && !value.slice(1).includes(value[0])
    return { value: inside ?? value.replace(/^(['"])(.*)\1$/, '$2'), start, end, far, unsure: open || far > end }
  }
  const [key] = keySpots(text)
  if (key && !(pair && key.start >= pair.index && key.start < pair.index + pair[0].length)) {
    const variable = credential(key.value)?.variable
    return {
      ...key,
      variable,
      name: nameFor(key.value, variable) ?? introduce(text.slice(0, key.start)).name,
    }
  }
  if (pair) {
    const place = spot(pair[2].trim(), pair.index + pair[0].length - pair[2].length)
    return { ...place, variable: pair[1], name: pair[1] }
  }
  const said = spokenSecret(text)
  if (!said?.value) return
  const { index = 0, kind, start, value, login } = said
  const place: Spot = said.below ? { value, start: start!, end: said.end!, far: said.far!, unsure: said.unsure } : spot(value, start!)
  if (kind) {
    // DB_PASSWORD: 'x' is a variable, as DB_PASSWORD='x' is.
    const [prefix] = /\w*$/.exec(text.slice(0, index))!
    const [suffix] = /^_?\w*/.exec(text.slice(index))!
    const whole = prefix + suffix
    if (/^[A-Z\d]+(?:_[A-Z\d]+)+$/i.test(whole)) return { ...place, login: false, variable: whole.toUpperCase(), name: whole }
    const { about, name, words } = introduce(text.slice(0, place.start), { index, kind })
    const user = login
      ? (/([^\s,;:=]+@[^\s,;]+)/.exec(words) ??
        /\buser(?:[ _-]?name)?\s*(?::|=|\bis\b)\s*([^\s,;]+)/i.exec(words))
      : null
    return { ...place, login, ...(login ? { site: about, username: said.username ?? user?.[1] } : { name }) }
  }
  return { ...place, login, username: said.username }
}
/** The same text without that credential. Every other word stays. */
function without(text: string, { start, end }: Spot) {
  let before = text.slice(0, start)
  const after = text.slice(end)
  if (/^[\r\n]/.test(after)) before = before.trimEnd()
  // "My key is" followed by the next words would read as a credential again.
  if (credential(before + after)) before = before.replace(/[ \t]*(?::|=|\bis\b)[ \t]*(?:Bearer[ \t]+)?$/i, '')
  return { rest: before + after, at: before.length }
}
export function findSecret(message: string): Found | undefined {
  const text = visible(message)
  if (!credential(text)) return
  const several: Found = { value: '', rest: text, at: text.length, around: [text, ''], several: true }
  const spot = /-----BEGIN /.test(text) ? undefined : locate(text)
  if (!spot?.value || spot.unsure || /[\r\n]/.test(spot.value)) return several
  const { start, end, far: _far, unsure: _unsure, ...found } = spot
  const kept = without(text, spot)
  if (credential(kept.rest) || kept.rest.includes(found.value)) return several
  const { index = 0, kind, username = '' } = spokenSecret(text) ?? {}
  // Only when nothing but "is" stands between those words and the value.
  const between = kind && index < start ? text.slice(index + kind.length, start).replace(username, '') : 'x'
  const spoken = kind && !between.replace(/\b(?:is|s|bearer|to|was)\b|\W/gi, '') ? { index: index - /\w*$/.exec(text.slice(0, index))![0].length, kind } : undefined
  const { words } = introduce(text.slice(0, start), spoken)
  const bare = !text.slice(end).trim() && !words.replace(/["'*`]+$/, '').replace(dangling, '').trim()
  const from = text.indexOf(found.value, start)
  return { ...found, ...kept, bare, around: [text.slice(0, from), text.slice(from + found.value.length)] }
}
/** The words around every credential in a text that holds more than one. */
function scrub(text: string) {
  let left = text.replace(/-----BEGIN [\s\S]*?(?:-----END [^\n]*|$)/g, '')
  for (let i = 0; i < 50 && credential(left); i++) {
    const spot = locate(left)
    if (!spot?.value) break
    // Whatever may still belong to it goes too.
    left = without(left, { ...spot, end: spot.far }).rest
  }
  if (!credential(left)) return left
  left = left
    .split('\n')
    .filter((line) => !credential(line))
    .join('\n')
  return credential(left) ? '' : left
}

const asksForIt = /(?:password|passcode|secret|token|api[ _-]?key|\/vault)\s*[:=]?\s*$/i
/** Prose or a plain link after "my password" is not one. */
function prose(value: string) {
  const words = value.split(/\s+/)
  if (words.every((word) => /^https?:\/\//i.test(word) && plainWord(word))) return true
  const small = new Set(value.toLowerCase().match(/\b(?:the|a|to|and|is|of|in|for|it|my)\b/g))
  return words.length > 8 && small.size > 2 && words.every(plainWord)
}
/** A paste that only the words before it give away, such as "my password". */
export function looseSecret(pasted: string, before: string): Found | undefined {
  const value = pasted.trim()
  if (!value || !asksForIt.test(before) || prose(value)) return
  const at = pasted.indexOf(value)
  return {
    value,
    rest: '',
    at: 0,
    around: [pasted.slice(0, at), pasted.slice(at + value.length)],
    bare: true,
    loose: true,
    several: /[\r\n]/.test(value),
    login: /pass(?:word|code)\s*[:=]?\s*$/i.test(before),
  }
}

// Nothing in the message marks such a value once it is back there. Remember
// each one by its length and a salted mark, never by its text, so it still
// can't be sent or stored, whatever is typed around it.
export type Held = { size: number; mark: string; several: boolean }[]
const primes = [67108859, 67108837]
const salt = [...crypto.getRandomValues(new Uint32Array(2))].map((n, i) => 65536 + (n % (primes[i] - 65536)))
/** The marks of every run of `size` characters, read once from the start. */
function* marks(text: string, size: number) {
  const sums = [0, 0]
  const tops = primes.map((prime, i) => {
    let top = 1
    for (let n = 1; n < size; n++) top = (top * salt[i]) % prime
    return top
  })
  for (let at = 0; at < text.length; at++) {
    for (const i of [0, 1]) {
      if (at >= size) sums[i] = (sums[i] + primes[i] - ((text.charCodeAt(at - size) * tops[i]) % primes[i])) % primes[i]
      sums[i] = (sums[i] * salt[i] + text.charCodeAt(at)) % primes[i]
    }
    if (at >= size - 1) yield { start: at - size + 1, mark: sums.join('.') }
  }
}
export function hold(value: string, held: Held = []): Held {
  const text = value.replace(/\r\n?/g, '\n').trim()
  if (!text || findHeld(text, held)?.value === text) return held
  const [{ mark }] = marks(text, text.length)
  return [...held, { size: text.length, mark, several: text.includes('\n') }]
}
export function findHeld(text: string, held: Held = []): Found | undefined {
  for (const { size, mark, several } of held)
    for (const { start, mark: found } of marks(text, size)) {
      if (found !== mark) continue
      const around: Found['around'] = [text.slice(0, start), text.slice(start + size)]
      return { value: text.slice(start, start + size), rest: around.join(''), at: start, around, loose: true, several }
    }
}

/** The part of a message that may be stored on this device as a draft. */
export function storable(message: string, held?: Held) {
  let text = message
  for (let found = findHeld(text, held); found; found = findHeld(text, held)) text = found.rest
  const words = credential(text) ? scrub(text) : text
  // Typing a key by hand reaches a recognisable shape only near its end. Keep
  // the unfinished word out of the draft. Addresses and checksums stay.
  const last = /\S+$/.exec(words)
  return last && unfinishedSecret(last[0]) ? words.slice(0, last.index) : words
}

// ---- Shared pieces -----------------------------------------------------
const quietField = {
  autoComplete: 'off',
  autoCorrect: 'off',
  autoCapitalize: 'none',
  spellCheck: false,
  // Password managers must not fill in, or offer to keep, what belongs here.
  'data-1p-ignore': '',
  'data-bwignore': '',
  'data-lpignore': 'true',
  'data-form-type': 'other',
}
const phoneWidth = matchMedia('(max-width: 699px)')
const list = (csrf: string, signal: AbortSignal) =>
  request<Entry[]>('/api/vault', { action: 'list' }, csrf, signal)
const host = (site: string) =>
  site
    .trim()
    .replace(/^[a-z]+:\/\//i, '')
    .split(/[/?#]/)[0]
const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase()

/** Which entry this is, beyond its name. */
function exactly({ label, kind, fields }: Entry) {
  const more =
    kind === 'login'
      ? [fields.username, fields.site].filter((text) => text && text !== label).join(', ')
      : fields.variable !== label && fields.variable
  return more ? <bdi> ({more})</bdi> : null
}

/** Plain words for a failed save. Never contains anything the owner typed. */
function explain(error: unknown) {
  if (navigator.onLine === false) return 'You’re offline, so this isn’t saved yet. Reconnect and try again.'
  if (error instanceof TypeError || error instanceof SyntaxError || error instanceof DOMException)
    return 'Couldn’t reach RGOS, so this may not be saved yet. Try again.'
  return failure(error)
}

const KeyIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11.2" cy="7.6" r="2.7" />
    <path d="M8.5 7.6H2.4v2.5M5 7.6v1.7" />
  </svg>
)

/** "Save … to your Vault". The name can't leave its place or push ours away. */
const SaveTitle = ({ label }: { label: string }) => (
  <span className="vb-save">
    Save <bdi>{label}</bdi> to your Vault
  </span>
)

function Row({ title, children, end }: { title: ReactNode; children: ReactNode; end?: ReactNode }) {
  return (
    <div className="vb-row">
      <span className="vb-tile" aria-hidden="true">
        <KeyIcon />
      </span>
      <div className="vb-copy">
        <strong>{title}</strong>
        <span>{children}</span>
      </div>
      {end}
    </div>
  )
}

type Leaving = 'close' | 'escape' | 'outside'
/** One dialog for every way to save. A sheet on a phone, like all others. */
export function Modal({ leave, first, children }: {
  leave: (how: Leaving) => void
  /** The field to start in. */
  first?: () => HTMLElement | null | undefined
  children: ReactNode
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(open, { reason }) => {
        if (!open)
          leave(reason === 'escape-key' ? 'escape' : /outside|focus/.test(reason) ? 'outside' : 'close')
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop forceRender className="rp-backdrop" />
        <Dialog.Viewport className="rp-viewport">
          <Dialog.Popup
            className="rp-popup rp-editor vb vb-dialog"
            initialFocus={() => {
              // Scrolling to a field in a sheet that is still sliding up would
              // throw the whole page about.
              const field = first?.()
              field?.focus({ preventScroll: true })
              return !field
            }}
            // The chat decides where to go next.
            finalFocus={false}
          >
            {children}
            <Dialog.Close aria-label="Close" className="rp-close">
              <X size={18} />
            </Dialog.Close>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

const lineBreak = '\u2028'
type Seed = Omit<Found, 'value' | 'rest' | 'at' | 'around' | 'bare'> & {
  /** Taken out of the message box, or out of a paste. */
  from?: 'typed' | 'pasted'
  /** A connect card needs the Composio key, so an earlier one can be reused. */
  connects?: boolean
}
const composioKey = 'COMPOSIO_API_KEY'
export const composioSeed: Seed = { variable: composioKey, name: known[composioKey], connects: true }
type FormProps = {
  csrf: string
  title: ReactNode
  /** One quiet line: who asks, and where the key goes. */
  about: ReactNode
  /** What a bot asked for. Its kind and name are fixed. */
  asked?: NonNullable<Message['vaultRequest']>
  seed?: Seed
  /** Hands the detected value over once, straight into the field. */
  take?: () => string
  /** Puts words from the field back where they stood in the message. */
  saved: (label: string) => void
  /** Closed without saving. Gets back what was taken out of the message. */
  cancel: (value: string) => void
}
type FormHandle = { leave: (how: Leaving) => void; first: () => HTMLElement | null }

function SecretForm(props: FormProps) {
  const form = useRef<FormHandle>(null)
  return (
    <Modal leave={(how) => form.current?.leave(how)} first={() => form.current?.first()}>
      <Fields {...props} handle={form} />
    </Modal>
  )
}

function Fields({ csrf, title, about, asked, seed, take, saved, cancel, handle }: FormProps & {
  handle: Ref<FormHandle>
}) {
  const id = useId()
  const secret = useRef<HTMLInputElement>(null)
  const site = useRef<HTMLInputElement>(null)
  const username = useRef<HTMLInputElement>(null)
  const name = useRef<HTMLInputElement>(null)
  const note = useRef<HTMLInputElement>(null)
  const safe = useRef<HTMLButtonElement>(null)
  const middle = useRef<HTMLDivElement>(null)
  const sending = useRef(false)
  const [busy, lock] = useState(false)
  const [shown, show] = useState(false)
  const [kind, setKind] = useState<Kind>(asked?.kind ?? (seed?.login ? 'login' : 'env'))
  const [clash, meet] = useState<Entry>()
  const [reuse, offer] = useState(false)
  const [renaming, rename] = useState(false)
  const [spaced, space] = useState(false)
  /** Only whether something is there, never what. */
  const [filled, fill] = useState(false)
  const [staying, stay] = useState(false)
  const [problem, warn] = useState<{ text: string; at?: 'secret' | 'site' | 'username' | 'name' | 'note' }>()
  const login = kind === 'login'
  const named = !asked && (!login || renaming)
  const fields = { secret, site, username, name, note }

  function clear() {
    for (const field of Object.values(fields)) if (field.current) field.current.value = ''
    fill(false)
  }
  const first = () => {
    if (clash) return safe.current
    const blank = [name, site, username, secret].find((f) => f.current && !f.current.value)
    return (blank ?? secret).current
  }
  useLayoutEffect(() => {
    const field = secret.current!
    const value = take?.()
    if (value) {
      // The field holds one line. Marked breaks come back with the text.
      field.value = value.replace(/\r\n?|\n/g, lineBreak)
      fill(true)
      space(/\s/.test(value))
      // An app update waits while a form holds something the owner entered.
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const leave = () => {
      clear()
      show(false)
    }
    const hide = () => document.hidden && show(false)
    window.addEventListener('pagehide', leave)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('pagehide', leave)
      document.removeEventListener('visibilitychange', hide)
      field.value = ''
    }
  }, [])
  useEffect(() => {
    if (clash) safe.current?.focus({ preventScroll: true })
  }, [clash])

  useEffect(() => {
    if (!seed?.connects) return
    const stop = new AbortController()
    void list(csrf, stop.signal)
      .then((rows) => {
        const old = rows.find((row) => row.kind === 'env' && row.fields.variable === composioKey)
        // Never interrupt someone who has already pasted a new one.
        if (stop.signal.aborted || !old || old.project || old.server || secret.current?.value) return
        offer(true)
        meet(old)
      })
      .catch(() => {
        /* Saving finds it too. */
      })
    return () => stop.abort()
  }, [])

  // The dialog takes the focus itself when a pressed button goes away. Go after it.
  function start(at: keyof typeof fields, select = false) {
    setTimeout(() => {
      fields[at].current?.focus()
      if (select) fields[at].current?.select()
    }, 50)
  }
  // The keyboard takes most of a phone. Keep the whole field in the part that
  // scrolls, without moving the focus or the page.
  useEffect(() => {
    const area = middle.current!
    const watch = new ResizeObserver(() => {
      const field = document.activeElement?.closest('.vb-field')
      if (!field || !area.contains(field)) return
      const [box, seen] = [field, area].map((el) => el.getBoundingClientRect())
      if (box.bottom > seen.bottom) area.scrollTop += box.bottom - seen.bottom + 4
      else if (box.top < seen.top) area.scrollTop += box.top - seen.top - 4
    })
    watch.observe(area)
    return () => watch.disconnect()
  }, [])
  function stop(text: string, at?: keyof typeof fields) {
    warn({ text, at })
    if (at) start(at)
  }
  async function save(replacing?: Entry) {
    // State is one render behind a fast double press. The ref is not.
    if (sending.current) return
    const read = (field: typeof secret) => field.current?.value.trim() ?? ''
    const value = read(secret)
    if (value.includes(lineBreak)) return stop('This has more than one line. Keep only the key or password.', 'secret')
    const user = read(username)
    const where = host(read(site))
    if (login && !user) return stop('Add your username or email.', 'username')
    if (!value) return stop(login ? 'Add the password.' : 'Paste the key here first.', 'secret')
    const typed = read(name)
    if (!asked && !login && !typed) return stop('Give it a name, so you can find it later.', 'name')
    const label = asked?.label ?? (replacing ? replacing.label : typed || where || user)
    const variable = asked ? asked.variable : typed === seed?.name ? seed?.variable : undefined
    const when = read(note)
    const composio = !asked && !login && variable === composioKey
    const details = Object.entries({ ...(login ? { site: where, username: user } : { variable }), note: when })
    sending.current = true
    lock(true)
    warn(undefined)
    const signal = AbortSignal.timeout(25000)
    try {
      const entries = await request<Entry[]>(
        '/api/vault',
        {
          action: 'save',
          kind,
          label,
          ...(replacing && { id: replacing.id, revision: replacing.revision }),
          // A replacement keeps the details it doesn't change.
          fields: { ...replacing?.fields, ...Object.fromEntries(details.filter(([, text]) => text)) },
          // Lets the connect cards in the chat use it, as the box says.
          ...(composio && { project: true }),
          value,
        },
        csrf,
        signal,
      )
      rememberVault(entries)
      clear()
      saved(label)
    } catch (error) {
      const text = explain(error)
      if (/already in use|entry changed/i.test(text)) {
        try {
          const rows = (await list(csrf, signal)).filter((row) => row.kind === kind)
          const byVariable = rows.find((row) => !!variable && row.fields.variable === variable)
          const byName = rows.find((row) => same(row.label, label))
          const current = /changed/i.test(text)
            ? rows.find((row) => row.id === replacing?.id)
            : /variable/i.test(text)
              ? byVariable
              : byName
          if (!current) {
            meet(undefined)
            warn({ text: 'Your Vault just changed. Try again.' })
          } else if (replacing && current.id !== replacing.id) {
            // Two different entries hold this name and this variable.
            meet(undefined)
            warn({ text: 'Two saved items already use this name. Open the Vault to tidy them up first.' })
          } else if (current.server) {
            meet(undefined)
            warn({ text: '“' + current.label + '” is linked to a server. Open the Vault to change it.' })
          } else {
            meet(current)
            if (/changed/i.test(text)) warn({ text: 'That item just changed. Choose again.' })
          }
        } catch (again) {
          meet(undefined)
          warn({ text: explain(again) })
        }
      } else {
        meet(undefined)
        stop(
          text,
          /display name/i.test(text) && named ? 'name' : /out of “When to use”/.test(text) ? 'note' : undefined,
        )
      }
    } finally {
      sending.current = false
      lock(false)
    }
  }
  function leave() {
    if (sending.current) return
    const value = (seed?.from && secret.current?.value.replaceAll(lineBreak, '\n')) || ''
    clear()
    cancel(value)
  }
  useImperativeHandle(handle, () => ({
    first,
    leave(how) {
      if (sending.current) return
      if (how === 'escape' && clash) {
        meet(undefined)
        return start('secret')
      }
      // A stray click beside the form never throws away what was entered.
      if (how === 'outside' && Object.values(fields).some((f) => f.current && f.current.value !== f.current.defaultValue))
        return stay(true)
      leave()
    },
  }))
  // What the bot asked for is already there. It counts as saved.
  const matches = !!asked && same(clash?.label, asked.label)
  // A bot's request can't replace an entry that has a variable, or another name.
  const locked = !!asked && !!clash && (!matches || !!clash.fields.variable)
  /** Turns on app connections for the saved key. Its value is not touched. */
  async function adopt({ id, revision, kind, label, fields, project }: Entry) {
    if (sending.current) return
    sending.current = true
    lock(true)
    try {
      if (!project)
        await request(
          '/api/vault',
          { action: 'save', id, revision, kind, label, fields, project: true },
          csrf,
          AbortSignal.timeout(25000),
        )
      clear()
      saved(label)
    } catch (error) {
      meet(undefined)
      warn({ text: explain(error) })
    } finally {
      sending.current = false
      lock(false)
    }
  }
  function keepOld() {
    if (sending.current) return
    warn(undefined)
    if (clash && seed?.connects) return void adopt(clash)
    if (matches) {
      clear()
      saved(asked!.label)
      return
    }
    meet(undefined)
    if (asked) return
    rename(true)
    start('name', true)
  }
  const issue = id + 'issue'
  const input = (
    key: keyof typeof fields,
    title: ReactNode,
    placeholder: string,
    max: number,
    initial?: string,
  ) => (
    <label className="vb-field">
      <span>{title}</span>
      <input
        {...quietField}
        ref={fields[key]}
        type="text"
        inputMode={key === 'site' ? 'url' : key === 'username' ? 'email' : undefined}
        autoCapitalize={key === 'note' ? 'sentences' : 'none'}
        placeholder={placeholder}
        maxLength={max}
        defaultValue={initial}
        readOnly={busy || !!clash}
        aria-invalid={problem?.at === key || undefined}
        aria-describedby={problem?.at === key ? issue : undefined}
      />
    </label>
  )
  return (
    <form
      className="vb-form"
      autoComplete="off"
      aria-busy={busy}
      onMouseDown={(e) => {
        // On a phone, a press here must not close the keyboard under the finger:
        // the sheet would move and the press would miss.
        if (phoneWidth.matches && (e.target as Element).closest('button')) e.preventDefault()
      }}
      onSubmit={(e) => {
        e.preventDefault()
        if (!clash) void save()
      }}
    >
      <header className="vb-top">
        <Dialog.Title className="vb-title">{title}</Dialog.Title>
        <Dialog.Description className="vb-about" id={id + 'about'}>
          {about}
        </Dialog.Description>
      </header>
      <div className="vb-scroll" ref={middle}>
        {!asked && !seed?.connects && (
          <div className="vb-kinds" role="group" aria-label="What are you saving?">
            {(['env', 'login'] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                disabled={busy || !!clash}
                onClick={() => {
                  setKind(k)
                  warn(undefined)
                }}
              >
                {k === 'env' ? 'Key' : 'Login'}
              </button>
            ))}
          </div>
        )}
        {seed?.several && (
          <p className="vb-note">
            There may be more than one key or password here. Show it and keep only one, or press X to put it all back.
          </p>
        )}
        {!asked && !login && !reuse && seed?.variable === composioKey && (
          <p className="vb-note">Saving this also lets you connect apps through Composio.</p>
        )}
        <div
          className="vb-fields"
          hidden={reuse}
          onInput={() => {
            if (problem) warn(undefined)
            if (staying) stay(false)
          }}
        >
          {asked?.variable && (
            <label className="vb-field">
              <span>Environment variable name</span>
              <input {...quietField} type="text" readOnly value={asked.variable} />
            </label>
          )}
          {named && input('name', 'Name', 'For example, Stripe key', 80, login ? undefined : seed?.name)}
          {login && input('site', 'Website', 'example.com', 200, asked?.site ?? seed?.site)}
          {login && input('username', 'Username or email', 'you@example.com', 180, seed?.username)}
          <div className="vb-field vb-secret" key="secret">
            <label htmlFor={id + 'secret'}>
              {login ? 'Password' : asked ? <bdi>{asked.label}</bdi> : 'Key'}
            </label>
            <input
              {...quietField}
              id={id + 'secret'}
              ref={secret}
              type={shown ? 'text' : 'password'}
              maxLength={8192}
              readOnly={busy || !!clash}
              enterKeyHint="done"
              aria-invalid={problem?.at === 'secret' || undefined}
              aria-describedby={problem?.at === 'secret' ? issue : id + 'about'}
              onInput={() => {
                fill(!!secret.current!.value.trim())
                if (spaced) space(/\s/.test(secret.current!.value.trim()))
              }}
            />
            <button
              type="button"
              className="vb-eye"
              aria-label={(shown ? 'Hide ' : 'Show ') + (login ? 'password' : 'key')}
              // Keep the cursor, and the phone's keyboard, where they are.
              onPointerDown={(e) => e.preventDefault()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => show(!shown)}
            >
              {shown ? <EyeOff size={16} strokeWidth={1.7} /> : <Eye size={16} strokeWidth={1.7} />}
            </button>
          </div>
          {input(
            'note',
            <>
              When to use <small>(Optional)</small>
            </>,
            'Your bots can read this',
            160,
          )}
        </div>
      </div>
      {/* Below the fields, never over them. */}
      <div className="vb-foot">
        {spaced && !seed?.several && !clash && (
          <p className="vb-note">
            This has spaces in it. Check that it’s only the {login ? 'password' : 'key'}, or press X to put it back.
          </p>
        )}
        {problem && (
          <p className="vb-problem" role="alert" id={issue}>
            {problem.text}
          </p>
        )}
        {staying && !clash && (
          <p className="vb-note" role="status">
            Nothing is saved yet. Press Submit to save it, or X to close without saving.
          </p>
        )}
        {clash ? (
          <div className="vb-clash" role="group" aria-labelledby={id + 'clash'}>
            <p id={id + 'clash'} role="alert">
              <bdi>“{clash.label}”</bdi>
              {exactly(clash)} is already in your Vault.{' '}
              {reuse
                ? 'Use it to connect your apps?'
                : !locked
                  ? 'Replace it with this one?'
                  : matches
                    ? 'To change it, open the Vault.'
                    : 'This request can’t change it.'}
            </p>
            <div className="vb-actions">
              {!locked && (
                <button
                  type="button"
                  className="vb-quiet"
                  disabled={busy}
                  onClick={() => {
                    if (!reuse) return void save(clash)
                    offer(false)
                    meet(undefined)
                    start('secret')
                  }}
                >
                  {reuse ? 'Enter a new one' : busy ? 'Replacing…' : 'Replace it'}
                </button>
              )}
              <button ref={safe} type="button" className="vb-main" disabled={busy} onClick={keepOld}>
                {reuse ? 'Use it' : matches || seed?.connects ? 'Keep the old one' : asked ? 'Go back' : 'Use another name'}
              </button>
            </div>
          </div>
        ) : (
          <div className="vb-actions">
            {/* Stays enabled while saving, so focus and the keyboard don't move. */}
            <button type="submit" className="vb-main vb-submit" disabled={!filled && !busy} aria-disabled={busy}>
              {busy && <LoaderCircle size={15} className="spin" />}
              {busy ? 'Saving…' : 'Submit'}
            </button>
          </div>
        )}
      </div>
    </form>
  )
}

// ---- A bot asked -------------------------------------------------------
export function VaultAsk({
  asked,
  messageId,
  botName,
  csrf,
  enabled,
  action,
}: {
  asked: NonNullable<Message['vaultRequest']>
  messageId: string
  botName: string
  csrf: string
  enabled: boolean
  action: Action
}) {
  const [open, toggle] = useState(false)
  const [kept, keep] = useState(false)
  const [issue, warn] = useState('')
  const [telling, tell] = useState(false)
  const card = useRef<HTMLElement>(null)
  const pressed = useRef(false)
  const saved = asked.saved || kept
  const wanted = <SaveTitle label={asked.label} />
  // The bot learns only that this entry exists. Pressing twice counts once.
  async function report() {
    if (pressed.current) return
    pressed.current = true
    tell(true)
    warn('')
    try {
      await action({ type: 'vaultSaved', messageId })
    } catch (error) {
      const text = explain(error)
      // Whatever was found missing can be entered again.
      if (/^Nothing is saved/.test(text)) keep(false)
      warn(text.startsWith('Couldn’t reach') ? 'Couldn’t reach RGOS.' : text)
    } finally {
      pressed.current = false
      tell(false)
    }
  }
  const settle = () => requestAnimationFrame(() => card.current?.focus({ preventScroll: true }))
  return (
    <section ref={card} className="vb vb-card vb-ask" tabIndex={-1} aria-label={'Vault request from ' + botName}>
      {saved ? (
        <>
          {/* Same words and size as before, so nothing around it moves. */}
          <Row
            title={wanted}
            end={
              <span className="vb-end">
                <span className="vb-done" role="status">
                  <Check size={14} strokeWidth={2} />
                  Submitted
                </span>
              </span>
            }
          >
            <span className="vb-form-line">
              <span>Vault · Secure form</span>
            </span>
          </Row>
          {!asked.saved && issue && (
            <div className="vb-retry" role="alert">
              <span>
                <bdi>{botName}</bdi> doesn’t know yet. {issue}
              </span>
              <button type="button" className="vb-pill" aria-disabled={telling} onClick={() => void report()}>
                Try again
              </button>
            </div>
          )}
        </>
      ) : !enabled ? (
        <Row title={wanted}>The Vault is turned off, so this can’t be saved right now.</Row>
      ) : (
        <>
          <Row
            title={wanted}
            end={
              <span className="vb-end">
                <button
                  type="button"
                  className="vb-pill"
                  aria-label="Open secure form"
                  aria-haspopup="dialog"
                  onClick={() => toggle(true)}
                >
                  Open
                </button>
              </span>
            }
          >
            Vault · Opens a secure form
          </Row>
          {issue && (
            <p className="vb-problem" role="alert">
              {issue}
            </p>
          )}
          {open && (
            <SecretForm
              csrf={csrf}
              asked={asked}
              title={wanted}
              about={
                <>
                  <bdi>{botName}</bdi> is asking. Goes straight to your Vault.
                </>
              }
              saved={() => {
                toggle(false)
                keep(true)
                settle()
                void report()
              }}
              cancel={() => {
                toggle(false)
                settle()
              }}
            />
          )}
        </>
      )}
    </section>
  )
}

// ---- The owner started it ----------------------------------------------
export type BoxSeed = Seed & { key: number }

export function VaultBox({
  seed,
  take,
  csrf,
  enabled,
  saved,
  close,
}: {
  seed: BoxSeed
  take: () => string
  csrf: string
  enabled: boolean
  saved: (label: string) => void
  close: (value?: string) => void
}) {
  if (!enabled)
    return (
      <Modal leave={() => close()}>
        <header className="vb-top">
          <Dialog.Title className="vb-title">The Vault is turned off</Dialog.Title>
          <Dialog.Description className="vb-about">Nothing was saved or sent.</Dialog.Description>
        </header>
      </Modal>
    )
  const found = !!seed.from && !seed.several
  return (
    <SecretForm
      csrf={csrf}
      seed={seed}
      take={take}
      saved={saved}
      cancel={close}
      title={found ? 'Save this to your Vault' : 'Add to your Vault'}
      about={found ? 'It stayed out of the chat. Goes straight to your Vault.' : 'Goes straight to your Vault.'}
    />
  )
}

export function VaultReceipt({ label, close }: { label: string; close: () => void }) {
  return (
    <div className="vb vb-card vb-receipt" role="status">
      <Row
        title={<bdi>{label}</bdi>}
        end={
          <>
            <span className="vb-done">
              <Check size={15} strokeWidth={2.4} />
              <span>
                Saved<span className="vb-where"> in Vault</span>
              </span>
            </span>
            <button type="button" className="vb-eye" aria-label="Dismiss" onClick={close}>
              <X size={16} />
            </button>
          </>
        }
      >
        Saved securely and kept private.
      </Row>
    </div>
  )
}
