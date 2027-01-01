import { useEffect, useState } from 'react'
import { ArrowLeft, ChevronRight, FileText, History, Plus, RefreshCw, Search } from 'lucide-react'
import { failure } from './client'
import { Panel } from './panels'
import { type DocumentMeta, type DocumentRecord, documentsAPI, documentKey } from './documents-client'
import WritingCanvas, { type CanvasProps } from './writing-canvas'
import './documents.css'

type Props = Omit<CanvasProps, 'message' | 'source'> & { threadId: string }
const date = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

export default function Documents({ threadId, ...props }: Props) {
  return <Library {...props} key={threadId} threadId={threadId} />
}
function Library({ threadId, ...props }: Props) {
  const { csrf, close, recovery } = props
  const [history, versions] = useState<DocumentMeta>()
  const [rows, show] = useState<DocumentMeta[]>()
  const [search, query] = useState('')
  const [attempt, reload] = useState(0)
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const [selected, edit] = useState<DocumentRecord | 'new'>()
  const [choice, choose] = useState<DocumentRecord>()
  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)])
    async function list() {
      try {
        const result = history
          ? (
              await documentsAPI<{ history: DocumentMeta[] }>(
                csrf,
                threadId,
                { action: 'history', id: history.id },
                signal,
              )
            ).history
          : (await documentsAPI<{ documents: DocumentMeta[] }>(csrf, threadId, { action: 'list' }, signal))
              .documents
        if (!controller.signal.aborted) show(result)
      } catch (e) {
        if (!controller.signal.aborted) report(failure(e))
      }
    }
    void list()
    return () => controller.abort()
  }, [csrf, threadId, history, attempt])
  function navigate(next?: DocumentMeta) {
    report('')
    show(undefined)
    versions(next)
    reload(attempt + 1)
  }
  async function read(row: DocumentMeta) {
    wait(true)
    report('')
    try {
      const record = await documentsAPI<DocumentRecord>(csrf, threadId, {
        action: 'read',
        id: row.id,
        revision: history ? row.revision : undefined,
      })
      if (recovery.has(documentKey(threadId, record.document.id, record.document.revision))) {
        wait(false)
        choose(record)
      } else edit(record)
    } catch (e) {
      report(failure(e))
      wait(false)
    }
  }
  if (choice) {
    const { id, revision, name } = choice.document
    return (
      <Panel title="Draft in this tab" description={name} close={() => choose(undefined)}>
        <p>
          You kept edits to version {revision} in this tab. Continue editing or discard those edits to open
          the saved version. The saved history stays intact.
        </p>
        <div className="wc-choices">
          <button
            type="button"
            className="pill primary"
            onClick={() => {
              choose(undefined)
              edit(choice)
            }}
          >
            Continue draft
          </button>
          <button
            type="button"
            className="pill danger"
            onClick={() => {
              recovery.delete(documentKey(threadId, id, revision))
              choose(undefined)
              edit(choice)
            }}
          >
            Discard tab edits
          </button>
        </div>
      </Panel>
    )
  }
  if (selected) {
    const source = selected === 'new' ? undefined : selected
    return (
      <WritingCanvas
        {...props}
        source={source}
        message={{
          threadId,
          id: documentKey(threadId, source?.document.id, source?.document.revision),
          text: source?.document.text ?? '',
        }}
      />
    )
  }
  const shown = rows?.filter((row) => history || row.name.toLowerCase().includes(search.trim().toLowerCase()))
  const kept = recovery.has(documentKey(threadId))
  return (
    <Panel
      title={history ? 'Version history' : 'Documents'}
      description={
        history ? history.name : 'Private to this chat. Choose Save in the canvas to keep a version.'
      }
      close={close}
    >
      <div className="doc-shelf">
        <div className="doc-tools">
          {history ? (
            <button type="button" className="pill" disabled={busy} onClick={() => navigate()}>
              <ArrowLeft size={15} /> Documents
            </button>
          ) : (
            <button type="button" className="pill primary" disabled={busy} onClick={() => edit('new')}>
              <Plus size={15} />
              {kept ? 'Continue draft' : 'New document'}
            </button>
          )}
          <button
            className="icon"
            type="button"
            aria-label="Refresh documents"
            disabled={busy || (!rows && !error)}
            onClick={() => navigate(history)}
          >
            <RefreshCw size={16} />
          </button>
        </div>
        {history ? (
          <p className="rp-detail">Open a version to review it. Save it as a new version to restore it.</p>
        ) : rows?.length || search ? (
          <label className="doc-search">
            <Search size={16} />
            <input
              className="rp-input"
              type="search"
              placeholder="Find a document"
              aria-label="Find a document"
              value={search}
              onChange={(e) => query(e.target.value)}
            />
          </label>
        ) : null}
        {!!error && <p role="alert">{error}</p>}
        {!rows && !error && (
          <p role="status" className="rp-detail">
            Loading…
          </p>
        )}
        {busy && (
          <p role="status" className="rp-detail">
            Opening…
          </p>
        )}
        {shown?.length === 0 && (
          <div className="doc-empty">
            <FileText size={26} />
            <b>{rows?.length ? 'No matching documents' : 'No saved documents'}</b>
            <p className="rp-detail">
              {rows?.length
                ? 'Try another name.'
                : 'Start here or open a message in the writing canvas and choose Save.'}
            </p>
          </div>
        )}
        {!!shown?.length && (
          <div className="rp-card">
            {shown.map((row) => {
              const resumed = recovery.has(documentKey(threadId, row.id, row.revision))
              const latest = history && row.revision === rows?.[0]?.revision
              return (
                <div className="doc-row" key={row.id + '.' + row.revision}>
                  <button
                    type="button"
                    className="doc-open"
                    disabled={busy}
                    aria-label={history ? 'Open version ' + row.revision : 'Open ' + row.name}
                    onClick={() => read(row)}
                  >
                    <span className="doc-paper">{history ? 'v' + row.revision : <FileText size={19} />}</span>
                    <span className="rp-grow">
                      <b>{row.name}</b>
                      <span className="rp-detail">
                        {latest ? 'Current · ' : history ? '' : 'v' + row.revision + ' · '}
                        <time dateTime={new Date(row.updatedAt).toISOString()}>
                          {date.format(row.updatedAt)}
                        </time>
                      </span>
                      {resumed && <span className="rp-detail">Draft in this tab</span>}
                    </span>
                    {history && <ChevronRight size={15} />}
                  </button>
                  {!history && (
                    <button
                      type="button"
                      className="icon"
                      title="Version history"
                      aria-label={'History for ' + row.name}
                      disabled={busy}
                      onClick={() => navigate(row)}
                    >
                      <History size={18} />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Panel>
  )
}
