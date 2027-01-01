import type { ReactNode } from 'react'

// Line icons for the sidebar and its menus that the icon set does not have.
function Icon({ children, box = 24, width = 2 }: { children: ReactNode; box?: number; width?: number }) {
  return (
    <svg
      viewBox={`0 0 ${box} ${box}`}
      width={16}
      height={16}
      fill="none"
      stroke="currentColor"
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}
export const PanelIcon = () => (
  <Icon box={16} width={1.2}>
    <rect x=".7" y="2.2" width="14.6" height="11.6" rx="2.3" />
    <path d="M5.2 2.2v11.6" />
  </Icon>
)
export const AppsIcon = () => (
  <Icon width={1.8}>
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.8" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="1.8" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.8" />
    <path d="M17 13.5v7M13.5 17h7" />
  </Icon>
)
// Six round teeth, as wide as it is tall.
export const GearIcon = () => (
  <Icon width={1.8}>
    <path d="M12 2.5C12.73 2.5 13.58 3.31 14.19 3.84C14.8 4.37 15.02 5.31 15.65 5.68C16.28 6.04 17.21 5.76 17.98 6.02C18.74 6.29 19.86 6.62 20.23 7.25C20.59 7.88 20.32 9.02 20.16 9.81C20.01 10.6 19.3 11.27 19.3 12C19.3 12.73 20.01 13.4 20.16 14.19C20.32 14.98 20.59 16.12 20.23 16.75C19.86 17.38 18.74 17.71 17.98 17.98C17.21 18.24 16.28 17.96 15.65 18.32C15.02 18.69 14.8 19.63 14.19 20.16C13.58 20.69 12.73 21.5 12 21.5C11.27 21.5 10.42 20.69 9.81 20.16C9.2 19.63 8.98 18.69 8.35 18.32C7.72 17.96 6.79 18.24 6.02 17.98C5.26 17.71 4.14 17.38 3.77 16.75C3.41 16.12 3.68 14.98 3.84 14.19C3.99 13.4 4.7 12.73 4.7 12C4.7 11.27 3.99 10.6 3.84 9.81C3.68 9.02 3.41 7.88 3.77 7.25C4.14 6.62 5.26 6.29 6.02 6.02C6.79 5.76 7.72 6.04 8.35 5.68C8.98 5.31 9.2 4.37 9.81 3.84C10.42 3.31 11.27 2.5 12 2.5Z" />
    <circle cx="12" cy="12" r="3.1" />
  </Icon>
)
export const SparkIcon = () => (
  <Icon>
    <path d="M10 5.5c.9 4.4 2.6 6.1 7 7-4.4.9-6.1 2.6-7 7-.9-4.4-2.6-6.1-7-7 4.4-.9 6.1-2.6 7-7Z" />
    <path d="M18.5 2.5v5M16 5h5" />
  </Icon>
)
const pin = 'M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z'
export const PinIcon = ({ off = false }: { off?: boolean }) => (
  <Icon>
    <path d={pin} transform="rotate(45 12 12)" />
    {off && <path d="m2.5 2.5 19 19" />}
  </Icon>
)
export const UnreadIcon = () => (
  <Icon>
    <path d="M13.5 2.6a6 6 0 0 0-7.5 5.4c0 4.5-1.4 6-2.7 7.3A1 1 0 0 0 4 17h16a1 1 0 0 0 .7-1.7 9 9 0 0 1-1.9-2.8M10.3 21a2 2 0 0 0 3.4 0" />
    <circle cx="18.5" cy="5.5" r="2.7" fill="currentColor" stroke="none" />
  </Icon>
)
export const WindowsIcon = () => (
  <Icon>
    <rect x="2" y="9" width="16" height="11.5" rx="2" />
    <path d="M5.5 4.5H20a2 2 0 0 1 2 2V16" />
  </Icon>
)
export const CopyIdIcon = () => (
  <Icon>
    <rect x="8" y="2" width="14" height="14" rx="2" />
    <path d="M2 8v12a2 2 0 0 0 2 2h12" />
  </Icon>
)
export const LeaveIcon = () => (
  <Icon>
    <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M8 17l-5-5 5-5M3 12h12" />
  </Icon>
)
export const KeyboardIcon = () => (
  <Icon width={1.8}>
    <rect x="2.6" y="4.5" width="18.8" height="15" rx="2.2" />
    <path d="M7.8 10.2h.01M12 10.2h.01M16.2 10.2h.01M9.7 14.2h.01M12.8 14.2h2.2" />
  </Icon>
)
export const DotsIcon = () => (
  <Icon>
    <g fill="currentColor" stroke="none">
      <circle cx="6.4" cy="12" r="1.7" />
      <circle cx="12" cy="12" r="1.7" />
      <circle cx="17.6" cy="12" r="1.7" />
    </g>
  </Icon>
)
