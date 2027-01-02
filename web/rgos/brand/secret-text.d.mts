export const assignment: RegExp
export const kinds: string

type SecretSpot = { start: number; end: number; far: number; value: string; unsure?: boolean }
type SpokenSecret = Partial<SecretSpot> & {
  index?: number
  kind?: string
  login?: boolean
  username?: string
  below?: boolean
}

export function spokenSecret(text: string): SpokenSecret | undefined
export function secretBelow(text: string): SpokenSecret | undefined
export function visible(text: string): string
export function plainWord(run: string): boolean
export function spokenEnd(line: string): number
export function secretEnd(text: string, end: number): number
export function unfinishedSecret(run: string): boolean
export function keySpots(text: string, options?: { typed?: boolean }): SecretSpot[]
export function chatSecret(text: string, options?: { typed?: boolean }): {
  value: string
  variable?: string
  remainder?: string
  automatic?: boolean
  login?: boolean
  multiple?: boolean
} | undefined
