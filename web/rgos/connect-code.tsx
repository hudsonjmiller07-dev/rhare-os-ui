// Connect Grok or Gemini from any device. The owner signs in on the
// provider's own page, picks a model and lets the bots use it.
import { useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight, Check, Copy } from 'lucide-react'
import { failure, names, request, type Model, type Snapshot } from './client'
import './connect-code.css'

export type CodeSignIn = {
  phase: 'checking' | 'browser' | 'code' | 'verifying' | 'model' | 'connected' | 'failed' | 'cancelled'
  error?: string
  url?: string
  code?: string
  paste?: boolean
  models?: { id: string; name: string }[]
}
export const connectsByCode = (id: Model) => id === 'grok' || id === 'gemini'
const page: Partial<Record<Model, string>> = { grok: 'Grok', gemini: 'Google' }

export function ConnectByCode({
  id,
  signIn,
  working,
  plan,
  send,
}: {
  id: Model
  signIn?: CodeSignIn
  working: string
  /** What the owner should know about their plan. */
  plan: ReactNode
  send: (action: string, more?: object) => Promise<void>
}) {
  const [agreed, agree] = useState(false)
  const [code, setCode] = useState('')
  const [picked, pick] = useState('')
  const [copied, setCopied] = useState(false)
  const name = names[id]
  const site = page[id]
  const cancel = (
    <button type="button" className="pill" disabled={!!working} onClick={() => send('cancelSignIn')}>
      Cancel
    </button>
  )
  if (signIn?.phase === 'checking' || signIn?.phase === 'verifying')
    return (
      <div className="ca-box ca-browser">
        <b role="status">Checking your sign-in…</b>
        {cancel}
      </div>
    )
  if (signIn?.phase === 'code' && signIn.url)
    return (
      <div className="ca-box ca-browser cc-code">
        <b role="status">Sign in on the {site} page</b>
        {signIn.code && (
          <>
            <p>Make sure the page shows this code.</p>
            <div className="cc-show">
              <output aria-label="Code">{signIn.code}</output>
              <button
                type="button"
                className="icon"
                aria-label={copied ? 'Copied' : 'Copy code'}
                onClick={() =>
                  void navigator.clipboard.writeText(signIn.code!).then(
                    () => setCopied(true),
                    () => {},
                  )
                }
              >
                {copied ? <Check size={18} /> : <Copy size={18} />}
              </button>
            </div>
          </>
        )}
        <a className="pill primary" href={signIn.url} target="_blank" rel="noopener noreferrer">
          Open the {site} page <ArrowUpRight size={16} />
        </a>
        {signIn.paste ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void send('signInCode', { code: code.trim() })
            }}
          >
            <label className="ca-input">
              Paste the code from {site}.
              <input
                value={code}
                onChange={(event) => setCode(event.target.value)}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="done"
                maxLength={1024}
              />
            </label>
            <button className="pill primary" disabled={!!working || !code.trim()}>
              {working === 'signInCode' ? 'Checking…' : 'Check code'}
            </button>
          </form>
        ) : (
          <p>Come back here after you sign in. We’ll connect automatically.</p>
        )}
        {cancel}
      </div>
    )
  if (signIn?.phase === 'model') {
    const models = signIn.models ?? []
    const model = picked.trim() || models[0]?.id || ''
    return (
      <form
        className="ca-box ca-browser"
        onSubmit={(event) => {
          event.preventDefault()
          void send('enable', { model, confirmed: true })
        }}
      >
        <b role="status">You are signed in</b>
        {models.length ? (
          <fieldset className="cc-models">
            <legend>Choose a model your plan covers. Your bots will use it.</legend>
            {models.map((one) => (
              <label key={one.id}>
                <input type="radio" name="model" checked={model === one.id} onChange={() => pick(one.id)} />
                <span>{one.name}</span>
              </label>
            ))}
          </fieldset>
        ) : (
          <label className="ca-input">
            {name} did not send its list of models. Type the one in your plan.
            <input
              value={picked}
              onChange={(event) => pick(event.target.value)}
              placeholder={id === 'grok' ? 'grok-…' : 'gemini-…'}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
            />
          </label>
        )}
        <button className="pill primary" disabled={!!working || !model}>
          {working === 'enable' ? 'Connecting…' : 'Connect ' + name}
        </button>
        {cancel}
      </form>
    )
  }
  return (
    <div className="ca-box ca-browser">
      <b>Use your {name} plan</b>
      <p>Sign in with {site}. Your password stays with {site}.</p>
      <p>{plan}</p>
      {signIn?.phase === 'failed' && (
        <p className="ca-error" role="alert">
          {signIn.error || 'Sign-in did not finish. Please try again.'}
        </p>
      )}
      <label className="ca-check">
        <input type="checkbox" checked={agreed} disabled={!!working} onChange={(event) => agree(event.target.checked)} />
        <span>My plan covers this use, and extra charges are turned off.</span>
      </label>
      <button
        type="button"
        className="pill primary"
        disabled={!!working || !agreed}
        onClick={() => send('connect', { confirmed: true, ...(signIn?.phase === 'failed' && { fresh: true }) })}
      >
        {working === 'connect' ? 'Starting…' : 'Connect ' + name}
      </button>
    </div>
  )
}

/** One tap from connected to bots that can use it. */
export function LetBotsUse({ id, state, refresh }: { id: Model; state: Snapshot; refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const asked = useRef(false)
  const name = names[id]
  // A bot whose imported notes are kept apart has its own rules.
  const without = state.bots.filter((bot) => !bot.order.includes(id) && !bot.library?.isolated)
  if (!without.length)
    return asked.current ? (
      <p role="status" className="ca-note">
        Your bots can use {name} now.
      </p>
    ) : null
  async function allow() {
    setBusy(true)
    setError('')
    asked.current = true
    try {
      for (const bot of without)
        await request(
          '/api/action',
          { type: 'updateBot', botId: bot.id, name: bot.name, instructions: bot.instructions, order: [...bot.order, id] },
          state.csrf,
        )
    } catch (reason) {
      setError(failure(reason))
    } finally {
      await refresh().catch(() => {})
      setBusy(false)
    }
  }
  return (
    <div className="ca-box ca-browser">
      <b>Let your bots use {name}</b>
      <p>
        {without.length > 3
          ? without.length + ' bots do not use it yet.'
          : without.map((bot) => bot.name).join(', ') + (without.length > 1 ? ' do' : ' does') + ' not use it yet.'}{' '}
        They keep their first choice and use {name} when that one is not available.
      </p>
      {error && (
        <p className="ca-error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="pill primary" disabled={busy} onClick={() => void allow()}>
        {busy ? 'Saving…' : 'Let them use ' + name}
      </button>
    </div>
  )
}
