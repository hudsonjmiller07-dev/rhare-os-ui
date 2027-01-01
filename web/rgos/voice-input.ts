export type Recognizer = {
  lang: string
  continuous: boolean
  interimResults: boolean
  onstart: (() => void) | null
  onresult: ((event: { results: SpeechRecognitionResultList }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  abort(): void
  stop(): void
}
const api = window as unknown as {
  SpeechRecognition?: new () => Recognizer
  webkitSpeechRecognition?: new () => Recognizer
}
export const Recognition = api.SpeechRecognition ?? api.webkitSpeechRecognition
export const problems: Record<string, string> = {
  'not-allowed': 'Allow microphone and speech access in your browser, then try again.',
  'service-not-allowed': 'Your browser blocked speech recognition. Check your privacy settings.',
  'audio-capture': 'Check your microphone and close any other app using it.',
  'no-speech': 'No speech detected. Try again when you’re ready.',
  network: 'The browser’s speech service couldn’t connect. Check your connection.',
  'language-not-supported': 'The browser’s speech service doesn’t support your device language.',
}
