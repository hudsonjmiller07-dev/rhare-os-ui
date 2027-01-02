// The owner's own name and photo. Only the framed pixels leave the browser, so
// the original file, its name and its location data never do.
import { useEffect, useRef, useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Pencil } from 'lucide-react'
import { PhotoCrop, centered, frame, thumbnail, type Crop } from '../avatar-crop'
import { failure, request, type Snapshot } from '../client'
import { Frame } from '../panels'
import { decodePhoto } from '../sketch-image'
import { OwnerFace } from './owner-face'
import './owner-editor.css'

type Owner = NonNullable<Snapshot['owner']>
const side = 256 // The size the server draws. See owner-profile.mjs.

function framed(image: ImageBitmap, { zoom, x, y }: Crop) {
  const box = Math.min(image.width, image.height) / zoom
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = side
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#191919'
  ctx.fillRect(0, 0, side, side)
  ctx.imageSmoothingQuality = 'high'
  const at = (size: number, offset: number) => (size - box) / 2 - (offset * box) / frame
  ctx.drawImage(image, at(image.width, x), at(image.height, y), box, box, 0, 0, side, side)
  const rgba = ctx.getImageData(0, 0, side, side).data
  let raw = ''
  for (let i = 0; i < rgba.length; i += 4) raw += String.fromCharCode(rgba[i], rgba[i + 1], rgba[i + 2])
  return btoa(raw)
}

export function OwnerEditor({ owner, csrf, close, saved }: {
  owner?: Owner
  csrf: string
  close: () => void
  saved: (owner: Owner) => void
}) {
  const [base] = useState(owner)
  const [name, rename] = useState(owner?.name ?? '')
  const [photo, setPhoto] = useState(owner?.photo)
  const [crop, setCrop] = useState<Crop>()
  const [image, setImage] = useState<ImageBitmap>()
  const [busy, wait] = useState<'opening' | 'saving'>()
  const [error, warn] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const pick = useRef<HTMLButtonElement>(null)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  useEffect(() => () => image?.close(), [image])
  async function choose(source: File) {
    if (busy) return
    wait('opening')
    warn('')
    try {
      const next = await decodePhoto(source)
      if (!open.current) return next.close()
      const first = thumbnail(next, centered)
      setImage(next)
      setPhoto(first.photo)
      setCrop(first.crop)
    } catch (e) {
      if (open.current) warn(failure(e))
    } finally {
      if (open.current) wait(undefined)
    }
  }
  function clear() {
    setPhoto(undefined)
    setImage(undefined)
    setCrop(undefined)
    warn('')
    requestAnimationFrame(() => pick.current?.focus())
  }
  async function save() {
    if (busy || !name.trim()) return
    // A snapshot can change while this form is open. Send only the fields
    // being edited and never replace a newer value already seen here.
    const renamed = name.trim() !== base?.name
    const changedPhoto = !!image || (!photo && !!base?.photo)
    if (!renamed && !changedPhoto) return close()
    if ((renamed && base?.name !== owner?.name) || (changedPhoto && base?.photo !== owner?.photo))
      return warn('Your profile changed on another device. Reopen it to review the changes.')
    wait('saving')
    warn('')
    try {
      const pixels = image && crop ? framed(image, crop) : null
      const reply = await request<{ owner: Owner }>(
        '/api/owner',
        {
          ...(base?.version != null && { expected: base.version }),
          ...(renamed && { name: name.trim() }),
          ...(changedPhoto && { pixels }),
        },
        csrf,
        AbortSignal.timeout(30000),
      )
      saved(reply.owner)
      close()
    } catch (e) {
      if (!open.current) return
      wait(undefined)
      warn(e instanceof DOMException ? 'Couldn’t confirm the change. Check your connection and try again.' : failure(e))
    }
  }
  const adjust = (next: Crop) => {
    if (!image) return
    const { photo, crop } = thumbnail(image, next)
    setPhoto(photo)
    setCrop(crop)
  }
  return (
    <Frame close={close} locked={busy === 'saving'}>
      <div className="rp-heading">
        <Dialog.Title className="rp-title">Edit profile</Dialog.Title>
      </div>
      <form
        className="rp-body oe-form"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <input
          ref={file}
          type="file"
          hidden
          accept="image/jpeg,image/png,image/webp"
          onChange={(event) => {
            const source = event.target.files?.[0]
            event.target.value = ''
            if (source) void choose(source)
          }}
        />
        {image && photo && crop ? (
          <PhotoCrop shape="Circle" photo={photo} crop={crop} adjust={adjust} />
        ) : (
          <button ref={pick} type="button" className="oe-photo" disabled={!!busy}
            aria-label={photo ? 'Change photo' : 'Add photo'} onClick={() => file.current?.click()}>
            <OwnerFace owner={photo ? { name, photo } : undefined} size={104} />
            <i><Pencil size={18} /></i>
          </button>
        )}
        {photo && (
          <div className="oe-tools">
            {image && (
              <button type="button" className="pill" disabled={!!busy} onClick={() => file.current?.click()}>
                Choose another
              </button>
            )}
            <button type="button" className="pill" disabled={!!busy} onClick={clear}>Remove photo</button>
          </div>
        )}
        <section className="rp-section">
          <h3><label htmlFor="owner-name">Name</label></h3>
          <input id="owner-name" className="rp-input" autoComplete="name" maxLength={64} value={name}
            placeholder="Your name" onChange={(event) => rename(event.target.value)} />
        </section>
        <p className="rp-tip">Only you see your name and photo. They stay on your server.</p>
        {error && <p role="alert" className="oe-error">{error}</p>}
        <div className="oe-submit">
          <button type="button" className="oe-cancel" disabled={busy === 'saving'} onClick={close}>Cancel</button>
          <button type="submit" className="oe-done" disabled={!!busy || !name.trim()} aria-busy={busy === 'saving'}>
            Done
          </button>
        </div>
      </form>
    </Frame>
  )
}
