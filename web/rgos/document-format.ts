const extensions =
  'txt md mdx markdown rst csv tsv log json jsonl ndjson xml html htm css scss js jsx ts tsx mjs cjs vue svelte py rb rs go java kt swift c cpp h hpp cs php sql sh bash zsh toml ini yaml yml diff patch r scala lua ex exs'
export const plain = new Set(extensions.split(' '))
export const images = ['png', 'jpg', 'jpeg', 'webp']
const formats = new Map([
  ['application/pdf', 'pdf'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
])
export const acceptedFiles = [
  ...['pdf', 'docx', ...images, ...plain].map((ext) => '.' + ext),
  ...formats.keys(),
  'text/*',
].join(',')

// A mobile file picker can return a display name without an extension.
// MIME only chooses a reader. The parser still validates the actual bytes.
export function documentFormat(file: File) {
  const ext = file.name.toLowerCase().split('.').at(-1) ?? ''
  if (file.name.includes('.') && (ext === 'pdf' || ext === 'docx' || images.includes(ext) || plain.has(ext)))
    return ext
  return formats.get(file.type) ?? ext
}
export function canReview(file: File) {
  const ext = documentFormat(file)
  return (
    ext === 'pdf' || ext === 'docx' || images.includes(ext) || plain.has(ext) || file.type.startsWith('text/')
  )
}
