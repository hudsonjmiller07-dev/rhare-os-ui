import { useState } from 'react'
import { CirclePause, MousePointer2, Square } from 'lucide-react'
import { failure, request, type Message, type OwnComputer } from './client'
import './own-computer.css'

// Shown in place of the typing dots while a bot holds the owner's mouse.
// Stop is always one tap away, including on a paired phone.
export function UsingComputer({
  message,
  name,
  stop,
  resume,
}: {
  message: Message
  name: string
  stop: () => void
  resume: () => Promise<unknown>
}) {
  const [sent, setSent] = useState('')
  const [error, report] = useState('')
  const { note, question, kind } = message.progress?.computer ?? {}
  const waiting = !!question && sent !== question
  return (
    <section className="own-computer" aria-label={name + ' is using your computer'}>
      <header>
        {waiting ? <CirclePause size={17} /> : <MousePointer2 size={17} />}
        <strong>
          {!waiting ? 'Using your computer' : kind === 'mouse' ? 'Paused' : 'Waiting for your OK'}
        </strong>
      </header>
      <p role="status">{waiting ? question : note || 'Continuing'}</p>
      {error && <p role="alert">{error}</p>}
      <footer>
        {waiting && (
          <button
            type="button"
            className="pill primary"
            onClick={() => {
              setSent(question)
              report('')
              resume().catch((e) => {
                setSent('')
                report(failure(e))
              })
            }}
          >
            Continue
          </button>
        )}
        <button type="button" className="pill" onClick={stop}>
          <Square size={12} /> Stop
        </button>
      </footer>
    </section>
  )
}

const problems = {
  permission:
    'Unlock the Mac, then switch on RGOS Computer Control under Screen Recording and Accessibility in System Settings → Privacy & Security.',
  locked: 'Unlock the Mac to let bots use it.',
  starting: 'Starting on your Mac. This can take a minute.',
}

export function OwnComputerSetup({ computer, csrf }: { computer: OwnComputer; csrf: string }) {
  const [code, setCode] = useState('')
  const [error, report] = useState('')
  const [busy, setBusy] = useState(false)
  async function send(action: 'code' | 'disconnect') {
    setBusy(true)
    report('')
    try {
      const result = await request<{ code?: string }>('/api/own-computer', { action }, csrf)
      setCode(result.code ?? '')
    } catch (e) {
      report(failure(e))
    } finally {
      setBusy(false)
    }
  }
  const state = !computer.linked
    ? ''
    : computer.busy
      ? 'In use by a bot'
      : computer.ready
        ? 'Ready'
        : computer.online
          ? 'Needs attention'
          : 'Not reachable'
  return (
    <section className="own-computer-setup">
      <h3>Your Mac</h3>
      {computer.linked ? (
        <>
          <p>
            <strong>{computer.name}</strong> · {state}
          </p>
          {computer.online && !computer.ready && computer.problem && <p>{problems[computer.problem]}</p>}
          {!computer.online && <p>Wake the Mac and sign in.</p>}
          <p>
            Ask any bot with Claude or ChatGPT. Try “Use Noka to open Calculator” or “Do it for me on my computer”.
          </p>
          <button className="pill" disabled={busy} onClick={() => void send('disconnect')}>
            Disconnect
          </button>
        </>
      ) : (
        <>
          <p>Let your bots use your Mac’s screen, mouse and keyboard when you ask them to.</p>
          <p>
            On the Mac, open the RGOS folder and double-click <strong>Connect Computer.command</strong>. Enter a
            code if it asks for one.
          </p>
          {code ? (
            <p role="status">
              Code <strong className="own-computer-code">{code}</strong> · Works once, for 10 minutes
            </p>
          ) : (
            <button className="pill" disabled={busy} onClick={() => void send('code')}>
              Connect a Mac
            </button>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
