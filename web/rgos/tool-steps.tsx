import { Check, ChevronRight, CircleAlert, ExternalLink, ListChecks } from 'lucide-react'
import './tool-steps.css'

export type ToolStep = {
  tool: string
  outcome: string
  url?: string
  sources?: readonly { url: string }[]
}

// Only use our own labels. Tool input, progress strings, snippets, link
// titles, commands and error messages can all contain private text.
const actions = new Map<string, [string, string]>([
  ['read_page', ['Reading a page', 'Read a page']],
  ['read_private_page', ['Checking private pages', 'Checked private pages']],
  ['save_page', ['Saving a private page', 'Saved a private page']],
  ['list_batches', ['Checking saved lists', 'Checked saved lists']],
  ['run_batch', ['Working through a list', 'Worked on a list']],
  ['web_search', ['Searching the web', 'Searched the web']],
  ['research', ['Checking sources', 'Checked sources']],
  ['find_app_action', ['Checking connected apps', 'Checked connected apps']],
  ['read_app', ['Reading from an app', 'Read from an app']],
  ['use_app', ['Using an app', 'Used an app']],
  ['watch_page', ['Setting up a watch', 'Set up a watch']],
  ['watch_app', ['Setting up a watch', 'Set up a watch']],
  ['list_watches', ['Checking the watches', 'Checked the watches']],
  ['manage_watch', ['Changing a watch', 'Changed a watch']],
  ['find_connection_tools', ['Looking at a service', 'Looked at a service']],
  ['use_connection', ['Using a service', 'Used a service']],
  ['run_code', ['Running a calculation', 'Ran a calculation']],
  ['read_file', ['Reading a file', 'Read a file']],
  ['make_file', ['Making a file', 'Made a file']],
  ['edit_file', ['Editing a copy', 'Edited a copy']],
  ['search_chats', ['Searching chats', 'Searched chats']],
  ['read_chat', ['Reading a chat', 'Read a chat']],
  ['list_memories', ['Checking notes', 'Checked notes']],
  ['find_skills', ['Finding skills', 'Looked for skills']],
  ['read_skill', ['Reading a skill', 'Read a skill']],
  ['save_skill', ['Saving a skill', 'Saved a skill']],
  ['remember', ['Saving a note', 'Saved a note']],
  ['remember_from_source', ['Saving a note', 'Saved a note']],
  ['forget', ['Removing a note', 'Removed a note']],
  ['undo_memory', ['Restoring a note', 'Restored a note']],
  ['youtube_search', ['Searching YouTube', 'Searched YouTube']],
  ['youtube_watch', ['Checking a video', 'Checked a video']],
  ['youtube_channel', ['Checking a channel', 'Checked a channel']],
  ['youtube_comments', ['Reading comments', 'Read comments']],
  ['x_post', ['Reading a post', 'Read a post']],
  ['tiktok_post', ['Reading a post', 'Read a post']],
  ['make_image', ['Making a picture', 'Made a picture']],
  ['look_at_image', ['Looking at a picture', 'Looked at a picture']],
  ['watch_video', ['Watching a video', 'Watched a video']],
  ['browser_open', ['Opening a web page', 'Opened a web page']],
  ['browser_look', ['Looking at a web page', 'Looked at a web page']],
  ['browser_click', ['Using a web page', 'Used a web page']],
  ['browser_type', ['Filling in a form', 'Filled in a form']],
  ['browser_move', ['Looking further on a web page', 'Looked further on a web page']],
  ['browser_picture', ['Taking a picture of a page', 'Took a picture of a page']],
  ['browser_submit', ['Sending a form', 'Sent a form']],
  ['browser_sign_in', ['Signing in to a website', 'Signed in to a website']],
  ['plan_research', ['Planning the research', 'Planned the research']],
  ['open_sources', ['Reading sources', 'Read sources']],
  ['save_fact', ['Noting a fact', 'Noted a fact']],
  ['research_notes', ['Checking the research notes', 'Checked the research notes']],
  ['write_report', ['Writing the report', 'Wrote the report']],
  ['add_reminder', ['Setting a reminder', 'Set a reminder']],
  ['add_routine', ['Setting up a routine', 'Set up a routine']],
  ['list_routines', ['Checking schedules', 'Checked schedules']],
  ['change_routine', ['Changing a schedule', 'Changed a schedule']],
  ['remove_routine', ['Removing a schedule', 'Removed a schedule']],
])

function publicLink(value: string) {
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return
    if (!/\.[a-z]{2,}$/i.test(url.hostname) || /\.(?:localhost|local|internal|lan|home)$/i.test(url.hostname)) return
    // Never put private query parameters, access tokens or fragments in the DOM.
    if (url.search && !(/^(www\.)?youtube\.com$/.test(url.hostname) && /^\?v=[\w-]{11}$/.test(url.search))) return
    if (/[^a-z\d._~/-]|(?:token|secret|password|api[_-]?key)|(?:sk|ghp|xoxb|github_pat)[_-]|[a-z\d_-]{40}/i.test(url.hostname + url.pathname)) return
    url.hash = ''
    return url
  } catch {
    return
  }
}

function links(step: ToolStep) {
  const list = new Map<string, URL>()
  for (const source of [step, ...(step.sources ?? [])]) {
    const url = source.url && publicLink(source.url)
    if (url) list.set(url.href, url)
  }
  return [...list.values()]
}

function Step({ step }: { step: ToolStep }) {
  const [working, done] = actions.get(step.tool) ?? ['Working', 'Finished a step']
  const ok = step.outcome === 'ok'
  const Icon = ok ? Check : CircleAlert
  const result = step.outcome === 'unclear' ? 'result unknown' :
    step.outcome === 'cancelled' ? 'stopped' : step.outcome === 'timeout' ? 'timed out' : 'did not finish'
  const sources = links(step)
  return (
    <li>
      <Icon size={15} aria-hidden="true" />
      <div>
        {ok ? done : working + ' · ' + result}
        {sources.map((url, i) => (
          <a key={url.href} href={url.href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
            {url.hostname}{sources.length > 1 && ' · ' + (i + 1)}
            <ExternalLink aria-hidden="true" size={13} />
          </a>
        ))}
      </div>
    </li>
  )
}

export function ToolSteps({ steps }: { steps: readonly ToolStep[] }) {
  if (!steps.length) return null
  const active = steps.findLast(step => step.outcome === 'running')
  if (active) {
    const host = active.tool === 'read_page' && links(active)[0]?.hostname
    const label = host ? 'Reading ' + host : actions.get(active.tool)?.[0] ?? 'Working'
    return (
      <div className="tool-steps tool-steps-live" role="status">
        <ListChecks size={16} aria-hidden="true" /><span>{label}</span>
      </div>
    )
  }
  return (
    <details className="tool-steps">
      <summary>
        <ListChecks size={16} aria-hidden="true" />
        {steps.length === 1 ? '1 step' : steps.length + ' steps'}
        <ChevronRight size={15} aria-hidden="true" />
      </summary>
      <ol>{steps.map((step, index) => <Step key={index} step={step} />)}</ol>
    </details>
  )
}

export default ToolSteps
