import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, Dices, LoaderCircle, Redo2, Sparkles, Undo2 } from 'lucide-react'
import { request } from './client'
import { AvatarShapes } from './avatar-design'
import { PhotoCrop, centered, thumbnail, type Crop } from './avatar-crop'
import type { BotAvatar } from './preferences'

const styles = { illustration: 'Illustration', sketch: 'Sketch', animation: '3D cartoon' }
type Style = keyof typeof styles
type Shape = BotAvatar['shape']
type Look = { crop: Crop; photo: string; shape: Shape }
type Props = {
  csrf: string
  color: string
  shape: Shape
  setLoading: (value: boolean) => void
  reviewing: (value: boolean) => void
  fallback: () => void
  apply: (image: ImageBitmap, look: Look) => void
}

const ideas = [
  'Close-up of a curious red panda wearing teal headphones against a warm golden sky',
  'A tiny white moon explorer with a mirrored visor and a violet aurora in the background',
  'A kingfisher in profile made from layers of blue and copper cut paper, centered on a cream background',
]

async function readImage(response: Response) {
  const limit = 12 * 1024 ** 2
  if (
    response.headers.get('Content-Type') !== 'image/png' ||
    Number(response.headers.get('Content-Length')) > limit
  )
    throw Error()
  const file = await response.blob()
  if (file.size < 50 || file.size > limit) throw Error()
  const header = new DataView(await file.slice(0, 24).arrayBuffer())
  if (
    header.getUint32(0) !== 0x89504e47 ||
    header.getUint32(4) !== 0x0d0a1a0a ||
    header.getUint32(8) !== 13 ||
    header.getUint32(12) !== 0x49484452 ||
    // The local helper bounds both dimensions before encoding.
    [header.getUint32(16), header.getUint32(20)].some((n) => !n || n > 2048)
  )
    throw Error()
  return createImageBitmap(file)
}

export function AvatarImage({ csrf, color, shape, setLoading, reviewing, fallback, apply }: Props) {
  const [attempt, retry] = useState(0)
  const [available, show] = useState<Style[]>()
  const [style, choose] = useState<Style>('illustration')
  const [prompt, describe] = useState('')
  const [problem, report] = useState('')
  const [busy, working] = useState(false)
  const [history, setHistory] = useState<{ steps: Look[]; index: number }>()
  const pending = useRef<AbortController | null>(null)
  const bitmap = useRef<ImageBitmap | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const editor = useRef<HTMLDivElement>(null)
  const returning = useRef(false)
  const idea = useRef(0)
  const look = history?.steps[history.index]
  const editing = !!look
  useLayoutEffect(() => {
    if (editing) {
      editor.current?.focus({ preventScroll: true })
      editor.current?.scrollIntoView({ block: 'start' })
    } else if (returning.current) {
      returning.current = false
      field.current?.focus()
    }
  }, [editing])
  useEffect(() => {
    const status = new AbortController()
    request<{ styles: string[] }>('/api/visuals', undefined, undefined, status.signal)
      .then(({ styles: ids }) => {
        if (status.signal.aborted) return
        const supported = (Object.keys(styles) as Style[]).filter(
          (s) => Array.isArray(ids) && ids.includes(s),
        )
        show(supported)
        if (supported.length) choose(supported[0])
      })
      .catch(() => {
        if (!status.signal.aborted) {
          report('Couldn’t check Image Playground. Check your connection and try again.')
          show([])
        }
      })
    return () => status.abort()
  }, [attempt])
  useEffect(
    () => () => {
      pending.current?.abort()
      bitmap.current?.close()
    },
    [],
  )
  async function generate() {
    const text = prompt.trim().replace(/\s*\n\s*/g, ' ')
    if (!text || !available?.includes(style) || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    const { signal } = controller
    report('')
    working(true)
    setLoading(true)
    let image: ImageBitmap | undefined
    try {
      const response = await fetch('/api/visuals/image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ prompt: text, style, confirmed: true }),
        signal,
        redirect: 'error',
      })
      if (!response.ok) {
        const data = await response.json()
        if (!signal.aborted) report(data?.error || 'Check Image Playground on your Mac and try again.')
        return
      }
      image = await readImage(response)
      if (signal.aborted) return
      const first = { ...thumbnail(image, centered), shape }
      bitmap.current = image
      image = undefined
      setHistory({ steps: [first], index: 0 })
      reviewing(true)
    } catch {
      if (!signal.aborted)
        report('Couldn’t open the image. Check Image Playground and try again. Your avatar is unchanged.')
    } finally {
      image?.close()
      if (pending.current === controller) {
        pending.current = null
        working(false)
        setLoading(false)
      }
    }
  }
  function discard() {
    bitmap.current?.close()
    bitmap.current = null
    returning.current = true
    setHistory(undefined)
    reviewing(false)
    report('')
  }
  function change(next: Look, continuous = false) {
    if (
      !history ||
      !look ||
      (look.shape === next.shape &&
        look.crop.zoom === next.crop.zoom &&
        look.crop.x === next.crop.x &&
        look.crop.y === next.crop.y)
    )
      return false
    const steps = [
      ...history.steps.slice(0, history.index + (continuous && history.index ? 0 : 1)).slice(-19),
      next,
    ]
    setHistory({ steps, index: steps.length - 1 })
    report('')
    return true
  }
  if (look && history)
    return (
      <div
        className="av-design av-generated"
        tabIndex={-1}
        role="group"
        aria-label="Generated avatar"
        ref={editor}
      >
        <div className="av-caption av-heading">
          Preview
          <div className="av-history">
            <button
              type="button"
              aria-label="Undo image change"
              disabled={!history.index}
              onClick={() => setHistory({ ...history, index: history.index - 1 })}
            >
              <Undo2 size={16} />
            </button>
            <button
              type="button"
              aria-label="Redo image change"
              disabled={history.index === history.steps.length - 1}
              onClick={() => setHistory({ ...history, index: history.index + 1 })}
            >
              <Redo2 size={16} />
            </button>
          </div>
        </div>
        <PhotoCrop
          generated
          shape={look.shape}
          photo={look.photo}
          crop={look.crop}
          adjust={(crop, continuous) => {
            if (!bitmap.current) return
            try {
              return change({ shape: look.shape, ...thumbnail(bitmap.current, crop) }, continuous)
            } catch {
              report('Couldn’t adjust this crop. Try zooming out.')
              return false
            }
          }}
        />
        <div className="av-options">
          <AvatarShapes
            shape={look.shape}
            color={color}
            select={(shape) => change({ ...look, shape })}
            disabled={false}
            photo={look.photo}
          />
        </div>
        {problem && <p role="alert">{problem}</p>}
        <div className="av-actions">
          <button type="button" onClick={discard}>
            Discard
          </button>
          <button
            type="button"
            className="av-accept"
            data-avatar-apply=""
            aria-describedby="av-decision"
            onClick={() => {
              const image = bitmap.current
              if (!image) return
              // The photo tab now owns the bitmap, so its crop stays editable.
              bitmap.current = null
              reviewing(false)
              apply(image, look)
            }}
          >
            <Check size={15} /> Use image
          </button>
        </div>
        <p className="rp-note av-decision" id="av-decision">
          Use or discard this preview before saving. The crop starts on this device only. Turn on sync after
          choosing it to share with your devices.
        </p>
      </div>
    )
  return (
    <div className="av-design av-imagine">
      <div className="av-caption av-heading">
        Image Playground
        {!!available?.length && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              describe(ideas[idea.current++ % ideas.length])
              field.current?.focus()
            }}
          >
            <Dices size={15} /> Try an idea
          </button>
        )}
      </div>
      {!available ? (
        <p role="status" className="rp-note">
          Checking available styles…
        </p>
      ) : available.length ? (
        <>
          <textarea
            ref={field}
            className="rp-input"
            aria-label="Describe your avatar"
            placeholder="A red panda with teal headphones against a golden sky…"
            value={prompt}
            onChange={(e) => describe(e.target.value)}
            maxLength={400}
            disabled={busy}
            rows={3}
          />
          <div className="av-actions">
            <select
              aria-label="Avatar image style"
              value={style}
              disabled={busy}
              onChange={(e) => choose(e.target.value as Style)}
            >
              {available.map((s) => (
                <option key={s} value={s}>
                  {styles[s]}
                </option>
              ))}
            </select>
            {busy ? (
              <button type="button" key="cancel" onClick={() => pending.current?.abort()}>
                Cancel generation
              </button>
            ) : (
              <button
                type="button"
                key="generate"
                className="av-accept"
                disabled={!prompt.trim()}
                onClick={generate}
              >
                <Sparkles size={15} /> Create image
              </button>
            )}
          </div>
          {busy ? (
            <p className="rp-note" role="status">
              <LoaderCircle className="rp-spin" size={15} /> Creating on your Mac. Keep the image window in
              front.
            </p>
          ) : (
            <p className="rp-note">
              Apple Image Playground opens on this Mac. It gets only your description and style. Preview the
              result before saving.
            </p>
          )}
        </>
      ) : (
        <>
          {!problem && (
            <p className="rp-note">
              Open RGOS on a Mac with Apple Image Playground enabled to create an image. Here you can upload a
              photo or design a robot.
            </p>
          )}
          <div className="av-actions">
            <button
              type="button"
              onClick={() => {
                report('')
                show(undefined)
                retry((n) => n + 1)
              }}
            >
              Check again
            </button>
            <button type="button" onClick={fallback}>
              Design a robot
            </button>
          </div>
        </>
      )}
      {problem && <p role="alert">{problem}</p>}
    </div>
  )
}
