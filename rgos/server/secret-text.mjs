// Shared by the composer and worker. Only owner input goes through this
// detector. A provider reply can never write to the vault.
const formats = [
  [/^ak_/i, 'COMPOSIO_API_KEY'],
  [/^(?:github_pat_|gh[pousr]_)/i, 'GITHUB_TOKEN'],
  [/^xox[baprs]-/i, 'SLACK_TOKEN'],
  [/^sk-ant-/i, 'ANTHROPIC_API_KEY'],
  [/^AIza/, 'GOOGLE_API_KEY'],
  [/^rgwh_/, 'WEBHOOK_SECRET'],
]
const prefix =
  '(?:ak_|sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|xapp-|AIza|AKIA|rgwh_|glpat-|rk_(?:live|test)_|whsec_|ya29\\.' +
  '|xai-(?=[a-z\\d]{20})|npm_(?=[a-z\\d]{36})|SG\\.(?=[\\w-]{16,}\\.)|eyJ(?=[\\w-]*\\.eyJ)' +
  '|shp(?:at|ca|pa|ss)_|dop_v1_|lin_api_|sq0(?:atp|csp)-|pplx-(?=[a-z\\d]{20})|(?:hf|gsk|r8|ntn|secret)_(?=[a-z\\d]{30})' +
  '|EAA(?=[a-z\\d]{40})|(?=[mno][\\w-]{17,27}\\.[\\w-]{6}\\.[\\w-]{27})|pat(?=[a-z\\d]{14}\\.[\\da-f]{32})|key-(?=[\\da-f]{32})|(?=[\\da-f]{32}-us\\d)|(?=\\d{8,10}:AA[\\w-]{30}))'
// "The password for the shop is …" names its place first. "pwd" and "pass"
// need a colon, and "pass: 12" is a test result. Neither counts in a link.
// "credentials: bob / hunter2" has two parts. A PIN has four to eight digits.
export const kinds =
  'pass(?:word|code|wd|phrase)(?:[ \\t]+(?:for|to)(?:[ \\t]+[^\\s,;!?]{0,60}[^\\s.,;:=!?]){1,4}?)?|passwort|senha|contrase[ñn]a|mot de passe|authorization|token' +
  '|(?:secret|private)[ _-]?(?:access[ _-]?)?key|secret|api[ _-]?key|access[ _-]?token|client[ _-]?secret' +
  '|(?:recovery|seed|backup)[ -](?:phrase|codes?|words)|(?<![?&#])(?:p/w(?=["\'*`]{0,3}[ \\t]*[:=])|pwd(?=["\'*`]{0,3}[ \\t]*[:=])' +
  '|(?:pass|pwd?)(?=[ \\t]+is[ \\t]+(?=\\S*\\d)(?=\\S*[a-z])\\S{6})|pw(?=["\'*`]{0,3}[ \\t]*[:=]["\'*` \\t]*(?:\\S*[a-z]|\\d{6}))' +
  '|pass(?=["\'*`]{0,3}[ \\t]*[:=][ \\t]*(?=\\S*\\d)\\S*[a-z]))' +
  '|(?:credentials|creds)(?=["\'*`]{0,3}[ \\t]*[:=]["\'*` \\t]*(?!https?:)' +
  '(?:[^\\s/|:]+[ \\t]*[/|:][ \\t]*\\S|[^\\s,]+[ \\t]+(?=\\S*\\d)(?=\\S*[a-z])\\S{6})|\\S*\\d\\S*[a-z]|\\S*[a-z]\\S*\\d)' +
  '|pin(?=[ \\t]*(?:(?:\\bis|[\'’]s|=)[ \\t]*\\d{4,8}|:[ \\t]*\\d{4})(?![\\d,.]*\\d|[a-z%]|[ \\t]+(?:cm|mm|views?|saves?|clicks?|pins?)\\b))'
const shaped = new RegExp('(?:^|[^\\w-])(' + prefix + '\\S{10,}|[a-zA-Z0-9_-]{64}(?![\\w-]))', 'gi')
const standard = new RegExp('^' + prefix + '[\\w-]{10,}', 'i')
const exact = new RegExp('^' + prefix + '[\\w-]{10,}(?:[./+][\\w/+\\-]+)*={0,2}$', 'i')
const another = new RegExp('[^\\w-]' + prefix + '[\\w-]{10,}', 'i')
// scheme://user:password@host. A port is not a password. The password may
// hold a space or be broken over two lines.
const signedLink = /[a-z][a-z\d+.-]{0,30}:\/\/[^\s/:@]*:(?!\d+(?:[/?#\s]|$))[^\s@][^@]{0,200}@\S*/gi
// A link that lets anyone in, such as ?token= or &X-Amz-Signature=.
// Meeting and invite links use pwd, key and auth. They are made to be shared.
// A long sig is what opens private cloud storage.
const keyedLink =
  /https?:\/\/[^\s]*[?&#](?:[\w-]*[_-])?(?:(?:api|access|secret|private|subscription)[_-]?key|token|secret|password|passwd|jwt|credential|amz-signature|sig(?==[\w%+/-]{40}))=[^\s&#]{8,}/gi
// Anyone who has one of these can post to that channel.
const hookLink =
  /https?:\/\/(?:hooks\.slack\.com\/(?:services|triggers|workflows)|hooks\.zapier\.com\/hooks\/catch|(?:\w{1,20}\.)?discord(?:app)?\.com\/api\/webhooks)\/[^\s]{8,}/gi
// A known start whose other half is on the next line.
const brokenStart = new RegExp('(?:^|[^\\w-])(' + prefix + '\\S{0,9})(?=[ \\t]*\\r?\\n[ \\t]*(\\S+))', 'gi')
const brokenLong = /(?:^|\s)([\w-]{4,}(?:[ \t]*\r?\n[ \t]*[\w-]{4,})+)(?!\S)/g
export const assignment = /^[ \t]*(?:export[ \t]+)?([A-Z_][A-Z0-9_]{1,79})[ \t]*=[ \t]*(.+)$/m
const embedded = /\b[A-Z0-9_]*(?:API_KEY|PASSWORD|PASSCODE|TOKEN|SECRET)[ \t]*=[ \t]*\S+/i
// "password's hunter2" gives one. "The password's length" does not.
const joins =
  ':|：|→|=|\\bis\\b|[\'’]s\\b(?![ \\t]+(?:length|strength|expiry|format|field|page|rules?|hint|owner|scopes?|name|settings?)\\b)'
const named = new RegExp(
  '(?:\\b|_)(' + kinds + ')["\'*`]{0,3}[ \\t]*(' + joins + ')[ \\t]*(?:\\*{2}[ \\t]+)?(?:Bearer[ \\t]+)?(?!\\*{2}[ \\t]*(?:[\\r\\n]|$))(\\S[^\\r\\n]*)',
  'i',
)
const everyNamed = new RegExp(named.source, 'gi')
const introduced = new RegExp('(?:\\b|_)(?:' + kinds + ')["\'*`]{0,3}[ \\t]*(?::|=|\\bis\\b)(?:\\*{2})?[ \\t]*\\r?\\n\\s*(?=\\S)', 'gi')
// "Shop password" as a line of its own, with the password under it.
const heading =
  /(?:^|[\n,;:.!?])[ \t]{0,9}(?:[\w.-]{1,40}[ \t]{1,9}){0,2}["'*`]{0,3}((?:pass(?:word|code|wd|phrase)|pwd|pw|api[ _-]?key|secret[ _-]?key))["'*`]{0,3}[ \t]*\r?\n\s*(?=\S)/gi

// Ways to give one without "is" or a colon. The last group is the secret, a
// "user" group the name that goes with it. Letters and digits together are
// needed, so that talk about passwords, keys and addresses still goes through.
const code = String.raw`(?!https?:)(?=\S{0,200}\d)(?=\S{0,200}[a-z])\S{6,}`
const strong = String.raw`(?!https?:|\S{0,200}@|\S{0,200}\.[a-z]{2,4}(?!\S))` + '(?=\\S{0,200}\\d)(?=\\S{0,200}[a-z])[^\\s/]\\S{5,}'
const ends = String.raw`(?=[ \t]*(?:[\r\n]|$))`
const handed = [
  // "Password Hunter22", "change the password to Hunter22", "password for Shopify Hunter22".
  String.raw`\b(?<kind>pass(?:word|code|wd))[ \t]+(?:(?:for|to)[ \t]+(?!(?:my|the|our|your|an?|this)\b)[^\s\d]{1,40}[ \t]+)?(?:(?:to|was|-|(?:should|will|can|must)[ \t]+be)[ \t]+)?(?<value>${code})`,
  String.raw`(?:^|[\n,;]|\b(?:my|and|the))[ \t]*(?<kind>pass|pwd?|p/w)[ \t]+(?<value>${strong})${ends}`,
  String.raw`\b(?<kind>pass|pin)[ \t]?code[ \t]+(?:is[ \t]+)?(?<value>\d{4,8})(?![\w,.]*\d)`,
  String.raw`\b(?<kind>app password)[ \t]+(?<value>[a-z]{4}(?:[ \t][a-z]{4}){3})${ends}`,
  // "Token abcd1234efgh", "the key is …", "stripe_key: …".
  String.raw`\b(?<kind>token|(?:api|access|secret|private)[ _-]?key|client[ _-]?secret)[ \t]*[:=]?[ \t]+["'\x60]?(?<value>(?=[a-z_]{0,200}\d)(?=[\d_]{0,200}[a-z])\w{12,}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})`,
  String.raw`\b(?<kind>key)(?:[ \t]+is|[ \t]*[:=])[ \t]*["'\x60]?(?<value>(?=[a-z_]{0,200}\d)(?=[\d_]{0,200}[a-z])\w{16,})`,
  String.raw`(?<![\w?&#])(?<kind>[a-z\d]{1,40}_key)["'\x60]?[ \t]*[:=][ \t]*["'\x60]?(?<value>(?=[\w-]{0,200}\d)(?=[\w-]{0,200}[a-z])[\w-]{8,})`,
  // "bob@shop.com / Hunter22", also with the password on the next line.
  String.raw`(?<![^\s"'<(:])(?<user>[^\s@:/"'<(]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,4})(?:[ \t]*[/|:,;][ \t]*|[ \t]+(?:and[ \t]+)?|[ \t]*\r?\n[ \t]*)(?<value>${strong})${ends}`,
  String.raw`(?<!\S)(?:-u|--user)[ \t=]+["'\x60]?(?<user>[\w.-]{1,64}):(?<value>[^\s"'\x60]{4,})`,
  // "Login: bob / Hunter22" and "admin:Hunter22".
  String.raw`(?:^|\n|\b(?:[Ll]og[ -]?in|[Cc]redentials|[Cc]reds|[Ww]i-?[Ff]i)(?:[ \t]+details)?(?:[ \t]*:|[ \t]+is)?[ \t]+)(?!(?:to|for|the|and|on|with|at)\b)(?<user>(?<=\S[ \t]+)[\w.-]{1,64}|[Aa]dmin|[Rr]oot|[Uu]ser)(?:[ \t]*[/|:][ \t]*|(?<=(?::|creds|credentials)[ \t]+[\w.-]{1,64})[ \t]+)(?<value>(?=\S{0,200}[a-z])(?=\S{0,200}[A-Z!#$%^&*])${strong})${ends}`,
  // "Hunter22 is my password" and "use Hunter22 as the password".
  String.raw`(?<!\S)(?<value>(?!https?:|1password)(?=\S{0,200}\d)(?=\S{0,200}[a-z])\S{6,200})[ \t]+(?:is|as)[ \t]+(?:my|the|our|your)[ \t]+(?:[a-z]{1,20}[ \t]+)?(?<kind>pass(?:word|code|phrase))(?=[ \t]*(?:[.,;!?\r\n]|$)|[ \t]+(?:for|to|on|and|so|please)\b)`,
].map((source, i) => new RegExp(source, i === 9 ? 'd' : 'di'))

// "The password is wrong when I sign in" is about a password. It holds none.
const state =
  /^(?:wrong|incorrect|invalid|expired|required|missing|needed|rejected|denied|outdated|blank|empty|broken|correct|optional|not|lost|stolen|gone|forgotten|leaked|saved|working)[.,;:!?…]*$/
// Any other word near it, even a plain one such as "sunshine", may be the
// password itself.
const everyday = new RegExp(
  '^(?:' +
    (
      "i i'm i've it it's its he she they we you me my our your the a an this that and or but so if when whenever while " +
      'after before since because until again still always every each time times now today yesterday here there for from ' +
      "in into on at to with by of as even though just only is was are be been has have had do does did don't doesn't not " +
      "no yes can can't cannot could will would should please help what why how which where says said say saying keeps " +
      'keep get gets getting got see shows seems sign signs signing signed log logging logged login try tried trying ' +
      'enter entered entering type typed reset change check fix use using open opening connect connecting continue access ' +
      'account app site website page screen computer phone server header request error message password token key api ' +
      'working valid set saved accepted recognized recognised right correct wrong invalid expired required missing needed ' +
      'new old anymore any up about hi hello hey thanks sorry ok okay ' +
      "then also same one both once first last more look tell know let find work works worked need needs want wasn't " +
      "isn't won't didn't couldn't i'll password's morning tonight week team shop store orders send give lost stolen gone thank"
    ).replaceAll(' ', '|') +
    ')[.,;:!?…]*$',
  'i',
)
const plainTalk = (text) => (text.replaceAll('’', "'").match(/\S+/g) ?? []).every((run) => everyday.test(run))
// "Hello Mara," or "Mara," in front is only who it is for.
const calling = /^(?:(?:[Hh]i|[Hh]ello|[Hh]ey)[ \t]+)?\p{Lu}\p{Ll}{1,19},(?=\s)/u
// "Shopify says" and "on Shopify" name a place. "It was Shopify" does not.
const apps =
  'shopify|gmail|google|slack|github|stripe|instagram|facebook|tiktok|whatsapp|klaviyo|notion|outlook|apple|icloud|amazon|paypal|ebay' +
  '|etsy|composio|discord|dropbox|hubspot|linkedin|meta|microsoft|mailchimp|quickbooks|trello|youtube|zapier|zoom|canva|wordpress'
const place = new RegExp(
  '\\b(?:' + apps + ')(?=[ \\t]+(?:says?|said|keeps|shows)\\b)|(?<=\\b(?:on|for|at|from|into|(?:in|connect|access)[ \\t]+to)[ \\t]+)(?:' + apps + ')\\b',
  'gi',
)
// "It was sunshine", "use sunshine" and "changed it to sunshine".
const giver =
  /\b(?:(?:it|that|this|mine|one)(?:['’]s|[ \t]+(?:is|was|should[ \t]+be))(?:[ \t]+(?:now|just|still))?|use|try|to)[ \t]*:?[ \t]+(?=\S)([^\r\n]*)/i
const given =
  /\b(?:it|that|this|mine|one)(?:['’]s|[ \t]+(?:is|was|should[ \t]+be))(?:[ \t]+(?:now|just|still))?:?[ \t]+(?!(?:wrong|incorrect|invalid|expired|required|missing|needed|rejected|broken|correct|not|lost|gone|working|the|a|an|my|our|your|still|again|just|now|on|in|at|for|from|up|down|here|there|about|because|when|if|what|why|how|set|saved|ok|okay|right|valid|accepted|new|old)\b)\S/i
/** Whether what follows "password is" only says what is the matter with it. */
function aboutOne([, , join, said]) {
  const [first] = said.split(/\s/, 1)
  return /^(?:is|['’]s)$/i.test(join) && state.test(first) && plainTalk(said.slice(first.length).replace(place, 'site'))
}
/** Whether every word is about a password and none can be the password. */
function onlyAbout(text, all) {
  if (!all.every(aboutOne)) return false
  let talk = ''
  let from = 0
  for (const m of all) {
    const at = m.index + m[0].indexOf(m[1])
    talk += text.slice(from, at) + 'password'
    from = at + m[1].length
  }
  talk = (talk + text.slice(from)).replace(calling, '')
  // A word alone on its line may be the password.
  if (/[\r\n]/.test(talk) && talk.split(/[\r\n]+/).some((l) => /^\S+$/.test(l.trim()) && !courtesy.test(l.trim().replace(/[.,!?]+$/, ''))))
    return false
  return plainTalk(talk.replace(place, 'site')) && !given.test(talk)
}
/**
 * The secret that words such as "my password is" introduce, and where those
 * words stand. The composer and the worker both use this one. With `unsure`,
 * there is one somewhere, but it isn't clear where.
 */
export function spokenSecret(text) {
  const all = [...text.matchAll(everyNamed)]
  const spoken = (index, kind, start, said, more) => {
    const value = said.slice(0, spokenEnd(said)).trimEnd()
    return { index, kind, start, value, login: /^(?:pass|pwd?|cred|pin)/i.test(kind), ...more }
  }
  if (all.length && !onlyAbout(text, all)) {
    const m = all.find((one) => !aboutOne(one)) ?? all.at(-1)
    const [whole, kind, join, line] = m
    const index = m.index + whole.indexOf(kind)
    const start = m.index + whole.length - line.length
    if (/^pin$/i.test(kind)) return spoken(index, kind, start, /^\d+/.exec(line)[0])
    if (/^cred/i.test(kind)) {
      const [pair, username, value] = /^([^\s/|:]+)[ \t]*[/|:][ \t]*(\S+)$/.exec(line) ?? []
      if (pair) return spoken(index, kind, start + pair.length - value.length, value, { username })
    }
    const matter = /^(?:is|['’]s)$/i.test(join) && state.test(line.split(/\s/, 1)[0])
    if (!matter) return spoken(index, kind, start, line)
    // "The password is wrong. It was hunter2" gives it further on.
    const after = giver.exec(text.slice(start))
    if (after) return spoken(index, kind, start + after.index + after[0].length - after[1].length, after[1])
    return aboutOne(m) ? { unsure: true } : spoken(index, kind, start, line)
  }
  const below = secretBelow(text)
  if (below) return below
  const bearer = /\bBearer[ \t]+(\S{10,})/i.exec(text)
  if (bearer) return { start: bearer.index + bearer[0].length - bearer[1].length, value: bearer[1] }
  for (const pattern of handed) {
    const m = pattern.exec(text)
    if (!m) continue
    const { kind, user, value } = m.groups
    const [start] = m.indices.groups.value
    if (kind && m.indices.groups.kind[0] < start) return spoken(m.indices.groups.kind[0], kind, start, value)
    return { start, value, login: true, ...(user && { username: user }) }
  }
}

// Characters that can't be seen, inside or beside ordinary letters. Those in
// an emoji or in Persian writing stay.
const unseen =
  /(?<=[\x20-\x7e])[\u00ad\u200b-\u200f\u2060-\u2064\ufeff]+|[\u00ad\u200b-\u200f\u2060-\u2064\ufeff]+(?=[\x20-\x7e])/g
/** The text without characters that could hide a key. */
export const visible = (text) => text.replace(unseen, '')

// ---- Where a secret ends -----------------------------------------------
// A secret is the whole run of characters up to a space. When the text after
// it might still belong to it, everything is held back.
const courtesy =
  /^(?:thanks|thank|thx|please|pls|ok|okay|hi|hello|hey|cheers|done|bye|yes|no|now|sorry|great|cool|perfect)$/i
const initials =
  /^(?:I|A|API|URL|PDF|CSV|OK|AI|CRM|CEO|FAQ|ID|US|USA|UK|EU|SMS|AM|PM|TV|HR|IT|PR|SEO|FYI|PS|ASAP|RGOS)$/

/** Whether this is an ordinary word, not something that may be a secret. */
export function plainWord(run) {
  if (/^https?:\/\/[^\s@]+$/i.test(run) || /^[^\p{L}\p{N}\x21-\x7e]+$/u.test(run)) return true
  if (run.length > 200) return false
  const word = run.replace(/^["'“‘([@]+/, '').replace(/["'”’)\].,;:!?…]+$/, '')
  if (!word) return run.length === 1
  if (/^[A-Z]+$/.test(word)) return initials.test(word)
  if (/^I['’]\p{Ll}+$/u.test(word) || /^(?:\p{Lu}\p{Ll}{2,}){2,3}$/u.test(word)) return true
  return (
    word.length <= 24 &&
    /^\p{Lu}?[\p{Ll}\p{Lo}\p{M}]+(?:['’/-]\p{Lu}?[\p{Ll}\p{Lo}\p{M}]+)*$/u.test(word) &&
    (word.length < 5 || !/^[a-z]+$/i.test(word) || /[aeiouy]/i.test(word))
  )
}
/**
 * How much of the line after "password:" is the secret. All of it, as a
 * passphrase has spaces, unless what follows is clearly a sentence of its own.
 */
export function spokenEnd(line) {
  const words = [...line.matchAll(/\S+/g)]
  let end = line.length
  let small = 0
  // Backwards, so a long line is read only once.
  for (let i = words.length - 1; i > 0 && plainWord(words[i][0]); i--) {
    if (/^(?:the|a|an|to|and|is|of|in|for|it|my|me|you|can|this|that|with|on)$/i.test(words[i][0])) small++
    const { 0: before, index } = words[i - 1]
    const stop = /(?<![.!?])[.!?]+$/.exec(before)
    if (stop && small > 1 && words.length - i > 3 && /^\p{Lu}/u.test(words[i][0])) end = index + stop.index
  }
  return end
}
/** A word alone on its line can be the second half of a broken secret. */
const suspicious = (run, alone) =>
  !plainWord(run) || (alone && /^[a-z]+$/.test(run) && !courtesy.test(run))

/** Where the text that may still belong to a secret ending at `end` stops. */
export function secretEnd(text, end) {
  for (;;) {
    const next = /^(\s+)(?:[-–—•*·>|&+][ \t]+)?(\S+)/.exec(text.slice(end))
    if (!next) return end
    const [all, gap, run] = next
    const newLine = /[\r\n]/.test(gap)
    const alone = newLine && !/^[ \t]*\S/.test(text.slice(end + all.length))
    // An empty line, or a numbered list, starts something new.
    if (!alone && (/\n[ \t]*\r?\n/.test(gap) || (newLine && /^\d{1,2}[.)]$/.test(run)))) return end
    if (!suspicious(run, alone)) return end
    end += all.length
  }
}

// What may stand before a key inside the same run, such as KEY= or an open
// quote. Anything else in front of it counts as part of the secret.
const clearStart =
  /^(?:https?:\/\/[^\s@]*[?&][\w-]+=|["'`([{<“‘]*(?:[A-Z][A-Z0-9_]*|[\w.-]*(?:key|token|secret|password|passcode|auth|authorization|bearer))["']?[:=]["'`]?|["'`([{<“‘]+)$/
const closing = { '"': '"', "'": "'", '`': '`', '“': '”', '‘': '’' }

function spot(text, at, reach = at) {
  let from = at
  while (from > 0 && /\S/.test(text[from - 1])) from--
  let end = Math.max(at, reach)
  while (end < text.length && /\S/.test(text[end])) end++
  const head = text.slice(from, at)
  const clear = !head || clearStart.test(head)
  const start = clear ? at : from
  let value = text.slice(start, end)
  let unsure = /\s/.test(value) || another.test(value.slice(1))
  const close = clear && closing[head.at(-1)]
  if (close) {
    const last = value.lastIndexOf(close)
    // Without its closing quote, the secret goes on after the space.
    if (last < 1 || /\w/.test(value.slice(last + 1))) unsure = true
    else value = value.slice(0, last)
    if (value.includes(close)) unsure = true
  } else if (clear && !/\bpass\w*[ \t]*(?::|=|\bis\b)[ \t]*$/i.test(text.slice(0, at)))
    // No key ends like a sentence. A password can.
    value = value.replace(/[.,;:!?"'`”’)\]}>]+$/, '')
  const far = secretEnd(text, end)
  return { start, end, far, value, unsure: unsure || far > end }
}

// Typing a key by hand reaches a recognisable shape only near its end.
const started = new RegExp('(?:^|[^\\w-])' + prefix + '\\S*$', 'i')
const startedInLink = new RegExp('(?:[=:]' + prefix + '|/' + prefix + '[\\w-]{6,}$)', 'i')
const address = /^["'“‘([<]*(?:[a-z][a-z\d+.-]*:\/\/|(?:[\w-]+\.)+[a-z]{2,}\/)/i
/** Whether a last word may be a key or sign-in link that isn't finished. */
export function unfinishedSecret(run) {
  run = visible(run)
  if (address.test(run))
    return (
      startedInLink.test(run) ||
      /:\/\/[^\s/:@]*:(?!\d*(?:[/?#]|$))/.test(run) ||
      /[?&#](?:[\w-]*[_-])?(?:(?:api|access|secret|private|subscription)[_-]?key|token|secret|password|passwd|jwt|credential|amz-signature)=/i.test(run)
    )
  if (started.test(run)) return true
  const [long] = /(?<!\w)\w{33,}$/.exec(run) ?? []
  // A commit or checksum is not a secret.
  return !!long && /\d/.test(long) && /[a-z]/i.test(long) && !/^[\da-f]{33,40}$/i.test(long)
}

// A long code of no known shape, with a word beside it that says what it is:
// "here's the key for Stripe: 9f8e…" or "9f8e… is the API secret". Only what
// the owner types is read this way. Apps and tools name their ids "key" too.
const cue =
  /\b(?:keys?(?![ \t]+(?:points?|takeaways?|things?|words?|parts?|features?|dates?|people|person|accounts?|customers?|results?|findings?|messages?|ideas?|steps?|reasons?|differences?|factors?|roles?|numbers?|figures?|stats?|details?|facts?|changes?|updates?|lessons?|priorit(?:y|ies)|goals?|areas?|topics?|items?|risks?|decisions?|questions?|metrics?|moments?)\b)|tokens?(?![ \t]+(?:counts?|limits?|usage|budgets?)\b)|secrets?|credentials?|creds|pass(?:word|code|phrase)s?)\b/i
const coded = /(?:^|[^\w/.=@-])([A-Za-z\d_-]{24,200})(?![\w-]|\.[a-z\d]{2,5}\b|@)/g
// A code mixes letters and digits all through. A name such as "summer2026",
// "blue-mug-12oz-set-of-4" or "report_2026_final_v2" keeps them apart.
const identifier = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
function jumbled(run) {
  if (identifier.test(run)) return true
  let turns = 0
  for (const piece of run.split(/[_-]/)) {
    turns += (piece.match(/\d(?=[a-z])|[a-z](?=\d)/gi) ?? []).length
    if (piece.length >= 16 && /\d/.test(piece) && !/^(?:[a-z]+\d{0,4}|\d{1,4}[a-z]*)$/i.test(piece)) return true
  }
  return turns >= 4
}
// "key=hunter22" in a sentence. In a link, key= is made to be shared.
const keyPair = /(?<![\w?&#./-])key[ \t]*=[ \t]*["'`]?((?=[^\s"'`]{0,200}\d)(?=[^\s"'`]{0,200}[a-z])[^\s"'`]{8,})/gi
// With an explicit order, product or ticket label, a physical key or
// a bug description is not a credential cue. Keep every other cue, even
// on the same line, and never exempt a code just because it has a label.
const itemLabel = /\b(?:order|package|parcel|tracking|sku|product|ticket|issue)(?:[ \t]+(?:id|number|code))?[ \t]*[:#]?[ \t]*$/i
const itemWords = /\b(?:key[ \t]+(?:lime|chains?|rings?|fobs?|issues?)|spare[ \t]+keys?(?=[ \t]+(?:is |are )?in (?:the )?(?:package|parcel)\b)|password[ \t]+(?:form|page|screen)[ \t]+(?:bug|issue))\b/gi
/** Where such codes start in the owner's own words. */
function cuedKeys(text) {
  const found = []
  for (const { 0: all, 1: run, index } of text.matchAll(coded)) {
    const at = index + all.length - run.length
    const before = text.slice(Math.max(0, at - 90), at)
    if (!jumbled(run) || /^0x[\da-f]{40}$/i.test(run)) continue
    // A commit or checksum is not a secret.
    if (/^[\da-f]+$/i.test(run) && /\b(?:commit|sha\d*|hash|checksum|revision|rev|build)\W{0,3}$/i.test(before)) continue
    const lead = itemLabel.test(before) ? before.replace(itemWords, ' ') : before
    if (cue.test(lead) || cue.test(text.slice(at + run.length, at + run.length + 60))) found.push(at)
  }
  for (const { 0: all, 1: value, index } of text.matchAll(keyPair)) found.push(index + all.length - value.length)
  return found
}

/**
 * Every key recognised by its own shape, in order. With `typed`, for the
 * owner's own message, also a long code that only the words around it name.
 */
export function keySpots(text, { typed } = {}) {
  const found = []
  const add = (at, reach = at, unsure = false) => {
    if (found.some((s) => at < s.end && reach >= s.start)) return
    const next = spot(text, at, reach)
    found.push({ ...next, unsure: next.unsure || unsure })
  }
  for (const m of text.matchAll(signedLink)) add(m.index, m.index + m[0].length)
  for (const m of text.matchAll(keyedLink)) add(m.index, m.index + m[0].length)
  for (const m of text.matchAll(hookLink)) add(m.index, m.index + m[0].length)
  for (const { 0: all, 1: run, index } of text.matchAll(shaped))
    // "sk-learn/docs-page" is not a key.
    if (standard.test(run) || /^[\w-]{64}$/.test(run) || /[A-Z\d!#$%^&*+=~|@]/.test(run.slice(4)))
      add(index + all.length - run.length)
  for (const { 0: all, 1: first, 2: next, index } of text.matchAll(brokenStart)) {
    const end = index + all.length
    const line = text.slice(end).trimStart().split(/[\r\n]/, 1)[0].trim()
    if (first.length + next.length >= 14 && suspicious(next, line === next)) add(end - first.length, end, true)
  }
  for (const { 0: all, 1: run, index } of text.matchAll(brokenLong))
    if (/\d/.test(run) && run.replace(/\s/g, '').length === 64)
      add(index + all.length - run.length, index + all.length, true)
  if (typed === true) for (const at of cuedKeys(text)) add(at)
  return found.sort((a, b) => a.start - b.start)
}

const joining = /\b(?:the|a|an|to|and|or|is|are|was|of|in|for|it|my|me|we|you|i|can|please|this|that|with|on|not)\b/i
/** A secret on the line below "my password is". Runs to the end of that line. */
export function secretBelow(text) {
  for (const m of [...text.matchAll(introduced), ...text.matchAll(heading)]) {
    const start = m.index + m[0].length
    const line = /^[^\r\n]*/.exec(text.slice(start))[0].trimEnd()
    const [run] = line.split(/\s/, 1)
    const word = run.replace(/[.,!?]+$/, '')
    // "Sunshine thanks" is still a word alone, and so is "Sunshine. Can you …".
    const alone = run === line.replace(/[ \t,]+(?:thanks|thank you|please|pls|thx)[.!]*$/i, '') || (!m[1] && /\w[.]$/.test(run))
    // In a list such as "Password, Security, Billing" the next one is no secret.
    const lone = alone && (!m[1] || /^\s*(?:$|\n\s*\n|thank|please)/i.test(text.slice(start + line.length)))
    // Under "password:", words that don't form a sentence are a passphrase.
    const phrase = !m[1] && /\s/.test(line) && !joining.test(line) && !plainTalk(line)
    const odd = phrase || /^["“‘]/.test(line) || (lone && /^[a-z]+$/i.test(word) && !courtesy.test(word))
    if (!suspicious(run, run === line) && !odd) continue
    if (m[1] && (state.test(run) || (!alone && !odd && plainWord(run)))) continue
    const end = start + line.length
    const far = secretEnd(text, end)
    const kind = m[1] ?? new RegExp(kinds, 'i').exec(m[0])[0]
    const index = m.index + m[0].indexOf(kind)
    return { index, kind, start, end, far, value: line, login: /^(?:pass|pwd?)/i.test(kind), below: true, unsure: far > end }
  }
}

export function chatSecret(text, options) {
  if (typeof text !== 'string') return
  // Copied text often has spaces that only look ordinary.
  const raw = visible(text).replace(/[\u00a0\u2000-\u200a\u202f\u3000]/g, ' ').replace(/(?<![ \t])[ \t]+$/gm, '').trim()
  const everything = { value: raw, multiple: true }
  const keys = keySpots(raw, { typed: options?.typed === true })
  const pair = assignment.exec(raw)
  if (keys.length > 1 || /-----BEGIN [^-]*PRIVATE KEY(?: BLOCK)?-----/.test(raw)) return everything
  const [key] = keys
  if (pair && (key || /(?:KEY|TOKEN|SECRET|PASSWORD|PASSCODE|CREDENTIAL|AUTH)/.test(pair[1]))) {
    if (raw !== pair[0]) return everything
    return { variable: pair[1], value: pair[2].replace(/^(['"])(.*)\1$/, '$2') }
  }
  if (key) {
    const { start, end, value, unsure } = key
    const remainder = (raw.slice(0, start) + raw.slice(end)).trim()
    if (unsure || named.test(remainder) || embedded.test(remainder) || /\bBearer\s+\S+/i.test(remainder))
      return everything
    const variable = formats.find(([pattern]) => pattern.test(value))?.[1]
    return { variable, value, remainder, automatic: !!variable && exact.test(value) }
  }
  const said = spokenSecret(raw)
  if (embedded.test(raw) && !said?.kind) return everything
  if (!said) return
  if (said.unsure) return { ...everything, ...(said.value && { value: said.value, login: said.login }) }
  const { value, login } = said
  return { value, login, multiple: !!said.below || /[\r\n]/.test(raw) }
}

// Shared by the composer and worker. Only owner input goes through this
// detector. A provider reply can never write to the vault.
export function stripeKeyName(value) {
  if (/^sk_(?:live|test)_[\w-]+/i.test(value)) return 'STRIPE_SECRET_KEY'
  if (/^rk_(?:live|test)_[\w-]+/i.test(value)) return 'STRIPE_RESTRICTED_KEY'
}
const pasteFormats = [
  [/^ak_/i, 'COMPOSIO_API_KEY'],
  [/^(?:github_pat_|gh[pousr]_)/i, 'GITHUB_TOKEN'],
  [/^xox[baprs]-/i, 'SLACK_TOKEN'],
  [/^sk-ant-/i, 'ANTHROPIC_API_KEY'],
  [/^AIza/, 'GOOGLE_API_KEY'],
  [/^rgwh_/, 'WEBHOOK_SECRET'],
]
const tokens =
  /(?:^|[^\w-])((?:ak_|sk[-_]|rk_(?=(?:live|test)_)|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA|rgwh_)[\w-]{10,}(?:[./+][\w/+\-]+)*={0,2})(?![\w-])/gi
const pairs =
  /(?:^|[\s;&|`'"(])(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]{1,79})[ \t]*=[ \t]*(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s;&|"'`)]+))/g
const secretName = /(?:KEY|TOKEN|SECRET|PASSWORD|PASSCODE|PASSWD|CREDENTIAL|AUTH)/i
// Where a self-hosted service lives. Kept with its key, though not a secret.
const addressName = /^POSTIZ_API_URL$/i
const labeled =
  /\b(api[ _-]?key|access[ _-]?token|client[ _-]?secret|token|secret|password|passcode|passwd)\b[ \t]*(:|=|is\b)[ \t]*["'`]?([^\s"'`]+)/gi
const bearer = /\bBearer[ \t]+([^\s"'`]{12,})/gi
const opaque = /(?:^|[^\w/.=-])([A-Za-z0-9_-]{24,200}|eyJ[\w-]+\.[\w-]+\.[\w-]+)(?![\w-])/g
// A login token gives itself away by its shape, so it needs no cue word.
const jwt = /(?<![\w-])eyJ[\w-]{7,}\.eyJ[\w-]{7,}\.[\w-]{10,}(?![\w-])/g
const variableAsked = /^[A-Za-z_][A-Za-z0-9_]{1,79}$/
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const pasteCue = /\b(?:key|token|secret|credential|password|api)s?\b/i
const example = /^(?:\$|<|\{|\[|your[_-]|my[_-]|x{3,}|\.{3}|\*+|placeholder|example$)/i
// A login's name may have spaces: [Amazon login saved in Vault].
const placeholder = /\[[^\[\]\r\n]{1,96} saved in Vault\]/g
const privateKey = /-----BEGIN [^-]*PRIVATE KEY-----/
// "The password is wrong" describes one. "My password is hello" gives it away.
const describes =
  /^(?:wrong|incorrect|right|correct|expired|weak|strong|missing|required|invalid|valid|needed|optional|different|same|old|new|changed|reset|unknown|empty|blank|hidden|safe|secure|compromised|working|broken|fine|okay|saved|stored|encrypted|gone|lost|set|there|here|this|that|what|long|short|good|bad|protected|private|public|secret|enough|next|important)$/i
const mixed = (s) => /\d/.test(s) && /[a-z]/i.test(s)

const filler = new Set(
  'a an the my our your this that these new old api key token secret password access client env environment its it here heres is for to with and same another following only service account app from of in on test live prod production'.split(
    ' ',
  ),
)
// "connect to Postiz. Here's my API key: …" and "… is my Stripe key"
function service(text, start, end) {
  const find = (part, patterns, last) => {
    const names = patterns
      .flatMap((pattern) => [...part.matchAll(pattern)])
      .filter((m) => !filler.has(m[1].toLowerCase().replace(/['’]s$/, '')))
      .sort((a, b) => a.index - b.index)
    return (last ? names.at(-1) : names[0])?.[1]
  }
  const owner = /\b([A-Za-z][A-Za-z0-9.]{1,30})(?:['’]s)?[ \t]+(?:api[ _-]?)?(?:key|token|secret|password|credentials?)\b/gi
  const target =
    /\b(?:connect(?:ing|ed)?(?: me| us)?(?: to| with)?|hook up|set up|add|use|for|into|to)[ \t]+(?:my |our |the )?([A-Za-z][A-Za-z0-9.]{1,30})/gi
  const name =
    find(text.slice(Math.max(0, start - 200), start), [owner, target], true) ??
    find(text.slice(end, end + 120), [owner, target], false)
  return name
    ?.replace(/\.(?:com|io|ai|dev|app|co|so)$/i, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()
}

// A pasted key stands by itself on its line. A long id inside a sentence is not one.
const lone = (text, at, value) => {
  const stop = text.indexOf('\n', at)
  const line = text.slice(text.lastIndexOf('\n', at - 1) + 1, stop < 0 ? undefined : stop)
  return line.trim().replace(/^["'`]+|["'`.,]+$/g, '') === value
}
// MAX_OUTPUT_TOKENS= and AUTHOR= are settings. A key's name ends in what it is.
const keyName = /(?:^|_)(?:KEY|TOKEN|SECRET|PASSWORD|PASSCODE|PASSWD|CREDENTIALS?|PAT)$/
// What a bot asked the owner to send: "paste it here as TWENTY_API_KEY=the key".
export const askedIn = (text) =>
  typeof text === 'string'
    ? [...new Set([...text.matchAll(/(?<![\w-])([A-Z][A-Z0-9_]{2,79})=/g)].map((m) => m[1]))].filter((name) => keyName.test(name)).slice(-8)
    : []
// The variable names a bot just asked the owner for. Anything odd is ignored.
const askedNames = (asked) =>
  Array.isArray(asked) && asked.length <= 8 && asked.every((n) => typeof n === 'string' && variableAsked.test(n))
    ? [...new Set(asked.map((n) => n.toUpperCase()))]
    : []

// Every distinct secret in a message, with the best name RGOS can give it.
export function findSecrets(input, asked) {
  if (typeof input !== 'string' || !input) return []
  const names = askedNames(asked)
  // Saved references are not secrets. Keep offsets stable for naming.
  const text = input.replace(placeholder, (s) => ' '.repeat(s.length))
  const found = new Map()
  const add = (value, start, variable, kind = 'API_KEY') => {
    const known = found.get(value)
    if (known) {
      if (variable && !known.named) Object.assign(known, { variable, named: true })
      return
    }
    const guess = service(text, start, start + value.length)
    found.set(value, {
      value,
      variable: variable ?? (guess && /^[A-Z_]/.test(guess) ? guess + '_' + kind : undefined),
      named: !!variable,
      kind,
    })
  }
  for (const m of text.matchAll(pairs)) {
    const value = m[2] ?? m[3] ?? m[4]
    if (!value.trim()) continue
    const at = m.index + m[0].lastIndexOf(value)
    if (addressName.test(m[1])) {
      if (/^https:\/\//i.test(value)) add(value, at, m[1].toUpperCase())
    } else if (secretName.test(m[1]) && value.length >= 6 && !example.test(value)) add(value, at, m[1].toUpperCase())
  }
  for (const m of text.matchAll(tokens)) {
    const variable = stripeKeyName(m[1]) ?? pasteFormats.find(([pattern]) => pattern.test(m[1]))?.[1]
    add(m[1], m.index + m[0].indexOf(m[1]), variable)
  }
  for (const m of text.matchAll(bearer))
    if (!example.test(m[1])) add(m[1], m.index + m[0].lastIndexOf(m[1]), undefined, 'TOKEN')
  for (const m of text.matchAll(labeled)) {
    const password = /^pass/i.test(m[1])
    const value = m[3].replace(/[.,;:!?)\]]+$/, '')
    const alone = text.trim() === m[0].trim() && m[2] !== 'is' && value.length >= 4
    const rest = text.slice(m.index + m[0].length)
    const told = m[2].toLowerCase() === 'is' && value.length >= 4 && !describes.test(value) && /^["'`]?[ \t]*(?:[.!,;]?[ \t]*(?:\n|$))/.test(rest)
    const strong = password
      ? told || (value.length >= 6 && /[\d\W_]/.test(value))
      : value.length >= 12 && mixed(value)
    // "Bearer …" was handled above. A web address is not a secret.
    if ((alone || strong) && !example.test(value) && !/^(?:bearer|https?:)/i.test(value))
      add(value, m.index + m[0].lastIndexOf(value), undefined, password ? 'PASSWORD' : /token/i.test(m[1]) ? 'TOKEN' : 'API_KEY')
  }
  for (const m of text.matchAll(jwt)) add(m[0], m.index)
  for (const m of text.matchAll(opaque)) {
    const at = m.index + m[0].indexOf(m[1])
    const near = text.slice(Math.max(0, at - 90), at) + ' ' + text.slice(at + m[1].length, at + m[1].length + 60)
    // After a bot asks for a key a bare token is one, unless it is plainly an id, a file or part of a link.
    const expected = () =>
      names.length > 0 &&
      // Long and mixed like a key, not a commit hash, and sent with hardly a word around it.
      m[1].length >= 32 &&
      (!/^[0-9a-f]+$/i.test(m[1]) || [32, 64].includes(m[1].length)) &&
      text.length - m[1].length <= 80 &&
      !uuid.test(m[1]) &&
      !/^\.[A-Za-z0-9]/.test(text.slice(at + m[1].length)) &&
      !/:\/\/\S*$/.test(text.slice(0, at)) &&
      lone(text, at, m[1])
    if (mixed(m[1]) && (m[1].length === 64 || pasteCue.test(near) || expected())) add(m[1], at)
  }
  // Keep the longest match where one value contains another.
  const all = [...found.values()]
  const secrets = all.filter((a) => !all.some((b) => b !== a && b.value.length > a.value.length && b.value.includes(a.value)))
  nameAsAsked(secrets, names)
  return secrets
}
// A lone unnamed secret is the one the bot asked for.
function nameAsAsked(secrets, names) {
  const unnamed = secrets.filter((s) => !s.named)
  if (unnamed.length !== 1) return
  const [secret] = unnamed
  let matches = names
  if (names.length > 1) {
    // The guessed service picks between several names.
    const guess = secret.variable?.slice(0, -secret.kind.length - 1)
    matches = guess ? names.filter((n) => n.startsWith(guess + '_')) : []
  }
  // A name already written out for another value would be overwritten.
  if (matches.length !== 1 || secrets.some((s) => s.named && s.variable === matches[0])) return
  Object.assign(secret, { variable: matches[0], named: true })
}
export const hasSecret = (text, asked) =>
  typeof text === 'string' && (privateKey.test(text) || findSecrets(text, asked).length > 0 || protectedText(text))
// A pasted list of NAME=value lines, such as an .env file: every secret in it is
// named, so all of them can be saved at once.
export function keyLines(text) {
  if (typeof text !== 'string' || privateKey.test(text)) return false
  const lines = [...text.matchAll(/^[ \t]*(?:export[ \t]+)?[A-Za-z_]\w*[ \t]*=[ \t]*(\S.*)/gm)]
  if (lines.length < 2) return false
  const found = findSecrets(text)
  // A value that would be cut short at a ; or & is not saved this way.
  const cut = lines.some(([, value]) =>
    found.some((s) => value.startsWith(s.value) && /^(?:[;&|"'`()]|[ \t]+\S)/.test(value.slice(s.value.length))),
  )
  return !cut && found.length >= 2 && found.every((s) => s.named)
}
export const hasPrivateKey = (text) => typeof text === 'string' && privateKey.test(text)
export const savedReference = (variable) => '[' + variable + ' saved in Vault]'

// The older chat guard also covers short passwords, passphrases and
// ambiguous boundaries. Ignore references already substituted by Vault,
// but never discard the rest of the owner's message.
export function protectedText(text) {
  if (typeof text !== 'string') return false
  const raw = text.replace(/(?:(?:export\s+)?[A-Za-z_]\w*\s*=\s*|(?:api[ _-]?key|password|access[ _-]?token|token|passcode|secret)\s*[:=]\s*)?["'`]?\[[^\[\]\r\n]{1,96} saved in Vault\]["'`]?/gi, 'saved')
  if (/^(?:I think )?(?:the |my )?(?:password|token|key) is (?:incorrect|wrong|expired|missing|invalid|unavailable)[.!]?$/i.test(raw)) return false
  if (/^(?:export\s+)?[A-Z_]\w*=your_(?:api_)?(?:token|key|password)$/i.test(raw)) return false
  if (/^the secret is to [a-z]+(?: [a-z]+){1,5}[.!]?$/i.test(raw)) return false
  return !!chatSecret(raw, { typed: true })
}
