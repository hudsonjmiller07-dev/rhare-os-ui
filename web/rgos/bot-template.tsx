import { useRef, useState } from 'react'
import { ArrowDownToLine, FileJson, LockKeyhole, Upload } from 'lucide-react'
import { names } from './client'
import { Avatar, ProviderLogo } from './marks'
import {
  checkedTemplate,
  downloadTemplate,
  readTemplate,
  type BotSetup,
  type Template,
} from './bot-template-file'
import './bot-template.css'

type Props = {
  source?: BotSetup
  dirty: boolean
  load: (value: BotSetup) => void
  close: () => void
}

function review(source: BotSetup) {
  const { name, roleTitle, order, avatar, instructions } = source
  try {
    const setup = checkedTemplate({ format: 'rgos-bot', version: 1, name, roleTitle, order, avatar })
    try {
      return { setup: checkedTemplate({ ...setup, instructions }) }
    } catch {
      return { setup, omitted: true }
    }
  } catch (error) {
    return { problem: error instanceof Error ? error.message : 'Check the name and title first.' }
  }
}

// Keep enough room for the suffix without cutting a Unicode character in half.
function copyName(value: string) {
  let name = ''
  for (const letter of value) {
    if (name.length + letter.length > 59) break
    name += letter
  }
  return name.trimEnd() + ' copy'
}

export default function BotTemplate({ source, dirty, load, close }: Props) {
  const [outgoing] = useState(() => source && review(source))
  const [incoming, setIncoming] = useState<Template>()
  const [problem, setProblem] = useState('')
  const [reading, setReading] = useState(false)
  const [include, setInclude] = useState(false)
  const [replace, setReplace] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const selection = useRef(0)
  const setup = outgoing?.setup ?? incoming
  const needsConsent = !source && dirty
  async function read(selected: File) {
    const current = ++selection.current
    setIncoming(undefined)
    setProblem('')
    setReading(true)
    setInclude(false)
    setReplace(false)
    try {
      const next = await readTemplate(selected)
      if (current === selection.current) setIncoming(next)
    } catch (error) {
      if (current === selection.current)
        setProblem(error instanceof Error ? error.message : 'Couldn’t read that template.')
    } finally {
      if (current === selection.current) setReading(false)
    }
  }
  function apply() {
    if (!setup || reading || (needsConsent && !replace)) return
    const { instructions, ...safe } = setup
    if (source) {
      try {
        downloadTemplate(include ? setup : safe)
        close()
      } catch {
        setProblem('Couldn’t start the download. Check browser downloads and try again.')
      }
    } else {
      load({
        name: copyName(setup.name),
        roleTitle: setup.roleTitle,
        order: setup.order,
        avatar: setup.avatar,
        instructions: include ? (instructions ?? '') : '',
      })
    }
  }
  return (
    <div className="bt-review">
      {!source && (
        <>
          <input
            ref={file}
            type="file"
            accept=".json,application/json"
            aria-label="Bot template file"
            hidden
            onChange={(event) => {
              const selected = event.target.files?.[0]
              event.target.value = ''
              if (selected) void read(selected)
            }}
          />
          <button type="button" className="bt-file" disabled={reading} onClick={() => file.current?.click()}>
            <FileJson size={21} />
            <span>
              {reading ? 'Reading file…' : incoming ? 'Choose another file' : 'Choose a template'}
              <small>RGOS JSON · Up to 32 KB</small>
            </span>
            <Upload size={16} />
          </button>
        </>
      )}
      {(outgoing?.problem || problem) && <div role="alert">{outgoing?.problem || problem}</div>}
      {setup && (
        <>
          <div className="bt-preview">
            <div className="bt-identity">
              <Avatar
                bot={{ id: 'template', name: setup.name }}
                color={setup.avatar.color}
                appearance={setup.avatar}
                size={46}
              />
              <div>
                <strong>{setup.name}</strong>
                <span>{setup.roleTitle || 'No role title'}</span>
              </div>
            </div>
            <div className="bt-attributes">
              {setup.avatar.icon?.replace(/^Bot(.+)$/, '$1 bot') ?? 'Initials'} · {setup.avatar.shape} ·{' '}
              {setup.avatar.color}
            </div>
            <div className="bt-order">
              <span>Allowed models, in order</span>
              <ol>
                {setup.order.map((id) => (
                  <li key={id}>
                    <ProviderLogo id={id} size={15} />
                    {names[id]}
                  </li>
                ))}
              </ol>
            </div>
          </div>
          {outgoing?.omitted && (
            <p className="bt-notice">
              Instructions excluded. Remove hidden characters, embedded data or possible credentials to
              include them.
            </p>
          )}
          {setup.instructions && (
            <div className="bt-instructions">
              <strong>Review instructions</strong>
              <p>
                {source
                  ? 'These can contain private details. Check the full text before including it.'
                  : 'Only use instructions you trust. They can guide future replies in direct and group chats.'}
              </p>
              <pre role="region" tabIndex={0} aria-label="Template instructions">
                {setup.instructions}
              </pre>
              <label className="bt-check">
                <input type="checkbox" checked={include} onChange={(e) => setInclude(e.target.checked)} />
                {source ? 'Include instructions in the file' : 'Use these instructions'}
              </label>
            </div>
          )}
          {!source && (
            <p className="bt-notice">
              New name <strong>{copyName(setup.name)}</strong>. Title sharing and avatar sync start off.
              Review the model order and edit anything before creating the bot.
            </p>
          )}
          {needsConsent && (
            <label className="bt-check">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
              Replace my unsaved New bot fields
            </label>
          )}
        </>
      )}
      <div className="bt-privacy">
        <LockKeyhole size={15} />
        <span>
          {source
            ? 'The unencrypted JSON file contains the name, role title, icon or initials, shape, color, model order and any instructions you include. Photos and custom robots become initials.'
            : 'File review stays on this device. Only the fields you load and save go to RGOS.'}{' '}
          No chats, accounts, skills, routines or device settings are transferred.
        </span>
      </div>
      {setup && (
        <button type="button" className="bt-apply" disabled={needsConsent && !replace} onClick={apply}>
          {source ? <ArrowDownToLine size={16} /> : <Upload size={16} />}
          {source ? 'Download template' : 'Fill new bot form'}
        </button>
      )}
    </div>
  )
}
