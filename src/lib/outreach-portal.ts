/**
 * The two portals outreach is split into: Outreach, and Meme Pages. They are
 * the same screens over separate data — pages, creators, campaigns, posts and
 * everything counted from them belong to exactly one.
 *
 * Which one a screen is in comes from its address: everything under
 * /outreach/meme is Meme Pages. The route there provides OutreachPortalContext
 * (pages/outreach/MemePortal); everywhere else it is Outreach, so nothing
 * outside the portal can show meme data by forgetting to ask.
 */
import { createContext, useContext } from 'react'
import { usePersistedState } from '@/hooks/usePersistedState'
import { OUTREACH_TABS } from './outreach-tabs'
import type { OutreachAccess } from './outreach-access'

export const OUTREACH_PORTALS = ['outreach', 'meme'] as const
export type OutreachPortal = typeof OUTREACH_PORTALS[number]

export const PORTAL_LABEL: Record<OutreachPortal, string> = { outreach: 'Outreach', meme: 'Meme Pages' }
export const otherPortal = (portal: OutreachPortal): OutreachPortal => portal === 'meme' ? 'outreach' : 'meme'

/** The tab that opens the Meme Pages portal (outreach-tabs.ts). */
export const MEME_TAB = 'meme'
const MEME_ROOT = '/outreach/meme'

/**
 * The portals this person may read, as the server decides it: the Meme Pages
 * tab opens Meme Pages and nothing of Outreach; any other influencer tab
 * opens Outreach.
 */
export function readablePortals(access: OutreachAccess | null | undefined): OutreachPortal[] {
  if (!access) return []
  if (access.admin) return [...OUTREACH_PORTALS]
  if (!access.configured) return []
  const has = (meme: boolean) => OUTREACH_TABS.some(t => t.group === 'influencer' && (t.id === MEME_TAB) === meme && access.tabs[t.id])
  return OUTREACH_PORTALS.filter(p => has(p === 'meme'))
}

export const OutreachPortalContext = createContext<OutreachPortal>('outreach')

/** The portal this screen is in. */
export function useOutreachPortal(): OutreachPortal {
  return useContext(OutreachPortalContext)
}

/** The portal an address is in. */
export function portalOfPath(pathname: string): OutreachPortal {
  return pathname === MEME_ROOT || pathname.startsWith(`${MEME_ROOT}/`) ? 'meme' : 'outreach'
}

/* The screens both portals have. The video workflow (/outreach/video/…) is one
   for the whole department and is left alone. */
const PORTAL_SCREEN = /^\/outreach\/(?=(?:dashboard|campaigns|calendar|analytics|alerts|states|pages|creators|ai)(?:[/?#]|$))/

/** The address of an outreach screen in `portal`: '/outreach/pages/x' → '/outreach/meme/pages/x' for Meme Pages. */
export function portalPath(portal: OutreachPortal, path: string): string {
  return portal === 'meme' ? path.replace(PORTAL_SCREEN, `${MEME_ROOT}/`) : path
}

/** usePersistedState, remembered separately for each portal: a filter set in one is not set in the other. */
export const usePortalState: typeof usePersistedState = (key, initial, opts) => {
  const portal = useOutreachPortal()
  return usePersistedState(portal === 'meme' ? `${key}@meme` : key, initial, opts)
}
