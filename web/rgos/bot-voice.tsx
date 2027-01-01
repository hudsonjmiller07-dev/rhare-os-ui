import { useEffect, useState } from 'react'
import { AudioLines, Square } from 'lucide-react'
import {
  choiceFor,
  chooseVoice,
  deviceVoices,
  speeds,
  voiceId,
  voiceKey,
  type VoiceChoice,
} from './voice-choice'
import type { VoiceSample } from './read-aloud'
import './bot-voice.css'

// `brief`: only the voice itself, for the details panel. The bot's page has the rest.
export function BotVoice({
  bot,
  sample,
  brief,
  title = 'Voice chat',
}: {
  bot: string
  sample: VoiceSample
  brief?: boolean
  title?: string
}) {
  const [choices, list] = useState(deviceVoices)
  const [setting, select] = useState(() => choiceFor(bot))
  const [temporary, warn] = useState(false)
  const stop = sample.stop
  useEffect(() => {
    const refresh = () => list(deviceVoices())
    const sync = (e: StorageEvent) => {
      if (e.key === null || e.key === voiceKey(bot)) {
        stop()
        select(choiceFor(bot))
      }
    }
    let engine: SpeechSynthesis | undefined
    try {
      engine = window.speechSynthesis
      engine?.addEventListener('voiceschanged', refresh)
      // The OS may have replaced the list since the initial render.
      // Re-read after subscribing so even a single change is observed.
      refresh()
    } catch {
      /* disabled */
    }
    window.addEventListener('storage', sync)
    window.addEventListener('focus', refresh)
    return () => {
      stop()
      engine?.removeEventListener('voiceschanged', refresh)
      window.removeEventListener('storage', sync)
      window.removeEventListener('focus', refresh)
    }
  }, [bot, stop])
  function save(next: VoiceChoice) {
    stop()
    select(next)
    warn(!chooseVoice(bot, next))
  }
  if (brief && !choices.length) return null
  const missing = setting.voice && !choices.some((v) => voiceId(v) === setting.voice)
  return (
    <section className="dt-section bot-voice" aria-label={title}>
      <div className="dt-heading">
        <h3>{title}</h3>
        {!!choices.length && !brief && (
          <button
            type="button"
            className="dt-link"
            disabled={sample.disabled}
            onClick={() => (sample.playing ? stop() : sample.play(bot))}
            aria-label={sample.playing ? 'Stop voice preview' : 'Preview voice'}
          >
            {sample.playing ? <Square size={13} /> : <AudioLines size={15} />}
            {sample.playing ? 'Stop' : 'Preview'}
          </button>
        )}
      </div>
      {!!choices.length && (
        <div className="bot-voice-list">
          <label>
            <span>Voice</span>
            <select value={setting.voice} onChange={(e) => save({ ...setting, voice: e.target.value })}>
              <option value="">Automatic</option>
              {missing && (
                <option value={setting.voice} disabled>
                  Unavailable
                </option>
              )}
              {choices.map((v) => (
                <option key={voiceId(v)} value={voiceId(v)}>
                  {brief ? v.name : v.name + ' · ' + v.lang}
                </option>
              ))}
            </select>
          </label>
          {!brief && (
            <label>
              <span>Speed</span>
              <select
                value={setting.speed}
                onChange={(e) => save({ ...setting, speed: Number(e.target.value) })}
              >
                {speeds.map((s) => (
                  <option key={s} value={s}>
                    {s}×
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      {(!brief || missing) && (
        <p>
          {!choices.length
            ? 'No on-device voices found. Install a voice in your device settings or use text replies.'
            : missing
              ? 'Your selected voice is unavailable. Calls and Read aloud will use another on-device voice.'
              : 'Applies to calls and Read aloud on this device.'}
        </p>
      )}
      {temporary && <p role="status">This choice lasts until you close or refresh the tab.</p>}
      {sample.failed && <p role="alert">Can’t preview this voice. Try a different one.</p>}
    </section>
  )
}
