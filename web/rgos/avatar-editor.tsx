import BotPicker from './bot-picker'
import { isGlyph } from './bot-styles'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Camera, ImagePlus, LoaderCircle, Bot, Sparkles, Trash2 } from 'lucide-react'
import { AvatarShapes, DesignAvatar, type DesignProps } from './avatar-design'
import { Avatar, initials } from './marks'
import { symbols, type BotAvatar } from './preferences'
import { PhotoCrop, centered, thumbnail, type Crop } from './avatar-crop'
import { AvatarImage } from './avatar-image'
import { decodePhoto, isPhoto } from './sketch-image'
import './avatar-editor.css'

declare const __BRANDED__: boolean
const modes = ['Initials', 'Icon', 'Photo', 'Design', 'AI image'] as const

export default function AvatarEditor({
  identity,
  close,
  setColor,
  value,
  color,
  change,
  loading,
  setLoading,
  botId,
  csrf,
  allowed,
}: {
  identity: { id: string; name: string }
  close: () => void
  setColor: (color: string) => void
  value: BotAvatar
  color: string
  change: (value: BotAvatar, newImage?: boolean) => void
  loading: boolean
  setLoading: (state: boolean) => void
} & DesignProps) {
  const [quick, setQuick] = useState(!__BRANDED__)
  const [mode, setMode] = useState<(typeof modes)[number]>(
    value.robot ? 'Design' : value.photo || (__BRANDED__ && (isGlyph(value.icon) || (!value.icon && !value.letters && value.shape === 'Circle')))
        ? 'Photo'
        : value.icon
          ? 'Icon'
          : 'Initials',
  )
  const [error, setError] = useState('')
  const [crop, setCrop] = useState(centered)
  const file = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const previous = useRef({
    photo: value.robot ? undefined : value.photo,
    icon: isGlyph(value.icon) ? undefined : value.icon,
    robot: value.robot && value.photo ? { robot: value.robot, photo: value.photo } : undefined,
  })
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null)
  useEffect(() => () => bitmap?.close(), [bitmap])
  const [reviewing, setReviewing] = useState(false)
  const accepted = useRef(false)
  useLayoutEffect(() => {
    if (mode === 'Photo' && accepted.current) {
      accepted.current = false
      file.current?.parentElement?.querySelector<HTMLElement>('.av-frame')?.focus()
    }
  }, [mode])
  const revision = useRef(0)
  useEffect(
    () => () => {
      revision.current++
    },
    [],
  )
  function adjust(next: Crop) {
    if (!bitmap) return
    const { photo, crop } = thumbnail(bitmap, next)
    setCrop(crop)
    change({ shape: value.shape, photo })
  }
  async function choose(source: File) {
    if (loading) return
    if (!isPhoto(source) || source.size > 10 * 1024 * 1024) {
      setError('Choose a JPG, PNG or WebP up to 10 MB.')
      return
    }
    const token = ++revision.current
    setError('')
    setLoading(true)
    let image: ImageBitmap | undefined
    try {
      image = await decodePhoto(source)
      if (token !== revision.current) return
      const { photo } = thumbnail(image, centered)
      setBitmap(image)
      image = undefined
      setCrop(centered)
      change({ shape: value.shape, photo }, true)
    } catch {
      setError('Couldn’t open that image. Try a photo under 24 megapixels.')
    } finally {
      image?.close()
      if (token === revision.current) setLoading(false)
    }
  }
  function select(mode: (typeof modes)[number]) {
    setMode(mode)
    setError('')
    if (value.icon && !isGlyph(value.icon)) previous.current.icon = value.icon
    if (value.photo && !value.robot) previous.current.photo = value.photo
    if (value.photo && value.robot) previous.current.robot = { robot: value.robot, photo: value.photo }
    if (mode === 'Initials' || mode === 'Icon') {
      change({
        shape: value.shape,
        icon: mode === 'Icon' ? (previous.current.icon ?? 'Orbit') : undefined,
        // Without saved letters a branded bot shows its character.
        ...(__BRANDED__ && mode === 'Initials' && /^[\p{L}\p{N}]{1,3}$/u.test(initials(identity.name)) && { letters: initials(identity.name) }),
      })
    }
    if (mode === 'Photo' && (!value.photo || value.robot) && previous.current.photo) {
      const photo = previous.current.photo
      change({ shape: value.shape, photo }, photo.startsWith('data:'))
    }
    if (mode === 'Design' && !value.robot && previous.current.robot) {
      const { photo, robot } = previous.current.robot
      change({ shape: value.shape, photo, robot }, photo.startsWith('data:'))
    }
  }
  function picked(input: HTMLInputElement) {
    const source = input.files?.[0]
    input.value = ''
    if (source) void choose(source)
  }
  if (quick)
    return (
      <BotPicker
        identity={identity}
        initial={value}
        color={color}
        close={close}
        apply={(next, paint) => {
          change(next)
          setColor(paint)
          close()
        }}
        advanced={(next) => {
          if (next) setMode(next)
          setQuick(false)
        }}
      />
    )
  return (
    <div className="av-editor" id="avatar-options">
      <div className="av-options">
        <div className="av-modes" role="group" aria-label="Avatar style">
          {modes.map((name) => (
            <button
              disabled={loading || (reviewing && name !== mode)}
              key={name}
              type="button"
              aria-pressed={mode === name}
              aria-label={name === 'Design' ? 'Design avatar' : name}
              title={
                name === 'Design'
                  ? 'Design a robot from a description'
                  : name === 'AI image'
                    ? 'Generate a profile image with Apple Image Playground'
                    : undefined
              }
              onClick={() => select(name)}
            >
              {name === 'Design' ? (
                <>
                  <Bot size={15} />
                  <span>Design</span>
                </>
              ) : name === 'AI image' ? (
                <>
                  <Sparkles size={14} />
                  <span>AI image</span>
                </>
              ) : (
                name
              )}
            </button>
          ))}
        </div>
        {mode !== 'Design' && mode !== 'AI image' && (
          <AvatarShapes
            shape={value.shape}
            color={color}
            disabled={loading}
            select={(shape) =>
              change({ ...value, shape, ...(isGlyph(value.icon) ? { icon: 'Orbit' as const } : {}) })
            }
          />
        )}
      </div>
      {mode === 'Icon' && (
        <>
          <div className="av-caption">
            Icon <span>{isGlyph(value.icon) ? 'Choose a style' : value.icon}</span>
          </div>
          <div className="av-icons" role="group" aria-label="Avatar icon">
            {symbols.map((icon) => (
              <button
                key={icon}
                type="button"
                title={icon}
                aria-label={icon}
                aria-pressed={value.icon === icon}
                onClick={() => change({ shape: value.shape, icon })}
              >
                <Avatar
                  bot={{ id: 'icon', name: icon }}
                  appearance={{ shape: value.shape, icon }}
                  size={32}
                  color={color}
                />
              </button>
            ))}
          </div>
        </>
      )}
      {mode === 'Design' && (
        <DesignAvatar
          botId={botId}
          csrf={csrf}
          allowed={allowed}
          shape={value.shape}
          color={color}
          changeShape={(shape) => change({ ...value, shape })}
          current={value.robot}
          setLoading={setLoading}
          apply={(photo, robot, shape) => {
            if (value.robot && JSON.stringify(value.robot) === JSON.stringify(robot)) {
              if (value.shape !== shape) change({ ...value, shape })
              return
            }
            setBitmap(null)
            previous.current.photo = undefined
            change({ shape, photo, robot }, true)
          }}
        />
      )}
      {mode === 'AI image' && (
        <AvatarImage
          csrf={csrf}
          color={color}
          shape={value.shape}
          setLoading={setLoading}
          reviewing={setReviewing}
          fallback={() => select('Design')}
          apply={(image, { photo, crop, shape }) => {
            accepted.current = true
            setBitmap(image)
            setCrop(crop)
            change({ shape, photo }, true)
            setMode('Photo')
          }}
        />
      )}
      {mode === 'Photo' && (
        <div
          className="av-upload"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            const source = e.dataTransfer.files[0]
            if (source) void choose(source)
          }}
        >
          <input
            hidden
            ref={file}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => picked(e.target)}
          />
          <input
            hidden
            ref={camera}
            type="file"
            accept="image/*"
            capture="user"
            onChange={(e) => picked(e.target)}
          />
          {value.photo && bitmap && (
            <PhotoCrop shape={value.shape} photo={value.photo} crop={crop} adjust={adjust} />
          )}
          <div className="av-actions">
            <button type="button" disabled={loading} onClick={() => file.current?.click()}>
              {loading ? <LoaderCircle className="rp-spin" size={16} /> : <ImagePlus size={16} />}
              {value.photo ? 'Change photo' : 'Choose photo'}
            </button>
            <button
              type="button"
              className="av-camera"
              disabled={loading}
              onClick={() => camera.current?.click()}
            >
              <Camera size={16} /> Take photo
            </button>
            {value.photo && (
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  previous.current.photo = undefined
                  previous.current.robot = undefined
                  setBitmap(null)
                  setMode('Initials')
                  setError('')
                  change({ shape: value.shape })
                }}
              >
                <Trash2 size={15} />
                Remove photo
              </button>
            )}
          </div>
          {error && <div role="alert">{error}</div>}
          <p className="rp-note">JPG, PNG or WebP up to 10 MB. The original stays on this device.</p>
        </div>
      )}
    </div>
  )
}
