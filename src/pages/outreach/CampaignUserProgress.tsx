import { useEffect, useMemo, useState } from 'react'
import { Users, Loader2 } from 'lucide-react'
import { listOutreachAccessUsers, type OutreachAccessUser } from '@/lib/outreach-access'
import {
  campaignProgressForScope,
  type Campaign, type CampaignProgress, type OutreachPage, type Post,
} from '@/lib/outreach-data'
import { readablePortals, useOutreachPortal } from '@/lib/outreach-portal'

/**
 * Management view: each assigned person's part of one campaign — the
 * campaign's pages in their states, their share of its post / story / reel
 * targets, and how much of that share is live. Admins only (the users list
 * is an admin call on the server too).
 */
export default function CampaignUserProgress({ campaign, pages, posts }: {
  campaign: Campaign
  pages: OutreachPage[]
  posts: Post[]
}) {
  const portal = useOutreachPortal()
  const [everyone, setUsers] = useState<OutreachAccessUser[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    listOutreachAccessUsers()
      .then(u => { if (live) setUsers(u) })
      .catch(err => { if (live) setError(err instanceof Error ? err.message : 'Could not load the team.') })
    return () => { live = false }
  }, [])

  /* Only the people this portal's campaigns are for: those given Meme Pages
     for a meme campaign, and not somebody given nothing else for the others. */
  const users = useMemo(() => everyone?.filter(u => {
    const opens = readablePortals({ admin: u.admin, configured: u.configured, tabs: u.tabs ?? {}, scope: { kind: 'all' } })
    return portal === 'meme' ? opens.includes('meme') : opens.includes('outreach') || !opens.includes('meme')
  }) ?? null, [everyone, portal])

  const rows = useMemo(() => {
    if (!users) return []
    return users
      .filter(u => !u.admin && u.active && !u.allStates && u.states.length > 0)
      .map(u => ({ user: u, p: campaignProgressForScope(campaign, pages, posts, u.states) }))
      .filter(r => r.p.pageCount > 0)
      .sort((a, b) => a.user.name.localeCompare(b.user.name))
  }, [users, campaign, pages, posts])

  const allStatesCount = users?.filter(u => !u.admin && u.active && u.allStates).length ?? 0
  const showStories = campaign.budgetStories > 0 || rows.some(r => r.p.stories.delivered > 0)

  return (
    <div className="hub-card p-0 overflow-hidden">
      <div className="flex items-center justify-between gap-3 p-4 border-b border-border flex-wrap">
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-muted-foreground" />
          <h2 className="text-sm font-semibold text-foreground">Progress by assigned user</h2>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Each person's part = the campaign's pages in their states and that share of its targets.
        </p>
      </div>

      {error ? (
        <p className="p-4 text-xs text-rose-600">{error}</p>
      ) : !users ? (
        <p className="p-4 text-xs text-muted-foreground inline-flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading the team…
        </p>
      ) : rows.length === 0 ? (
        <p className="p-4 text-xs text-muted-foreground">
          Nobody with assigned states has a page in this campaign yet.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[640px]">
            <thead>
              <tr className="text-[10px] uppercase tracking-widest text-muted-foreground border-b border-border">
                <th className="text-left font-medium px-4 py-2.5">User</th>
                <th className="text-right font-medium px-3 py-2.5">Pages</th>
                <th className="text-right font-medium px-3 py-2.5">Posts</th>
                {showStories && <th className="text-right font-medium px-3 py-2.5">Stories</th>}
                <th className="text-right font-medium px-3 py-2.5">Reels</th>
                <th className="text-left font-medium px-4 py-2.5 w-[34%]">Their part done</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ user, p }) => (
                <tr key={user.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-2.5">
                    <div className="text-foreground font-medium truncate max-w-[220px]" title={user.email}>{user.name}</div>
                    <div className="text-[11px] text-muted-foreground truncate max-w-[220px]" title={user.states.join(', ')}>
                      {user.states.join(', ')}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-xs">{p.pageCount}/{p.totalPages}</td>
                  <Cell line={p.posts} />
                  {showStories && <Cell line={p.stories} />}
                  <Cell line={p.reels} />
                  <td className="px-4 py-2.5">
                    <Bar p={p} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {allStatesCount > 0 && rows.length > 0 && (
        <p className="px-4 py-2.5 text-[11px] text-muted-foreground border-t border-border">
          {allStatesCount} {allStatesCount === 1 ? 'person sees' : 'people see'} all states — their part is the whole campaign, shown above.
        </p>
      )}
    </div>
  )
}

function Cell({ line }: { line: { delivered: number; target: number } }) {
  return (
    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-xs text-foreground">
      {line.delivered}<span className="text-muted-foreground">/{line.target}</span>
    </td>
  )
}

export function Bar({ p }: { p: CampaignProgress }) {
  const pct = Math.round(p.pct * 100)
  const tone = p.pct >= 1 ? 'bg-emerald-500' : p.pct >= 0.5 ? 'bg-amber-500' : 'bg-orange-500'
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 flex-1 rounded-full bg-muted overflow-hidden">
        <div className={`h-full ${tone}`} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      <span className="text-xs font-mono tabular-nums text-foreground w-24 text-right shrink-0">
        {p.delivered}/{p.target} · {pct}%
      </span>
    </div>
  )
}
