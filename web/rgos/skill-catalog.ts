import type { Skill } from './client'
import { skillStarters } from '../../rgos/server/skill-starters.mjs'

export function catalog(skills: Skill[] = []) {
  return [...skills, ...skillStarters]
}

// Stay local. A match can change what is sent, so prefer a missed suggestion
// over an incidental mention. Neither the matcher nor its ranking reads body.
const filler = new Set(
  (
    'a an the for of and or to on in with from into about me my our your you this that these those it ' +
    'can could will would please kindly i we need want help work use apply run follow do create make get ' +
    'prepare give when asked asking skill skills template guide checklist playbook workflow process'
  ).split(' '),
)
const broad = new Set(
  'write check plan project task content review file data document report team update step summary draft note format example'.split(
    ' ',
  ),
)
const negated =
  /\b(?:no|not|never|without|skip|avoid|except|ignore|exclude|stop|cancel|disable|instead|rather|cannot|dont|wont|cant|[a-z]+n['’]t)\b/u
const request =
  /^(?:(?:please|kindly|can you|could you|will you|would you|help me|i need|i want|we need|we want) )*(?:use|apply|run|follow|work|create|make|write|give|prepare|get|build|draft|generate|edit|cut|launch|research|summari[sz]e|check|review|audit|plan|format|compare|analy[sz]e|design|organize|sort|schedule|send|polish|produce|turn|translate|find|update|put together|compile|assemble|deliver|outline|proofread|rewrite|publish|help me with|i need|we need)\b/
const introductory = new Set('write build draft generate plan compile assemble deliver produce'.split(' '))
const normalize = (value: string) =>
  value
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .toLowerCase()
    .trim()
function words(value: string) {
  return value.match(/[\p{L}\p{N}]+/gu) ?? []
}
// Small inflection set, not prefix matching. For example "editorial" must
// not match "edit" and "launchpad" must not match "launch".
function terms(tokens: string[]) {
  const result: string[] = []
  for (const token of tokens) {
    const word = token
      .replace(
        /^(edit|launch|check|research|review|publish|design|draft|audit|format|work)(?:ing|ed|es)$/,
        '$1',
      )
      .replace(/^(writ|creat|mak|prepar|produc|schedul|updat|summari[sz])ing$/, '$1e')
      .replace(/^planning$/, 'plan')
      .replace(/^([\p{L}]{3,}[^siu])s$/u, '$1')
    if (!filler.has(word) && /\p{L}/u.test(word)) result.push(word)
  }
  return result
}
function distinctive(cues: string[]) {
  return cues.length >= 2 && cues.some((word) => word.length >= 3 && !broad.has(word))
}
type Candidate = { skill: Skill; rank: number; cues: string[] }

export function matchSkill(skills: Skill[], draft: string): Skill | undefined {
  if (draft.length < 4 || draft.length > 480) return
  const text = normalize(draft)
  // Decline quoted, pasted, multi-sentence and already-expanded instructions.
  if (
    !text ||
    negated.test(text) ||
    /[\r\n\t\u2028\u2029<>[\]{}|~"\x60“”«»]|(?:^|\s)['‘]|(?:https?:\/\/|www\.)|[.!?]\s+\S|^(?:[-*#+@]|(?:from|subject|re|fwd|user|system|assistant|text|message|example|quote):)/u.test(
      text,
    )
  )
    return
  const raw = words(text)
  if (raw.length > 56) return
  const phrase = raw.join(' ')
  if (
    phrase
      .split(/\s+(?:and|or|then)\s+/)
      .slice(1)
      .some((part) => request.test(part) || /^(?:a|an|the)\s/.test(part))
  )
    return
  const direct = request.test(phrase)
  const cues = terms(raw)
  if (!cues.length) return
  const opening = new Set(cues.slice(0, 8))
  const leads = (keys: string[]) =>
    keys.includes(cues[0]) || (introductory.has(cues[0]) && keys.includes(cues[1]))
  const candidates: Candidate[] = []
  // The owner library is capped at 100, plus the read-only built-ins.
  if (skills.length > 100 + skillStarters.length) return
  for (const skill of skills) {
    if (skill.archived || skill.revision <= 0 || skill.id.startsWith('builtin-')) continue
    const name = words(normalize(skill.name.slice(0, 80)))
    const title = name.join(' ')
    if (!title) continue
    const keys = [...new Set(terms(name))]
    const exact = (' ' + phrase + ' ').includes(' ' + title + ' ')
    const named =
      phrase === title ||
      [' for ', ' on ', ' about ', ' please'].some((suffix) => phrase.startsWith(title + suffix))
    if (phrase.startsWith(title + ' ') && !named && /\b(?:was|is|has|had|will|would|did)\b/.test(phrase))
      continue
    if (!direct && !named) continue
    if (
      exact &&
      /^(?:use|apply|run|follow) (?:the |my )?/.test(phrase) &&
      title.length >= 4 &&
      phrase.endsWith(title + ' skill')
    ) {
      candidates.push({ skill, rank: 4, cues: keys })
      continue
    }
    if (distinctive(keys) && leads(keys) && keys.every((key) => opening.has(key))) {
      candidates.push({ skill, rank: exact ? 3 : 2, cues: keys })
      continue
    }
    // A usage description can define an alternate trigger. Require a compact
    // cluster at the start of the request, not scattered common words.
    const description = normalize(skill.description.slice(0, 280))
    if (!direct || !description || negated.test(description)) continue
    const usage = terms(words(description))
    const hits = [...new Set(cues.slice(0, 6).filter((word) => usage.includes(word)))]
    if (!leads(hits) || !distinctive(hits)) continue
    if (hits.length < 3 && !(usage.length <= 4 || keys.some((k) => hits.includes(k)))) continue
    if (!usage.some((_, i) => hits.every((word) => usage.slice(i, i + 6).includes(word)))) continue
    candidates.push({ skill, rank: 1, cues: hits })
  }
  candidates.sort((a, b) => b.rank - a.rank || b.cues.length - a.cues.length)
  const [best, ...others] = candidates
  if (!best) return
  for (const other of others) {
    if (other.rank < best.rank) continue
    // Ties and distinct plausible interpretations require manual choice.
    if (other.cues.length === best.cues.length || !other.cues.every((c) => best.cues.includes(c))) return
  }
  return best.skill
}
