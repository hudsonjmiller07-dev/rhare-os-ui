import { useLayoutEffect, useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Files,
  LockKeyhole,
  Pencil,
  Plus,
  Search,
} from 'lucide-react'
import { failure, type Action, type Skill } from './client'
import { Panel } from './panels'
import './skills.css'

type Props = {
  skills: Skill[]
  action: Action
  close: () => void
  apply: (skill: Skill) => void
  initial?: string
  source?: string
  teaching?: boolean
  available: number
}
type Fields = Pick<Skill, 'name' | 'description' | 'body'>
type Draft = { original: Fields; values: Fields; editing?: Skill }
const builtIn = (item: Skill) => item.id.startsWith('builtin-')
const normalize = (text: string) =>
  text
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .trim()
    .replace(/\s+/gu, ' ')
    .toLowerCase()
const blank = (body = '') => ({ name: '', description: '', body })
const draft = (values: Fields, editing?: Skill): Draft => ({ original: values, values, editing })
const size = ({ name, description, body }: Fields) =>
  new TextEncoder().encode(name + description + body).length
const budget = 256 * 1024
const maxSkills = 100

function Library({
  skills,
  create,
  show,
  query,
  search,
  expanded,
  toggle,
}: {
  skills: Skill[]
  create: () => void
  show: (item: Skill) => void
  query: string
  search: (value: string) => void
  expanded: boolean
  toggle: () => void
}) {
  const needle = normalize(query)
  const matches = skills.filter(
    (item) =>
      !needle || [item.name, item.description, item.body].some((text) => normalize(text).includes(needle)),
  )
  const privateSkills = matches.filter((item) => !builtIn(item) && !item.archived)
  const core = matches.filter(builtIn)
  const archived = matches.filter((item) => item.archived)
  const full = skills.filter((item) => !builtIn(item)).length >= maxSkills
  function rows(items: Skill[]) {
    return (
      <div className="sk-rows">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-label={item.name}
            aria-description={item.description || undefined}
            onClick={() => show(item)}
          >
            <span className="sk-symbol">
              {item.archived ? (
                <Archive size={16} />
              ) : builtIn(item) ? (
                <BookOpen size={16} />
              ) : (
                <LockKeyhole size={15} />
              )}
            </span>
            <span>
              <strong dir="auto">{item.name}</strong>
              {item.description && <small dir="auto">{item.description}</small>}
            </span>
            <ChevronRight size={16} />
          </button>
        ))}
      </div>
    )
  }
  return (
    <>
      <div className="sk-tools">
        <label>
          <Search size={16} />
          <input
            type="search"
            className="rp-input"
            aria-label="Search skills"
            placeholder="Search skills"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <button className="pill primary" disabled={full} onClick={create}>
          <Plus size={16} /> Create skill
        </button>
      </div>
      {full && <p className="rp-note">All 100 private skill slots are in use, including archived skills.</p>}
      {!matches.length && (
        <p role="status" className="sk-empty">
          No matching skills.
        </p>
      )}
      {(privateSkills.length > 0 || !needle) && (
        <section aria-label="Private skills">
          <h3>Private skills</h3>
          {privateSkills.length ? (
            rows(privateSkills)
          ) : (
            <p className="sk-empty">Save a set of instructions here to reuse it in any chat.</p>
          )}
        </section>
      )}
      {!!core.length && (
        <section aria-label="Built-in skills">
          <h3>Built-in skills</h3>
          {rows(core)}
        </section>
      )}
      {!!archived.length && (
        <section aria-label="Archived skills">
          <button
            type="button"
            className="sk-archive"
            aria-label="Archived"
            aria-expanded={expanded}
            onClick={toggle}
          >
            {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />} Archived{' '}
            <span>{archived.length}</span>
          </button>
          {expanded && rows(archived)}
        </section>
      )}
    </>
  )
}

export default function Skills({
  skills,
  action,
  close,
  apply,
  initial,
  source,
  teaching,
  available,
}: Props) {
  const [search, query] = useState('')
  const [expanded, expand] = useState(false)
  const [selected, select] = useState(initial)
  const [revision, remember] = useState(() => skills.find((item) => item.id === initial)?.revision)
  const [form, edit] = useState<Draft | null>(() => (source === undefined ? null : draft(blank(source))))
  const [cancel, confirm] = useState<'close' | 'back'>()
  const [error, report] = useState('')
  const [notice, announce] = useState('')
  const [busy, wait] = useState(false)
  const locked = useRef(false)
  const page = useRef<HTMLDivElement>(null)
  const instructions = useRef<HTMLPreElement>(null)
  const status = useRef<HTMLDivElement>(null)
  const skill = skills.find((item) => item.id === selected)
  const stale = skill && revision !== undefined && skill.revision !== revision
  const archived = !!skill?.archived
  const custom = skills.filter((item) => !builtIn(item))
  const title = cancel
    ? 'Discard changes?'
    : form
      ? form.editing
        ? 'Edit skill'
        : teaching
          ? 'Teach a task'
          : 'Create skill'
      : selected
        ? (skill?.name ?? 'Skill unavailable')
        : 'Skills'
  const screen = cancel ? 'discard' : form ? 'edit' : selected ? 'preview' : 'list'
  useLayoutEffect(() => {
    const element = page.current
    if (!element) return
    element.parentElement?.scrollTo(0, 0)
    if (screen === 'list' && window.matchMedia('(pointer:fine)').matches)
      element.querySelector('input')?.focus()
    else element.focus({ preventScroll: true })
  }, [screen, selected, revision])
  useLayoutEffect(() => {
    if (error) status.current?.scrollIntoView({ block: 'nearest' })
  }, [error])
  function reset() {
    report('')
    announce('')
    confirm(undefined)
  }
  function show(id?: string, version?: number) {
    reset()
    edit(null)
    select(id)
    remember(version)
  }
  function leave(where: 'back' | 'close', discard = false) {
    if (locked.current) return
    if (cancel && !discard) {
      confirm(undefined)
      return
    }
    if (
      !discard &&
      form &&
      (Object.keys(form.original) as (keyof Fields)[]).some((key) => form.original[key] !== form.values[key])
    ) {
      confirm(where)
      return
    }
    if (where === 'close') close()
    else if (form) {
      reset()
      edit(null)
    } else show()
  }
  function start(values: Fields, editing?: Skill) {
    reset()
    edit(draft(values, editing))
  }
  function copySkill(item: Skill) {
    let n = 1,
      name = ''
    do {
      const suffix = n === 1 ? ' (copy)' : ' (copy ' + n + ')'
      name =
        item.name
          .slice(0, 80 - suffix.length)
          .replace(/[\uD800-\uDBFF]$/, '')
          .trimEnd() + suffix
      n++
    } while (skills.some((other) => normalize(other.name) === normalize(name)))
    start({ name, description: item.description, body: item.body })
  }
  async function copyMarkdown(item: Skill) {
    const text = instructions.current
    try {
      await navigator.clipboard.writeText(item.body)
      if (text === instructions.current) announce('Markdown copied')
    } catch {
      if (text && text === instructions.current) {
        window.getSelection()?.selectAllChildren(text)
        announce('Copy the selected instructions manually.')
      }
    }
  }
  async function save(payload: Record<string, unknown>, archived?: boolean) {
    if (locked.current) return
    locked.current = true
    wait(true)
    reset()
    try {
      const result = await action(payload)
      const id = result.id || selected
      show(id, 'revision' in result && typeof result.revision === 'number' ? result.revision : undefined)
      if (archived) expand(true)
      announce(archived === undefined ? 'Skill saved' : archived ? 'Skill archived' : 'Skill restored')
    } catch (cause) {
      report(failure(cause))
    } finally {
      locked.current = false
      wait(false)
    }
  }
  let editor
  if (form) {
    const { values, editing } = form
    const fields = {
      name: values.name.trim(),
      description: values.description.trim(),
      body: values.body,
    }
    const other = custom.filter((s) => s.id !== editing?.id)
    const total = other.reduce((sum, item) => sum + size(item), 0) + size(fields)
    const invalid =
      editing && (!skill || stale)
        ? 'This skill changed on another device. Copy your edits before reopening it.'
        : !editing && custom.length >= maxSkills
          ? 'The library holds 100 private skills including archived ones.'
          : values.name.length > 80
            ? 'Shorten the name to 80 characters.'
            : fields.name && other.some((s) => normalize(s.name) === normalize(fields.name))
              ? 'That name is already in use. Check archived skills too.'
              : values.description.length > 280
                ? 'Shorten the description to 280 characters.'
                : values.body.length > 12000
                  ? 'Shorten the instructions to 12,000 characters.'
                  : total > budget
                    ? 'Private skills exceed 256 KiB. Shorten these instructions before saving.'
                    : ''
    function change(field: keyof Fields, text: string) {
      if (!form) return
      report('')
      edit({ ...form, values: { ...values, [field]: text } })
    }
    const complete = !!normalize(fields.name) && /[^\s\p{Cf}]/u.test(fields.body)
    editor = (
      <form
        className="rp-form sk-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!invalid && complete)
            void save({
              type: 'saveSkill',
              ...fields,
              ...(editing ? { id: editing.id, revision: editing.revision } : {}),
            })
        }}
      >
        <label>
          <span className="rp-label">Skill name</span>
          <input
            className="rp-input"
            placeholder="Weekly briefing"
            autoComplete="off"
            value={values.name}
            disabled={busy}
            required
            onChange={(e) => change('name', e.target.value)}
          />
        </label>
        <label>
          <span className="rp-label">When to use</span>
          <textarea
            className="rp-input"
            rows={2}
            placeholder="Optional. Describe the requests that fit this skill."
            value={values.description}
            disabled={busy}
            onChange={(e) => change('description', e.target.value)}
          />
        </label>
        <label>
          <span className="rp-label">Instructions</span>
          <textarea
            className="rp-input sk-body"
            rows={8}
            placeholder="Write the steps in plain text or Markdown."
            value={values.body}
            disabled={busy}
            required
            onChange={(e) => change('body', e.target.value)}
          />
        </label>
        <div className="sk-count">
          Markdown <span>{values.body.length.toLocaleString()} / 12,000</span>
        </div>
        <p className="rp-note">
          Every bot can use this skill automatically when a message matches its name or description. Remove
          secrets before saving.
        </p>
        {invalid && <div role="alert">{invalid}</div>}
        <div className="sk-actions">
          <button type="button" className="pill" disabled={busy} onClick={() => leave('back')}>
            Cancel
          </button>
          <button type="submit" className="pill primary" disabled={busy || !!invalid || !complete}>
            <Check size={15} /> Save skill
          </button>
        </div>
      </form>
    )
  }
  let preview
  if (skill && !form) {
    const item = skill
    const core = builtIn(item),
      over = item.body.length > available
    preview = (
      <>
        <div className="sk-origin">
          {core ? <BookOpen size={14} /> : archived ? <Archive size={14} /> : <LockKeyhole size={14} />}
          {core ? 'Built-in' : archived ? 'Archived' : 'Private'} · {item.body.length.toLocaleString()}{' '}
          characters
        </div>
        {item.name.length > 32 && (
          <strong className="sk-name" dir="auto">
            {item.name}
          </strong>
        )}
        {item.description && (
          <p className="sk-description" dir="auto">
            {item.description}
          </p>
        )}
        <div className="sk-reading">
          <div>
            <span>Instructions</span>
            <button onClick={() => copyMarkdown(item)}>
              <Copy size={14} /> Copy Markdown
            </button>
          </div>
          <pre dir="auto" ref={instructions}>
            {item.body}
          </pre>
        </div>
        {stale ? (
          <p role="status" className="rp-note">
            Updated elsewhere. Review this version before using it.
          </p>
        ) : archived ? (
          <p className="rp-note">Restore this skill to use it again.</p>
        ) : over ? (
          <p className="rp-note">
            This skill won’t fit. Your draft has room for {Math.max(0, available).toLocaleString()} more
            characters.
          </p>
        ) : (
          <p className="rp-note">
            Adds these instructions to your draft for review. You decide when to send.
          </p>
        )}
        <div className="sk-actions">
          {stale ? (
            <button className="pill primary" onClick={() => show(item.id, item.revision)}>
              Review latest version
            </button>
          ) : (
            <>
              {core ? (
                <button className="pill" onClick={() => copySkill(item)}>
                  <Files size={15} /> Make private copy
                </button>
              ) : (
                <>
                  {!archived && (
                    <button
                      className="pill"
                      disabled={busy}
                      onClick={() =>
                        start({ name: item.name, description: item.description, body: item.body }, item)
                      }
                    >
                      <Pencil size={15} /> Edit skill
                    </button>
                  )}
                  <button
                    className={archived ? 'pill primary' : 'pill'}
                    disabled={busy}
                    onClick={() =>
                      save(
                        { type: 'archiveSkill', id: item.id, revision: item.revision, archived: !archived },
                        !archived,
                      )
                    }
                  >
                    {archived ? (
                      <>
                        <ArchiveRestore size={15} /> Restore skill
                      </>
                    ) : (
                      <>
                        <Archive size={15} /> Archive skill
                      </>
                    )}
                  </button>
                </>
              )}
              {!archived && (
                <button className="pill primary" disabled={busy || over} onClick={() => apply(item)}>
                  Use skill <ArrowUpRight size={16} />
                </button>
              )}
            </>
          )}
        </div>
      </>
    )
  }
  return (
    <Panel title={title} close={() => leave('close')} locked={busy}>
      <div className="sk-page" tabIndex={-1} ref={page}>
        {cancel ? (
          <>
            <p>Your unsaved edits will be lost.</p>
            <div className="sk-actions">
              <button className="pill" onClick={() => leave(cancel, true)}>
                Discard changes
              </button>
              <button className="pill primary" onClick={() => confirm(undefined)}>
                Keep editing
              </button>
            </div>
          </>
        ) : form ? (
          editor
        ) : selected ? (
          <>
            <button className="sk-back" disabled={busy} onClick={() => show()}>
              <ArrowLeft size={15} /> Back to skills
            </button>
            {skill ? (
              preview
            ) : (
              <p className="rp-note">This skill is no longer available. Choose another from your library.</p>
            )}
          </>
        ) : (
          <Library
            skills={skills}
            query={search}
            search={(text) => {
              query(text)
              expand(!!text.trim())
            }}
            expanded={expanded}
            toggle={() => expand(!expanded)}
            create={() => start(blank())}
            show={(item) => show(item.id, item.revision)}
          />
        )}
        {error && (
          <div ref={status} role="alert">
            {error}
          </div>
        )}
        {notice && (
          <p className="rp-note" role="status">
            {notice}
          </p>
        )}
      </div>
    </Panel>
  )
}
