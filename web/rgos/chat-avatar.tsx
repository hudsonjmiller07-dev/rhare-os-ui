import { useEffect, useRef, useState } from 'react'
import { Avatar } from './marks'
import { clearAppearance, hasLocalAppearance, sharedAvatar } from './preferences'
import { failure, type Action, type Bot, type Message } from './client'
import { centered, PhotoCrop, thumbnail, type Crop } from './avatar-crop'
import { avatarThumbnail } from './avatar-sync'
import { decodePhoto } from './sketch-image'
import './chat-avatar.css'

export function ChatAvatar({
  plan,
  id,
  action,
  bots,
}: {
  plan: NonNullable<Message['avatarReview']>
  id: string
  action: Action
  bots: Bot[]
}) {
  const { items, attachment, batch, shapeOnly } = plan
  const saved = shapeOnly ? bots.find((bot) => bot.id === items[0].id)?.appearance : undefined
  const labels = !!items[0].letters
  const [letters, edit] = useState(() => items.map((t) => t.letters || ''))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<{ crop: Crop; photo: string }>()
  const [file, setFile] = useState<File>()
  const bitmap = useRef<ImageBitmap | null>(null)
  const stale =
    (shapeOnly && !saved) ||
    (batch && items.length !== bots.length) ||
    items.some((t) => {
      const b = bots.find((b) => b.id === t.id)
      return !b || b.name !== t.name || (b.appearance?.version ?? null) !== t.version
    })
  const local = items.some((t) => hasLocalAppearance(t.id))
  useEffect(() => {
    if (stale || labels || shapeOnly || (!attachment && !file)) return
    const abort = new AbortController()
    setPreview(undefined)
    setError('')
    async function load() {
      if (file) return file
      if (!attachment || !/^[a-zA-Z0-9_-]+$/.test(attachment)) throw Error()
      const response = await fetch('/api/attachments/' + attachment, {
        signal: abort.signal,
        redirect: 'error',
      })
      if (!response.ok) throw Error()
      const blob = await response.blob()
      return new File([blob], 'avatar', { type: blob.type })
    }
    void load()
      .then(decodePhoto)
      .then((image) => {
        if (abort.signal.aborted) return image.close()
        bitmap.current = image
        setPreview(thumbnail(image, centered))
      })
      .catch(() => {
        if (!abort.signal.aborted) setError('Choose a JPG, PNG or WebP up to 10 MB.')
      })
    return () => {
      abort.abort()
      bitmap.current?.close()
      bitmap.current = null
    }
  }, [attachment, file, labels, shapeOnly, stale])
  async function finish(apply: boolean) {
    if (busy) return
    setBusy(true)
    try {
      if (!apply) await action({ type: 'cancelBotAvatar', messageId: id })
      else {
        const data = shapeOnly ? {} : labels ? { letters } : { pixels: (await avatarThumbnail(preview!.photo)).pixels() }
        await action({ type: 'confirmBotAvatar', messageId: id, confirmed: true, ...data })
        if (!shapeOnly) for (const t of items) clearAppearance(t.id)
      }
    } catch (e) {
      setError(failure(e))
    } finally {
      setBusy(false)
    }
  }
  const valid = shapeOnly || (labels ? letters.every((s) => /^[\p{L}\p{N}]{1,3}$/u.test(s)) : !!preview)
  return (
    <section className="chat-avatar" aria-label="Review profile pictures">
      {stale ? (
        <p role="alert">The roster or a picture changed. Cancel and ask again for a fresh preview.</p>
      ) : (
        <>
          {saved ? (
            <Avatar
              bot={items[0]}
              size={72}
              color={saved.color}
              appearance={{ ...sharedAvatar(saved), shape: items[0].shape }}
            />
          ) : labels ? (
            <div className="chat-avatar-list">
              {items.map((item, i) => (
                <label key={item.id}>
                  <Avatar
                    bot={item}
                    size={34}
                    color={item.color}
                    appearance={{ shape: item.shape, letters: letters[i] }}
                  />
                  <span>{item.name}</span>
                  <input
                    aria-label={'Initials for ' + item.name}
                    value={letters[i]}
                    disabled={busy}
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(e) => {
                      const next = Array.from(e.target.value.toUpperCase().replace(/[^\p{L}\p{N}]/gu, ''))
                        .slice(0, 3)
                        .join('')
                      edit((old) => old.map((s, j) => (i === j ? next : s)))
                    }}
                  />
                </label>
              ))}
            </div>
          ) : (
            <>
              {preview && (
                <PhotoCrop
                  {...preview}
                  shape={items[0].shape}
                  adjust={(crop) => {
                    if (bitmap.current && !busy) setPreview(thumbnail(bitmap.current, crop))
                  }}
                />
              )}
              <label className="pill">
                {preview ? 'Choose another photo' : 'Choose photo'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={busy}
                  onChange={(e) => {
                    const selected = e.target.files?.[0]
                    e.target.value = ''
                    if (!selected) return
                    if (selected.size > 10 * 1024 * 1024) return setError('Choose a photo up to 10 MB.')
                    setFile(selected)
                  }}
                />
              </label>
            </>
          )}
          <small>
            Sync across RGOS devices.
            {local && (shapeOnly ? ' This device keeps its local picture.' : ' Replaces local overrides on this device.')}
          </small>
        </>
      )}
      {error && <small role="alert">{error}</small>}
      <div className="chat-avatar-actions">
        <button type="button" className="pill" disabled={busy} onClick={() => void finish(false)}>
          Cancel
        </button>
        {!stale && (
          <button type="button" className="pill" disabled={busy || !valid} onClick={() => void finish(true)}>
            {shapeOnly ? 'Apply circle' : items.length === 1 ? 'Apply picture' : 'Apply all (' + items.length + ')'}
          </button>
        )}
      </div>
    </section>
  )
}
