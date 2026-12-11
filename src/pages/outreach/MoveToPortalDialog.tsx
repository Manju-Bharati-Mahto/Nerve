import { useMemo, useState } from 'react'
import { ArrowRightLeft, Loader2, X } from 'lucide-react'
import { campaignsUsing, moveToPortal, useOutreachData, type Campaign, type OutreachCreator, type OutreachPage } from '@/lib/outreach-data'
import { PORTAL_LABEL, otherPortal, useOutreachPortal } from '@/lib/outreach-portal'

const some = (names: string[], n = 6) =>
  names.length > n ? `${names.slice(0, n).join(', ')} and ${names.length - n} more` : names.join(', ')
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

/**
 * Moves pages, creators or a campaign to the other portal, saying first what
 * goes with them. Outreach managers only, as on the server.
 */
export default function MoveToPortalDialog({ pages = [], creators = [], campaign, onClose, onMoved }: {
  pages?: OutreachPage[]
  creators?: OutreachCreator[]
  campaign?: Campaign
  onClose: () => void
  onMoved?: () => void
}) {
  const data = useOutreachData()
  const portal = useOutreachPortal()
  const to = otherPortal(portal)
  const here = PORTAL_LABEL[portal]
  const there = PORTAL_LABEL[to]

  const using = useMemo(
    () => campaign ? { wholly: [], partly: [] } : campaignsUsing(data.campaigns, pages.map(p => p.id), creators.map(c => c.id)),
    [campaign, data.campaigns, pages, creators],
  )
  const members = campaign ? campaign.assignedPageIds.length + campaign.assignedCreatorIds.length : 0
  const sharedMembers = useMemo(() => {
    if (!campaign) return []
    const ids = new Set([...campaign.assignedPageIds, ...campaign.assignedCreatorIds])
    return data.campaigns.filter(c => c.id !== campaign.id && [...c.assignedPageIds, ...c.assignedCreatorIds].some(id => ids.has(id)))
  }, [campaign, data.campaigns])

  const [along, setAlong] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const what = campaign ? `“${campaign.name}”`
    : pages.length === 1 && !creators.length ? `@${pages[0].handle}`
    : creators.length === 1 && !pages.length ? `@${creators[0].handle}`
    : pages.length ? count(pages.length, 'page') : count(creators.length, 'creator')

  async function move() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await moveToPortal(to, campaign
        ? {
            campaignIds: [campaign.id],
            pageIds: along ? campaign.assignedPageIds : [],
            creatorIds: along ? campaign.assignedCreatorIds : [],
          }
        : {
            pageIds: pages.map(p => p.id),
            creatorIds: creators.map(c => c.id),
            campaignIds: along ? using.wholly.map(c => c.id) : [],
          })
      onMoved?.()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not move.')
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 animate-fade-in" onClick={() => { if (!busy) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label={`Move to ${there}`}
        className="bg-card rounded-xl border border-border w-full max-w-lg" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b border-border">
          <h2 className="text-base font-serif text-foreground">Move {what} to {there}</h2>
          <button onClick={onClose} disabled={busy} aria-label="Close" className="p-2 rounded-lg hover:bg-accent text-muted-foreground disabled:opacity-40"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-4 space-y-3 text-sm text-foreground">
          {campaign ? (
            <>
              <p>It leaves {here} and appears in {there}. You can move it back at any time.</p>
              {members > 0 && (
                <label className="flex items-start gap-2 cursor-pointer">
                  <input type="checkbox" className="mt-1" checked={along} onChange={e => setAlong(e.target.checked)} />
                  <span>
                    Also move its {[campaign.assignedPageIds.length && count(campaign.assignedPageIds.length, 'page'), campaign.assignedCreatorIds.length && count(campaign.assignedCreatorIds.length, 'creator')].filter(Boolean).join(' and ')}
                    <span className="block text-xs text-muted-foreground">
                      {along
                        ? 'Their posts, reach and inventory move with them.'
                        : `Without them the campaign shows no pages or reach in ${there} until they are moved too.`}
                      {along && sharedMembers.length > 0 && ` Some are also used by ${some(sharedMembers.map(c => c.name), 3)}, which will lose their reach.`}
                    </span>
                  </span>
                </label>
              )}
            </>
          ) : (
            <>
              {pages.length + creators.length > 1 && (
                <p className="text-xs text-muted-foreground">{some([...pages, ...creators].map(p => `@${p.handle}`))}</p>
              )}
              <p>Posts, reach and inventory move too, and stop counting in {here}. You can move {pages.length + creators.length === 1 ? 'it' : 'them'} back at any time.</p>
              {using.wholly.length > 0 && (
                <label className="flex items-start gap-2 cursor-pointer">
                  <input type="checkbox" className="mt-1" checked={along} onChange={e => setAlong(e.target.checked)} />
                  <span>
                    Also move {count(using.wholly.length, 'campaign')} that {using.wholly.length === 1 ? 'uses' : 'use'} nothing else
                    <span className="block text-xs text-muted-foreground">{some(using.wholly.map(c => c.name))}</span>
                  </span>
                </label>
              )}
              {using.partly.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  {some(using.partly.map(c => c.name))} also {using.partly.length === 1 ? 'uses' : 'use'} pages that are staying,
                  so {using.partly.length === 1 ? 'it stays' : 'they stay'} in {here} and no longer {using.partly.length === 1 ? 'counts' : 'count'} what you move.
                </p>
              )}
            </>
          )}
          {error && <p className="text-xs text-rose-600">{error}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 p-4 border-t border-border">
          <button onClick={onClose} disabled={busy} className="px-4 py-2 rounded-lg border border-border text-sm text-muted-foreground hover:bg-accent disabled:opacity-60">Cancel</button>
          <button onClick={move} disabled={busy}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 disabled:opacity-60">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRightLeft className="w-4 h-4" />} Move to {there}
          </button>
        </div>
      </div>
    </div>
  )
}
