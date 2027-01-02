import { lazy, Suspense, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { handingOver } from './brand/handover'
import { Dialog } from '@base-ui/react/dialog'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Trash2,
  Upload,
  UsersRound,
  X,
} from 'lucide-react'
import { applyUpdate } from '@/pwa/register'
import { models, names, failure, type Model, type Bot, type Action, type Snapshot } from './client'
import { Avatar, ProviderLogo } from './marks'
import { swatches, usePreferences } from './preferences'
import { canReplaceAvatar, useAvatarSync } from './avatar-sync'
import { quickRoles, RolePresets, type Preset } from './specialized-roles'
import BotTemplate from './bot-template'
import type { BotSetup } from './bot-template-file'
import { isGlyph } from './bot-styles'
import { BotVoice } from './bot-voice'
import { useReadAloud } from './read-aloud'
import { CharacterGrid, characterFor, previewSize, shownColor } from './brand/characters'
import './panels.css'

declare const __BRANDED__: boolean

// A tab can outlive a deploy. Missing chunks should leave the chat and drafts usable.
export function UpdatePanel({
  close,
  unfinished,
  fallbackTitle,
}: {
  close: () => void
  unfinished?: boolean
  fallbackTitle?: string
}) {
  const [status, setStatus] = useState<'idle' | 'busy' | 'failed'>('idle')
  const busy = status === 'busy'
  useEffect(() => {
    if (!busy) return
    return applyUpdate(() => setStatus('failed'))
  }, [busy])
  return (
    <Panel
      title={fallbackTitle ?? 'Update RGOS?'}
      close={close}
      locked={busy}
      description={
        fallbackTitle
          ? 'This screen couldn’t load. Save your drafts before reloading.'
          : 'This reloads your current window. Sent messages and tasks stay on the host.'
      }
    >
      <div className="qa-update">
        <p role={status === 'failed' ? 'alert' : 'status'}>
          {busy
            ? 'Applying the update. This window will reload automatically.'
            : status === 'failed'
              ? 'RGOS couldn’t finish updating. Try again or keep working and update later.'
              : unfinished
                ? 'You have unfinished work in this window. Send or save it first. Unsent messages, attachments and canvas changes may be lost.'
                : 'Save any unfinished edits or answers before updating.'}
        </p>
        <div>
          <button className="pill" disabled={busy} onClick={close}>
            Keep working
          </button>
          <button className="pill primary" disabled={busy} aria-busy={busy} onClick={() => setStatus('busy')}>
            {busy && <RefreshCw size={15} aria-hidden className="spin" />}
            {busy
              ? 'Updating…'
              : status === 'failed'
                ? 'Try again'
                : fallbackTitle
                  ? 'Reload RGOS'
                  : 'Reload and update'}
          </button>
        </div>
      </div>
    </Panel>
  )
}

// Panels load in the background once the chat is on screen. A panel that is
// already here draws at once: React holds a late one back for 300ms.
const waiting: (() => Promise<unknown>)[] = []
export function warmPanels() {
  const next = () => {
    // A file asked for now could jam the update.
    if (handingOver()) return void setTimeout(next, 500)
    const load = waiting.shift()
    if (load) void load().finally(() => setTimeout(next, 60))
  }
  setTimeout(next, 600)
}
export function lazyPanel<Props extends { close: () => void }>(
  title: string,
  load: () => Promise<{ default: ComponentType<Props> }>,
) {
  let ready: ComponentType<Props> | undefined
  const get = async () => {
    try {
      const loaded = await load()
      ready = loaded.default
      return loaded
    } catch {
      return {
        default: ({ close }: Props) => <UpdatePanel close={close} fallbackTitle={title} />,
      }
    }
  }
  const Late = lazy<ComponentType<Props>>(get)
  if (!__BRANDED__) return Late
  waiting.push(get)
  return function LazyPanel(props: Props) {
    const [Panel] = useState(() => (ready ?? Late) as ComponentType<Props>)
    return <Panel {...props} />
  }
}
const AvatarEditor = lazy(async () => {
  try {
    return await import('./avatar-editor')
  } catch {
    return {
      default: () => (
        <div role="alert" id="avatar-options">
          Avatar options couldn’t load. Save your changes, then reload RGOS to try again.
        </div>
      ),
    }
  }
})

type FrameProps = { children: ReactNode; close: () => void; locked?: boolean }
export function Frame({
  children,
  close,
  locked = false,
  settings = false,
  back = false,
  quiet = false,
}: FrameProps & { settings?: boolean; back?: boolean; quiet?: boolean }) {
  const popup = useRef<HTMLDivElement>(null)
  // The phone details page is a native modal, which covers everything outside it.
  const [host] = useState(() =>
    __BRANDED__ ? (document.querySelector<HTMLElement>('dialog.dt-dialog[open]') ?? undefined) : undefined,
  )
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !locked) close()
      }}
    >
      <Dialog.Portal container={host}>
        <Dialog.Backdrop className="rp-backdrop" />
        <Dialog.Viewport className="rp-viewport">
          <Dialog.Popup
            ref={popup}
            // On a phone, focusing a field here opens the keyboard while the sheet
            // is still sliding up, and iOS throws the whole page about.
            initialFocus={settings || quiet || matchMedia('(pointer: coarse)').matches ? popup : true}
            className={'rp-popup ' + (settings ? 'rp-settings' : 'rp-editor') + (back ? ' rp-push' : '')}
          >
            {children}
            <Dialog.Close disabled={locked} aria-label={back ? 'Back' : 'Close'} className="rp-close">
              {back ? <ChevronLeft size={19} /> : <X size={19} />}
            </Dialog.Close>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
export function Panel({
  title,
  description,
  children,
  close,
  locked,
  back,
  quiet,
}: FrameProps & {
  title: string
  description?: string
  // A page that came from the right goes back there.
  back?: boolean
  // Something to read: focus starts on the dialog, not on its first button.
  quiet?: boolean
}) {
  return (
    <Frame close={close} locked={locked} back={back} quiet={quiet}>
      <div className="rp-heading">
        <Dialog.Title className="rp-title">{title}</Dialog.Title>
        {description && <Dialog.Description className="rp-note">{description}</Dialog.Description>}
      </div>
      <div className="rp-body">{children}</div>
    </Frame>
  )
}

export function Switch({
  label,
  value,
  disabled,
  change,
}: {
  label: string
  value: boolean
  disabled?: boolean
  change: () => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={value}
      disabled={disabled}
      className="rp-switch"
      onClick={change}
    >
      <span />
    </button>
  )
}

type Submit = { action: Action; select: (id: string) => void }
function SubmitButton({
  waiting,
  error,
  disabled,
  cancel,
  children,
}: {
  waiting: boolean
  error: string
  disabled: boolean
  cancel?: boolean
  children: string
}) {
  const submit = (
    <button disabled={disabled || waiting} type="submit" aria-busy={waiting}>
      {waiting && <LoaderCircle className="rp-spin" size={16} />}
      {children}
    </button>
  )
  return (
    <div className="rp-submit">
      {error && <div role="alert">{error}</div>}
      {cancel ? (
        <div className="rb-submit">
          <Dialog.Close disabled={waiting}>Cancel</Dialog.Close>
          {submit}
        </div>
      ) : (
        submit
      )}
    </div>
  )
}
// Keep the original instructions out of the request when replacing them.
// A synced photo and two long copies can also exceed the action size limit.
export async function profileGuard({ instructions, ...fields }: Omit<Bot, 'appearance' | 'reportsTo'>) {
  const bytes = new TextEncoder().encode(JSON.stringify(instructions))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return { ...fields, instructionsHash: Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') }
}

// Branded bot dialogs show the name and character first. Everything else stays
// in this disclosure. The shared build renders the same fields in place.
function More({
  label,
  open,
  toggle,
  children,
}: {
  label: string
  open: boolean
  toggle: (open: boolean) => void
  children: ReactNode
}) {
  if (!__BRANDED__) return children
  return (
    <details className="rb-more" open={open} onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>
        {label} <ChevronDown size={14} />
      </summary>
      <div className="rb-more-body">{children}</div>
    </details>
  )
}

type BotTarget = Pick<Bot, 'id' | 'name'>

export function DeleteBotDialog({
  bot,
  action,
  close,
  removed,
}: {
  bot: BotTarget
  action: Action
  close: () => void
  removed: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function confirm() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action({ type: 'deleteBot', botId: bot.id, name: bot.name, confirmed: true })
      removed()
    } catch (e) {
      setError(failure(e))
      setBusy(false)
    }
  }
  return (
    <Panel title={'Delete ' + bot.name + '?'} close={close} locked={busy}>
      <p className="rp-delete-summary">
        This removes <strong dir="auto">{bot.name}</strong> and its direct chat from all devices, stops its
        routines and removes it from groups. Earlier group messages stay.
      </p>
      {error && <div role="alert">{error}</div>}
      <div className="rp-delete-actions">
        <button type="button" className="pill" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button type="button" className="pill danger" disabled={busy} onClick={confirm}>
          <Trash2 size={15} /> {busy ? 'Deleting…' : 'Delete bot'}
        </button>
      </div>
    </Panel>
  )
}

function VoiceCalls({ bot }: { bot: string }) {
  return <BotVoice bot={bot} sample={useReadAloud(bot).sample} title="Voice calls" />
}

export function BotEditor({
  bot,
  phone,
  initialAvatar = false,
  action,
  deleteBot,
  select,
  csrf,
  providers,
  newGroup,
}: { bot?: Bot; phone: boolean; initialAvatar?: boolean; deleteBot: (bot: BotTarget) => void; newGroup?: () => void } & Submit &
  Pick<Snapshot, 'csrf' | 'providers'>) {
  // Live snapshots can change while this form is open. Keep the exact base
  // the owner saw, even when saving just a photo or a color.
  const [base] = useState(() =>
    bot
      ? {
          id: bot.id,
          name: bot.name,
          instructions: bot.instructions ?? '',
          order: [...bot.order],
          roleTitle: bot.roleTitle ?? '',
          roleShared: bot.roleShared === true,
        }
      : undefined,
  )
  const [name, setName] = useState(base?.name ?? '')
  const initialTitle = base?.roleTitle ?? ''
  const [roleTitle, setRoleTitle] = useState(initialTitle)
  const initialSharing = base?.roleShared === true
  const [share, setShare] = useState<boolean>()
  const [adoptedTitle, adopt] = useState('')
  const [roleOpen, showRoles] = useState(false)
  const [templateOpen, showTemplate] = useState(false)
  const [discard, askDiscard] = useState(false)
  const [starterName, autoName] = useState(false)
  const [customAvatar, preserveAvatar] = useState(false)
  const titleField = useRef<HTMLInputElement>(null)
  const sharing =
    !!roleTitle.trim() && (share ?? (!initialTitle || initialSharing || roleTitle.trim() === adoptedTitle))
  const changedRole = roleTitle.trim() !== initialTitle || sharing !== initialSharing
  const [instructions, setInstructions] = useState(base?.instructions ?? '')
  const [order, setOrder] = useState<Model[]>(base?.order ?? models)
  const [error, setError] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [customize, setCustomize] = useState(!__BRANDED__ && initialAvatar)
  // A phone edits a bot on a page: its name, its avatar behind one row and its
  // voice. The rest waits in the disclosure below.
  const [avatarPage, showAvatar] = useState(false)
  // Keep an active photo editor in its current host until it closes.
  const page = __BRANDED__ && !!bot && (avatarPage || (phone && !customize))
  const [enterAvatar] = useState(page && initialAvatar)
  // Opened a moment after its parent, or the parent hides it from screen readers.
  useEffect(() => {
    if (!enterAvatar) return
    const frame = requestAnimationFrame(() => showAvatar(true))
    return () => cancelAnimationFrame(frame)
  }, [enterAvatar])
  const looks = useRef<HTMLDivElement>(null)
  const [more, showMore] = useState(!!bot && !page)
  const [loading, setLoading] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const identity = { id: bot?.id || 'new', name: name.trim() || 'Bot' }
  const look = useAvatarSync(bot, identity.name)
  const { avatar: appearance, color, change: setAvatar, setColor } = look
  const prefs = usePreferences()
  const character = isGlyph(appearance.icon)
    ? appearance.icon
    : bot && !appearance.icon && !appearance.photo && !appearance.letters && appearance.shape === 'Circle'
      ? characterFor(bot.id)
      : undefined
  const dirty = () => !!(name || roleTitle || instructions || look.visible || customize || order.join() !== models.join())
  function startGroup() {
    if (dirty()) askDiscard(true)
    else newGroup?.()
  }
  function fillTemplate(setup: BotSetup) {
    if (bot || waiting || loading || !canReplaceAvatar(form.current)) return
    setName(setup.name)
    autoName(false)
    setRoleTitle(setup.roleTitle)
    adopt('')
    setShare(false)
    setOrder(setup.order)
    setInstructions(setup.instructions)
    const { color, ...icon } = setup.avatar
    setAvatar(icon, true)
    setColor(color)
    preserveAvatar(true)
    setCustomize(false)
    setError('')
    showTemplate(false)
    requestAnimationFrame(() => {
      form.current?.closest('.rp-body')?.scrollTo(0, 0)
      form.current?.querySelector<HTMLInputElement>('[aria-label="Bot name"]')?.focus()
    })
  }
  function startRole(preset: Preset, text: string, title?: string) {
    if (!bot && (!name.trim() || starterName)) {
      setName(preset.title)
      autoName(true)
    }
    setInstructions(text)
    if (title !== undefined) {
      if (title.trim() !== roleTitle.trim() && title.trim() !== initialTitle) adopt(title.trim())
      setRoleTitle(title)
    }
    if (!__BRANDED__ && !bot && !appearance.photo && !customAvatar && !form.current?.querySelector('[data-avatar-apply]')) {
      setAvatar({ shape: preset.shape, icon: preset.icon })
      setColor(swatches[preset.color][1])
      setCustomize(false)
    }
  }
  function returnToProfile(custom = false) {
    showRoles(false)
    if (__BRANDED__ && custom) showMore(true)
    requestAnimationFrame(() => {
      const field = titleField.current
      field?.closest('.rp-body')?.scrollTo(0, 0)
      if (custom) field?.focus()
    })
  }
  const move = (id: Model, delta: number) => {
    const next = order.filter((m) => m !== id)
    next.splice(order.indexOf(id) + delta, 0, id)
    setOrder(next)
  }
  const rolePanel = roleOpen && (
        <Panel title="Role presets" close={() => showRoles(false)}>
          <RolePresets
            title={roleTitle}
            instructions={instructions}
            custom={() => returnToProfile(true)}
            apply={(preset, title, text) => {
              startRole(preset, text, title)
              returnToProfile()
            }}
          />
        </Panel>
      )
  const avatarOptions = customize && (
        <Suspense
          fallback={
            <span className="rp-note" role="status">
              Loading avatar options…
            </span>
          }
        >
          <AvatarEditor
            key={look.revision}
            identity={identity}
            setColor={setColor}
            close={() => {
              setCustomize(false)
              requestAnimationFrame(() =>
                (looks.current ?? form.current)
                  ?.querySelector<HTMLButtonElement>('[aria-label="Edit avatar"]')
                  ?.focus(),
              )
            }}
            value={appearance}
            color={color}
            botId={bot?.id}
            csrf={csrf}
            allowed={order.filter(
              (id) => providers[id]?.ready && !providers[id].quotaHold && (!bot || bot.order.includes(id)),
            )}
            change={(value, photo) => {
              preserveAvatar(true)
              setAvatar(value, photo)
            }}
            loading={loading}
            setLoading={setLoading}
          />
        </Suspense>
      )
  const grid = __BRANDED__ && (
    <CharacterGrid
      icon={character}
      color={color}
      disabled={loading || waiting}
      choose={(icon) => {
        if (!canReplaceAvatar(looks.current ?? form.current)) return showMore(true)
        preserveAvatar(true)
        setCustomize(false)
        setAvatar({ shape: 'Circle', icon })
      }}
      paint={(hex) => {
        preserveAvatar(true)
        setColor(hex)
      }}
    />
  )
  const photoOptions = (
    <div className="rb-looks">
      <button
        type="button"
        className="rb-styles"
        aria-label="Edit avatar"
        aria-expanded={customize}
        aria-controls={customize ? 'avatar-options' : undefined}
        disabled={loading || waiting}
        onClick={() => {
          if (canReplaceAvatar(looks.current ?? form.current)) setCustomize(!customize)
        }}
      >
        Photo, icon or AI image <ChevronDown size={14} />
      </button>
      {avatarOptions}
    </div>
  )
  const portrait = (size: number) => (
    <div
      key={appearance.icon}
      className={'rb-preview' + (customAvatar ? ' rb-burst' : '')}
      style={{ color: shownColor(color) }}
    >
      <Avatar bot={identity} color={color} size={size} appearance={appearance} />
    </div>
  )
  const avatarView = avatarPage && (
    <Panel
      title="Avatar"
      back
      locked={loading}
      close={() => {
        if (!canReplaceAvatar(looks.current)) return
        setCustomize(false)
        showAvatar(false)
      }}
    >
      <div className="rb-form eb-avatar" ref={looks}>
        {portrait(104)}
        {grid}
        {photoOptions}
        {(customize || look.visible) && look.controls(waiting || loading)}
      </div>
    </Panel>
  )
  return (
    <form
      ref={form}
      className={__BRANDED__ ? 'rp-form rb-form' + (page ? ' eb' : '') : 'rp-form'}
      onSubmit={async (e) => {
        e.preventDefault()
        if (waiting || loading || roleOpen || templateOpen || (discard && newGroup) || !name.trim()) return
        if (!canReplaceAvatar(e.currentTarget)) return showMore(true)
        setWaiting(true)
        setError('')
        try {
          const prepared = await look.prepare()
          const result = await action({
            type: bot ? 'updateBot' : 'createBot',
            botId: bot?.id,
            ...(base && { expectedProfile: await profileGuard(base) }),
            name: name.trim(),
            ...(changedRole && {
              roleTitle: roleTitle.trim(),
              roleShared: sharing,
              ...(bot && { expectedRoleTitle: initialTitle }),
            }),
            instructions: instructions.trim(),
            order,
            appearance: prepared?.style,
          })
          const id = result.botId || bot?.id
          if (id) prepared?.apply(id)
          if (result.threadId) select(result.threadId)
        } catch (e) {
          setError(failure(e))
        } finally {
          setWaiting(false)
        }
      }}
    >
      {__BRANDED__ && (
        <>
          {page ? (
            <button
              type="button"
              className="eb-portrait"
              aria-label="Change avatar"
              aria-haspopup="dialog"
              disabled={waiting}
              onClick={() => showAvatar(true)}
            >
              {portrait(104)}
              <Pencil size={18} aria-hidden="true" />
            </button>
          ) : (
            portrait(matchMedia('(max-width: 699px)').matches ? 90 : previewSize(character))
          )}
          {page && error && <div role="alert">{error}</div>}
          <label className="rb-label" htmlFor="rb-name">
            Name
          </label>
          <input
            id="rb-name"
            className="rp-input rb-name"
            aria-label="Bot name"
            required
            placeholder="Name your Bot"
            maxLength={64}
            value={name}
            onChange={(e) => {
              autoName(false)
              setName(e.target.value)
            }}
            autoComplete="off"
          />
          <span className="rb-label">{page ? 'Appearance' : 'Avatar'}</span>
          {page ? (
            <button
              type="button"
              className="rb-card rb-line"
              aria-haspopup="dialog"
              disabled={waiting}
              onClick={() => showAvatar(true)}
            >
              <span>Avatar</span>
              <ChevronRight size={16} />
            </button>
          ) : (
            grid
          )}
          {page && <VoiceCalls bot={bot!.id} />}
          {avatarView}
          {rolePanel}
        </>
      )}
      {__BRANDED__ && !bot && (
        <div className="rb-start">
          <span className="rb-label">Or start from a role</span>
          <button
            type="button"
            className="rb-card rb-line"
            aria-haspopup="dialog"
            disabled={loading || waiting}
            onClick={() => showRoles(true)}
          >
            <span>Browse team roles</span>
            <ChevronRight size={16} />
          </button>
          {newGroup && (
            <button type="button" className="rb-card rb-line" disabled={loading || waiting} onClick={startGroup}>
              <span>New group chat</span>
              <ChevronRight size={16} />
            </button>
          )}
        </div>
      )}
      <More label={page ? 'Role, instructions and models' : bot ? 'Photo, role, instructions and models' : 'More options'} open={more} toggle={showMore}>
      {__BRANDED__ && !page && photoOptions}
      <div className="rp-identity">
        <div className="rp-profile">
          {!__BRANDED__ && <input
            className="rp-input"
            aria-label="Bot name"
            required
            placeholder="Researcher"
            maxLength={64}
            value={name}
            onChange={(e) => {
              autoName(false)
              setName(e.target.value)
            }}
            autoComplete="off"
          />}
          <input
            ref={titleField}
            className="rp-input"
            aria-label="Role title"
            aria-description="Optional. Shown in Bots and the team chart. Sharing can include it in eligible model prompts."
            placeholder="Role title (optional)"
            maxLength={48}
            value={roleTitle}
            onChange={(e) => setRoleTitle(e.target.value)}
            autoComplete="off"
          />
        </div>
        {!__BRANDED__ && <button
          type="button"
          className="av-toggle"
          aria-expanded={customize}
          aria-controls={customize ? 'avatar-options' : undefined}
          aria-label="Edit avatar"
          title="Edit avatar"
          disabled={loading || waiting}
          onClick={(e) => {
            if (canReplaceAvatar(e.currentTarget.form)) setCustomize(!customize)
          }}
        >
          <Avatar bot={identity} color={color} size={52} appearance={appearance} />
          <span className="av-pencil">
            <Pencil size={11} strokeWidth={2.4} />
          </span>
        </button>}
      </div>
      {bot?.library && (
        <div className="sr-sharing">
          <strong>Reference library · {bot.library.sources} sources</strong>
          <p>
            {bot.library.enabled
              ? 'Direct chats can search these private references. Relevant excerpts go to the answering model.'
              : 'Library unavailable for the current model list.'}
            {bot.library.isolated && ' This bot only answers in its own chat. Handoffs are disabled.'}
          </p>
        </div>
      )}
      {roleTitle.trim() && (
        <div className="sr-sharing">
          <label className="sr-check">
            <input
              type="checkbox"
              checked={sharing}
              disabled={waiting}
              aria-describedby="sr-share-note"
              onChange={(e) => setShare(e.target.checked)}
            />
            Share role title with eligible bots
          </label>
          <p className="rp-note" id="sr-share-note">
            Other bots see this title in model prompts only when this role allows all their possible models. A
            title grants no permissions.
          </p>
        </div>
      )}
      {!__BRANDED__ && avatarOptions}
      {!__BRANDED__ && <div className="rp-colors" role="group" aria-label="Bot color">
        {swatches.map(([label, hex]) => (
          <button
            type="button"
            key={hex}
            aria-label={label}
            title={label}
            aria-pressed={color === hex}
            onClick={() => {
              preserveAvatar(true)
              setColor(hex)
            }}
          >
            <span style={{ background: hex }}>{color === hex && <Check size={15} strokeWidth={3} />}</span>
          </button>
        ))}
      </div>}
      {!page && (customize || look.visible) && look.controls(waiting || loading)}
      <button
        type="button"
        className="bt-launch"
        aria-haspopup="dialog"
        disabled={loading || waiting}
        onClick={() => {
          if (canReplaceAvatar(form.current)) showTemplate(true)
        }}
      >
        {bot ? <Download size={15} /> : <Upload size={15} />}
        {bot ? 'Export template' : 'Import template'}
      </button>
      {__BRANDED__ && !bot && newGroup && (
        <button type="button" className="bt-launch rb-group" disabled={loading || waiting} onClick={startGroup}>
          <UsersRound size={15} />
          New group chat
        </button>
      )}
      {__BRANDED__ && !bot && newGroup && discard && (
        <Panel
          title="Discard this bot draft?"
          description="Starting a group chat will clear your unsaved bot settings."
          close={() => askDiscard(false)}
        >
          <div className="qa-update">
            <div>
              <button type="button" className="pill" onClick={() => askDiscard(false)}>
                Keep editing
              </button>
              <button type="button" className="pill primary" onClick={newGroup}>
                Discard and start group
              </button>
            </div>
          </div>
        </Panel>
      )}
      {templateOpen && (
        <Panel
          title={bot ? 'Export template' : 'Import template'}
          description={
            bot
              ? 'Review this form, including unsaved edits. Downloading leaves the original bot unchanged.'
              : 'Choose a file from Bot settings → Export template. Existing bots stay unchanged.'
          }
          close={() => showTemplate(false)}
        >
          <BotTemplate
            source={
              bot
                ? {
                    name,
                    roleTitle,
                    order,
                    instructions,
                    avatar: {
                      color,
                      shape: appearance.shape,
                      icon: appearance.photo ? undefined : appearance.icon,
                    },
                  }
                : undefined
            }
            dirty={dirty()}
            load={fillTemplate}
            close={() => showTemplate(false)}
          />
        </Panel>
      )}
      <button
        type="button"
        className="sr-launch"
        disabled={loading || waiting}
        aria-label="Choose a role"
        aria-haspopup="dialog"
        onClick={() => showRoles(true)}
      >
        <UsersRound size={19} />
        <span>
          Choose a role<small>CEO, CMO, CTO, content strategist and more</small>
        </span>
        <ChevronRight size={16} />
      </button>
      {!__BRANDED__ && rolePanel}
      {!bot && (
        <div role="group" aria-label="Starting roles" className="rp-roles">
          {quickRoles.map((preset) => (
            <button
              key={preset.title}
              type="button"
              disabled={
                loading ||
                waiting ||
                (!!instructions.trim() && !quickRoles.some((r) => r.brief === instructions))
              }
              aria-pressed={instructions === preset.brief}
              onClick={() => startRole(preset, preset.brief)}
            >
              {preset.title}
            </button>
          ))}
        </div>
      )}
      <label>
        <span className="rp-label">Instructions</span>
        <textarea
          className="rp-input"
          placeholder="What should this bot always know or do?"
          spellCheck={prefs.spellcheck}
          value={instructions}
          maxLength={5000}
          onChange={(e) => setInstructions(e.target.value)}
        />
        <span className="rp-note">These apply in groups too. Keep private details in direct chats.</span>
      </label>
      <fieldset className="rp-field">
        <legend className="rp-label">Model order</legend>
        <div className="rp-card">
          {[...order, ...models.filter((id) => !order.includes(id))].map((id, i) => {
            const enabled = order.includes(id)
            return (
              <div className="rp-row rp-provider" key={id}>
                <ProviderLogo id={id} size={19} />
                <span className="rp-grow">{names[id]}</span>
                {enabled && (
                  <div className="rp-move">
                    <button
                      type="button"
                      aria-label={'Move ' + names[id] + ' up'}
                      disabled={!i}
                      onClick={() => move(id, -1)}
                    >
                      <ArrowUp size={16} />
                    </button>
                    <button
                      type="button"
                      aria-label={'Move ' + names[id] + ' down'}
                      disabled={i === order.length - 1}
                      onClick={() => move(id, 1)}
                    >
                      <ArrowDown size={16} />
                    </button>
                  </div>
                )}
                <Switch
                  label={(enabled ? 'Disable ' : 'Enable ') + names[id]}
                  value={enabled}
                  disabled={loading || (enabled && order.length === 1)}
                  change={() => setOrder(enabled ? order.filter((m) => m !== id) : [...order, id])}
                />
              </div>
            )
          })}
        </div>
        <p className="rp-note">
          Try enabled models in order. Every enabled model can read this bot’s chats. A helper bot answers
          with its own models.
        </p>
      </fieldset>
      {base && (
        <button
          type="button"
          className="rp-delete-bot"
          aria-haspopup="dialog"
          disabled={waiting || loading}
          onClick={() => deleteBot({ id: base.id, name: base.name })}
        >
          <Trash2 size={16} /> Delete bot
        </button>
      )}
      </More>
      {page ? (
        <button type="submit" className="eb-done" disabled={!name.trim() || loading || waiting} aria-busy={waiting}>
          Done
        </button>
      ) : (
        <SubmitButton waiting={waiting} error={error} disabled={!name.trim() || loading} cancel={__BRANDED__}>
          {bot ? 'Save changes' : __BRANDED__ ? 'Create' : 'Create bot'}
        </SubmitButton>
      )}
    </form>
  )
}

export function GroupEditor({ bots, action, select }: { bots: Bot[] } & Submit) {
  const [title, setTitle] = useState('')
  const [botIds, choose] = useState<string[]>([])
  const [error, setError] = useState('')
  const [waiting, setWaiting] = useState(false)
  const incomplete = !title.trim() || botIds.length < 2 || botIds.length > 10
  return (
    <form
      className="rp-form"
      onSubmit={async (e) => {
        e.preventDefault()
        if (waiting || incomplete) return
        setWaiting(true)
        setError('')
        try {
          const result = await action({ type: 'createGroup', title: title.trim(), botIds })
          if (result.threadId) select(result.threadId)
        } catch (e) {
          setError(failure(e))
        } finally {
          setWaiting(false)
        }
      }}
    >
      <input
        className="rp-input"
        aria-label="Group name"
        required
        placeholder="Group name"
        maxLength={100}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <fieldset className="rp-field">
        <legend className="rp-label">
          Members <span className="rp-count">{botIds.length} / 10</span>
        </legend>
        {bots.length < 2 && <p className="rp-note">Create at least two bots to start a group.</p>}
        {bots.length > 0 && (
          <div className="rp-card">
            {bots.map((bot) => {
              const selected = botIds.includes(bot.id)
              return (
                <button
                  type="button"
                  className="rp-row rp-member"
                  key={bot.id}
                  aria-pressed={selected}
                  aria-label={bot.name}
                  disabled={!selected && botIds.length === 10}
                  onClick={() =>
                    choose(selected ? botIds.filter((id) => id !== bot.id) : [...botIds, bot.id])
                  }
                >
                  <Avatar bot={bot} size={32} />
                  <span className="rp-grow">{bot.name}</span>
                  <span className="rp-check">{selected && <Check size={13} strokeWidth={3} />}</span>
                </button>
              )
            })}
          </div>
        )}
      </fieldset>
      <SubmitButton waiting={waiting} error={error} disabled={incomplete}>
        Create group
      </SubmitButton>
    </form>
  )
}
