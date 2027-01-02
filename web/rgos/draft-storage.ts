// Recovery content never enters the chat snapshot or localStorage. The key
// exists only in memory on the device. The hosted owner gets the same one after
// a restart. A paired phone gets a new key each time.
import { models, request } from './client'
import { fileIssue, savedInDraft } from './attachment-limits'
import type { Draft } from './chat'
import type { PendingFile } from './media'

type Locked = { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer | Blob }
// The owner tag names the login, not the key. Only a hosted worker sends one.
export type Vault = { scope: string; key: CryptoKey; owner?: string }
export type Slot = {
  id: string
  scope: string
  thread: string
  revision: string
  modified: number
  parts: string[]
  size: number
}
type RecordRow = Slot & Locked
type FileInfo = { key: string; name: string; type: string; size: number; lastModified: number }
type Serialized = Omit<Draft, 'files' | 'sending' | 'error'> & { files: FileInfo[] }
const utf8 = new TextEncoder()
const identity = () => crypto.randomUUID()
const mib = 1024 ** 2
const full = 'Draft storage is full. Resume or discard an older draft to make space.'
const unavailable = 'Draft storage is unavailable. Check browser storage and free space.'
const conflict = 'This draft changed in another tab. Reopen the chat to see its latest copy.'
export class ChangedDraft extends Error {
  constructor() {
    super(conflict)
  }
}
const corrupted = 'This copy is damaged or belongs to another session. It can’t be restored.'
const validId = (x: unknown): x is string => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(x)
function check(value: unknown, problem = corrupted): asserts value {
  if (!value) throw Error(problem)
}

export async function unlock(csrf: string): Promise<Vault> {
  const value = await request<{ scope: string; key: string; owner?: string }>(
    '/api/draft-recovery',
    { action: 'unlock' },
    csrf,
  )
  check(validId(value.scope) && /^[0-9a-f]{64}$/.test(value.key), unavailable)
  const raw = Uint8Array.from(value.key.match(/../g)!, (v) => parseInt(v, 16))
  try {
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
    return { scope: value.scope, key, owner: value.owner }
  } finally {
    raw.fill(0)
  }
}

function context(slot: Slot, file?: string) {
  return utf8.encode(
    JSON.stringify([
      slot.scope,
      slot.thread,
      slot.id,
      file ? ['file', file] : ['text', slot.revision, slot.modified, slot.parts, slot.size],
    ]),
  )
}
async function lock(
  key: CryptoKey,
  slot: Slot,
  source: ArrayBuffer | Uint8Array<ArrayBuffer>,
  file?: string,
) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: context(slot, file) },
    key,
    source,
  )
  return { iv, data }
}
async function read(key: CryptoKey, slot: Slot, source: Locked, file?: string) {
  try {
    return await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: source.iv, additionalData: context(slot, file) },
      key,
      source.data instanceof Blob ? await source.data.arrayBuffer() : source.data,
    )
  } catch {
    throw Error(corrupted)
  }
}

function library<T>(
  mode: IDBTransactionMode,
  operation: (rows: RecordRow[], entries: IDBObjectStore, files: IDBObjectStore) => T,
) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open('rgos.drafts.v1', 1)
    open.onupgradeneeded = () => {
      open.result.createObjectStore('drafts', { keyPath: 'id' })
      open.result.createObjectStore('files')
    }
    open.onerror = () => reject(Error(unavailable))
    open.onsuccess = () => {
      const db = open.result
      let tx: IDBTransaction
      try {
        tx = db.transaction(['drafts', 'files'], mode)
      } catch {
        return reject(Error(unavailable))
      } finally {
        db.close()
      }
      let answer: T
      tx.oncomplete = () => resolve(answer)
      tx.onabort = () => reject(Error(tx.error?.name === 'QuotaExceededError' ? full : unavailable))
      const entries = tx.objectStore('drafts'),
        files = tx.objectStore('files')
      const rows = entries.getAll()
      rows.onsuccess = () => {
        try {
          answer = operation(rows.result, entries, files)
        } catch (e) {
          reject(e)
          tx.abort()
        }
      }
    }
  })
}
function verify(rows: RecordRow[], slot: Slot) {
  const row = rows.find((x) => x.id === slot.id)
  if (!row || row.scope !== slot.scope || row.thread !== slot.thread || row.revision !== slot.revision)
    throw new ChangedDraft()
  return row
}

export function listDrafts(scope: string) {
  return library('readonly', (rows) =>
    rows
      .filter(
        (row) =>
          row.scope === scope &&
          validId(row.id) &&
          validId(row.thread) &&
          Number.isFinite(row.modified) &&
          Array.isArray(row.parts),
      )
      .map(({ id, scope, thread, revision, modified, parts, size }): Slot => ({
        id,
        scope,
        thread,
        revision,
        modified,
        parts,
        size,
      }))
      .sort((a, b) => b.modified - a.modified),
  )
}
export function eraseDrafts() {
  return library('readwrite', (_rows, entries, files) => {
    entries.clear()
    files.clear()
  })
}
export function removeDraft(slot: Slot) {
  return library('readwrite', (rows, entries, files) => {
    const row = verify(rows, slot)
    entries.delete(row.id)
    for (const key of row.parts) files.delete(row.id + ':' + key)
  })
}

// Boxes the owner emptied right before a reload. Never delete a replacement.
export function clearDrafts(marks: ReadonlySet<string>) {
  return library('readwrite', (rows, entries, files) => {
    for (const row of rows) {
      if (!marks.has(row.revision)) continue
      entries.delete(row.id)
      for (const key of row.parts) files.delete(row.id + ':' + key)
    }
  })
}

function checkFiles(files: FileInfo[]) {
  check(Array.isArray(files) && files.every((f) => validId(f.key) && typeof f.name === 'string'))
  check(!fileIssue(files) && new Set(files.map((f) => f.key)).size === files.length)
}
function checkOutgoing({ outgoing, files, model }: Serialized) {
  if (outgoing === undefined) return
  check(outgoing && validId(outgoing.id) && typeof outgoing.payload === 'string')
  const { imageDigest, imageDigests, imageProvider } = outgoing
  const hash = (val: unknown) => typeof val === 'string' && /^[a-f0-9]{64}$/.test(val)
  if (imageDigest !== undefined) {
    // Single ChatGPT photo receipts from older versions are still valid.
    check(
      files.length === 1 &&
        model === 'chatgpt' &&
        hash(imageDigest) &&
        imageDigests === undefined &&
        imageProvider === undefined,
    )
  } else if (imageDigests !== undefined || imageProvider !== undefined) {
    check(
      (imageProvider === 'chatgpt' || imageProvider === 'claude') &&
        model === imageProvider &&
        files.length > 0 &&
        Array.isArray(imageDigests) &&
        imageDigests.length === files.length &&
        imageDigests.every(hash),
    )
  }
}

export async function storeDraft(
  vault: Vault,
  thread: string,
  draft: Draft,
  prior: Slot | undefined,
  active: () => boolean,
  revision: string = identity(),
) {
  // Big files stay out. The copy names them, to be chosen again.
  const uploads = savedInDraft(draft.files || [])
  const missing = [
    ...(draft.missing || []),
    ...(draft.files || [])
      .filter((item) => !uploads.includes(item))
      .map(({ file: { name, size } }) => ({ name, size })),
  ]
  check(!prior || (prior.scope === vault.scope && prior.thread === thread))
  const files = uploads.map(({ key, file }) => ({
    key,
    name: file.name,
    type: file.type,
    size: file.size,
    lastModified: file.lastModified,
  }))
  checkFiles(files)
  const contents: Serialized = {
    text: draft.text,
    skipSkills: draft.skipSkills,
    replyTo: draft.replyTo,
    quoteRange: draft.quoteRange,
    target: draft.target,
    model: draft.model,
    variant: draft.variant,
    effort: draft.effort,
    comparison: draft.comparison,
    files,
    outgoing: draft.outgoing,
    next: draft.next || undefined,
    missing: missing.length ? missing : undefined,
  }
  // Its photo receipt names every file, so it can't stand without them.
  if (missing.length && contents.outgoing)
    contents.outgoing = {
      ...contents.outgoing,
      imageDigest: undefined,
      imageDigests: undefined,
      imageProvider: undefined,
    }
  checkOutgoing(contents)
  const text = utf8.encode(JSON.stringify(contents))
  const next: Slot = {
    id: prior?.id || identity(),
    scope: vault.scope,
    thread,
    revision,
    modified: Date.now(),
    parts: files.map((f) => f.key),
    size: files.reduce((n, f) => f.size + n, text.byteLength),
  }
  function checkQuota(rows: RecordRow[]) {
    const others = rows.filter((row) => row.id !== next.id && row.scope === vault.scope)
    check(others.length < 40 && others.reduce((sum, item) => sum + item.size, next.size) <= 256 * mib, full)
  }
  // Don't spend time encrypting a batch that already won't fit. Recheck
  // under the write transaction below, since another tab can save too.
  const large = next.size > 32 * mib
  if (large && files.some((f) => !prior?.parts.includes(f.key))) await library('readonly', checkQuota)
  const body = await lock(vault.key, next, text)
  // A keystroke must never read or rewrite a large attachment again.
  const add = new Map<string, Locked>()
  for (const { file, key } of uploads) {
    if (prior?.parts.includes(key)) continue
    check(active(), 'Recovery was turned off.')
    const { iv, data } = await lock(vault.key, next, await file.arrayBuffer(), key)
    // Let the browser spool large ciphertext out of the JS heap instead of
    // cloning up to 250 MiB of ArrayBuffers in the IndexedDB transaction.
    add.set(key, { iv, data: large ? new Blob([data]) : data })
  }
  return persist(large, add, active, () =>
    library('readwrite', (rows, entries, parts) => {
      check(active(), 'Recovery was turned off.')
      if (prior) verify(rows, prior)
      checkQuota(rows)
      for (const key of prior?.parts || []) if (!next.parts.includes(key)) parts.delete(next.id + ':' + key)
      for (const [key, data] of add) parts.put(data, next.id + ':' + key)
      entries.put({ ...next, ...body })
      return next
    }),
  )
}
async function persist<T>(
  large: boolean,
  add: Map<string, Locked>,
  active: () => boolean,
  commit: () => Promise<T>,
) {
  try {
    return await commit()
  } catch (error) {
    // WebKit private profiles can reject IndexedDB Blobs. Retry the same
    // ciphertext once in the original ArrayBuffer format after tx abort.
    if (!large || !add.size || !(error instanceof Error) || error.message !== unavailable) throw error
    for (const part of add.values()) {
      check(active(), 'Recovery was turned off.')
      if (part.data instanceof Blob) part.data = await part.data.arrayBuffer()
    }
    return commit()
  }
}
// The worker can come back with another key while this page still holds the old
// one. Lock a copy again under the new key, in place and in one transaction.
export async function moveDraft(from: Vault, to: Vault, slot: Slot, active: () => boolean): Promise<Slot> {
  const source = await library('readonly', (rows, _entries, files) => {
    const row = verify(rows, slot)
    return { row, parts: row.parts.map((key) => ({ key, stored: files.get(row.id + ':' + key) })) }
  })
  const { row } = source
  const next: Slot = { ...slot, scope: to.scope }
  const large = next.size > 32 * mib
  const body = await lock(to.key, next, await read(from.key, row, row))
  const add = new Map<string, Locked>()
  for (const { key, stored } of source.parts) {
    check(active(), 'Recovery was turned off.')
    const { iv, data } = await lock(to.key, next, await read(from.key, row, stored.result, key), key)
    add.set(key, { iv, data: large ? new Blob([data]) : data })
  }
  return persist(large, add, active, () =>
    library('readwrite', (rows, entries, parts) => {
      check(active(), 'Recovery was turned off.')
      verify(rows, slot)
      for (const [key, data] of add) parts.put(data, next.id + ':' + key)
      entries.put({ ...next, ...body })
      return next
    }),
  )
}
export async function restoreDraft(
  vault: Vault,
  slot: Slot,
  active: () => boolean = () => true,
): Promise<Draft> {
  check(vault.scope === slot.scope)
  const row = await library('readonly', (rows) => verify(rows, slot))
  const text = await read(vault.key, row, row)
  const input: Serialized = JSON.parse(new TextDecoder().decode(text))
  check(typeof input.text === 'string' && input.text.length <= 16000 && !input.text.includes('\0'))
  const { next } = input
  check(next === undefined || (typeof next === 'string' && next.length <= 16000 && !next.includes('\0')))
  check(input.model === '' || models.includes(input.model))
  if (input.variant !== undefined) check(input.model && typeof input.variant === 'string' && input.variant.length <= 100)
  if (input.effort !== undefined) check(input.variant && typeof input.effort === 'string' && input.effort.length <= 32)
  if (input.comparison !== undefined) {
    const { models: choices, writer, variants, efforts } = input.comparison
    check(
      input.model === '' &&
        Array.isArray(choices) &&
        choices.length >= 2 &&
        choices.length <= 4 &&
        new Set(choices).size === choices.length &&
        choices.every((id) => models.includes(id)) &&
        (writer === undefined || choices.includes(writer)) &&
        (efforts === undefined || (efforts && typeof efforts === 'object' && !Array.isArray(efforts) &&
          Object.entries(efforts).every(([id, level]) =>
            choices.some((choice) => id === choice && variants?.[choice]) && typeof level === 'string' && level.length <= 32))) &&
        (variants === undefined || (variants && typeof variants === 'object' && !Array.isArray(variants) &&
          Object.entries(variants).every(([id, v]) =>
            choices.some((choice) => id === choice) && typeof v === 'string' && v.length <= 100))),
    )
  }
  check(input.target === '' || validId(input.target))
  check(input.replyTo === undefined || validId(input.replyTo))
  if (input.quoteRange !== undefined) {
    const bounds = input.quoteRange
    check(
      !!input.replyTo &&
        Array.isArray(bounds) &&
        bounds.length === 2 &&
        bounds.every(Number.isSafeInteger) &&
        bounds[0] >= 0 &&
        bounds[1] > bounds[0] &&
        bounds[1] - bounds[0] <= 4000,
    )
  }
  checkFiles(input.files)
  check(input.files.length === row.parts.length)
  checkOutgoing(input)
  const { missing } = input
  check(
    missing === undefined ||
      (Array.isArray(missing) &&
        missing.length <= 100 &&
        missing.every((f) => typeof f?.name === 'string' && Number.isSafeInteger(f.size))),
  )
  const files: PendingFile[] = []
  for (const [index, meta] of input.files.entries()) {
    check(active(), 'Your draft changed. Reopen the saved copy.')
    check(meta.key === row.parts[index])
    const part = await library('readonly', (rows, _entries, parts) => {
      verify(rows, row)
      return parts.get(slot.id + ':' + meta.key)
    })
    const buffer = await read(vault.key, row, part.result, meta.key)
    check(buffer.byteLength === meta.size)
    files.push({
      key: meta.key,
      file: new File([buffer], meta.name, { type: meta.type, lastModified: meta.lastModified }),
    })
  }
  return {
    text: input.text,
    skipSkills: input.skipSkills === true,
    replyTo: input.replyTo,
    quoteRange: input.quoteRange,
    model: input.model,
    variant: input.variant,
    effort: input.effort,
    comparison: input.comparison,
    target: input.target,
    files,
    outgoing: input.outgoing,
    next: next || undefined,
    missing,
  }
}
