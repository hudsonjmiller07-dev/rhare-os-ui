import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Folder, FolderPlus, Layers, Pencil, Search, Trash2 } from 'lucide-react'
import type { Snapshot, Thread } from './client'
import { Panel } from './panels'
import { Portrait } from './marks'

// Independent of pinning and hiding. A chat keeps its place while either
// override is in effect. Never serialize messages, avatars or thread titles.
const key = 'rgos.sections.v1'
type Section = { id: string; name: string; collapsed: boolean; members: string[] }
type Update = (current: Section[]) => Section[]
const clean = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ')
const validId = (s: unknown): s is string => typeof s === 'string' && /^[\w-]{1,128}$/.test(s)
const validName = (s: string) => !!s && s.length <= 48 && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(s)
const stale = 'Sections changed in another tab. Reopen this panel to review the latest version.'
const unavailable = 'Couldn’t save sections. Check browser storage and try again.'
const local = 'Section names and chat placement stay in this browser.'

function read(): Section[] {
  const rows = JSON.parse(localStorage.getItem(key) ?? '[]')
  if (!Array.isArray(rows)) throw Error()
  const ids = new Set<string>()
  const taken = new Set<string>()
  const result: Section[] = []
  for (const row of rows) {
    if (!validId(row?.id) || ids.has(row.id) || typeof row.name !== 'string' || !Array.isArray(row.members))
      continue
    const name = clean(row.name)
    if (!validName(name)) continue
    ids.add(row.id)
    const members: string[] = []
    for (const id of row.members) {
      if (!validId(id) || taken.has(id)) continue
      members.push(id)
      taken.add(id)
    }
    result.push({ id: row.id, name, members, collapsed: row.collapsed === true })
  }
  return result
}
function initial() {
  try {
    return read()
  } catch {
    return []
  }
}

class Conflict extends Error {}
export function useSections() {
  const [sections, set] = useState(initial)
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (!e.key || e.key === key) set(initial())
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  // Read inside the lock so parallel tabs editing different chats merge.
  async function update(edit: Update): Promise<string> {
    function commit() {
      const next = edit(read())
      localStorage.setItem(key, JSON.stringify(next))
      set(next)
      return ''
    }
    try {
      return navigator.locks ? await navigator.locks.request(key, commit) : commit()
    } catch (error) {
      if (error instanceof Conflict) {
        set(initial())
        return error.message
      }
      return unavailable
    }
  }
  return { sections, update }
}

export type SectionDialog =
  { mode: 'manage' } | { mode: 'move'; thread: Thread } | { mode: 'edit'; section?: Section; thread?: Thread; remove?: boolean }

type Props = ReturnType<typeof useSections> & {
  state: Snapshot
  dialog: SectionDialog
  placement: Record<string, 'hidden' | 'pinned'>
  close: () => void
  open: (dialog: SectionDialog) => void
}

function locate(rows: Section[], id: string) {
  return rows.find((s) => s.members.includes(id))
}

export function move(rows: Section[], thread: string, to?: string) {
  if (to && !rows.some((s) => s.id === to)) throw new Conflict(stale)
  return rows.map((s) => {
    if (s.id === to)
      return { ...s, collapsed: false, members: [...s.members.filter((id) => id !== thread), thread] }
    return { ...s, members: s.members.filter((id) => id !== thread) }
  })
}

export const shift = (id: string, offset: number) => (rows: Section[]) => {
  const i = rows.findIndex((s) => s.id === id)
  if (i < 0 || !rows[i + offset]) throw new Conflict(stale)
  const [section] = rows.splice(i, 1)
  rows.splice(i + offset, 0, section)
  return rows
}

export function SectionsDialog({ state, sections, dialog, placement, update, close, open }: Props) {
  const [error, report] = useState('')
  const [busy, wait] = useState(false)
  const [remove, confirm] = useState(dialog.mode === 'edit' && !!dialog.remove)
  const [original] = useState(sections)
  const editing = dialog.mode === 'edit' ? dialog.section : undefined
  const thread = dialog.mode === 'manage' ? undefined : dialog.thread
  const [name, rename] = useState(editing?.name ?? '')
  const [selected, choose] = useState(() => new Set(editing?.members ?? (thread ? [thread.id] : [])))
  const [filter, find] = useState('')
  async function apply(edit: Update, keepOpen = false) {
    if (busy) return
    wait(true)
    const message = await update(edit)
    report(message)
    wait(false)
    if (!message && !keepOpen) close()
  }
  if (dialog.mode === 'move') {
    const current = locate(sections, dialog.thread.id)
    return (
      <Panel title="Move to section" description={local} close={close}>
        <div className="rs-context">
          <Portrait thread={dialog.thread} bots={state.bots} size={32} />
          <strong dir="auto">{dialog.thread.title}</strong>
        </div>
        {placement[dialog.thread.id] === 'pinned' && (
          <p className="rs-hint">This chat stays pinned until you unpin it.</p>
        )}
        <div className="rp-card">
          {sections.map((s) => (
            <button
              className="rp-row"
              key={s.id}
              disabled={busy}
              aria-pressed={current?.id === s.id}
              onClick={() => apply((rows) => move(rows, dialog.thread.id, s.id))}
            >
              <Folder size={17} />
              <span className="rp-grow" dir="auto">
                {s.name}
              </span>
              {s.id === current?.id && <Check size={17} />}
            </button>
          ))}
          {current && (
            <button
              className="rp-row"
              disabled={busy}
              onClick={() => apply((rows) => move(rows, dialog.thread.id))}
            >
              <Layers size={17} /> No section
            </button>
          )}
          <button className="rp-row" disabled={busy} onClick={() => open({ mode: 'edit', thread })}>
            <FolderPlus size={17} /> New section
          </button>
        </div>
        {error && <div role="alert">{error}</div>}
      </Panel>
    )
  }
  if (dialog.mode === 'manage') {
    function reorder(id: string, offset: number) {
      void apply(shift(id, offset), true)
    }
    return (
      <Panel title="Manage sections" description={local} close={close}>
        {!sections.length && <p className="rs-hint">Group bots and chats by project, client or team.</p>}
        <div className="rp-card">
          {sections.map((s, i) => {
            const count = state.threads.filter((t) => s.members.includes(t.id)).length
            return (
              <div key={s.id} className="rp-row rs-order">
                <button
                  disabled={busy}
                  className="rs-details"
                  aria-label={'Edit section ' + s.name}
                  onClick={() => open({ mode: 'edit', section: s })}
                >
                  <Folder size={18} />
                  <span className="rp-grow">
                    <b dir="auto">{s.name}</b>
                    <span className="rp-detail">
                      {count} {count === 1 ? 'chat' : 'chats'}
                    </span>
                  </span>
                  <Pencil size={14} />
                </button>
                <div className="rp-move">
                  <button
                    disabled={busy || !i}
                    aria-label={'Move ' + s.name + ' up'}
                    onClick={() => reorder(s.id, -1)}
                  >
                    <ArrowUp size={16} />
                  </button>
                  <button
                    disabled={busy || i === sections.length - 1}
                    aria-label={'Move ' + s.name + ' down'}
                    onClick={() => reorder(s.id, 1)}
                  >
                    <ArrowDown size={16} />
                  </button>
                </div>
              </div>
            )
          })}
          <button className="rp-row" onClick={() => open({ mode: 'edit' })} disabled={busy}>
            <FolderPlus size={17} /> New section
          </button>
        </div>
        {error && <div role="alert">{error}</div>}
      </Panel>
    )
  }
  function save(rows: Section[]) {
    const next = clean(name)
    if (!remove && !validName(next)) throw new Conflict('Choose a section name up to 48 characters.')
    if (editing) {
      const latest = rows.find((s) => s.id === editing.id)
      if (
        !latest ||
        latest.name !== editing.name ||
        JSON.stringify(latest.members) !== JSON.stringify(editing.members)
      )
        throw new Conflict(stale)
      if (remove) return rows.filter((s) => s.id !== editing.id)
    }
    if (rows.some((s) => s.id !== editing?.id && s.name.toLowerCase() === next.toLowerCase()))
      throw new Conflict('Choose a different name. That section already exists.')
    for (const id of selected) {
      if (locate(original, id)?.id !== locate(rows, id)?.id) throw new Conflict(stale)
    }
    const members = [...selected]
    const result = rows.map((s) =>
      s.id === editing?.id
        ? { ...s, name: next, members }
        : { ...s, members: s.members.filter((id) => !selected.has(id)) },
    )
    if (!editing) result.push({ id: crypto.randomUUID(), name: next, members, collapsed: false })
    return result
  }
  const shown = state.threads.filter((t) => {
    // Never display unrelated hidden conversation names in the organizer.
    return placement[t.id] !== 'hidden' && t.title.toLowerCase().includes(filter.trim().toLowerCase())
  })
  return (
    <Panel
      title={remove ? 'Remove section?' : editing ? 'Edit section' : 'New section'}
      description={local}
      close={close}
    >
      {remove ? (
        <div className="rs-confirm">
          <p>
            Remove <strong dir="auto">{editing?.name}</strong> from this browser? Its chats return to the main
            list. Pinned and hidden chats stay where they are.
          </p>
          <div className="rs-actions">
            <button
              className="pill"
              onClick={() => (dialog.mode === 'edit' && dialog.remove ? close() : confirm(false))}
            >
              Cancel
            </button>
            <button className="pill rs-remove" disabled={busy} onClick={() => apply(save)}>
              Remove section
            </button>
          </div>
        </div>
      ) : (
        <form
          className="rp-form rs-form"
          onSubmit={(e) => {
            e.preventDefault()
            void apply(save)
          }}
        >
          <label>
            <span className="rp-label">Section name</span>
            <input
              className="rp-input"
              maxLength={48}
              autoComplete="off"
              placeholder="e.g. Launch team"
              value={name}
              required
              onChange={(e) => {
                rename(e.target.value)
                report('')
              }}
            />
          </label>
          <fieldset className="rp-field">
            <legend className="rp-label">
              Chats <span className="rp-count">{selected.size} selected</span>
            </legend>
            {state.threads.length > 6 && (
              <label className="rs-filter">
                <Search size={15} />
                <input
                  type="search"
                  placeholder="Find a bot or group"
                  aria-label="Find a bot or group"
                  value={filter}
                  onChange={(e) => find(e.target.value)}
                />
              </label>
            )}
            <div className="rp-card rs-choices">
              {shown.map((t) => {
                const current = locate(sections, t.id)
                const detail = [
                  placement[t.id] === 'pinned' && 'Pinned',
                  current && current.id !== editing?.id && current.name,
                ]
                  .filter(Boolean)
                  .join(' · ')
                return (
                  <button
                    type="button"
                    key={t.id}
                    className="rp-row rp-member"
                    aria-pressed={selected.has(t.id)}
                    aria-label={t.title}
                    onClick={() => {
                      const next = new Set(selected)
                      if (next.has(t.id)) next.delete(t.id)
                      else next.add(t.id)
                      choose(next)
                    }}
                  >
                    <Portrait thread={t} bots={state.bots} size={28} />
                    <span className="rp-grow" dir="auto">
                      {t.title}
                      {detail && <span className="rp-detail">{detail}</span>}
                    </span>
                    <span className="rp-check">
                      {selected.has(t.id) && <Check size={13} strokeWidth={3} />}
                    </span>
                  </button>
                )
              })}
              {!shown.length && <div className="rp-row">No matching chats</div>}
            </div>
            <p className="rp-note">
              Selecting a chat moves it from its previous section. Pinned chats stay at the top.
            </p>
          </fieldset>
          <div className="rs-actions">
            {editing && (
              <button
                className="icon rs-delete"
                type="button"
                title="Remove section"
                aria-label="Remove section"
                onClick={() => {
                  report('')
                  confirm(true)
                }}
              >
                <Trash2 size={17} />
              </button>
            )}
            <button type="button" className="pill" onClick={close}>
              Cancel
            </button>
            <button className="pill primary" disabled={busy || !clean(name)}>
              {editing ? 'Save changes' : 'Create section'}
            </button>
          </div>
        </form>
      )}
      {error && <div role="alert">{error}</div>}
    </Panel>
  )
}
