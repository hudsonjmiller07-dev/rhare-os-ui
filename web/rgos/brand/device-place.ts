import { createContext, useContext, useLayoutEffect, useState } from 'react'
import type { devicePlace, Section } from './last-place'

declare const __BRANDED__: boolean

export const DevicePlace = createContext<ReturnType<typeof devicePlace> | undefined>(undefined)

export function useSavedPage(section: Section, thread?: string) {
  const place = useContext(DevicePlace)
  const [page] = useState(() => !thread || thread === place?.first.id ? place?.pages[section]?.name : undefined)
  return page
}

// Each lazy panel owns its section. An ordinary close forgets the section,
// so opening the panel by hand later still starts in its usual place.
export function usePagePosition(section: Section, name: string | undefined, selector?: string) {
  const place = useContext(DevicePlace)
  useLayoutEffect(() => {
    if (!__BRANDED__ || !place || !name) return
    const old = place.pages[section]
    const page = { name, top: old?.name === name ? old.top : 0 }
    place.pages[section] = page
    place.save()
    let el: HTMLElement | null = null
    let frame = 0
    const scroll = () => {
      if (!el || !el.clientHeight) return
      page.top = Math.max(0, el.scrollTop)
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; place.save() })
    }
    // The dialog portal can appear one commit later. Restore after layout
    // but never pull the page back after the reader starts scrolling.
    let bindFrame = 0
    const bind = () => {
      if (!selector) return
      el = document.querySelector<HTMLElement>(selector)
      if (el && page.top) el.scrollTop = page.top
      el?.addEventListener('scroll', scroll, { passive: true })
    }
    bind()
    if (selector && !el) bindFrame = requestAnimationFrame(bind)
    return () => {
      cancelAnimationFrame(bindFrame)
      cancelAnimationFrame(frame)
      el?.removeEventListener('scroll', scroll)
      delete place.pages[section]
      place.save()
    }
  }, [place, section, name, selector])
}
