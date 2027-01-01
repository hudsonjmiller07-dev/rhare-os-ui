export const maxFiles = 100
export const maxFileBytes = 25 * 1024 ** 2
export const maxTotalBytes = 250 * 1024 ** 2
export const maxVideoBytes = 500 * 1024 ** 2
const utf8 = new TextEncoder()
type Selection = Pick<File, 'size' | 'name'> & { type?: string }

export function largeVideo(file: Selection) {
  return file.size > maxFileBytes && (file.type?.startsWith('video/') ||
    ((!file.type || file.type === 'application/octet-stream') && /\.(mov|mp4|webm|m4v)$/i.test(file.name)))
}

// Match the upload endpoint before accepting a selection. Reject a batch as
// a unit, including when appending to a draft or replacing one item.
export function fileIssue(files: readonly Selection[]): string {
  if (files.length > maxFiles) return 'Attach up to 100 files at once.'
  let total = 0
  for (const file of files) {
    if (!Number.isSafeInteger(file.size) || file.size < 1) return 'Choose a non-empty file.'
    if (largeVideo(file)) {
      if (file.size > maxVideoBytes) return 'Choose a video up to 500 MB.'
      // Reserve the maximum size of the copy that can join this message.
      total += maxFileBytes
    } else {
      if (file.size > maxFileBytes) return 'Choose files up to 25 MB each.'
      total += file.size
    }
    if (total > maxTotalBytes) return 'Choose files totaling up to 250 MB.'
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
