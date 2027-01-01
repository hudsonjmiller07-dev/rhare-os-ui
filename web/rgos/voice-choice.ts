// A voice is offered by this browser. Do not sync device voice names,
// settings, or identifiers to the workspace or portable bot template.
export const speeds = [0.75, 1, 1.25, 1.5, 1.75, 2]
export type VoiceChoice = { voice: string; speed: number }
const defaultChoice: VoiceChoice = { voice: '', speed: 1 }
const temporary = new Map<string, VoiceChoice>()
export const voiceKey = (bot: string) => 'rgos.voice.' + bot
export const voiceId = (voice: SpeechSynthesisVoice) =>
  JSON.stringify([voice.voiceURI, voice.lang, voice.name])

export function choiceFor(bot?: string): VoiceChoice {
  if (!bot) return defaultChoice
  const memory = temporary.get(bot)
  if (memory) return memory
  try {
    const raw = localStorage.getItem(voiceKey(bot))
    if (!raw || raw.length > 4096) return defaultChoice
    const data = JSON.parse(raw)
    if (typeof data?.voice === 'string' && speeds.includes(data.speed))
      return { voice: data.voice, speed: data.speed }
  } catch {
    /* Private browsing may deny storage. */
  }
  return defaultChoice
}
export function chooseVoice(bot: string, choice: VoiceChoice) {
  try {
    if (!choice.voice && choice.speed === 1) localStorage.removeItem(voiceKey(bot))
    else localStorage.setItem(voiceKey(bot), JSON.stringify(choice))
    temporary.delete(bot)
    return true
  } catch {
    temporary.set(bot, choice)
    return false
  }
}
export function deviceVoices() {
  try {
    if (typeof window.SpeechSynthesisUtterance !== 'function') return []
    const map = new Map<string, SpeechSynthesisVoice>()
    for (const voice of window.speechSynthesis.getVoices()) {
      if (voice.localService === true && voice.name && voice.lang && voiceId(voice).length < 1600)
        map.set(voiceId(voice), voice)
    }
    const lang = navigator.language.split('-')[0].toLowerCase()
    const matches = (voice: SpeechSynthesisVoice) => voice.lang.toLowerCase().split('-')[0] === lang
    return [...map.values()].sort(
      (a, b) =>
        Number(matches(b)) - Number(matches(a)) ||
        a.lang.localeCompare(b.lang) ||
        a.name.localeCompare(b.name),
    )
  } catch {
    return []
  }
}
