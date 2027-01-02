import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'

const compact = 88
const minimum = 216
const usual = 240

type Props = {
  expanded: boolean
  preferred: number
  details: boolean
  preview: (open: boolean) => void
  save: (open: boolean, width?: number) => void
}

export function SidebarResize({ expanded, preferred, details, preview, save }: Props) {
  const edge = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointer: number; start: number; width: number; open: boolean } | null>(null)
  const [pending, setPending] = useState<number>()
  const [viewport, setViewport] = useState(innerWidth)
  // Keep space for chat and the 300px details column when it docks alongside.
  const maximum = Math.max(usual, Math.min(480, viewport - 440 - (details && viewport >= 940 ? 300 : 0)))
  const clamp = (px: number) => Math.max(minimum, Math.min(maximum, Math.round(px)))
  const width = clamp(pending ?? (Number.isFinite(preferred) ? preferred : usual))
  const current = expanded ? width : compact

  useEffect(() => {
    const measure = () => setViewport(innerWidth)
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  // Only rerender the conversation when crossing between icons and full rows.
  useLayoutEffect(() => {
    edge.current?.parentElement?.style.setProperty('--sb-width', width + 'px')
  }, [width])

  function move(event: PointerEvent<HTMLDivElement>, finish: boolean) {
    const start = drag.current
    if (!start || event.pointerId !== start.pointer) return
    const px = start.width + event.clientX - start.start
    const open = px >= (compact + minimum) / 2
    if (finish) {
      drag.current = null
      setPending(undefined)
      if (px === start.width) preview(start.open)
      else save(open, open ? clamp(px) : undefined)
    } else {
      setPending(clamp(px))
      if (open !== expanded) preview(open)
    }
  }

  return (
    <div
      ref={edge}
      className="sb-resize"
      role="separator"
      tabIndex={0}
      aria-label="Resize sidebar"
      aria-controls="chat-sidebar"
      aria-orientation="vertical"
      aria-valuemin={compact}
      aria-valuemax={maximum}
      aria-valuenow={current}
      aria-valuetext={expanded ? width + ' pixels' : 'Collapsed'}
      title="Drag to resize · Double-click to reset"
      onDoubleClick={() => save(true, usual)}
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return
        if (event.key === 'Enter') save(!expanded)
        else if (event.key === 'Home') save(false)
        else if (event.key === 'End') save(true, maximum)
        else if (event.key === 'ArrowLeft') {
          if (expanded && width > minimum) save(true, clamp(width - 16))
          else save(false)
        } else if (event.key === 'ArrowRight') save(true, expanded ? clamp(width + 16) : undefined)
        else return
        event.preventDefault()
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { pointer: event.pointerId, start: event.clientX, width: current, open: expanded }
      }}
      onPointerMove={(event) => move(event, false)}
      onPointerUp={(event) => move(event, true)}
      onLostPointerCapture={(event) => {
        if (drag.current?.pointer !== event.pointerId) return
        preview(drag.current.open)
        drag.current = null
        setPending(undefined)
      }}
    />
  )
}
