// Shared by the owner picker and the worker. Only names and descriptions belong in the UI.
export const MAX_BYTES = 65536

const catalog = new Map()
const aliases = new Map()
function known(name, purpose, alternatives = [], suggestion, review = false) {
  catalog.set(name, Object.freeze({ purpose, ...(suggestion && { suggestion }), ...(review && { review }) }))
  for (const variant of [name, ...alternatives]) aliases.set(variant, name)
}

// Keep distinct consumers separate. In particular, Grok is not Groq, a Page ID is
// not an Instagram ID, and the two YouTube features expect different names.
known('GROQ_API_KEY', 'Script Writer generation with Groq', ['GROQ_KEY', 'GROQ_APIKEY', 'GROQ_TOKEN'], 'Script Writer')
known('COMPOSIO_API_KEY', 'Connected apps through Composio', ['COMPOSIO_KEY', 'COMPOSIO_APIKEY'])
known('META_BD_TOKEN', 'Instagram Business Discovery research', ['META_BUSINESS_DISCOVERY_TOKEN', 'META_BD_ACCESS_TOKEN', 'IG_BD_TOKEN', 'INSTAGRAM_BUSINESS_DISCOVERY_TOKEN'], 'Trend Analyst')
known('META_IG_USER_ID', 'Professional Instagram account for Business Discovery', ['IG_USER_ID', 'INSTAGRAM_USER_ID', 'META_INSTAGRAM_USER_ID'], 'Trend Analyst')
known('META_SYSTEM_USER_TOKEN', 'Older Radar collector', ['META_SYSTEM_USER_ACCESS_TOKEN', 'FB_SYSTEM_USER_TOKEN'], 'Trend Analyst')
known('RGOS_INSTAGRAM_TOKEN', 'Rhare Instagram reader', ['RGOS_INSTAGRAM_ACCESS_TOKEN'])
known('RGOS_INSTAGRAM_ACCESS', 'Instagram reader permissions. Check the account and bot list first.', [], undefined, true)
known('YT_API_KEY', 'Older Radar YouTube tests', ['YT_APIKEY'])
known('YOUTUBE_API_KEY', 'Rhare YouTube reader', ['YOUTUBE_DATA_API_KEY', 'YOUTUBE_KEY', 'YOUTUBE_APIKEY'])
known('VERCEL_TOKEN', 'Vercel previews and deployments', ['VERCEL_API_TOKEN', 'VERCEL_ACCESS_TOKEN'], 'CTO 1')
known('CLOUDFLARE_API_TOKEN', 'Cloudflare hosting and DNS', ['CF_API_TOKEN', 'CLOUDFLARE_TOKEN'], 'CTO 1')
known('GODADDY_TOKEN', 'GoDaddy DNS changes', ['GODADDY_PAT', 'GODADDY_API_TOKEN'], 'CTO 1')
known('CLERK_SECRET_KEY', 'Portal sign-in on the server')
known('CLERK_PUBLISHABLE_KEY', 'Portal sign-in in the browser', ['NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY'])
known('CLERK_JWT_KEY', 'Portal sign-in verification')
known('KV_REST_API_URL', 'Portal record storage address. Verify the destination first.', ['UPSTASH_REDIS_REST_URL'], undefined, true)
known('KV_REST_API_TOKEN', 'Portal record storage access', ['UPSTASH_REDIS_REST_TOKEN'])
known('LEADS_DATABASE_URL', 'Postgres leads database. Verify the destination first.', ['POSTGRES_URL', 'DATABASE_URL'], undefined, true)
known('BLOB_READ_WRITE_TOKEN', 'Portal media uploads and delivery')
known('RHARE_TOKEN_ENC_KEY', 'Owner only. Changing this can lock you out of saved social connections.', [], undefined, true)
known('META_IG_APP_ID', 'Instagram and Facebook client connections')
known('META_IG_APP_SECRET', 'Instagram and Facebook client authorization')
known('META_PUBLISH_CONFIG_ID', 'Meta publishing configuration')
known('GOOGLE_CLIENT_ID', 'YouTube channel connections', ['GOOGLE_OAUTH_CLIENT_ID'])
known('GOOGLE_CLIENT_SECRET', 'YouTube channel authorization', ['GOOGLE_OAUTH_CLIENT_SECRET'])
known('TIKTOK_CLIENT_KEY', 'TikTok client connections')
known('TIKTOK_CLIENT_SECRET', 'TikTok client authorization')
known('STUDIO_BOX_TOKEN', 'Studio bridge access')
known('STUDIO_BASE_URL', 'Studio server address. Verify the destination first.', [], undefined, true)
known('RHARE_SCRIPT_TOKEN', 'Writer delivery')
known('RHARE_SCRIPT_AGENT_TOKENS', 'Server-only list of writer token digests', [], undefined, true)
known('CLIENT_OPS_ADMIN_TOKEN', 'Owner-only client operations reader', [], undefined, true)
known('STRIPE_RESTRICTED_KEY', 'Stripe paid onboarding')
known('STRIPE_WEBHOOK_SECRET', 'Stripe onboarding events')
known('CAL_WEBHOOK_SECRET', 'Cal.com booking updates', ['CALCOM_WEBHOOK_SECRET'])
known('LEADS_HASH_SALT', 'Private lead matching. Keep this stable.', [], undefined, true)
known('DISCORD_LEADS_WEBHOOK_URL', 'Discord lead alerts. Verify the channel first.', [], undefined, true)
known('DISCORD_WELCOME_WEBHOOK_URL', 'Discord welcome alerts. Verify the channel first.', [], undefined, true)
known('RHARE_DISCORD_WEBHOOK_URL', 'Discord operations alerts. Verify the channel first.', [], undefined, true)
known('LEADS_FOLLOWUP_MAILER_URL', 'Lead follow-up mailer. Verify the destination first.', [], undefined, true)
known('LEADS_FOLLOWUP_MAILER_SECRET', 'Lead follow-up email access')
known('RHARE_ALERT_MAIL_URL', 'Team alert mailer. Verify the destination first.', [], undefined, true)
known('RHARE_ALERT_MAIL_SECRET', 'Team alert email access')
known('RHARE_ALERT_TEAM_EMAIL', 'Team alert mailbox. Verify the recipient first.', [], undefined, true)
known('ELEVENLABS_API_KEY', 'Optional paid transcription', ['ELEVEN_LABS_API_KEY', 'XI_API_KEY'])
known('GEMINI_API_KEY', 'Optional video analysis', ['GEMINI_KEY'])
known('POSTIZ_API_KEY', 'Postiz publishing access. Check the server address first.', ['POSTIZ_KEY'], undefined, true)
known('POSTIZ_API_URL', 'Postiz can send its key here. Verify the HTTPS address yourself first.', [], undefined, true)
known('META_ACCESS_TOKEN', 'Legacy Meta QA tests', [], undefined, true)
known('INSTAGRAM_BUSINESS_ACCOUNT_ID', 'Legacy Instagram QA account', [], undefined, true)
known('FACEBOOK_PAGE_ID', 'Legacy Facebook QA page', ['FB_PAGE_ID'], undefined, true)
known('VERCEL_OLD_TOKEN', 'Old Vercel tool. Prefer a new limited token.', [], undefined, true)
known('RHARE_DU_ADMIN_PASSWORD', 'Old dashboard login. Leave the old tool off.', [], undefined, true)

export function canonicalKey(name) {
  if (!/^[A-Za-z_][\w-]{0,79}$/.test(name)) return name
  return aliases.get(name.toUpperCase().replaceAll('-', '_')) ?? name
}

export function describeKey(name) {
  return catalog.get(canonicalKey(name))
}

// Never forward parser errors. JSON.parse in particular can quote the input.
function invalid() {
  throw new Error('Check the key file. Use unique names and one nonempty, single-line value per name.')
}

// Names are visible to bots once saved, so check the source and canonical names
// against every value, including ones the owner might exclude from the import.
const resemblesKey = /\d{13}|[A-Za-z0-9]{48}|^(?:(?:ak|sk|gh[pousr]|github_pat|xox[baprs]|gsk|rk_live|rk_test|whsec|rgwh)_|AIza|AKIA|EAA)[A-Za-z0-9_]{10,}/i
const forbidden = /(?:^|_)(?:COOKIES?|SESSION(?:_?(?:ID|TOKEN|KEY))?|RECOVERY(?:_?(?:CODES?|KEY|PHRASE))?|BACKUP_?CODES?|SEED_?PHRASE|(?:SIGNING|PRIVATE|MASTER|SEAL)_?KEY|VAULT_?(?:MASTER_?)?KEY)(?:_|$)/i

export function validateKeys(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 100) invalid()
  const seen = new Set()
  const labels = []
  for (const row of rows) {
    const { name, value, source = name } = row ?? {}
    if (
      typeof name !== 'string' || !/^[A-Za-z_]\w{0,79}$/.test(name) ||
      typeof source !== 'string' || !/^[A-Za-z_][\w-]{0,79}$/.test(source) ||
      canonicalKey(source) !== name || seen.has(name.toUpperCase()) ||
      resemblesKey.test(name) || resemblesKey.test(source) || forbidden.test(name) ||
      /^(?:__proto__|constructor|prototype|CODEX_TOKEN|GOOGLE_SERVICE_ACCOUNT_JSON|VERCEL_OIDC_TOKEN)$/i.test(name) ||
      typeof value !== 'string' || value.length > 8192 || !value.trim() ||
      /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]|-----BEGIN [^-\n]*PRIVATE KEY-----/iu.test(value)
    ) invalid()
    seen.add(name.toUpperCase())
    labels.push(source, name)
  }
  for (const { value } of rows) {
    const compact = value.replace(/\s+/g, '').toLowerCase()
    if (labels.some(label => label.includes(value) ||
        (compact.length >= 4 && label.toLowerCase().includes(compact)))) invalid()
  }
}

// A flat object only. Read one pair at a time so duplicate names (including
// escaped duplicates) cannot be overwritten before validation. Keep long IDs exact.
function jsonPairs(text) {
  const string = /"(?:[^"\\\x00-\x1f]|\\.)*"/y
  const number = /0|[1-9]\d*/y
  const space = /[ \r\n\t]*/y
  let offset = 0
  function token(pattern) {
    pattern.lastIndex = offset
    const match = pattern.exec(text)
    if (!match) invalid()
    offset = pattern.lastIndex
    return match[0]
  }
  function next() {
    token(space)
    return text[offset++]
  }
  if (next() !== '{') invalid()
  const pairs = []
  while (true) {
    token(space)
    const name = JSON.parse(token(string))
    if (next() !== ':') invalid()
    token(space)
    const value = text[offset] === '"' ? JSON.parse(token(string)) : token(number)
    pairs.push([name, value])
    const end = next()
    if (end === '}') break
    if (end !== ',' || pairs.length >= 100) invalid()
  }
  token(space)
  if (offset !== text.length) invalid()
  return pairs
}

const assignment = /^(?:export[ \t]+)?([A-Za-z_][\w-]*)[ \t]*=[ \t]*/
function envPair(line) {
  const match = assignment.exec(line)
  if (!match) invalid()
  const raw = line.slice(match[0].length)
  // No evaluation, shell expansion or multiline syntax. A # inside a
  // token is literal. Quote a value that needs spaces or a leading #.
  const quoted = /^("(?:[^"\\]|\\.)*"|'[^']*')[ \t]*(?:#.*)?$/.exec(raw)
  let value
  if (quoted) {
    value = raw[0] === '"' ? JSON.parse(quoted[1]) : quoted[1].slice(1, -1)
  } else {
    const comment = raw.search(/[ \t]#/)
    value = comment === -1 ? raw : raw.slice(0, comment).trimEnd()
    if (/^#|[\s'"]/.test(value)) invalid()
  }
  return [match[1], value]
}

function csvPair(line) {
  // Exactly two cells, with CSV double-quote escaping. Never split quoted commas.
  const cell = /[ \t]*(?:"((?:[^"]|"")*)"|([^",]*))[ \t]*/y
  function read() {
    const match = cell.exec(line)
    if (!match) invalid()
    return match[1] === undefined ? match[2].trim() : match[1].replaceAll('""', '"')
  }
  const name = read()
  if (line[cell.lastIndex++] !== ',') invalid()
  const value = read()
  if (cell.lastIndex !== line.length) invalid()
  return [name, value]
}

function linePairs(text) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const first = lines.find(line => !line.startsWith('#'))
  if (!first) invalid()
  if (assignment.test(first)) return lines.filter(line => !line.startsWith('#')).map(envPair)
  const pairs = lines.map(csvPair)
  // A reversed CSV would put its first column on the screen.
  if (pairs.some(([name, value]) => !describeKey(name) && describeKey(value))) invalid()
  const header = /^(?:name|key|variable)$/i
  if (/^value$/i.test(pairs[0][0]) && header.test(pairs[0][1])) invalid()
  if (header.test(pairs[0][0]) && /^value$/i.test(pairs[0][1])) pairs.shift()
  return pairs
}

export function parseKeys(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > MAX_BYTES) invalid()
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\p{Cf}\p{Zl}\p{Zp}]|\r(?!\n)/u.test(text)) invalid()
    const pairs = text.trimStart().startsWith('{') ? jsonPairs(text) : linePairs(text)
    const rows = pairs.map(([source, value]) => ({ name: canonicalKey(source), source, value }))
    validateKeys(rows)
    return rows
  } catch {
    invalid()
  } finally {
    // Some engines keep the most recent match and its complete input.
    /(?:)/.test('')
  }
}
