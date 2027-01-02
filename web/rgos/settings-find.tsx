import { useRef, useState } from 'react'
import { ChevronRight, Key, Search, X } from 'lucide-react'
import { canChooseInput, recordingInput } from './microphone'

declare const __BRANDED__: boolean

export type SettingsTab = 'General' | 'Account' | 'Usage' | 'Bots' | 'Permissions' | 'Vault' | 'Connections'
type Destination = { name: string; tab: SettingsTab; section?: string; terms: string }
const destinations: Destination[] = [
  {
    tab: __BRANDED__ ? 'Usage' : 'General',
    name: 'Subscription usage',
    section: 'limits',
    terms: 'Claude ChatGPT Gemini Grok allowance weekly reset hours limits quota',
  },
  {
    tab: 'General',
    name: 'Launch checks',
    section: 'Setup',
    terms: 'setup status readiness camera microphone model device',
  },
  {
    tab: 'General',
    name: 'Appearance',
    section: 'Appearance',
    terms: 'theme mode dark light system accent color colour chat text size font',
  },
  {
    tab: 'General',
    name: 'Typing and sending',
    section: 'Input',
    terms: 'input check spelling spellcheck markdown composer preview enter return send keyboard shortcut',
  },
  {
    tab: 'General',
    name: 'Recording microphone',
    section: 'Recording microphone',
    terms: 'audio voice mic device dictation notes',
  },
  { tab: 'General', name: 'Keyboard shortcuts', section: 'Navigation', terms: 'hotkeys navigation commands' },
  {
    tab: 'General',
    name: 'Notifications',
    section: 'Notifications',
    terms: 'push alerts mute sound background Mac desktop',
  },
  {
    tab: 'General',
    name: 'Draft recovery',
    section: 'Drafts',
    terms: 'offline drafts restore autosave storage',
  },
  {
    tab: 'General',
    name: 'Install on iPhone',
    section: 'Install on iPhone',
    terms: 'mobile web app home screen ios phone pair device',
  },
  { tab: 'General', name: __BRANDED__ ? 'Updates and version' : 'About RGOS', section: 'About', terms: 'version copy update build reload' },
  { tab: 'Account', name: 'Workspace', section: 'Workspace', terms: 'sign out log out session host' },
  {
    tab: 'Account',
    name: 'Signed-in devices',
    section: 'Signed-in devices',
    terms: 'security sessions browser sign out log out revoke access lost phone',
  },
  {
    tab: 'Usage',
    name: 'Weekly usage',
    section: 'This week',
    terms: 'activity requests report chart totals by source bot routine',
  },
  {
    tab: 'Usage',
    name: 'Task history',
    terms: 'week activity requests report chart totals completed paused',
  },
  { tab: 'Usage', name: 'Free storage', section: 'Chat server', terms: 'disk space chat server' },
  {
    tab: 'Bots',
    name: 'Bots and groups',
    terms:
      'profile name icon avatar photo image generate robot accent color roles chart team hierarchy create members',
  },
  {
    tab: 'Bots',
    name: 'Import memory',
    section: 'Memory',
    terms: 'preferences notes paste context projects history assistant import text files markdown txt md',
  },
  {
    tab: 'Permissions',
    name: 'Extra approvals',
    section: 'Bot access',
    terms: 'pause all bots scheduled routines approvals autonomy post run commands',
  },
  {
    tab: 'Permissions',
    name: 'Allowed models',
    section: 'Bot access',
    terms: 'access bot chat history exclude recall privacy',
  },
  {
    tab: 'Permissions',
    name: 'Watching',
    section: 'Watching',
    terms: 'watch monitor check page price stock mail calendar form changes pause resume remove bot',
  },
  {
    tab: 'Permissions',
    name: 'Always allowed',
    section: 'Always allowed',
    terms: 'approval approve ask yes automatic without asking remove bot',
  },
  {
    tab: 'Permissions',
    name: 'Website sign-ins',
    section: 'Website sign-ins',
    terms: 'login browser site account forget sign out password bot',
  },
  ...(__BRANDED__
    ? [{ tab: 'Vault', name: 'Vault', terms: 'logins passwords payments contact info env secrets keys' } as const]
    : []),
  {
    tab: 'Connections',
    name: 'Subscriptions',
    section: 'Subscriptions',
    terms: 'sign in account models Claude ChatGPT Codex Gemini Grok',
  },
  {
    tab: 'Connections',
    name: 'Apps and devices',
    section: 'Apps and devices',
    terms: 'computer hetzner server composio plugin connect integrations',
  },
  {
    tab: 'Connections',
    name: 'Other services',
    section: 'Other services',
    terms: 'MCP custom service connection address token add remove',
  },
]

export function FindSettings({
  limits,
  sessions,
  allowed,
  signIns,
  services,
  autonomy,
  watches,
  jump,
}: {
  limits: boolean
  sessions: boolean
  allowed: boolean
  signIns: boolean
  services: boolean
  autonomy: boolean
  watches: boolean
  jump: (result: Destination) => void
}) {
  const [query, search] = useState('')
  const box = useRef<HTMLInputElement>(null)
  const words = query.toLowerCase().trim().split(/\s+/)
  const rank = (item: Destination) =>
    words.filter((word) => (item.name + ' ' + item.tab).toLowerCase().includes(word)).length
  const results = destinations
    .filter((item) => {
      if (item.section === 'limits' && !limits) return false
      if (item.section === 'Signed-in devices' && !sessions) return false
      if (item.section === 'Always allowed' && !allowed) return false
      if (item.section === 'Website sign-ins' && !signIns) return false
      if (item.section === 'Other services' && !services) return false
      if (item.name.startsWith('Ask me before') && !autonomy) return false
      if (item.section === 'Watching' && !watches) return false
      if (item.section === 'Recording microphone' && !canChooseInput() && !recordingInput()) return false
      const text = (item.name + ' ' + item.tab + ' ' + item.terms).toLowerCase()
      return words.every((word) => text.includes(word))
    })
    .sort((a, b) => rank(b) - rank(a))
  return (
    <div
      className="pref-find"
      onKeyDown={(event) => {
        if (!['ArrowDown', 'ArrowUp'].includes(event.key) || event.nativeEvent.isComposing) return
        const items = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>('input,button[data-destination]'),
        )
        const next =
          items.indexOf(document.activeElement as HTMLElement) + (event.key === 'ArrowDown' ? 1 : -1)
        if (items[next]) {
          event.preventDefault()
          items[next].focus()
        }
      }}
    >
      <div className="pref-searchbar">
        <Search aria-hidden size={17} />
        <input
          type="search"
          autoFocus
          autoComplete="off"
          ref={box}
          maxLength={120}
          aria-label="Find a setting"
          placeholder="Find a setting"
          value={query}
          onChange={(event) => search(event.target.value)}
          onKeyDown={(event) => {
            if (!event.nativeEvent.isComposing && event.key === 'Enter' && results.length) {
              event.preventDefault()
              jump(results[0])
            }
          }}
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              search('')
              box.current?.focus()
            }}
          >
            <X size={15} />
          </button>
        )}
      </div>
      <div role="status" className="pref-count">
        {results.length
          ? results.length + (results.length === 1 ? ' setting' : ' settings')
          : 'No settings found. Try “theme” or “team”.'}
      </div>
      <div className="rp-card">
        {results.map((item) => (
          <button
            className="rp-row"
            data-destination={item.name}
            type="button"
            key={item.name}
            onClick={() => jump(item)}
          >
            {item.tab === 'Vault' && <Key aria-hidden="true" size={17} strokeWidth={1.8} />}
            <span className="rp-grow">
              {item.name}
              <span className="rp-detail">{item.tab}</span>
            </span>
            <ChevronRight size={16} />
          </button>
        ))}
      </div>
    </div>
  )
}
