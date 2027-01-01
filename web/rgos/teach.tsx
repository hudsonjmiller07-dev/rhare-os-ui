import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Film, Monitor, Trash2, X } from 'lucide-react'
import { recordScreen, screenCaptureAvailable, type ScreenButtons, type ScreenProgress } from './studio-capture'
import { draftRequest, extractFrames, type TeachFrame } from './teach-frames'
import './teach.css'

// Open image review with these files and the proposed question. The host
// replaces this dialog on success. Sending and saving still need approval.
type TeachProps = {
  destination: string
  close: () => void
  draft: (images: File[], question: string) => void | Promise<void>
}

type Still = TeachFrame & { checked?: boolean }
type Stage = 'start' | 'chooser' | ScreenProgress['phase'] | 'reading' | 'review'

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
}

function Preview({ frame, ready, failed }: { frame: Still; ready: () => void; failed: () => void }) {
  const image = useRef<HTMLImageElement>(null)
  const [zoom, setZoom] = useState(false)
  useLayoutEffect(() => {
    const url = URL.createObjectURL(frame.image)
    image.current!.src = url
    return () => URL.revokeObjectURL(url)
  }, [frame.image])
  return <>
    <div className={'teach-picture' + (zoom ? ' teach-zoom' : '')} tabIndex={zoom ? 0 : undefined}>
      <img ref={image} alt={'Screen at ' + clock(frame.seconds)} onLoad={ready} onError={failed} />
    </div>
    <button type="button" onClick={() => setZoom(!zoom)}>{zoom ? 'Fit image' : 'Zoom in'}</button>
  </>
}

export default function TeachRecording({ destination, close, draft }: TeachProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const work = useRef<AbortController | null>(null)
  const controls = useRef<ScreenButtons | null>(null)
  const [goal, setGoal] = useState('')
  const [stage, setStage] = useState<Stage>('start')
  const [elapsed, setElapsed] = useState(0)
  const [percent, setPercent] = useState(0)
  const [frames, setFrames] = useState<Still[]>([])
  const [index, setIndex] = useState(0)
  const [loaded, setLoaded] = useState<File>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const frame = frames[index]
  const next = frames.findIndex(item => !item.checked)
  const live = !/iPhone|iPad|iPod/.test(navigator.userAgent) &&
    !(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) && screenCaptureAvailable()

  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    const cancel = () => work.current?.abort()
    window.addEventListener('pagehide', cancel)
    return () => {
      window.removeEventListener('pagehide', cancel)
      cancel()
      node.close()
    }
  }, [])

  useLayoutEffect(() => {
    heading.current?.focus()
    dialog.current!.scrollTop = 0
  }, [stage, frame?.image])

  function reset() {
    work.current?.abort()
    work.current = null
    controls.current = null
    setFrames([])
    setLoaded(undefined)
    setIndex(0)
    setStage('start')
    setNotice('')
    setError('')
    setPercent(0)
    setElapsed(0)
  }

  function dismiss() {
    if (busy) return
    if (stage !== 'start' && stage !== 'review') reset()
    else close()
  }

  async function start(file?: File) {
    if (work.current || !goal.trim()) return
    const controller = new AbortController()
    work.current = controller
    const { signal } = controller
    setError('')
    try {
      if (!file) {
        setStage('chooser')
        const result = await recordScreen(false, signal, state => {
          setStage(state.phase)
          setElapsed(state.elapsed)
        }, buttons => { controls.current = buttons })
        signal.throwIfAborted()
        controls.current = null
        setNotice(result.reason)
        file = result.file
      }
      setStage('reading')
      const stills = await extractFrames(file, signal, setPercent)
      signal.throwIfAborted()
      setFrames(stills)
      setStage('review')
    } catch (cause) {
      if (work.current !== controller) return
      const cancelled = signal.aborted
      reset()
      if (!cancelled) {
        setError(cause instanceof Error && !(cause instanceof DOMException)
          ? cause.message : 'Couldn’t record the screen. Allow screen sharing or choose a saved recording.')
      }
    } finally {
      if (work.current === controller) work.current = null
    }
  }

  function remove() {
    if (frames.length === 1) return reset()
    setFrames(frames.filter(item => item !== frame))
    setIndex(Math.min(index, frames.length - 2))
    setLoaded(undefined)
    setError('')
  }

  function keep() {
    setFrames(frames.map(item => item === frame ? { ...item, checked: true } : item))
    const remaining = frames.findIndex((item, i) => i !== index && !item.checked)
    if (remaining >= 0) setIndex(remaining)
  }

  async function makeDraft() {
    if (busy || next !== -1 || !goal.trim()) return
    setBusy(true)
    setError('')
    try {
      const { images, question } = draftRequest(goal, frames)
      await draft(images, question)
    } catch {
      setError('Couldn’t open image review. Your stills are here. Try again.')
      setBusy(false)
    }
  }

  return (
    <dialog className="teach" ref={dialog} aria-labelledby="teach-title"
      onCancel={event => { event.preventDefault(); dismiss() }}>
      <header>
        <h2 id="teach-title" ref={heading} tabIndex={-1}>{frame ? 'Check each still' : 'Teach by recording'}</h2>
        <button type="button" onClick={dismiss} disabled={busy} aria-label={frame || stage === 'start' ? 'Close' : 'Cancel'}>
          <X size={20} />
        </button>
      </header>
      <fieldset disabled={busy}>
        {(stage === 'start' || frame) && <label>What are you showing?
          <input value={goal} maxLength={300} placeholder="How to sort new orders"
            onChange={event => setGoal(event.target.value)} />
        </label>}
        {stage === 'start' ? <>
          <p>{destination} can write steps and guide you. It can’t click through apps for you.</p>
          <div className="teach-card">
            <strong>Hide passwords, codes and private details first.</strong>
            <p>Show one window if you can. Hold each step for a few seconds. The video stays on this device.</p>
          </div>
          {live && <button type="button" disabled={!goal.trim()} className="teach-primary" onClick={() => start()}>
            <Monitor size={19} /> Record screen
          </button>}
          <button type="button" disabled={!goal.trim()} className={live ? '' : 'teach-primary'} onClick={() => picker.current?.click()}>
            <Film size={19} /> Choose a recording
          </button>
          <input hidden ref={picker} type="file" accept="video/mp4,video/quicktime,video/webm,.mov,.m4v"
            onChange={event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void start(file)
            }} />
          <p>Up to 10 minutes. No sound. {live ? 'Live recording stops at 200 MB.' : 'Use your device’s screen recorder first.'}</p>
        </> : frame ? <>
          <p>Remove private stills. Add any clicks, keys or rules the pictures missed.</p>
          {notice && <p>{notice}</p>}
          <div className="teach-row">
            <button type="button" aria-label="Previous still" disabled={!index} onClick={() => setIndex(index - 1)}>
              <ChevronLeft size={20} />
            </button>
            <strong role="status">{index + 1} of {frames.length} · {clock(frame.seconds)}{frame.checked && ' · Kept'}</strong>
            <button type="button" aria-label="Next still" disabled={index === frames.length - 1} onClick={() => setIndex(index + 1)}>
              <ChevronRight size={20} />
            </button>
          </div>
          <Preview key={frame.seconds} frame={frame} ready={() => setLoaded(frame.image)}
            failed={() => setError('Couldn’t show this still. Remove it to continue.')} />
          <label>Note for this still
            <textarea rows={2} maxLength={500} value={frame.note} placeholder="Optional"
              onChange={event => setFrames(frames.map(item => item === frame ? { ...item, note: event.target.value } : item))} />
          </label>
          <div className="teach-row">
            <button type="button" className="teach-remove" onClick={remove}><Trash2 size={17} /> Remove</button>
            {next >= 0 && (frame.checked
              ? <button type="button" onClick={() => setIndex(next)}>Next unchecked</button>
              : <button type="button" className="teach-primary" disabled={loaded !== frame.image} onClick={keep}>
                {frames.filter(item => !item.checked).length > 1 ? 'Keep and next' : 'Keep'}
              </button>)}
          </div>
          {next < 0 && <>
            <p>Review {frames.length} {frames.length === 1 ? 'still' : 'stills'} and your notes before sending to {destination}. Sent images stay in chat and backups. You choose whether to save the skill.</p>
            <button type="button" className="teach-primary" disabled={!goal.trim()} onClick={makeDraft}>
              Make a draft skill
            </button>
          </>}
        </> : <>
          <div className="teach-card">
            <strong role="status">{stage === 'chooser' ? 'Choose a window or screen' :
              stage === 'reading' ? 'Finding stills on this device' : stage === 'stopping' ? 'Finishing recording' :
              stage === 'paused' ? 'Paused' : 'Recording without sound'}</strong>
            {stage === 'reading' ? <progress aria-label="Finding stills" value={percent} max={100} /> :
              stage !== 'chooser' && <span>{clock(elapsed)} / 10:00</span>}
          </div>
          {(stage === 'recording' || stage === 'paused') && <>
            <button type="button" className="teach-primary" onClick={() => controls.current?.stop()}>Stop and review</button>
            <button type="button" onClick={() => controls.current?.toggle()}>{stage === 'paused' ? 'Resume' : 'Pause'}</button>
          </>}
          <button type="button" onClick={reset}>Cancel</button>
        </>}
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </dialog>
  )
}
