import { useState } from 'react'
import { MonitorSmartphone, Smartphone, Undo2 } from 'lucide-react'
import type { Bot } from './client'
import { Avatar, storedBotColor } from './marks'
import { freshCharacter } from './brand/characters'
import {
  clearAppearance,
  getAvatar,
  hasLocalAppearance,
  photoLimit,
  robotParts,
  saveAppearance,
  sharedAvatar,
  type BotAvatar,
} from './preferences'

declare const __BRANDED__: boolean

// Re-encode only the already cropped pixels, never the original file or its
// metadata. The fixed-size payload leaves room for instructions in /api/action.
export async function avatarThumbnail(src: string) {
  try {
    const image = new Image()
    image.src = src
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 96
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#191919'
    ctx.fillRect(0, 0, 96, 96)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, 96, 96)
    return {
      pixels() {
        const rgba = ctx.getImageData(0, 0, 96, 96).data
        let raw = ''
        for (let i = 0; i < rgba.length; i += 4) raw += String.fromCharCode(rgba[i], rgba[i + 1], rgba[i + 2])
        return btoa(raw)
      },
      local() {
        const data = canvas.toDataURL('image/jpeg', 0.94)
        if (!data.startsWith('data:image/jpeg;base64,') || data.length > photoLimit)
          throw Error('Choose the photo again.')
        return data
      },
    }
  } catch {
    throw Error('Couldn’t read this avatar. Choose a photo again or reopen bot settings.')
  }
}

// Both robot and image previews live inside the editor. A collapse or
// reset would discard the preview and its undo history.
export function canReplaceAvatar(form: HTMLElement | null) {
  const preview = form?.querySelector<HTMLButtonElement>('[data-avatar-apply]')
  if (!preview) return true
  preview.focus()
  preview.scrollIntoView({ block: 'center' })
  return false
}

type Scope = 'device' | 'sync' | 'remove'
export function useAvatarSync(bot: Bot | undefined, name: string) {
  // Freeze the preview and revision at open. A refresh or another tab changing
  // local preferences must never swap in different pixels after consent.
  const [fresh] = useState(() => (__BRANDED__ && !bot ? freshCharacter() : undefined))
  const [start] = useState(() => ({
    shared: bot?.appearance,
    local: !!bot && hasLocalAppearance(bot.id),
    avatar: bot ? getAvatar(bot.id, bot.appearance) : (fresh?.avatar ?? { shape: 'Circle' }) as BotAvatar,
    color: bot ? storedBotColor(bot) : fresh?.color,
  }))
  const { shared } = start
  const remote = shared && sharedAvatar(shared)
  const base: Scope = start.local ? 'device' : 'sync'
  const [scope, choose] = useState<Scope>(base)
  const [draft, setDraft] = useState<BotAvatar>()
  const [chosen, setColor] = useState<string>()
  const [revision, reset] = useState(0)
  const avatar = draft ?? start.avatar
  const color = chosen ?? start.color ?? storedBotColor({ id: 'new', name })
  const localPhoto = avatar.photo?.startsWith('data:')
  const sync = scope === 'sync'
  const changed = !!draft || !!chosen || scope !== base
  function change(value: BotAvatar, newImage = false) {
    if (newImage) choose('device')
    setDraft(value)
  }
  function follow() {
    if (!remote || !shared) return
    setDraft(remote)
    setColor(shared.color)
    choose('sync')
    reset((n) => n + 1)
  }
  async function prepare() {
    if (!changed && !fresh) return
    const version = shared?.version ?? null
    if (sync) {
      const same =
        shared &&
        color === shared.color &&
        avatar.shape === remote?.shape &&
        avatar.icon === remote?.icon &&
        avatar.letters === remote?.letters &&
        avatar.photo === remote?.photo
      const style = same
        ? undefined
        : {
            confirmed: true,
            version,
            color,
            shape: avatar.shape,
            icon: avatar.icon,
            letters: avatar.letters,
            ...(avatar.photo
              ? localPhoto
                ? { pixels: (await avatarThumbnail(avatar.photo)).pixels(), robot: robotParts(avatar.robot) }
                : { keepPhoto: true }
              : {}),
          }
      return { style, apply: clearAppearance }
    }
    const kept =
      avatar.photo && !localPhoto ? { ...avatar, photo: (await avatarThumbnail(avatar.photo)).local() } : avatar
    return {
      style: scope === 'remove' ? { confirmed: true, version, remove: true } : undefined,
      apply: (id: string) => saveAppearance(id, color, kept),
    }
  }
  function controls(disabled: boolean) {
    return (
      <div className="av-sync">
        <button
          type="button"
          role="switch"
          aria-checked={sync}
          aria-label="Sync avatar"
          aria-describedby="av-sync-note"
          disabled={disabled}
          onClick={() => choose(sync ? 'device' : 'sync')}
        >
          {sync ? <MonitorSmartphone size={17} /> : <Smartphone size={17} />}
          <span>Sync avatar</span>
          <span aria-hidden="true" className="rp-switch">
            <span />
          </span>
        </button>
        <p id="av-sync-note" className="rp-note">
          {scope === 'remove'
            ? 'Saving removes the synced avatar. This browser keeps a local copy.'
            : sync
              ? avatar.robot
                ? 'Sync this robot, its editable parts and color. The description isn’t saved.'
                : localPhoto
                  ? 'Share this crop and color with your RGOS devices. Local overrides take priority.'
                  : 'Sync the avatar and color. Devices with local overrides keep their own.'
              : shared
                ? 'Save here only. Other devices keep the synced avatar.'
                : 'Save this avatar and color in this browser only.'}
        </p>
        {!sync && shared && remote && (
          <div className="av-choices">
            <button
              type="button"
              disabled={disabled}
              onClick={(e) => {
                const scope = e.currentTarget.form ?? (__BRANDED__ ? e.currentTarget.closest<HTMLElement>('.eb-avatar') : null)
                if (canReplaceAvatar(scope)) follow()
              }}
            >
              <Avatar bot={{ id: bot!.id, name }} appearance={remote} color={shared.color} size={22} />
              Use synced avatar
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => choose(scope === 'remove' ? 'device' : 'remove')}
            >
              {scope === 'remove' ? (
                <>
                  <Undo2 size={14} />
                  Undo removal
                </>
              ) : (
                'Remove synced copy'
              )}
            </button>
          </div>
        )}
      </div>
    )
  }
  return {
    avatar,
    color,
    change,
    setColor,
    prepare,
    controls,
    revision,
    visible: !!shared || start.local || changed,
  }
}
