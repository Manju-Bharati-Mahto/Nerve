import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRightLeft } from 'lucide-react'
import type { Campaign, OutreachCreator, OutreachPage } from '@/lib/outreach-data'
import { useIsOutreachAdmin } from '@/lib/outreach-access'
import { PORTAL_LABEL, otherPortal, portalPath, useOutreachPortal } from '@/lib/outreach-portal'
import MoveToPortalDialog from './MoveToPortalDialog'

/** "Move to Meme Pages" on a page, creator or campaign's own screen; then follows it there. Managers only. */
export default function MoveToPortalButton({ page, creator, campaign }: {
  page?: OutreachPage
  creator?: OutreachCreator
  campaign?: Campaign
}) {
  const navigate = useNavigate()
  const isAdmin = useIsOutreachAdmin()
  const to = otherPortal(useOutreachPortal())
  const [open, setOpen] = useState(false)
  if (!isAdmin) return null

  const path = campaign ? `/outreach/campaigns/${campaign.id}`
    : creator ? `/outreach/creators/${creator.id}`
    : `/outreach/pages/${page?.id}`

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="text-xs px-2.5 py-1.5 rounded-lg border border-border text-muted-foreground hover:bg-accent inline-flex items-center gap-1">
        <ArrowRightLeft className="w-3 h-3" /> Move to {PORTAL_LABEL[to]}
      </button>
      {open && (
        <MoveToPortalDialog
          pages={page && [page]} creators={creator && [creator]} campaign={campaign}
          onClose={() => setOpen(false)}
          onMoved={() => navigate(portalPath(to, path), { replace: true })}
        />
      )}
    </>
  )
}
