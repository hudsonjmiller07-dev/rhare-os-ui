// An app's own logo over its drawing. The drawing stays until this server has
// the logo, and stays for good if it never gets one. Both share one box, so
// nothing moves. The page never loads a picture from anywhere else.
import { useEffect, useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import './app-icons.css'

// Logos this page has already shown appear at once the next time.
const loaded = new Set<string>()
const retries = [1500, 4000, 12000]

export function LogoTile({ slug, color, Icon }: { slug: string; color: string; Icon: LucideIcon }) {
  const [shown, setShown] = useState(() => loaded.has(slug))
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!failed || attempt >= retries.length) return
    const timer = setTimeout(() => {
      setFailed(false)
      setAttempt(attempt + 1)
    }, retries[attempt])
    return () => clearTimeout(timer)
  }, [failed, attempt])
  return (
    <span aria-hidden="true" className={'ca-app-icon ' + color + (shown ? ' has-logo' : '')}>
      <Icon size={22} />
      {!failed && (
        <img
          key={attempt}
          src={'/api/app-logo/' + slug}
          alt=""
          draggable={false}
          decoding={shown ? 'sync' : 'async'}
          loading={shown ? 'eager' : 'lazy'}
          onLoad={() => {
            loaded.add(slug)
            setShown(true)
          }}
          onError={() => {
            loaded.delete(slug)
            setShown(false)
            setFailed(true)
          }}
        />
      )}
    </span>
  )
}
