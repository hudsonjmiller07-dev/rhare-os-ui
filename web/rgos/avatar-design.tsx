import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, Dices, Lightbulb, LoaderCircle, PencilLine, Redo2, Sparkles, Undo2 } from 'lucide-react'
import { names, type Model } from './client'
import { avatarShape } from './marks'
import { shapes, type BotAvatar, type Design } from './preferences'
import { renderRobot } from './robot'
import options from './avatar-options.json'

const presets: [string, Design][] = [
  [
    'Flux',
    {
      palette: 'graphite',
      shell: 'armor',
      eyes: 'visor',
      crown: 'fin',
      mouth: 'none',
      badge: 'code',
      pattern: 'rays',
    },
  ],
  [
    'Bento',
    {
      palette: 'pearl',
      shell: 'panda',
      eyes: 'happy',
      crown: 'none',
      mouth: 'wave',
      badge: 'heart',
      pattern: 'bubbles',
    },
  ],
  [
    'Flick',
    {
      palette: 'sand',
      shell: 'fox',
      eyes: 'arrows',
      crown: 'none',
      mouth: 'grin',
      badge: 'bolt',
      pattern: 'sun',
    },
  ],
  [
    'Pico',
    {
      palette: 'iris',
      shell: 'retro',
      eyes: 'pixel',
      crown: 'antenna',
      mouth: 'speaker',
      badge: 'signal',
      pattern: 'stars',
    },
  ],
  [
    'Kip',
    {
      palette: 'aurora',
      shell: 'frog',
      eyes: 'rings',
      crown: 'none',
      mouth: 'smile',
      badge: 'plus',
      pattern: 'sparkles',
    },
  ],
  [
    'Fern',
    {
      palette: 'jade',
      shell: 'cat',
      eyes: 'wink',
      crown: 'sprout',
      mouth: 'smile',
      badge: 'heart',
      pattern: 'sun',
    },
  ],
  [
    'Luna',
    {
      palette: 'midnight',
      shell: 'headset',
      eyes: 'sleepy',
      crown: 'none',
      mouth: 'smile',
      badge: 'moon',
      pattern: 'orbit',
    },
  ],
  [
    'Poppy',
    {
      palette: 'rose',
      shell: 'bunny',
      eyes: 'heart',
      crown: 'flower',
      mouth: 'grin',
      badge: 'star',
      pattern: 'sparkles',
    },
  ],
  [
    'Scout',
    {
      palette: 'copper',
      shell: 'bear',
      eyes: 'curious',
      crown: 'tiara',
      mouth: 'surprised',
      badge: 'diamond',
      pattern: 'stripes',
    },
  ],
  [
    'Echo',
    {
      palette: 'pearl',
      shell: 'box',
      eyes: 'bright',
      crown: 'satellite',
      mouth: 'flat',
      badge: 'plus',
      pattern: 'grid',
    },
  ],
]
const labels = {
  palette: 'Color',
  shell: 'Head',
  eyes: 'Eyes',
  crown: 'Accessory',
  mouth: 'Mouth',
  badge: 'Badge',
  pattern: 'Backdrop',
}
function draw(design: Design) {
  try {
    return renderRobot(design)
  } catch {
    return ''
  }
}

type Shape = BotAvatar['shape']
export function AvatarShapes({
  shape,
  color,
  select,
  photo,
  disabled,
}: {
  shape: Shape
  color: string
  photo?: string
  select: (shape: Shape) => void
  disabled: boolean
}) {
  return (
    <>
      <div className="av-caption">
        Shape <span>{shape}</span>
      </div>
      <div className="av-shapes" role="group" aria-label="Avatar shape">
        {shapes.map((item) => (
          <button
            key={item}
            disabled={disabled}
            type="button"
            title={item}
            aria-label={item}
            aria-pressed={item === shape}
            onClick={() => select(item)}
          >
            {photo ? (
              <img alt="" width="30" height="30" src={photo} style={avatarShape(item)} />
            ) : (
              <span style={{ ...avatarShape(item), backgroundColor: item === shape ? color : undefined }} />
            )}
          </button>
        ))}
      </div>
    </>
  )
}

const ideas = [
  'A graphite pilot with a bright visor, angular armor and a little code badge',
  'A coral fox with a cheeky wink and glowing stars behind it',
  'A tiny retro music robot with pixel eyes, a speaker and an aurora glow',
  'A friendly panda gardener with a mint shell, a sprout and a big smile',
]

type Portrait = { design: Design; photo: string }
type Look = Portrait & { shape: Shape }
type Preview = {
  title: string
  variants: Portrait[]
  steps: Look[]
  index: number
  origin: string
}

// These are local variations of one design. No additional subscription call.
function variations(design: Design) {
  const alternate = (key: keyof Design, a: string, b: string) => (design[key] === a ? b : a)
  const index = options.palette.indexOf(design.palette)
  const palette = (step: number) => options.palette[(index + step) % options.palette.length]
  return [
    design,
    {
      ...design,
      palette: palette(5),
      eyes: alternate('eyes', 'happy', 'rings'),
      pattern: 'stars',
    },
    {
      ...design,
      palette: palette(11),
      crown: alternate('crown', 'antenna', 'halo'),
      pattern: 'rays',
    },
  ]
    .map((parts) => ({ design: parts, photo: draw(parts) }))
    .filter((item) => item.photo)
}

function mixed(previous?: Design) {
  const keys = Object.keys(options) as (keyof Design)[]
  return Object.fromEntries(
    keys.map((key) => {
      const choices = options[key].filter((value) => value !== previous?.[key])
      return [key, choices[Math.floor(Math.random() * choices.length)]]
    }),
  ) as Design
}

export type DesignProps = { botId?: string; csrf: string; allowed: Model[] }

export function DesignAvatar({
  botId,
  csrf,
  allowed,
  shape,
  color,
  changeShape,
  current,
  setLoading,
  apply,
}: DesignProps & {
  shape: Shape
  color: string
  changeShape: (shape: Shape) => void
  current?: Design
  setLoading: (value: boolean) => void
  apply: (photo: string, design: Design, shape: Shape) => void
}) {
  const [provider, choose] = useState<Model | ''>('')
  const [prompt, describe] = useState('')
  const [choices] = useState(() => presets.map(([name, design]) => ({ name, design, photo: draw(design) })))
  const [preview, show] = useState<Preview>()
  const [error, report] = useState('')
  const [busy, working] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const review = useRef<HTMLDivElement>(null)
  const gallery = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const idea = useRef(0)
  const returning = useRef('')
  const editing = !!preview
  useLayoutEffect(() => {
    if (editing) {
      const target = review.current
      if (!target) return
      target.focus({ preventScroll: true })
      // Show the shape swatches too when the viewport is tall enough.
      const body = target.closest('.rp-body')
      const picker = target.previousElementSibling
      const top =
        body && picker && body.clientHeight >= target.clientHeight + picker.clientHeight + 12
          ? picker
          : target
      top.scrollIntoView({ block: 'start' })
    } else if (returning.current) {
      // All keys are fixed, local button IDs. No user text enters a selector.
      const button = gallery.current?.querySelector<HTMLButtonElement>(
        '[data-start="' + returning.current + '"]',
      )
      button?.focus({ preventScroll: true })
      button?.scrollIntoView({ block: 'nearest' })
      returning.current = ''
    }
  }, [editing])
  const model = provider && allowed.includes(provider) ? provider : ''
  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    if (!model) pending.current?.abort()
  }, [model])
  const look = preview?.steps[preview.index]

  function start(design: Design, title: string, origin: string) {
    const variants = variations(design)
    if (variants[0]?.design !== design) return report('Couldn’t draw this robot. Your avatar is unchanged.')
    report('')
    show({ title, variants, steps: [{ ...variants[0], shape }], index: 0, origin })
  }
  function finish(accept: boolean) {
    if (!look || !preview) return
    if (accept) {
      apply(look.photo, look.design, look.shape)
      describe('')
    }
    returning.current = accept ? 'current' : preview.origin
    show(undefined)
    report('')
  }
  function adjust(design: Design, outline = look?.shape) {
    if (!preview || !look || !outline) return
    const photo = design === look.design ? look.photo : draw(design)
    if (!photo) return report('Couldn’t preview that change.')
    if (photo === look.photo && outline === look.shape) return
    report('')
    const steps = [...preview.steps.slice(0, preview.index + 1).slice(-29), { design, photo, shape: outline }]
    show({ ...preview, steps, index: steps.length - 1 })
  }
  function move(delta: number) {
    if (!preview || !preview.steps[preview.index + delta]) return
    report('')
    show({ ...preview, index: preview.index + delta })
  }
  async function generate() {
    if (!model || !prompt.trim() || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    report('')
    working(true)
    setLoading(true)
    try {
      const request = await fetch('/api/avatar', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ prompt: prompt.trim(), model, botId }),
      })
      const data = await request.json()
      if (controller.signal.aborted) return
      if (!request.ok) {
        report(data?.error || 'Couldn’t design your robot.')
        return
      }
      start(data, names[model] + ' design', 'generate')
    } catch {
      if (!controller.signal.aborted) report('Couldn’t preview this robot. Your avatar is unchanged.')
    } finally {
      pending.current = null
      working(false)
      setLoading(false)
    }
  }
  return (
    <>
      <div className="av-options">
        <AvatarShapes
          shape={look?.shape ?? shape}
          disabled={busy}
          color={color}
          select={(item) => (look ? adjust(look.design, item) : changeShape(item))}
          photo={look?.photo}
        />
      </div>
      {preview && look ? (
        <div
          ref={review}
          className="av-design av-tune"
          tabIndex={-1}
          role="group"
          aria-label="Robot preview"
          onKeyDown={(event) => {
            if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'z') return
            event.preventDefault()
            move(event.shiftKey ? 1 : -1)
          }}
        >
          <div className="av-display">
            <img
              src={look.photo}
              width="108"
              height="108"
              alt="Robot avatar preview"
              style={avatarShape(look.shape)}
            />
            <div className="av-remix">
              <b>{preview.title}</b>
              <div className="av-variants" role="group" aria-label="Original and local variations">
                {preview.variants.map(({ design, photo }, i) => {
                  const name = i ? 'Local variation ' + i : 'Original design'
                  return (
                    <button
                      type="button"
                      key={i}
                      title={name}
                      aria-label={name}
                      aria-pressed={look.photo === photo}
                      onClick={() => adjust(design)}
                    >
                      <img width="32" height="32" src={photo} alt="" style={avatarShape(look.shape)} />
                    </button>
                  )
                })}
              </div>
              <div className="av-history">
                <button
                  type="button"
                  aria-label="Undo robot change"
                  title="Undo"
                  disabled={!preview.index}
                  onClick={() => move(-1)}
                >
                  <Undo2 size={16} />
                </button>
                <button
                  type="button"
                  aria-label="Redo robot change"
                  title="Redo"
                  disabled={preview.index === preview.steps.length - 1}
                  onClick={() => move(1)}
                >
                  <Redo2 size={16} />
                </button>
                <button
                  type="button"
                  aria-label="Shuffle robot"
                  title="Shuffle on this device"
                  onClick={() => adjust(mixed(look.design))}
                >
                  <Dices size={17} />
                </button>
              </div>
            </div>
          </div>
          <div className="av-parts">
            {(Object.keys(options) as (keyof Design)[]).map((key) => (
              <label key={key}>
                <span>{labels[key]}</span>
                <select
                  aria-label={'Robot ' + labels[key].toLowerCase()}
                  value={look.design[key]}
                  onChange={(e) => adjust({ ...look.design, [key]: e.target.value })}
                >
                  {options[key].map((item) => (
                    <option value={item} key={item}>
                      {item[0].toUpperCase() + item.slice(1)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {error && <div role="alert">{error}</div>}
          <div className="av-actions">
            <button type="button" onClick={() => finish(false)}>
              Discard
            </button>
            <button
              type="button"
              data-avatar-apply=""
              aria-describedby="av-decision"
              className="av-accept"
              onClick={() => finish(true)}
            >
              <Check size={14} /> Use avatar
            </button>
          </div>
          <p className="rp-note av-decision" id="av-decision">
            Use or discard this preview before saving. Variations and edits stay on this device until you
            choose to sync.
          </p>
        </div>
      ) : (
        <div ref={gallery} className="av-design">
          {current && (
            <div className="av-actions">
              <button
                type="button"
                data-start="current"
                disabled={busy}
                onClick={() => start(current, 'Your robot', 'current')}
              >
                <PencilLine size={15} /> Edit current robot
              </button>
            </div>
          )}
          {choices.some(({ photo }) => photo) && (
            <>
              <div className="av-caption av-heading">
                Customize locally
                <button
                  type="button"
                  data-start="random"
                  disabled={busy}
                  onClick={() => start(mixed(), 'Random design', 'random')}
                >
                  <Dices size={15} /> Surprise me
                </button>
              </div>
              <div className="av-presets" role="group" aria-label="Local robots">
                {choices.map(
                  ({ name, design, photo }) =>
                    photo && (
                      <button
                        key={name}
                        type="button"
                        data-start={name}
                        disabled={busy}
                        aria-label={'Customize ' + name}
                        onClick={() => start(design, name, name)}
                      >
                        <img src={photo} width="46" height="46" alt="" style={avatarShape(shape)} />
                        <span>{name}</span>
                      </button>
                    ),
                )}
              </div>
            </>
          )}
          {!allowed.length ? (
            <p className="rp-note">
              To design from a description, connect a subscription and allow it for this bot. Save model
              changes first.
            </p>
          ) : (
            <>
              <div className="av-caption av-heading">
                Design with AI
                <button
                  type="button"
                  disabled={busy || (!!prompt.trim() && !ideas.includes(prompt))}
                  onClick={() => {
                    describe(ideas[idea.current++ % ideas.length])
                    field.current?.focus()
                  }}
                >
                  <Lightbulb size={15} /> Try an idea
                </button>
              </div>
              <textarea
                aria-label="Describe your robot"
                aria-describedby="av-request"
                ref={field}
                className="rp-input"
                rows={2}
                maxLength={360}
                placeholder="A sunny garden robot with a sprout and a wink"
                value={prompt}
                disabled={busy}
                onChange={(e) => describe(e.target.value)}
              />
              <div className="av-actions">
                <select
                  aria-label="Avatar subscription"
                  value={model}
                  disabled={busy}
                  onChange={(e) => choose(e.target.value as Model | '')}
                >
                  <option value="">Choose subscription</option>
                  {allowed.map((id) => (
                    <option key={id} value={id}>
                      {names[id]}
                    </option>
                  ))}
                </select>
                {busy ? (
                  <button type="button" onClick={() => pending.current?.abort()}>
                    <LoaderCircle className="rp-spin" size={14} /> Cancel
                  </button>
                ) : (
                  <button
                    type="button"
                    data-start="generate"
                    className="av-accept"
                    disabled={!model || !prompt.trim()}
                    onClick={() => void generate()}
                  >
                    <Sparkles size={14} /> Design robot
                  </button>
                )}
              </div>
              <p className="rp-note" id="av-request">
                Only your description goes to {model ? names[model] : 'the selected subscription'} in one text
                request. RGOS draws the robot and two variations here. Leave private details out.
              </p>
            </>
          )}
          {error && <div role="alert">{error}</div>}
        </div>
      )}
    </>
  )
}
