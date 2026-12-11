import { Link } from 'react-router-dom'
import { Laugh, Megaphone } from 'lucide-react'
import { OUTREACH_PORTALS, PORTAL_LABEL, useOutreachPortal } from '@/lib/outreach-portal'
import { portalHome, useOutreachAccess } from '@/lib/outreach-access'

const ICON = { outreach: Megaphone, meme: Laugh } as const

/** Outreach | Meme Pages — shown to whoever may open both. */
export default function PortalTabs() {
  const portal = useOutreachPortal()
  const { access } = useOutreachAccess()
  const tabs = OUTREACH_PORTALS.flatMap(p => {
    const to = portalHome(access, p)
    return to ? [{ p, to }] : []
  })
  if (tabs.length < 2) return null

  return (
    <nav aria-label="Outreach portals" className="mb-5 flex items-center gap-1 border-b border-border">
      {tabs.map(({ p, to }) => {
        const Icon = ICON[p]
        const active = p === portal
        return (
          <Link key={p} to={to} aria-current={active ? 'page' : undefined}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
              active ? 'border-orange-600 text-orange-700' : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}>
            <Icon className="w-4 h-4" /> {PORTAL_LABEL[p]}
          </Link>
        )
      })}
    </nav>
  )
}
