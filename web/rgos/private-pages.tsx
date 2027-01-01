import { useEffect, useState } from 'react'
import { request } from './client'
import { Panel } from './panels'
import './private-pages.css'

type Entry = { id: string; title: string; revision: number; updatedAt: number }
type View = { pages: Entry[]; id?: string; html?: string }
type Props = { threadId: string; close: () => void }

// The app owns the controls and refreshes. The document gets neither a
// session nor permission to call back into the parent.
export function PageView({ view, select }: { view: View; select: (id: string) => void }) {
  const selected = view.pages.find(p => p.id === view.id)
  if (!view.pages.length) return <p className="rp-note">Ask a bot in this chat to make a private page.</p>
  return (
    <div className="rp-section private-pages">
      {/* The native picker stays accessible. Its visible label can wrap. */}
      <div className="rp-card private-picker">
        <bdi aria-hidden="true">{selected?.title ?? 'Choose a page'}</bdi>
        <select
          aria-label="Choose a private page"
          value={selected?.id ?? ''}
          onChange={event => select(event.target.value)}
        >
          {!selected && <option value="" disabled>Choose a page</option>}
          {view.pages.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
        </select>
      </div>
      {selected && view.html ? (
        <>
          <p className="rp-tip" role="status">
            Updated {new Date(selected.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
            {' · Version '}{selected.revision}
          </p>
          <iframe
            title={selected.title}
            sandbox=""
            referrerPolicy="no-referrer"
            srcDoc={view.html}
          />
        </>
      ) : <p className="rp-tip" role="status">That page is no longer available.</p>}
    </div>
  )
}

export function watchPages(
  threadId: string,
  id: string,
  show: (view: View | undefined) => void,
  error: (failed: boolean) => void,
) {
  const control = new AbortController()
  let timeout: ReturnType<typeof setTimeout>
  let current: View | undefined
  show(undefined)
  error(false)
  async function refresh() {
    const active = current?.pages.find(p => p.id === current?.id)
    const suffix = active ? '/' + active.id + '/' + active.revision : id ? '/' + id : ''
    try {
      const next = await request<View>('/api/private-pages/' + threadId + suffix, undefined, undefined, control.signal)
      if (control.signal.aborted) return
      // Keep the existing document and scroll position on an unchanged read.
      if (active && next.id === active.id && next.pages.some(p => p.id === active.id && p.revision === active.revision))
        next.html ??= current?.html
      current = next
      show(next)
      timeout = setTimeout(refresh, 15_000)
    } catch {
      if (!control.signal.aborted) {
        show(undefined)
        error(true)
      }
    }
  }
  void refresh()
  return () => {
    control.abort()
    clearTimeout(timeout)
  }
}

function Viewer({ threadId }: Pick<Props, 'threadId'>) {
  const [id, select] = useState('')
  const [view, show] = useState<View>()
  const [failed, error] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => watchPages(threadId, id, show, error), [threadId, id, attempt])
  if (failed) return (
    <div role="alert">
      Couldn’t open private pages. <button className="pill" onClick={() => retry(n => n + 1)}>Try again</button>
    </div>
  )
  return view ? <PageView view={view} select={select} /> : <p role="status">Opening pages…</p>
}

export default function PrivatePages({ threadId, close }: Props) {
  return (
    <Panel title="Private pages" description="Only in this chat. Checks for updates every 15 seconds." close={close}>
      <Viewer key={threadId} threadId={threadId} />
    </Panel>
  )
}
