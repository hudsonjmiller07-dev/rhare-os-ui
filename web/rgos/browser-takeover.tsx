// The owner finishes a sign-in on a live picture of the bots' browser: a code,
// a check, or a form the bot could not fill in. What is typed goes from the one
// uncontrolled field straight into the request. It is never state, a draft, a
// message or anything a bot can read.
import { useEffect, useId, useRef, useState, type PointerEvent, type Ref } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { ChevronDown, ChevronUp, CornerDownLeft, Delete, Eye, EyeOff, LoaderCircle, Lock, TriangleAlert } from 'lucide-react'
import { createTurn, pagePoint, pageSize, type Call, type Frame, type Step } from './takeover-frame'
import './browser-takeover.css'

export type Turn = { id: string; botId: string; host: string; label: string; why: string; expires: number }
type Props = {
  turn: Turn
  /** Posts one step to /api/sign-ins. */
  call: Call
  /** 'later' only hides it. The page keeps waiting until `turn.expires`. */
  onClose: (how: 'done' | 'stop' | 'closed' | 'later') => void
}
const sameSite = (one: string, other: string) => one === other || one.endsWith('.' + other) || other.endsWith('.' + one)

function Live({ turn, call, onClose, heading }: Props & { heading: Ref<HTMLHeadingElement> }) {
  const field = useRef<HTMLInputElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const steps = useRef<ReturnType<typeof createTurn>>(null)
  const latest = useRef({ call, onClose })
  const [frame, setFrame] = useState<Frame>()
  const [busy, setBusy] = useState(true)
  const [problem, setProblem] = useState('')
  const [shown, setShown] = useState(/code/i.test(turn.why))
  const id = useId()
  useEffect(() => {
    latest.current = { call, onClose }
  })

  useEffect(() => {
    const box = stage.current!
    const size = () => pageSize(box.clientWidth, box.clientHeight)
    const turnSteps = createTurn(turn.id, (step) => latest.current.call(step), {
      frame: setFrame, busy: setBusy, problem: setProblem, ended: (how) => latest.current.onClose(how),
    })
    steps.current = turnSteps
    void turnSteps.send({ action: 'look', ...size() })
    // The phone's keyboard only covers the page. A turned phone reshapes it.
    let width = box.clientWidth
    const watch = new ResizeObserver(() => {
      if (Math.abs(box.clientWidth - width) < 40) return
      width = box.clientWidth
      void turnSteps.send({ action: 'look', ...size() })
    })
    watch.observe(box)
    return () => {
      watch.disconnect()
      turnSteps.close()
    }
  }, [turn.id])

  const send = (step: Step) => steps.current!.send(step)
  async function type() {
    const input = field.current!
    const text = input.value
    if (!text) return void send({ action: 'key', key: 'Enter' })
    input.value = '' // Gone from here before it is on its way.
    if (!(await send({ action: 'type', text })) && !input.value) input.focus()
  }
  function release(event: PointerEvent<HTMLImageElement>) {
    const from = start.current
    start.current = null
    if (!from || !frame) return
    const box = event.currentTarget.getBoundingClientRect()
    const by = from.y - event.clientY
    if (Math.abs(by) > 14) return void send({ action: 'scroll', by: Math.max(-2000, Math.min(2000, Math.round((by / box.height) * frame.height))) })
    if (Math.abs(from.x - event.clientX) > 14) return
    void send({ action: 'tap', ...pagePoint(box, frame, event.clientX, event.clientY) })
  }
  const scroll = (way: 1 | -1) => void send({ action: 'scroll', by: way * Math.round((frame?.height ?? 600) * 0.6) })
  const away = !!frame?.host && !sameSite(frame.host, turn.host)

  return (
    <>
      <header>
        <Dialog.Title className="takeover-title" ref={heading} tabIndex={-1}>Finish the sign-in</Dialog.Title>
        <Dialog.Description className="takeover-why">{turn.why} Tap the page, then type below.</Dialog.Description>
        <p className="takeover-host" data-away={away || undefined} role={away ? 'alert' : undefined}>
          {away ? <TriangleAlert aria-hidden="true" size={16} /> : <Lock aria-hidden="true" size={16} />}
          <bdi>{frame?.host || turn.host}</bdi>
          {away && <span>This is not {turn.host}. Type nothing here unless you know this address.</span>}
        </p>
      </header>
      <div className="takeover-stage" ref={stage} aria-busy={busy}>
        {frame && (
          <img
            alt={'Live picture of ' + frame.host}
            draggable={false}
            src={'data:image/jpeg;base64,' + frame.picture}
            onPointerDown={(event) => { if (event.isPrimary && event.button === 0) start.current = { x: event.clientX, y: event.clientY } }}
            onPointerUp={release}
            onPointerCancel={() => { start.current = null }}
          />
        )}
        {busy && <LoaderCircle className="takeover-spin" aria-label="Working" size={24} />}
      </div>
      {problem && <p className="takeover-problem" role="alert">{problem}</p>}
      <form className="takeover-keys" onSubmit={(event) => { event.preventDefault(); void type() }}>
        <label htmlFor={id} className="takeover-label">Type into the page</label>
        <div className="takeover-field">
          <input
            id={id} ref={field} type="text" maxLength={500} data-hidden={!shown || undefined}
            autoComplete="one-time-code" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            data-1p-ignore data-lpignore="true" enterKeyHint="send"
          />
          <button type="button" aria-label={shown ? 'Hide what I type' : 'Show what I type'} aria-pressed={shown} onClick={() => setShown(!shown)}>
            {shown ? <EyeOff aria-hidden="true" size={19} /> : <Eye aria-hidden="true" size={19} />}
          </button>
        </div>
        <button type="submit" className="takeover-type">Type</button>
        <div className="takeover-tools">
          <button type="button" onClick={() => void send({ action: 'key', key: 'Enter' })}><CornerDownLeft aria-hidden="true" size={18} /> Enter</button>
          <button type="button" aria-label="Delete one letter on the page" onClick={() => void send({ action: 'key', key: 'Backspace' })}><Delete aria-hidden="true" size={19} /></button>
          <button type="button" onClick={() => void send({ action: 'key', key: 'Tab' })}>Next field</button>
          <button type="button" aria-label="Scroll up" onClick={() => scroll(-1)}><ChevronUp aria-hidden="true" size={20} /></button>
          <button type="button" aria-label="Scroll down" onClick={() => scroll(1)}><ChevronDown aria-hidden="true" size={20} /></button>
        </div>
      </form>
      <p className="takeover-note">The bot can’t see this page or what you type.</p>
      <footer>
        <button type="button" onClick={() => void send({ action: 'stop' })}>Stop sign-in</button>
        <button type="button" className="takeover-done" disabled={away} onClick={() => void send({ action: 'done' })}>I’m signed in</button>
      </footer>
    </>
  )
}

export function BrowserTakeover(props: Props) {
  // Not the text field, which would open a phone's keyboard over the page.
  const heading = useRef<HTMLHeadingElement>(null)
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) props.onClose('later') }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="takeover-backdrop" />
        <Dialog.Popup className="takeover" initialFocus={heading}>
          <Live key={props.turn.id} {...props} heading={heading} />
          <Dialog.Close className="takeover-later">Later</Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
export default BrowserTakeover
