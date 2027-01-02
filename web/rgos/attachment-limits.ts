// The sizes the server allows (rgos/server/attachment-size.mjs), mirrored here.
const MIB = 1024 ** 2
const GIB = 1024 ** 3
export const maxFiles = 100
// Up to here a file goes up in one request. A bigger one goes up in parts.
export const smallFile = 25 * MIB
// Also the most a scan or a shared original may be.
export const maxFileBytes = smallFile
export const fileMax = 4 * GIB
export const messageMax = 8 * GIB
// Above this a file is not in backups or saved drafts, and can be deleted on its own.
export const bigFile = 100 * MIB
// A saved file is held whole while it is locked, and all drafts share 256 MiB.
const savedMost = 250 * MIB
const utf8 = new TextEncoder()

// Which files a saved draft holds, in order. The rest are only named in it.
export function savedInDraft<T extends { file: Pick<File, 'size'> }>(items: readonly T[]) {
  let total = 0
  return items.filter(({ file }) => {
    if (file.size > bigFile || total + file.size > savedMost) return false
    total += file.size
    return true
  })
}
// Retain the smaller, backed-up phone clip where the video service accepts it.
// Larger originals use the general resumable upload path.
export function largeVideo(file: Selection) {
  return file.size > smallFile && file.size <= 500 * MIB && (file.type?.startsWith('video/') ||
    ((!file.type || file.type === 'application/octet-stream') && /\.(mov|mp4|webm|m4v)$/i.test(file.name)))
}
type Selection = Pick<File, 'size' | 'name'> & { type?: string }

// Match the upload endpoints before accepting a selection. Reject a batch as
// a unit, including when appending to a draft or replacing one item.
export function fileIssue(files: readonly Selection[]): string {
  if (files.length > maxFiles) return 'Attach up to 100 files at once.'
  let total = 0
  for (const file of files) {
    if (!Number.isSafeInteger(file.size) || file.size < 1) return 'Choose a non-empty file.'
    if (file.size > fileMax) return 'Choose files up to 4 GB each.'
    total += file.size
    if (total > messageMax) return 'Choose files totaling up to 8 GB a message.'
    const name = file.name.trim().normalize('NFC')
    if (
      !name ||
      name === '.' ||
      name === '..' ||
      file.name.length > 765 ||
      /[/\\\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(name) ||
      /\p{Cs}/u.test(file.name) ||
      encodeURIComponent(file.name).length > 765 ||
      utf8.encode(name).length > 255
    )
      return 'Choose a plain file name of up to 255 bytes.'
  }
  return ''
}
