import { documentFormat, images, plain } from './document-format'
export { acceptedFiles, documentFormat } from './document-format'
import { Unzip, UnzipInflate } from 'fflate'

const MiB = 1024 ** 2
const maxText = 160000
const maxPages = 80
export type Extract = { source: string; text: string; note?: string }
export class ReadError extends Error {}
export class NeedsScan extends ReadError {}
const tooLarge = () => new ReadError('This document is too complex. Export a smaller section and try again.')
export function firstCharacters(text: string, count: number) {
  return text.slice(0, Math.max(0, count)).replace(/[\uD800-\uDBFF]$/, '')
}

function readDOCX(bytes: Uint8Array): Extract {
  // Decode only the document body. Enforce limits on observed output, even
  // when ZIP headers omit the uncompressed size or give an incorrect size.
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let entries = 0,
    length = 0,
    xml = '',
    started = false,
    finished = false
  const zip = new Unzip((entry) => {
    if (++entries > 2000) throw tooLarge()
    if (entry.name !== 'word/document.xml') return
    if (started || (entry.originalSize ?? 0) > 2 * MiB) throw tooLarge()
    started = true
    entry.ondata = (error, data, final) => {
      if (error) throw error
      length += data.byteLength
      if (length > 2 * MiB) throw tooLarge()
      xml += decoder.decode(data, { stream: !final })
      finished = final
    }
    entry.start()
  })
  zip.register(UnzipInflate)
  for (let i = 0; i < bytes.length; i += 2048) zip.push(bytes.subarray(i, i + 2048), i + 2048 >= bytes.length)
  if (!finished || /<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(xml)) throw Error()
  // Restrict parsing to WordprocessingML text and layout separators. Never
  // open links, templates, media, field instructions or embedded documents.
  let tags = 0
  for (const _ of xml.matchAll(/</g)) if (++tags > 120000) throw tooLarge()
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const root = doc.documentElement,
    ns = root.namespaceURI
  if (
    root.localName !== 'document' ||
    doc.querySelector('parsererror') ||
    (ns !== 'http://schemas.openxmlformats.org/wordprocessingml/2006/main' &&
      ns !== 'http://purl.oclc.org/ooxml/wordprocessingml/main')
  )
    throw Error()
  const body = root.getElementsByTagNameNS(ns, 'body')[0]
  if (!body) throw Error()
  for (const tag of ['del', 'moveFrom'])
    for (const element of Array.from(body.getElementsByTagNameNS(ns, tag))) element.remove()
  for (const tag of ['vanish', 'webHidden']) {
    for (const hidden of Array.from(body.getElementsByTagNameNS(ns, tag))) {
      const run = hidden.parentElement?.parentElement
      if (run?.localName === 'r' && !['0', 'false', 'off'].includes(hidden.getAttributeNS(ns, 'val') ?? ''))
        run.remove()
    }
  }
  let text = ''
  for (const part of body.getElementsByTagNameNS(ns, '*')) {
    if (part.localName === 't') text += part.textContent ?? ''
    else if (part.localName === 'tab') text += '\t'
    else if (['br', 'cr', 'p'].includes(part.localName)) text += '\n'
    if (text.length > maxText) break
  }
  return { source: 'DOCX', text: text.replace(/^\n/, '') }
}

async function readPDF(bytes: Uint8Array, signal: AbortSignal): Promise<Extract> {
  const [{ getDocument, PDFWorker, PermissionFlag, PasswordException }, { default: Worker }] =
    await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker'),
    ])
  signal.throwIfAborted()
  // An explicit, local worker prevents PDF.js falling back to parsing on the
  // UI thread. Supply bytes only and never render the document or its forms.
  const port = new Worker()
  const worker = PDFWorker.create({ port, verbosity: 0 })
  const task = getDocument({
    data: bytes,
    worker,
    verbosity: 0,
    useWorkerFetch: false,
    useSystemFonts: false,
    disableFontFace: true,
    useWasm: false,
    enableXfa: false,
    maxImageSize: 0,
    disableRange: true,
    disableAutoFetch: true,
    disableStream: true,
    disableWorkerRendering: true,
  })
  async function extract(): Promise<Extract> {
    const pdf = await task.promise
    const permissions = await pdf.getPermissions()
    if (permissions && !permissions.has(PermissionFlag.COPY))
      throw new ReadError('This PDF restricts copying. Choose a document that permits text extraction.')
    let text = '',
      items = 0
    const pages = Math.min(pdf.numPages, maxPages)
    for (let i = 1; i <= pages; i++) {
      const page = await pdf.getPage(i)
      const stream = page.streamTextContent().getReader()
      let part = ''
      while (true) {
        const { value, done } = await stream.read()
        if (done) break
        for (const item of value.items) {
          if (++items > 100000) throw tooLarge()
          if (typeof item.str !== 'string') continue
          part += item.str + (item.hasEOL ? '\n' : '')
          if (text.length + part.length > maxText) {
            void stream.cancel().catch(() => {})
            return { source: 'PDF', text: text + part }
          }
        }
      }
      page.cleanup()
      if (part.trim()) text += (text ? '\n\n' : '') + part.trim()
    }
    if (!text) throw new NeedsScan('No selectable text found in the pages checked.')
    return {
      source: 'PDF',
      text,
      note: pdf.numPages > maxPages ? 'Only the first ' + maxPages + ' pages were read.' : undefined,
    }
  }
  let cancel: () => void
  const stopped = new Promise<never>((_, reject) => {
    cancel = () => reject(new ReadError('Reading stopped. Try a smaller PDF.'))
    port.onerror = () => reject(new ReadError('Could not start the PDF reader. Reload RGOS and try again.'))
    signal.addEventListener('abort', cancel, { once: true })
  })
  try {
    return await Promise.race([extract(), stopped])
  } catch (error) {
    if (error instanceof PasswordException)
      throw new ReadError('This PDF requires a password. Choose an unlocked copy.')
    throw error
  } finally {
    signal.removeEventListener('abort', cancel!)
    const closed = task.destroy().catch(() => {})
    if (!signal.aborted) await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 250))])
    worker.destroy()
    port.terminate()
  }
}

export async function readDocument(file: File, signal: AbortSignal): Promise<Extract> {
  const ext = documentFormat(file)
  const document = ext === 'pdf' || ext === 'docx'
  if (!file.size) throw new ReadError('This file is empty.')
  if (images.includes(ext)) {
    if (file.size > 16 * MiB) throw new ReadError('Choose an image up to 16 MB.')
    throw new NeedsScan()
  }
  if (!document && !plain.has(ext) && !file.type.startsWith('text/'))
    throw new ReadError('Choose a PDF, DOCX, PNG, JPEG, WebP, plain text or code file.')
  if (file.size > (document ? 10 : 1) * MiB)
    throw new ReadError(
      document ? 'Choose a PDF or DOCX up to 10 MB.' : 'Choose a text or code file up to 1 MB.',
    )
  const bytes = new Uint8Array(await file.arrayBuffer())
  signal.throwIfAborted()
  let result: Extract
  if (ext === 'pdf') result = await readPDF(bytes, signal)
  else if (ext === 'docx') result = readDOCX(bytes)
  else {
    let text
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw new ReadError('Choose a UTF-8 text file. Binary data is unsupported.')
    }
    // eslint-disable-next-line no-control-regex -- Reject C0 binary bytes except layout whitespace.
    if (!text || /[\x00-\x08\x0b\x0e-\x1f]/.test(text))
      throw new ReadError('Choose a UTF-8 text file. Binary data is unsupported.')
    result = { source: 'text file', text }
  }
  if (result.text.length > maxText) result.note = 'Only the first 160,000 characters are shown.'
  result.text = firstCharacters(result.text, maxText)
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex -- Drop binary control bytes from extracted document text.
    .replace(/[\x00-\x08\x0b\x0e-\x1f\u202a-\u202e\u2066-\u2069]/g, '')
  if (!result.text.trim()) throw new ReadError('No readable text found. Choose another file.')
  return result
}
