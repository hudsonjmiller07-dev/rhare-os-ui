import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { FileClock, Check, ShieldCheck, ChevronRight, Trash2, LoaderCircle } from 'lucide-react'
import { Panel, Switch } from './panels'
import { failure, type Thread } from './client'
import { savedInDraft } from './attachment-limits'
import type { Draft } from './chat'
import type { DraftBook } from './draft-book'
import type { Slot } from './draft-storage'
import './draft-recovery.css'

declare const __BRANDED__: boolean

export function RecoverySettings({
  book,
  remote,
  threads,
  select,
}: {
  book: DraftBook
  remote: boolean
  threads: Thread[]
  select: (id: string) => void
}) {
  const state = useSyncExternalStore(book.subscribe, book.snapshot)
  const [confirm, ask] = useState(false)
  const live = threads.filter((t) => state.copies.some((c) => c.thread === t.id))
  const label = 'Keep drafts on this device'
  return (
    <>
      <div className="rp-row">
        <span className="rp-grow">
          {label}
          <span className="rp-detail">
            Unsent text and attachments are saved encrypted in this browser and are back in the composer
            when you return. Files over 100 MB are not kept.
            {remote ? ' Signing out clears them.' : ''}
          </span>
        </span>
        <Switch
          label={label}
          value={state.enabled}
          disabled={state.unlocking}
          change={() => {
            if (state.enabled) ask(true)
            else void book.enable()
          }}
        />
      </div>
      {/* Only a failed erase needs attention. Unavailable storage is a quiet status below. */}
      {state.warning && !state.enabled && <div role="alert">{state.warning}</div>}
      {confirm && state.enabled && (
        <div className="rp-row dr-confirm">
          <span className="rp-grow">
            Stop keeping drafts and erase saved copies in this browser? Your open composers stay intact.
          </span>
          <button className="pill" onClick={() => ask(false)}>
            Cancel
          </button>
          <button
            className="pill primary"
            onClick={() => {
              ask(false)
              void book.disable()
            }}
          >
            Turn off and erase
          </button>
        </div>
      )}
      {state.enabled && !confirm && (
        <>
          <div className="rp-row">
            <ShieldCheck size={16} />
            <span className="rp-grow">
              {state.unlocking
                ? 'Opening drafts…'
                : state.warning
                  ? 'Drafts stay in this tab only'
                  : state.copies.length + ' of 40 drafts'}
              <span className="rp-detail">
                {state.warning && !state.unlocking
                  ? 'This browser can’t save them right now. Chat and sending work as usual.'
                  : 'Up to 256 MB. A saved draft is never sent for you.'}
              </span>
            </span>
            {state.warning && (
              <button className="pill" onClick={() => void book.enable()}>
                Retry
              </button>
            )}
          </div>
          {live.map((t) => (
            <button className="rp-row" key={t.id} onClick={() => select(t.id)}>
              <FileClock size={16} />
              <span className="rp-grow">{t.title}</span>
              <ChevronRight size={16} />
            </button>
          ))}
        </>
      )}
    </>
  )
}

export function DraftNotice({
  book,
  thread,
  occupied,
  apply,
}: {
  book: DraftBook
  thread: Thread
  occupied: boolean
  apply: (draft: Draft, quiet?: boolean) => void
}) {
  const state = useSyncExternalStore(book.subscribe, book.snapshot)
  const [show, open] = useState(false)
  const [pending, wait] = useState(false)
  const [question, ask] = useState('')
  const [note, report] = useState<'restored' | 'accepted'>()
  const [issue, warn] = useState('')
  const [opening, begin] = useState(false)
  const id = thread.id
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [id])
  useEffect(() => {
    if (!note) return
    const timeout = setTimeout(() => report(undefined), 5500)
    return () => clearTimeout(timeout)
  }, [note])
  const active = state.active.get(id)
  const copies = state.copies.filter((s) => s.thread === id && active?.id !== s.id)
  const saving = state.saving.has(id)
  // Persist every edit immediately. Only replace the last saved status if
  // storage is actually slow, so typing doesn't flash or announce a spinner.
  const [slowSave, setSlowSave] = useState(false)
  useEffect(() => {
    if (!saving) {
      setSlowSave(false)
      return
    }
    const timer = setTimeout(() => setSlowSave(true), 800)
    return () => clearTimeout(timer)
  }, [id, saving])
  // Never claim a new set of attachments is safe to reload until the files
  // have committed. Typing beside the same attachments stays quiet.
  // Files left out of the saved copy don't count as unsaved.
  const files = savedInDraft(book.get(id)?.files ?? [])
  const changedFiles =
    files.length !== (active?.parts.length ?? 0) ||
    files.some((file, index) => file.key !== active?.parts[index])
  const showSaving = saving && (slowSave || changedFiles)
  const problem = state.problems.get(id)
  // Coming back to a chat puts its one saved copy in the empty composer.
  // Typing, a conflict, a second copy or opening the list leaves the choice
  // with the owner. It is tried once. A copy that fails to open, or that
  // another tab is editing, stays behind the chip.
  const settled = useRef(false)
  const tried = useRef(false)
  if (occupied || show) settled.current = true
  const free = !settled.current && !tried.current && !active && !problem && !pending
  const only = free && copies.length === 1 ? copies[0] : null
  const reopen = useEffectEvent(async (slot: Slot) => {
    tried.current = true
    begin(true)
    try {
      const empty = () => mounted.current && !settled.current
      const result = await book.reopen(slot, empty, (draft) => apply(draft, true))
      // The message is in the chat already, so there is nothing to review.
      if (result === 'sent' && !__BRANDED__) report('accepted')
    } catch {
      /* the chip still offers this copy */
    } finally {
      begin(false)
    }
  })
  const revision = only?.revision
  useEffect(() => {
    if (only) void reopen(only)
  }, [revision])
  if (!state.enabled) return null
  async function choose(slot: Slot, discard = false) {
    if (pending) return
    wait(true)
    warn('')
    try {
      if (discard) await book.discard(slot)
      else {
        const saved = await book.resume(slot, () => mounted.current)
        if (saved) {
          apply(saved)
          report('restored')
        } else report('accepted')
      }
      ask('')
      open(false)
    } catch (e) {
      warn(failure(e))
    } finally {
      wait(false)
    }
  }
  const showNote = note && occupied === (note === 'restored')
  const status = showSaving
    ? 'Saving draft…'
    : active
      ? 'Draft saved on this device'
      : opening
        ? 'Opening draft…'
        : state.warning && occupied
          ? 'Draft not saved. It stays while this tab is open.'
          : ''
  // No chip flashes for a copy that is about to be put back.
  const choices = opening || only ? [] : copies
  return (
    <>
      {(choices.length > 0 || showNote || problem || status) && (
        <div className="dr-strip">
          {choices.length > 0 && (
            <button
              className="dr-open"
              onClick={() => {
                open(true)
                warn('')
                ask('')
              }}
            >
              <FileClock size={15} />
              {copies.length === 1 ? 'Saved draft' : copies.length + ' saved drafts'}
              <ChevronRight size={13} />
            </button>
          )}
          {problem ? (
            <span role="alert">{problem}</span>
          ) : showNote ? (
            <button className="dr-note" onClick={() => report(undefined)}>
              {note === 'restored'
                ? 'Draft restored. Review before sending.'
                : 'Already sent. Check this chat for the original message.'}
            </button>
          ) : status ? (
            <span className="dr-saved" role="status" aria-busy={saving}>
              {showSaving || opening ? (
                <LoaderCircle size={13} className="spin" />
              ) : (
                active && <Check size={14} />
              )}
              {status}
            </span>
          ) : null}
        </div>
      )}
      {show && (
        <Panel
          title="Saved drafts"
          close={() => {
            if (!pending) open(false)
          }}
        >
          <div className="dr-library">
            <p className="rp-detail">
              {occupied
                ? 'Finish your current draft before restoring another.'
                : 'Restore a copy to your composer. Nothing will be sent.'}
            </p>
            {copies.map((slot) => (
              <div key={slot.id} className="dr-line">
                <div>
                  <strong>{new Date(slot.modified).toLocaleString()}</strong>
                  <p className="rp-detail">
                    {slot.parts.length === 0
                      ? 'Text only'
                      : slot.parts.length === 1
                        ? '1 attachment'
                        : slot.parts.length + ' attachments'}
                  </p>
                </div>
                {question === slot.revision ? (
                  <>
                    <button className="pill" disabled={pending} onClick={() => ask('')}>
                      Keep
                    </button>
                    <button
                      className="pill primary"
                      disabled={pending}
                      onClick={() => void choose(slot, true)}
                    >
                      Discard draft
                    </button>
                  </>
                ) : (
                  <>
                    <button className="pill" disabled={occupied || pending} onClick={() => void choose(slot)}>
                      Restore
                    </button>
                    <button
                      className="icon"
                      aria-label="Discard saved copy"
                      disabled={pending}
                      onClick={() => ask(slot.revision)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </>
                )}
              </div>
            ))}
            {copies.length === 0 && <p>No saved drafts left in this chat.</p>}
            {pending && <div role="status">Checking this draft…</div>}
            {issue && <div role="alert">{issue}</div>}
          </div>
        </Panel>
      )}
    </>
  )
}
