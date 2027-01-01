import { useRef, useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Panel } from '../panels'
import { mod } from '../shortcuts'
import { news } from './news'

// Three quiet dialogs: what this is, what changed and how things work.
declare const __RGOS_VERSION__: string
declare const __BUILT__: string
type Props = { close: () => void }

const [year, month, date] = __BUILT__.split('-').map(Number)
const long = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const built = 'Built or last changed ' + long.format(new Date(year, month - 1, date))
const version = 'Version ' + __RGOS_VERSION__.replace(/^\D+/, '')

export function AboutDialog({ close }: Props) {
  const [copied, done] = useState<'yes' | 'no'>()
  const text = useRef<HTMLParagraphElement>(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText('RGOS\n' + version + '\n' + built)
      done('yes')
    } catch {
      // Without the clipboard, leave the lines selected for Copy in the menu.
      if (text.current) getSelection()?.selectAllChildren(text.current)
      done('no')
    }
  }
  return (
    <Panel title="About RGOS" close={close} quiet>
      <div className="ab">
        <img src="/icon-192.png" alt="" width={64} height={64} draggable={false} />
        <strong>RGOS</strong>
        <p ref={text}>
          {version}
          <br />
          {built}
        </p>
        <button type="button" onClick={() => void copy()}>
          {copied === 'yes' ? 'Copied' : 'Copy version info'}
        </button>
        <span role="status" className={copied === 'no' ? undefined : 'rb-hidden'}>
          {copied === 'yes' ? 'Version info copied.' : copied === 'no' ? 'Copy the version and date above by hand.' : ''}
        </span>
      </div>
    </Panel>
  )
}

const dayName = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric' })
export function WhatsNew({ close }: Props) {
  return (
    <Panel title="What’s new" close={close} quiet>
      <div className="wn">
        {news.map(({ day, items }) => (
          <section key={day}>
            <h3>
              <time dateTime={day}>{dayName.format(new Date(day + 'T12:00'))}</time>
            </h3>
            <ul>
              {items.map(([title, text]) => (
                <li key={title}>
                  <strong>{title}</strong>
                  <p>{text}</p>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Panel>
  )
}

const small = () => matchMedia('(max-width: 699px)').matches
function answers(): [string, ReactNode][] {
  const phone = small()
  const key = (...keys: string[]) => !phone && document.documentElement.hasAttribute('data-mac') && <> ({keys.join('')})</>
  return [
    [
      'Start a Bot',
      <>
        <p>For your first Bot, choose New bot. After that, use the plus in the chat list{key(mod, 'N')}. Give your Bot a name and pick an avatar.</p>
        <p>For a ready-made role, choose Browse team roles, pick a role and press Use role. Open More options to add a photo, write instructions or change the Model order. Press Create when you’re ready.</p>
        <p>To make changes later, press the Bot’s name at the top of the chat. {phone ? 'Choose All settings, then Edit.' : 'Click the gear in Bot details, then Edit.'}</p>
      </>,
    ],
    [
      'Start a group chat',
      <>
        <p>Once you have two Bots, open Search{key(mod, 'K')}, type “group” and choose New group chat. Name the group, pick two to ten Bots and press Create group.</p>
        <p>To ask just one Bot, press the plus by the message box, choose Reply to and pick its name. That Bot is asked to answer even if you mention others.</p>
        <p>With Reply to set to Group, type @ followed immediately by a Bot’s name. Use @everyone to reach the whole group. One Bot can answer for everyone. Without an @, RGOS uses names, replies and the topic to choose who answers.</p>
      </>,
    ],
    [
      'Hide a chat, and bring it back',
      <>
        <p>{phone ? 'Press and hold a chat, then choose Hide.' : 'Right-click a chat and choose Hide from sidebar.'} This hides it only in this app or browser. Work continues and alert settings stay the same.</p>
        <p>{phone
          ? 'Set the filter to All bots. At the bottom of the list, open Hidden chats, press and hold the chat and choose Unhide.'
          : 'Expand the sidebar and open Hidden Bots at the bottom. Right-click the chat and choose Unhide.'} You can also type the chat’s name in Search.</p>
      </>,
    ],
    [
      'Keep passwords in the Vault',
      <>
        <p>Open Settings, then Vault and choose Add item. Choose Login for a password or Env secret for an API key. You can also choose Contact info or Payment method. For a card, enter only the last four digits. Press Save to vault.</p>
        <p>All your Bots share the Vault. They can see entry names, variable names and what you write in When to use. Keep secrets out of those fields and out of chat. The Vault encrypts what you save.</p>
      </>,
    ],
    [
      'Connect your apps',
      <>
        <p>{phone ? 'Open Settings and choose Connect apps.' : 'Click the squares and plus at the bottom of the chat list to open Connect apps.'} Find your app, choose Connect or Details and follow the steps. Sign in if asked.</p>
        <p>Once your calendar is connected, try asking “What’s on my calendar tomorrow?” You’ll be asked each time a Bot wants to send or change something through one of these apps.</p>
      </>,
    ],
    [
      'Recover chats and drafts',
      <>
        <p>On a new device, sign in at the same RGOS address to see your Bots, chats and files saved in messages.</p>
        <p>Drafts stay in the app or browser where you wrote them. Open Settings, then {phone ? 'Drafts' : 'General and look for Drafts'}. With Keep drafts on this device turned on, choose a chat there to reopen a saved draft. Signing out clears saved drafts, so send or copy them first.</p>
        <p>An encrypted backup can restore Bots, chats, saved attachments and routines to a separate copy. Routines start paused. Backups leave out drafts and the Vault, so keep a separate copy of your passwords and keys.</p>
      </>,
    ],
  ]
}
export function HelpCenter({ close }: Props) {
  const [topics] = useState(answers)
  return (
    <Panel title="Help center" close={close} quiet>
      <div className="hc">
        {topics.map(([question, answer]) => (
          <details key={question} name="help">
            <summary>
              {question}
              <ChevronRight size={16} aria-hidden="true" />
            </summary>
            <div>{answer}</div>
          </details>
        ))}
      </div>
    </Panel>
  )
}
