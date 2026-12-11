import { useMemo, useState } from 'react'
import { usePortalState } from '@/lib/outreach-portal'
import { useParams } from 'react-router-dom'
import { Link, useNavigate } from './portal-router'
import { BackLink } from './BackLink'
import {
  Send, Calendar, Heart, Eye, FileText, Pause, Play, CheckCircle,
  Link as LinkIcon, Trash2, Users, Download, Pencil, X, Sparkles, RefreshCw, Loader2,
} from 'lucide-react'
import AddLivePostsDialog from './AddLivePostsDialog'
import MoveToPortalButton from './MoveToPortalButton'
import CampaignUserProgress from './CampaignUserProgress'
import { useCanEditPosts, useCanEditTab, useIsOutreachAdmin, useOutreachAccess } from '@/lib/outreach-access'
import { buildCampaignReport, exportCampaignReportPdf, exportCampaignReportDocx } from '@/lib/outreach-export'
import {
  BarChart, Bar, ResponsiveContainer, XAxis, YAxis, Tooltip, CartesianGrid,
} from 'recharts'
import {
  useOutreachData, updateCampaign, removeCampaign, campaignMetrics, campaignProgressForScope, recommendPages,
  syncCampaignNow,
  PAGE_CONTENT_PREFERENCES,
  type Campaign, type CampaignStatus, type OutreachPage, type OutreachCreator, type Post, type Platform,
  effectiveViews
} from '@/lib/outreach-data'

// The server refuses budgets outside 0..100000 (whole numbers only).
const BUDGET_MAX = 100000

/** A typed budget as the whole, in-range number the server will accept. */
function toBudget(raw: string): number {
  return Math.min(BUDGET_MAX, Math.max(0, Math.floor(Number(raw) || 0)))
}

const STATUS_CFG: Record<CampaignStatus, { label: string; cls: string }> = {
  planning:  { label: 'Planning',  cls: 'bg-blue-100 text-blue-700' },
  active:    { label: 'Active',    cls: 'bg-emerald-100 text-emerald-700' },
  paused:    { label: 'Paused',    cls: 'bg-amber-100 text-amber-700' },
  completed: { label: 'Completed', cls: 'bg-muted text-muted-foreground' },
}

export default function OutreachCampaignDetail() {
  const { campaignId } = useParams<{ campaignId: string }>()
  const { campaigns, posts, pages, creators } = useOutreachData()
  const navigate = useNavigate()
  const campaign = campaigns.find(c => c.id === campaignId)
  const [showAllPages, setShowAllPages] = useState(false)
  // By tab level, as the server decides: Edit on Campaigns changes a campaign.
  const canEdit = useCanEditTab('campaigns')
  const canEditPosts = useCanEditPosts()
  const isAdmin = useIsOutreachAdmin()
  const [livePostsOpen, setLivePostsOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  // Account filter: All / Instagram / Facebook. Scopes every number and table
  // on this screen to posts (and pages) of the chosen platform.
  const [platformFilter, setPlatformFilter] = usePortalState<'all' | Platform>('outreach.campaign.platform', 'all')
  const [syncing, setSyncing] = useState(false)
  const [syncMsg, setSyncMsg] = useState<string | null>(null)
  const [syncErr, setSyncErr] = useState<string | null>(null)

  // Sync just this campaign's live posts (paid Apify calls, tightly scoped).
  async function handleCampaignSync() {
    if (!campaign || syncing) return
    setSyncing(true)
    setSyncMsg(null)
    setSyncErr(null)
    try {
      const r = await syncCampaignNow(campaign.id)
      const parts = [`${r.refreshed} post${r.refreshed === 1 ? '' : 's'} updated`]
      if (r.failed > 0) parts.push(`${r.failed} failed`)
      setSyncMsg(parts.join(' · '))
    } catch (err) {
      setSyncErr(err instanceof Error ? err.message : 'Campaign sync failed.')
    } finally {
      setSyncing(false)
    }
  }

  async function handleDelete() {
    if (!campaign) return
    const linked = posts.filter(p => p.campaignId === campaign.id).length
    // The posts go with it: outreach_posts.campaign_id is ON DELETE CASCADE
    // (deliberately, so a deleted campaign's posts stop counting on its pages).
    // This used to promise they'd be "kept but unattributed".
    const msg = linked > 0
      ? `Delete "${campaign.name}"? This will also delete the ${linked} post${linked === 1 ? '' : 's'} attributed to it. This cannot be undone.`
      : `Delete "${campaign.name}"? This cannot be undone.`
    if (!window.confirm(msg)) return
    setDeleting(true)
    try {
      await removeCampaign(campaign.id)
      navigate('/outreach/campaigns')
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to delete campaign.')
      setDeleting(false)
    }
  }

  // Posts scoped to the account filter — every widget below derives from this.
  const scopedPosts = useMemo(
    () => platformFilter === 'all' ? posts : posts.filter(p => p.platform === platformFilter),
    [posts, platformFilter],
  )

  const m = useMemo(() => campaign ? campaignMetrics(campaign, scopedPosts) : null, [campaign, scopedPosts])
  // A state-restricted viewer sees THEIR part of the campaign: its pages in
  // their states and that share of its post / story / reel targets — not the
  // whole campaign's totals. Admins / all-states keep the campaign-wide figures.
  const { access } = useOutreachAccess()
  const scopeStates = access && !access.admin && access.scope.kind === 'states' ? access.scope.states : null
  const scoped = useMemo(
    () => campaign && scopeStates ? campaignProgressForScope(campaign, pages, posts, scopeStates) : null,
    [campaign, pages, posts, scopeStates],
  )
  // The same part, narrowed to the chosen account (Instagram / Facebook) for the KPI tiles.
  const scopedKpi = useMemo(
    () => campaign && scopeStates ? campaignProgressForScope(campaign, pages, scopedPosts, scopeStates) : null,
    [campaign, pages, scopedPosts, scopeStates],
  )

  const perPage = useMemo(() => {
    if (!campaign) return []
    return campaign.assignedPageIds
      .filter(pid => {
        if (platformFilter === 'all') return true
        const page = pages.find(p => p.id === pid)
        return page?.platform === platformFilter
      })
      .map(pid => {
      const page = pages.find(p => p.id === pid)
      // Only count posts explicitly added via Add Live Posts — Apify-synced
      // backlog posts (the page's lifetime Instagram feed) get attributed by
      // accident otherwise and inflate every campaign's "delivered" count.
      const pp = scopedPosts.filter(p => p.pageId === pid && p.campaignId === campaign.id && p.addedAsLive)
      return {
        page,
        delivered: pp.length,
        likes: pp.reduce((s, p) => s + p.likes, 0),
        comments: pp.reduce((s, p) => s + p.comments, 0),
        views: pp.reduce((s, p) => s + effectiveViews(p), 0),
        engagement: pp.reduce((s, p) => s + p.likes + p.comments + p.saves + p.shares, 0),
      }
    }).filter(x => x.page).sort((a, b) => b.engagement - a.engagement)
  }, [campaign, scopedPosts, pages, platformFilter])

  const variantStats = useMemo(() => {
    if (!campaign) return []
    return campaign.creativeVariants.map(v => {
      const vp = scopedPosts.filter(p => p.campaignId === campaign.id && p.creativeVariant === v && p.addedAsLive)
      return {
        variant: v,
        posts: vp.length,
        avgEng: vp.length ? Math.round(vp.reduce((s, p) => s + p.likes + p.comments + p.saves + p.shares, 0) / vp.length) : 0,
      }
    })
  }, [campaign, scopedPosts])

  if (!campaign || !m) {
    return (
      <div className="animate-fade-in space-y-4">
        <BackLink fallback="/outreach/campaigns" label="Back to Campaigns" />
        <div className="hub-card text-center py-12">
          <p className="text-sm text-muted-foreground">Campaign not found.</p>
        </div>
      </div>
    )
  }

  function setStatus(s: CampaignStatus) {
    if (!campaign) return
    updateCampaign(campaign.id, { status: s })
  }

  return (
    <div className="animate-fade-in space-y-5">

      <BackLink fallback="/outreach/campaigns" label="Back to Campaigns" />

      <div className="hub-card">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-xl bg-orange-100 flex items-center justify-center">
              <Send className="w-6 h-6 text-orange-600" />
            </div>
            <div>
              <h1 className="text-xl font-serif text-foreground">{campaign.name}</h1>
              <p className="text-sm text-muted-foreground">
                {campaign.startDate}{campaign.endDate && ` → ${campaign.endDate}`}
                {campaign.state && ` · ${campaign.state}`}
                {' · '}{campaign.assignedPageIds.length} pages
                {campaign.assignedCreatorIds.length > 0 && ` · ${campaign.assignedCreatorIds.length} creators`}
                {' · '}{campaign.creativeVariants.length} variants
              </p>
              {campaign.goal && <p className="text-xs text-muted-foreground mt-1">Goal: {campaign.goal}</p>}
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`hub-badge ${STATUS_CFG[campaign.status].cls}`}>{STATUS_CFG[campaign.status].label}</span>
            {canEdit && (
              <button
                onClick={() => setEditing(true)}
                title="Edit pages, budgets and variants"
                className="text-xs px-2.5 py-1.5 rounded-lg bg-violet-100 text-violet-700 hover:opacity-80 inline-flex items-center gap-1"
              >
                <Pencil className="w-3 h-3" /> Edit
              </button>
            )}
            {canEditPosts && (
              <button
                onClick={() => setLivePostsOpen(true)}
                className="text-xs px-2.5 py-1.5 rounded-lg bg-orange-100 text-orange-700 hover:opacity-80 inline-flex items-center gap-1"
              >
                <LinkIcon className="w-3 h-3" /> Add live posts
              </button>
            )}
            {/* A sync is a paid Apify run: the outreach manager's call. */}
            {isAdmin && (
              <button
                onClick={handleCampaignSync}
                disabled={syncing}
                title="Re-scrape only this campaign's posts and reels and update their stats"
                className="text-xs px-2.5 py-1.5 rounded-lg bg-emerald-100 text-emerald-700 hover:opacity-80 inline-flex items-center gap-1 disabled:opacity-50"
              >
                {syncing ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                {syncing ? 'Syncing…' : 'Sync'}
              </button>
            )}
            <button
              onClick={() => exportCampaignReportPdf(buildCampaignReport(campaign, pages, creators, posts))}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-blue-100 text-blue-700 hover:opacity-80 inline-flex items-center gap-1"
            >
              <Download className="w-3 h-3" /> Export PDF
            </button>
            <button
              onClick={async () => { await exportCampaignReportDocx(buildCampaignReport(campaign, pages, creators, posts)) }}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-indigo-100 text-indigo-700 hover:opacity-80 inline-flex items-center gap-1"
            >
              <Download className="w-3 h-3" /> Export Word
            </button>
            {canEdit && campaign.status === 'planning' && (
              <button onClick={() => setStatus('active')} className="text-xs px-2.5 py-1.5 rounded-lg bg-emerald-100 text-emerald-700 hover:opacity-80 inline-flex items-center gap-1">
                <Play className="w-3 h-3" /> Activate
              </button>
            )}
            {canEdit && campaign.status === 'active' && (
              <>
                <button onClick={() => setStatus('paused')} className="text-xs px-2.5 py-1.5 rounded-lg bg-amber-100 text-amber-700 hover:opacity-80 inline-flex items-center gap-1">
                  <Pause className="w-3 h-3" /> Pause
                </button>
                <button onClick={() => setStatus('completed')} className="text-xs px-2.5 py-1.5 rounded-lg bg-muted text-muted-foreground hover:opacity-80 inline-flex items-center gap-1">
                  <CheckCircle className="w-3 h-3" /> Complete
                </button>
              </>
            )}
            {canEdit && campaign.status === 'paused' && (
              <button onClick={() => setStatus('active')} className="text-xs px-2.5 py-1.5 rounded-lg bg-emerald-100 text-emerald-700 hover:opacity-80 inline-flex items-center gap-1">
                <Play className="w-3 h-3" /> Resume
              </button>
            )}
            <MoveToPortalButton campaign={campaign} />
            {canEdit && (
              <button onClick={handleDelete} disabled={deleting}
                title="Delete campaign"
                className="text-xs px-2.5 py-1.5 rounded-lg bg-rose-100 text-rose-700 hover:opacity-80 inline-flex items-center gap-1 disabled:opacity-50">
                <Trash2 className="w-3 h-3" /> {deleting ? 'Deleting…' : 'Delete'}
              </button>
            )}
          </div>
        </div>

        {/* Campaign sync result */}
        {(syncMsg || syncErr) && (
          <p className={`mt-2 text-xs ${syncErr ? 'text-rose-600' : 'text-emerald-700'}`}>
            {syncErr ?? `Campaign synced — ${syncMsg}`}
          </p>
        )}

        {/* Account filter — Instagram / Facebook. Scopes the KPIs, per-page
            delivery and variant charts to posts of that platform only. */}
        <div className="mt-4 flex items-center gap-2 flex-wrap">
          <span className="text-[10px] uppercase tracking-widest text-muted-foreground">Account</span>
          {([['all', 'All'], ['instagram', 'Instagram'], ['facebook', 'Facebook']] as const).map(([val, label]) => (
            <button key={val} type="button" onClick={() => setPlatformFilter(val)}
              className={`text-[11px] px-2.5 py-1 rounded-lg border transition-colors ${
                platformFilter === val
                  ? val === 'facebook' ? 'bg-blue-100 border-blue-300 text-blue-700 font-medium'
                    : val === 'instagram' ? 'bg-orange-100 border-orange-300 text-orange-700 font-medium'
                    : 'bg-foreground/10 border-foreground/20 text-foreground font-medium'
                  : 'bg-card border-border text-muted-foreground hover:bg-accent'
              }`}>
              {label}
            </button>
          ))}
          {platformFilter !== 'all' && (
            <span className="text-[11px] text-muted-foreground">
              Showing only {platformFilter === 'facebook' ? 'Facebook' : 'Instagram'} pages and their posts / reels.
            </span>
          )}
        </div>

        {/* Progress */}
        <div className="mt-4">
          <div className="flex items-center justify-between mb-1">
            <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
              Post completion{scoped ? ` · my part (${scoped.pageCount} of ${scoped.totalPages} pages)` : ''}
            </span>
            <span className="text-xs font-mono tabular-nums text-foreground">
              {scoped
                ? `${scoped.delivered} / ${scoped.target} (${Math.round(scoped.pct * 100)}%)`
                : `${m.postsDelivered + m.storiesDelivered + m.reelsDelivered} / ${m.totalBudget} (${Math.round(m.pctConsumed * 100)}%)`}
            </span>
          </div>
          <div className="h-2 rounded-full bg-muted overflow-hidden">
            <div className={`h-full ${
              scoped
                ? (scoped.pct >= 1 ? 'bg-emerald-500' : scoped.pct >= 0.5 ? 'bg-amber-500' : 'bg-orange-500')
                : (m.pctConsumed >= 1 ? 'bg-rose-500' : m.pctConsumed >= 0.7 ? 'bg-amber-500' : 'bg-orange-500')}`}
              style={{ width: `${Math.min(100, (scoped ? scoped.pct : m.pctConsumed) * 100)}%` }} />
          </div>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {scopedKpi ? (
          <>
            <Kpi label="My posts" value={`${scopedKpi.posts.delivered}/${scopedKpi.posts.target}`} icon={FileText} bg="bg-orange-50" color="text-orange-600" />
            <Kpi label="My stories" value={`${scopedKpi.stories.delivered}/${scopedKpi.stories.target}`} icon={FileText} bg="bg-blue-50" color="text-blue-600" />
            <Kpi label="My reels" value={`${scopedKpi.reels.delivered}/${scopedKpi.reels.target}`} icon={FileText} bg="bg-rose-50" color="text-rose-600" />
            <Kpi label="My reach" value={fmt(scopedKpi.reach)} icon={Eye} bg="bg-emerald-50" color="text-emerald-600" />
            <Kpi label="My engagement" value={fmt(scopedKpi.engagement)} icon={Heart} bg="bg-amber-50" color="text-amber-600" />
          </>
        ) : (
          <>
            <Kpi label="Posts"  value={`${m.postsDelivered}/${campaign.budgetPosts}`}  icon={FileText} bg="bg-orange-50" color="text-orange-600" />
            <Kpi label="Stories" value={`${m.storiesDelivered}/${campaign.budgetStories}`} icon={FileText} bg="bg-blue-50" color="text-blue-600" />
            <Kpi label="Reels"  value={`${m.reelsDelivered}/${campaign.budgetReels}`}  icon={FileText} bg="bg-rose-50" color="text-rose-600" />
            <Kpi label="Total reach" value={fmt(m.totalReach)} icon={Eye} bg="bg-emerald-50" color="text-emerald-600" />
            <Kpi label="Total engagement" value={fmt(m.totalEngagement)} icon={Heart} bg="bg-amber-50" color="text-amber-600" />
          </>
        )}
      </div>

      {/* Management: each assigned person's part of this campaign. */}
      {isAdmin && <CampaignUserProgress campaign={campaign} pages={pages} posts={posts} />}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Per-page delivery table */}
        <div className="hub-card lg:col-span-2 p-0 overflow-hidden">
          <div className="flex items-center justify-between p-4 border-b border-border">
            <h2 className="text-sm font-semibold text-foreground">Per-page delivery</h2>
            {perPage.length > 8 && (
              <button onClick={() => setShowAllPages(s => !s)} className="text-xs text-orange-600 hover:underline">
                {showAllPages ? 'Show top 8' : `Show all ${perPage.length}`}
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-widest text-muted-foreground border-b border-border">
                  <th className="px-3 py-2">Page</th>
                  <th className="px-3 py-2">Geography</th>
                  <th className="px-3 py-2 text-right">Delivered</th>
                  <th className="px-3 py-2 text-right">Reach</th>
                  <th className="px-3 py-2 text-right">Engagement</th>
                  <th className="px-3 py-2 w-8"></th>
                </tr>
              </thead>
              <tbody>
                {(showAllPages ? perPage : perPage.slice(0, 8)).map(({ page, delivered, views, engagement }) => page && (
                  <tr key={page.id} className="border-b border-border last:border-0 hover:bg-accent/40">
                    <td className="px-3 py-2.5">
                      <Link to={`/outreach/pages/${page.id}`} className="text-xs font-medium text-foreground hover:underline">@{page.handle}</Link>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-muted-foreground">{page.geography}</td>
                    <td className="px-3 py-2.5 text-right text-xs font-mono tabular-nums">{delivered}</td>
                    {/* Reach = total views for this page in the campaign; show the
                        exact number rather than an abbreviation. */}
                    <td className="px-3 py-2.5 text-right text-xs font-mono tabular-nums" title={`${views.toLocaleString('en-US')} views`}>{views.toLocaleString('en-US')}</td>
                    <td className="px-3 py-2.5 text-right text-xs font-mono tabular-nums">{fmt(engagement)}</td>
                    <td className="px-3 py-2.5 text-right">
                      {canEdit && <button
                        onClick={async () => {
                          if (!campaign) return
                          if (!confirm(`Remove @${page.handle} from this campaign? The page itself stays — only the assignment is cleared.`)) return
                          await updateCampaign(campaign.id, {
                            assignedPageIds: campaign.assignedPageIds.filter(id => id !== page.id),
                          })
                        }}
                        title="Remove page from campaign"
                        className="p-1 rounded-md text-muted-foreground hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Variant performance */}
        <div className="hub-card">
          <h2 className="text-sm font-semibold text-foreground mb-3">Creative variant performance</h2>
          {variantStats.length === 0 ? (
            <p className="text-sm text-muted-foreground py-6 text-center">No variants defined.</p>
          ) : (
            <ResponsiveContainer width="100%" height={Math.max(160, variantStats.length * 32)}>
              <BarChart data={variantStats} layout="vertical" margin={{ top: 0, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false} />
                <YAxis dataKey="variant" type="category" tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false} width={64} />
                <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid hsl(var(--border))', background: 'hsl(var(--card))' }} />
                <Bar dataKey="avgEng" fill="#f97316" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
          <div className="mt-3 space-y-1">
            {variantStats.map(v => (
              <div key={v.variant} className="flex items-center justify-between text-xs">
                <span className="font-mono">{v.variant}</span>
                <span className="text-muted-foreground">{v.posts} posts · {fmt(v.avgEng)} avg eng</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Assigned creators — listed separately from pages since creators are
          a distinct entity. Sync isn't wired up for creators yet, so we show
          profile info and Instagram links rather than per-creator post stats. */}
      <div className="hub-card">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
            <Users className="w-4 h-4 text-muted-foreground" /> Assigned creators
            <span className="text-xs text-muted-foreground font-normal">({campaign.assignedCreatorIds.length})</span>
          </h2>
        </div>
        {campaign.assignedCreatorIds.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4 text-center">No creators assigned.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {campaign.assignedCreatorIds.map(cid => {
              const creator = creators.find(c => c.id === cid)
              if (!creator) {
                return (
                  <div key={cid} className="hub-card py-2 bg-muted/40">
                    <p className="text-xs text-muted-foreground italic">Deleted creator ({cid})</p>
                  </div>
                )
              }
              return (
                <Link key={cid} to={`/outreach/creators/${creator.id}`}
                  className="hub-card py-2 hover:shadow-md transition-shadow flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-orange-100 flex items-center justify-center shrink-0">
                    <span className="text-xs font-semibold text-orange-700">{creator.handle[0]?.toUpperCase()}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-foreground truncate">@{creator.handle}</p>
                    <p className="text-[11px] text-muted-foreground truncate">
                      {creator.geography} · <span className="uppercase">{creator.type}</span> · Tier {creator.followerTier}
                    </p>
                  </div>
                </Link>
              )
            })}
          </div>
        )}
      </div>

      <div className="hub-card">
        <h2 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
          <Calendar className="w-4 h-4 text-muted-foreground" /> Approvers
        </h2>
        <div className="flex flex-wrap gap-2">
          {campaign.approvers.length === 0 ? (
            <span className="text-xs text-muted-foreground">No approvers set.</span>
          ) : campaign.approvers.map(a => (
            <span key={a} className="hub-badge bg-orange-50 text-orange-700">{a}</span>
          ))}
        </div>
      </div>

      {livePostsOpen && (
        <AddLivePostsDialog campaign={campaign} onClose={() => setLivePostsOpen(false)} />
      )}
      {editing && (
        <EditCampaignModal campaign={campaign} pages={pages} creators={creators} posts={posts} onClose={() => setEditing(false)} />
      )}

    </div>
  )
}

// ── Edit campaign: pages + post/story/reel budgets + variants ──────────────
//
// Post-creation editing the wizard doesn't cover: assign more pages (or
// unassign), retune the posts/stories/reels budget, and adjust the creative
// variant list. Saves via a single updateCampaign patch.
function EditCampaignModal({ campaign, pages, creators, posts, onClose }: {
  campaign: Campaign
  pages: OutreachPage[]
  creators: OutreachCreator[]
  posts: Post[]
  onClose: () => void
}) {
  const [budgetPosts, setBudgetPosts] = useState(campaign.budgetPosts)
  const [budgetStories, setBudgetStories] = useState(campaign.budgetStories)
  const [budgetReels, setBudgetReels] = useState(campaign.budgetReels)
  const [variantsRaw, setVariantsRaw] = useState(campaign.creativeVariants.join(', '))
  const [pageIds, setPageIds] = useState<string[]>(campaign.assignedPageIds)
  const [creatorIds, setCreatorIds] = useState<string[]>(campaign.assignedCreatorIds)
  const [query, setQuery] = useState('')
  const [creatorQuery, setCreatorQuery] = useState('')
  // Optional content-preference target for the recommendation engine (PRD 6.4).
  const [recPref, setRecPref] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = pages.filter(p => !q || p.handle.toLowerCase().includes(q) || p.geography.toLowerCase().includes(q))
    // Assigned pages float to the top so unassigning doesn't require scrolling.
    return [...list].sort((a, b) => Number(pageIds.includes(b.id)) - Number(pageIds.includes(a.id)) || a.handle.localeCompare(b.handle))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally NOT resorting on pageIds so rows don't jump while ticking
  }, [pages, query])

  const filteredCreators = useMemo(() => {
    const q = creatorQuery.trim().toLowerCase()
    const list = creators.filter(c => !q || c.handle.toLowerCase().includes(q) || c.geography.toLowerCase().includes(q))
    return [...list].sort((a, b) => Number(creatorIds.includes(b.id)) - Number(creatorIds.includes(a.id)) || a.handle.localeCompare(b.handle))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keep rows stable while ticking
  }, [creators, creatorQuery])

  // Recommended pages: ranked by state/preference match + historical reach,
  // excluding pages already ticked. Recomputes as the user assigns/unassigns.
  const recommendations = useMemo(
    () => recommendPages(pages, posts, {
      campaignState: campaign.state,
      preference: recPref || undefined,
      excludeIds: new Set(pageIds),
      limit: 5,
    }),
    [pages, posts, campaign.state, recPref, pageIds],
  )

  function toggle(id: string) {
    setPageIds(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])
  }
  function toggleCreator(id: string) {
    setCreatorIds(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])
  }

  async function save() {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      await updateCampaign(campaign.id, {
        budgetPosts, budgetStories, budgetReels,
        creativeVariants: variantsRaw.split(',').map(s => s.trim()).filter(Boolean),
        assignedPageIds: pageIds,
        assignedCreatorIds: creatorIds,
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save changes.')
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 animate-fade-in" onClick={() => { if (!saving) onClose() }}>
      <div className="bg-card rounded-xl border border-border w-full max-w-2xl max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b border-border">
          <div>
            <h2 className="text-base font-serif text-foreground">Edit “{campaign.name}”</h2>
            <p className="text-xs text-muted-foreground">Pages, creators, post/story/reel budgets and creative variants.</p>
          </div>
          <button onClick={onClose} disabled={saving} className="p-2 rounded-lg hover:bg-accent text-muted-foreground disabled:opacity-40"><X className="w-4 h-4" /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Budgets */}
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-2">Budget (inventory units)</p>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="hub-label">Posts</label>
                <input type="number" min={0} max={BUDGET_MAX} step={1} className="hub-input" value={budgetPosts}
                  onChange={e => setBudgetPosts(toBudget(e.target.value))} />
              </div>
              <div>
                <label className="hub-label">Stories</label>
                <input type="number" min={0} max={BUDGET_MAX} step={1} className="hub-input" value={budgetStories}
                  onChange={e => setBudgetStories(toBudget(e.target.value))} />
              </div>
              <div>
                <label className="hub-label">Reels</label>
                <input type="number" min={0} max={BUDGET_MAX} step={1} className="hub-input" value={budgetReels}
                  onChange={e => setBudgetReels(toBudget(e.target.value))} />
              </div>
            </div>
          </div>

          {/* Variants */}
          <div>
            <label className="hub-label">Creative variants (comma-separated)</label>
            <input className="hub-input" value={variantsRaw} onChange={e => setVariantsRaw(e.target.value)}
              placeholder="set_1, set_2, garud, drone" />
            <p className="text-[11px] text-muted-foreground mt-1">Removing a variant doesn't touch posts already tagged with it.</p>
          </div>

          {/* Pages */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                Pages <span className="font-normal normal-case tracking-normal">— {pageIds.length} assigned</span>
              </p>
              <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Filter pages…" className="hub-input py-1 text-xs w-48" />
            </div>

            {/* Recommended pages (PRD 6.4) — ranked by state/preference match +
                historical reach. Suggestions only; the full list stays below. */}
            <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50/60 p-2.5">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-widest text-amber-700 flex items-center gap-1">
                  <Sparkles className="w-3 h-3" /> Recommended pages
                </p>
                <select value={recPref} onChange={e => setRecPref(e.target.value)}
                  title="Match recommendations to a content preference"
                  className="hub-input py-1 text-[11px] w-40">
                  <option value="">Any content</option>
                  {PAGE_CONTENT_PREFERENCES.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              {recommendations.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">
                  No recommendations yet — set the campaign's state, add pages with post history, or pick a content preference.
                </p>
              ) : (
                <div className="space-y-1">
                  {recommendations.map(r => (
                    <div key={r.page.id} className="flex items-center gap-2 text-xs">
                      <button type="button" onClick={() => toggle(r.page.id)}
                        className="px-1.5 py-0.5 rounded border border-amber-300 bg-white text-amber-700 hover:bg-amber-100 text-[11px] font-medium shrink-0">
                        + Add
                      </button>
                      <span className="font-medium text-foreground shrink-0">@{r.page.handle}</span>
                      <span className="text-muted-foreground truncate">
                        {r.stateMatch && <span className="text-emerald-600">{campaign.state}</span>}
                        {r.prefMatch && <span>{r.stateMatch ? ' · ' : ''}{recPref}</span>}
                        {(r.stateMatch || r.prefMatch) && ' · '}
                        avg reach {r.avgReach.toLocaleString('en-IN')}
                        {r.postsConsidered > 0 ? ` (${r.postsConsidered} post${r.postsConsidered === 1 ? '' : 's'})` : ' (no history)'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="border border-border rounded-lg max-h-56 overflow-y-auto divide-y divide-border">
              {filtered.length === 0 ? (
                <p className="px-3 py-6 text-xs text-muted-foreground text-center">No pages match.</p>
              ) : filtered.map(p => (
                <label key={p.id} className="flex items-center gap-3 px-3 py-2 hover:bg-accent cursor-pointer">
                  <input type="checkbox" checked={pageIds.includes(p.id)} onChange={() => toggle(p.id)} />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-foreground truncate">@{p.handle}</p>
                    <p className="text-[11px] text-muted-foreground truncate">{p.geography} · {p.type}</p>
                  </div>
                </label>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground mt-1">Unassigning a page keeps its posts attributed to the campaign; it just leaves the delivery table.</p>
          </div>

          {/* Creators (PRD 6.1) — link existing creator profiles to this campaign. */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                Creators <span className="font-normal normal-case tracking-normal">— {creatorIds.length} assigned</span>
              </p>
              <input value={creatorQuery} onChange={e => setCreatorQuery(e.target.value)} placeholder="Filter creators…" className="hub-input py-1 text-xs w-48" />
            </div>
            <div className="border border-border rounded-lg max-h-56 overflow-y-auto divide-y divide-border">
              {filteredCreators.length === 0 ? (
                <p className="px-3 py-6 text-xs text-muted-foreground text-center">
                  {creators.length === 0 ? 'No creators yet — add them in the Creators panel first.' : 'No creators match.'}
                </p>
              ) : filteredCreators.map(c => (
                <label key={c.id} className="flex items-center gap-3 px-3 py-2 hover:bg-accent cursor-pointer">
                  <input type="checkbox" checked={creatorIds.includes(c.id)} onChange={() => toggleCreator(c.id)} />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-foreground truncate">@{c.handle}</p>
                    <p className="text-[11px] text-muted-foreground truncate">{c.geography} · {c.type} · Tier {c.followerTier}</p>
                  </div>
                </label>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground mt-1">Linked creators show on the campaign and in its exported report. Attribute a creator's post to the campaign via “Add live posts”.</p>
          </div>
        </div>

        {error && <div className="px-4 py-2 text-xs text-rose-700 bg-rose-50 border-t border-rose-200">{error}</div>}
        <div className="flex items-center justify-end gap-2 p-4 border-t border-border">
          <button onClick={onClose} disabled={saving}
            className="px-4 py-2 rounded-lg border border-border text-sm text-muted-foreground hover:bg-accent disabled:opacity-40">Cancel</button>
          <button onClick={save} disabled={saving}
            className="px-4 py-2 rounded-lg bg-orange-600 text-white text-sm font-medium hover:opacity-90 disabled:opacity-50">
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>
    </div>
  )
}

function Kpi({ label, value, icon: Icon, bg, color }: { label: string; value: string; icon: React.ElementType; bg: string; color: string }) {
  return (
    <div className="hub-card flex items-center gap-3 py-3">
      <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${bg} shrink-0`}>
        <Icon className={`w-4 h-4 ${color}`} />
      </div>
      <div className="min-w-0">
        <div className="text-lg font-serif text-foreground leading-none">{value}</div>
        <div className="text-[11px] text-muted-foreground mt-1 truncate">{label}</div>
      </div>
    </div>
  )
}

function fmt(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(n)
}
