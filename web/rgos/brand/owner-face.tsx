import { useState } from 'react'
import { UpdateDot } from './update-icon'
import { UserRound } from 'lucide-react'

type Owner = { name: string; photo?: string }

// "Sam Taylor" becomes "Sam T", the way the sidebar shows its owner.
export function shortName(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return 'You'
  const last = words.length > 1 ? Array.from(words[words.length - 1])[0].toUpperCase() : ''
  return last ? words[0] + ' ' + last : words[0]
}

// The owner's round photo, or a person where there is none yet.
export function OwnerFace({ owner, size, updates = true }: { owner?: Owner; size: number; updates?: boolean }) {
  const [broken, setBroken] = useState('')
  const photo = owner?.photo !== broken ? owner?.photo : undefined
  return (
    <span
      className="avatar owner-face"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        overflow: 'hidden',
        color: 'var(--muted)',
        background: photo ? 'none' : 'var(--chip)',
        boxShadow: 'none',
      }}
    >
      {photo ? (
        <img
          src={photo}
          alt=""
          draggable={false}
          width={size}
          height={size}
          style={{ width: size, height: size, objectFit: 'cover' }}
          onError={() => setBroken(photo)}
        />
      ) : (
        <UserRound width={size / 2} height={size / 2} strokeWidth={size < 24 ? 2.4 : 2} />
      )}
      {updates && <UpdateDot />}
    </span>
  )
}
