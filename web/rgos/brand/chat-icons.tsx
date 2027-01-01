import type { ReactNode, SVGProps } from 'react'

// The small line icons of the chat's menus, drawn on one 16 point grid.
function Line({ children, ...rest }: SVGProps<SVGSVGElement> & { children: ReactNode }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  )
}
type Size = { size?: number }
const sized = ({ size = 16 }: Size) => ({ width: size, height: size })

/** Points at the message it answers: back for a bot's, forward for the owner's. */
export function ReplyArrow({ own, ...size }: Size & { own?: boolean }) {
  return (
    <Line {...sized(size)}>
      <path
        d="M5.2 2.4 1.7 5.5l3.5 3.1M1.9 5.5h8.8a3.45 3.45 0 0 1 0 6.9H6.5"
        transform={own ? 'matrix(-1 0 0 1 16 0)' : undefined}
      />
    </Line>
  )
}
export const CopyMark = (size: Size) => (
  <Line {...sized(size)}>
    <rect x="4.7" y="1.9" width="8.9" height="8.7" rx="1.6" />
    <path d="M1.9 5.2v6.5a1.6 1.6 0 0 0 1.6 1.6h6.7" />
  </Line>
)
export const HashMark = (size: Size) => (
  <Line {...sized(size)}>
    <path d="M2.3 4.9h11.5M1.6 10.2h11.5M6.5 1.9 4.5 13.7M11.3 1.9l-2 11.8" />
  </Line>
)
export const SpeakerMark = (size: Size) => (
  <Line {...sized(size)}>
    <path d="M3.9 5.9H2.3a.9.9 0 0 0-.9.9v2.4a.9.9 0 0 0 .9.9h1.6l2.9 2.5a.5.5 0 0 0 .8-.4V3.8a.5.5 0 0 0-.8-.4zM10.2 3.5a4.6 4.6 0 0 1 0 9M10.2 6.4a1.7 1.7 0 0 1 0 3.2" />
  </Line>
)
export const SmileMark = (size: Size) => (
  <Line {...sized(size)}>
    <circle cx="8" cy="8" r="6.3" />
    <path d="M6.4 5.7v1.5M9.6 5.7v1.5M4.9 9.3c.6 1.2 1.7 1.9 3.1 1.9s2.5-.7 3.1-1.9" />
  </Line>
)
export const SmileAddMark = (size: Size) => (
  <Line {...sized(size)}>
    <path d="M14.3 8.2A6.3 6.3 0 1 0 8.2 14.3M6.4 5.6v2M9.5 5.6v2M4.5 9c.5 1.4 1.6 2.3 3 2.5M11.9 9.6v4.7M9.6 11.9h4.7" />
  </Line>
)
export const ClipMark = (size: Size) => (
  <Line {...sized(size)}>
    <path d="M3.4 5.7v3.4a4.6 4.6 0 0 0 9.2 0V5.3a3.05 3.05 0 0 0-6.1 0v4.1a1.6 1.6 0 0 0 3.2 0V5.7" />
  </Line>
)
export const PointerMark = (size: Size) => (
  <Line {...sized(size)} fill="currentColor" strokeWidth="1">
    <path d="M1.5 3.9h12.2L8.3 7.2l-.8 5.8z" />
  </Line>
)
export const RecordMark = (size: Size) => (
  <Line {...sized(size)} className="record-dot">
    <circle cx="8" cy="8" r="6" />
    <circle cx="8" cy="8" r="3.2" fill="currentColor" stroke="none" />
  </Line>
)
