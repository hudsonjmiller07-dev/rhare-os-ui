import { useEffect, useState } from 'react'
import { ArrowUpRight, EyeOff, History, Import } from 'lucide-react'
import { failure, request, type Action, type Message, type Thread, type Snapshot } from './client'
import { Panel } from './panels'
import './chat-memory.css'

type Sources = { recent: string[]; earlier: string[]; referenced: string[] }
type Info = { linked: boolean; saved: string[]; sources?: Sources }
type Props = {
  importMemory: () => void
  state: Snapshot
  thread: Thread
  trace?: string
  close: () => void
  action: Action
  open: (id: string) => void
  draft?: (next: string) => void
}
const typeNames = { fact: 'Fact', preference: 'Preference', process: 'Process', correction: 'Correction' }
export default function ChatMemory({
  state,
  thread,
  trace,
  close,
  action,
  open,
  draft,
  importMemory,
}: Props) {
  const [info, update] = useState<Info>()
  const [problem, report] = useState('')
  const [filter, show] = useState(trace ? 'sources' : 'notes')
  const [query, search] = useState('')
  const [visible, limit] = useState(30)
  const [kind, choose] = useState<keyof typeof typeNames>('fact')
  const [body, write] = useState('')
  const [busy, lock] = useState(false)
  const [selected, review] = useState<Message>()
  useEffect(() => {
    const abort = new AbortController()
    request<Info>('/api/chat-memory', { threadId: thread.id, messageId: trace }, state.csrf, abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) update(value)
      })
      .catch((e) => {
        if (!abort.signal.aborted) report(failure(e))
      })
    return () => abort.abort()
  }, [thread.id, state.csrf, trace])
  const runs = new Map(state.runs.map((item) => [item.id, item]))
  const labels = new Map<string, string>()
  if (info?.sources)
    for (const [key, title] of [
      ['recent', 'Recent'],
      ['earlier', 'Earlier match'],
      ['referenced', 'Reference'],
    ] as const) {
      for (const id of info.sources[key]) labels.set(id, title)
    }
  const saved = new Set(info?.saved)
  const rows = state.messages.filter(
    (item) => item.threadId === thread.id && item.status === 'done' && item.text.trim(),
  )
  const shown = new Set<string>()
  const matching = rows
    .filter((item) => {
      const run = runs.get(item.runId)
      if (!run || !item.text.toLowerCase().includes(query.trim().toLowerCase())) return false
      if (filter === 'sources') return labels.has(item.id)
      if (filter === 'excluded') {
        if ((!run.excluded && !run.recallBlocked) || shown.has(item.runId)) return false
        shown.add(item.runId)
        return true
      }
      if (item.botId || run.threadId !== thread.id) return false
      return (
        filter === 'all' ||
        (filter === 'imported' && !!run.importedNote) ||
        (filter === 'saved' && saved.has(item.id)) ||
        (filter === 'notes' && /^\s*(?:\/?remember|correction|actually|update|instead)\b/i.test(item.text))
      )
    })
    .reverse()
  async function toggle(item: Message) {
    const run = runs.get(item.runId)
    if (!run || run.retiredSource) return
    lock(true)
    report('')
    try {
      await action({ type: 'setRecall', runId: item.runId, excluded: !run.excluded })
      review(undefined)
    } catch (e) {
      report(failure(e))
    } finally {
      lock(false)
    }
  }
  const next =
    kind === 'correction'
      ? 'Correction: ' + body.trim()
      : 'Remember: ' + typeNames[kind] + ' — ' + body.trim()
  return (
    <Panel title="Chat memory" description={thread.title} close={close} locked={busy}>
      <div className="cm-inspector">
        {info && (
          <p className="rp-note">
            {info.linked
              ? 'Connected memory is configured. Save receipts reflect past writes, not current service availability.'
              : 'Chat history only. No private memory engine is linked to this conversation.'}
          </p>
        )}
        {!trace && !thread.group && filter !== 'new' && (
          <button className="pill" onClick={importMemory}>
            <Import size={15} /> Import memory
          </button>
        )}
        <label>
          Show
          <select
            aria-label="Show"
            value={filter}
            onChange={(e) => {
              show(e.currentTarget.value)
              search('')
              limit(30)
              review(undefined)
            }}
          >
            {trace && <option value="sources">Sources for this answer</option>}
            <option value="notes">Remember requests and corrections</option>
            {!thread.group && <option value="imported">Imported notes</option>}
            <option value="all">Your messages</option>
            <option value="excluded">Excluded exchanges</option>
            {info?.linked && <option value="saved">Connected saves · latest 200</option>}
            {!thread.group && <option value="new">Write a note or correction</option>}
          </select>
        </label>
        {filter === 'new' ? (
          <>
            <label>
              Type
              <select
                aria-label="Type"
                value={kind}
                onChange={(e) => choose(e.currentTarget.value as keyof typeof typeNames)}
              >
                {Object.entries(typeNames).map(([value, title]) => (
                  <option key={value} value={value}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Note
              <textarea
                aria-label="Note"
                rows={4}
                maxLength={1600}
                value={body}
                onChange={(e) => write(e.currentTarget.value)}
                placeholder={
                  kind === 'correction'
                    ? 'Include the project and what changed.'
                    : 'Add a detail for future work.'
                }
              />
            </label>
            <small>
              {kind === 'correction'
                ? 'A correction adds a new message. Exclude outdated exchanges separately.'
                : info?.linked
                  ? 'Sending a Remember request also asks the linked engine to save it.'
                  : 'A Remember request stays in this chat and can appear in relevant future context.'}{' '}
              Review the draft before sending.
            </small>
            {draft ? (
              <button className="pill primary" disabled={!body.trim() || !info} onClick={() => draft(next)}>
                Add to draft
              </button>
            ) : (
              <p>Start with an empty, ordinary chat draft to add this note.</p>
            )}
          </>
        ) : (
          <>
            {filter === 'sources' && info && (
              <small>
                {info.sources
                  ? 'Chat sources included in the latest successful step for this answer. A match or quote may have been excerpted. Files, instructions and assigned tasks are separate.'
                  : 'No source record exists for this answer. Older answers weren’t tracked.'}
              </small>
            )}
            <input
              type="search"
              value={query}
              aria-label="Search chat memory"
              placeholder="Search these messages"
              onChange={(e) => {
                search(e.currentTarget.value)
                limit(30)
              }}
            />
            {matching.slice(0, visible).map((item) => {
              const run = runs.get(item.runId)!
              const blocked = run.excluded || run.recallBlocked
              const label = item.botId ? state.bots.find((b) => b.id === item.botId)?.name : 'You'
              return (
                <article key={item.id}>
                  <small>
                    {label} · {new Date(item.createdAt).toLocaleDateString()}{' '}
                    {filter === 'sources' && ' · ' + labels.get(item.id)}{' '}
                    {run.importedNote && ' · Imported'}
                    {saved.has(item.id) && ' · Save confirmed'} {blocked && ' · Excluded'}
                  </small>
                  <button className="cm-source" onClick={() => open(item.id)}>
                    <bdi>{item.text}</bdi>
                    <ArrowUpRight size={15} />
                  </button>
                  {run.retiredSource ? (
                    <small>Earlier shared content stays out of recall</small>
                  ) : selected?.id === item.id ? (
                    <div className="cm-confirm">
                      <p>
                        {run.excluded
                          ? 'Allow this exchange in future recall where permissions permit?'
                          : 'Exclude the whole exchange and linked replies from future recall?'}{' '}
                        The transcript, backups and any connected copies stay intact.
                      </p>
                      <button disabled={busy} className="pill primary" onClick={() => void toggle(item)}>
                        {run.excluded ? 'Confirm restore' : 'Confirm exclusion'}
                      </button>
                      <button disabled={busy} className="pill" onClick={() => review(undefined)}>
                        Cancel
                      </button>
                    </div>
                  ) : run.recallBlocked && !run.excluded ? (
                    <small>Linked to an excluded exchange</small>
                  ) : (
                    run.status === 'done' && (
                      <button className="cm-toggle" disabled={busy} onClick={() => review(item)}>
                        {run.excluded ? <History size={14} /> : <EyeOff size={14} />}
                        {run.excluded ? 'Restore recall' : 'Exclude exchange'}
                      </button>
                    )
                  )}
                </article>
              )
            })}
            {!matching.length && info && <p className="rp-note">No matching messages.</p>}
            {matching.length > visible && (
              <button className="pill" onClick={() => limit(visible + 30)}>
                Show more
              </button>
            )}
            <small>
              History is filtered by relevance, model permissions and exclusions. A listed message may never
              reach a model.
            </small>
          </>
        )}
        {problem && <p role="alert">{problem}</p>}
      </div>
    </Panel>
  )
}
