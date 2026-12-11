import { useMemo, useRef, useState } from 'react'
import { useOutreachPortal, usePortalState } from '@/lib/outreach-portal'
import { Link, useNavigate } from './portal-router'
import { Send, Plus, Search, X, ChevronRight, Filter as FilterIcon, Trash2, Upload, CheckCircle, AlertCircle, ArrowDown } from 'lucide-react'
import {
  useOutreachData, addCampaign, updateCampaign, removeCampaign, campaignMetrics, campaignProgressForScope,
  addLivePostsByUrl, refreshOutreach, formatLocalDate,
  type Campaign, type CampaignStatus,
} from '@/lib/outreach-data'
import { parseCampaignSheet } from '@/lib/outreach-import'
import { canonicalState } from '@/lib/outreach-states'
import AddLivePostsDialog from './AddLivePostsDialog'
import { useCanEditTab, useOutreachAccess } from '@/lib/outreach-access'
import StateSelect from './StateSelect'
import {
  MAX_BUDGET, toBudget, budgetProblem, isRealIsoDate,
  ensureInstagramPage, instagramPageIndex, handleKey, PageNeedsPlaceError, PageStateUnknownError,
} from './import-pages'

const STATUS_CFG: Record<CampaignStatus, { label: string; cls: string }> = {
  planning:  { label: 'Planning',  cls: 'bg-blue-100 text-blue-700' },
  active:    { label: 'Active',    cls: 'bg-emerald-100 text-emerald-700' },
  paused:    { label: 'Paused',    cls: 'bg-amber-100 text-amber-700' },
  completed: { label: 'Completed', cls: 'bg-muted text-muted-foreground' },
}

export default function OutreachCampaigns() {
  const { campaigns, posts, pages, creators } = useOutreachData()
  // FR-06 — scope each campaign's completion to the viewer's states (null for
  // admins / all-states, who keep the org-wide figure).
  const { access } = useOutreachAccess()
  const scopeStates = access && !access.admin && access.scope.kind === 'states' ? access.scope.states : null
  // View on Campaigns shows them; Edit creates, imports and deletes (the server decides the same).
  const canEdit = useCanEditTab('campaigns')
  const navigate = useNavigate()
  const [view, setView] = usePortalState<'cards' | 'table' | 'state'>('outreach.campaigns.view', 'cards')
  const [search, setSearch] = usePortalState('outreach.campaigns.search', '')
  const [status, setStatus] = usePortalState<CampaignStatus | ''>('outreach.campaigns.status', '')
  // PRD 6.7 — state-wise drill-down. `stateFilter` narrows the campaign list to
  // one state; `stateSort` ranks the state rollup by reach or engagement.
  const [stateFilter, setStateFilter] = usePortalState('outreach.campaigns.state', '')
  const [stateSort, setStateSort] = usePortalState<'reach' | 'engagement'>('outreach.campaigns.stateSort', 'reach')
  const [creating, setCreating] = useState(false)
  const [importing, setImporting] = useState(false)
  // Campaign whose "add live posts" dialog is currently open. Set when the
  // CreateCampaignModal finishes (auto-open flow) or could be wired to a
  // campaign-row action in the future.
  const [livePostsFor, setLivePostsFor] = useState<Campaign | null>(null)

  const enriched = useMemo(
    () => campaigns.map(c => ({
      c, m: campaignMetrics(c, posts),
      scoped: scopeStates ? campaignProgressForScope(c, pages, posts, scopeStates) : null,
    })),
    [campaigns, posts, pages, scopeStates],
  )

  async function confirmDelete(c: Campaign) {
    const linked = posts.filter(p => p.campaignId === c.id).length
    const msg = linked > 0
      ? `Delete "${c.name}"? ${linked} post${linked === 1 ? '' : 's'} attributed to it will be kept but unattributed. This cannot be undone.`
      : `Delete "${c.name}"? This cannot be undone.`
    if (!window.confirm(msg)) return
    try { await removeCampaign(c.id) }
    catch (err) { alert(err instanceof Error ? err.message : 'Failed to delete campaign.') }
  }

  // Search + status filter only — the state rollup is built from this so it
  // always shows every state regardless of the active state drill-down.
  const base = useMemo(() => {
    const q = search.trim().toLowerCase()
    return enriched.filter(({ c }) => {
      if (q && !c.name.toLowerCase().includes(q)) return false
      if (status && c.status !== status) return false
      return true
    })
  }, [enriched, search, status])

  const filtered = useMemo(() => {
    const list = stateFilter ? base.filter(({ c }) => (c.state || 'No state') === stateFilter) : base
    return [...list].sort((a, b) => a.c.startDate < b.c.startDate ? 1 : -1)
  }, [base, stateFilter])

  // Per-state rollup (PRD 6.7): aggregated reach + engagement, ranked.
  const stateRollup = useMemo(() => {
    const map = new Map<string, { state: string; count: number; reach: number; engagement: number }>()
    for (const { c, m } of base) {
      const key = c.state || 'No state'
      const e = map.get(key) ?? { state: key, count: 0, reach: 0, engagement: 0 }
      e.count++; e.reach += m.totalReach; e.engagement += m.totalEngagement
      map.set(key, e)
    }
    return [...map.values()].sort((a, b) => stateSort === 'reach' ? b.reach - a.reach : b.engagement - a.engagement)
  }, [base, stateSort])

  return (
    <div className="animate-fade-in space-y-5">

      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-orange-100 flex items-center justify-center">
            <Send className="w-5 h-5 text-orange-600" />
          </div>
          <div>
            <h1 className="text-2xl font-serif text-foreground">Campaigns</h1>
            <p className="text-sm text-muted-foreground">Plan, launch, and track outreach campaigns.</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex bg-card border border-border rounded-lg overflow-hidden text-xs">
            {([['cards', 'Cards'], ['table', 'Table'], ['state', 'State-wise']] as const).map(([v, label]) => (
              <button key={v} onClick={() => setView(v)}
                className={`px-3 py-1.5 transition-colors ${view === v ? 'bg-orange-100 text-orange-700 font-medium' : 'text-muted-foreground hover:bg-accent'}`}>
                {label}
              </button>
            ))}
          </div>
          {canEdit && (
            <>
              <button onClick={() => setImporting(true)}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium border border-border hover:bg-accent transition-colors">
                <Upload className="w-4 h-4" /> Import Excel
              </button>
              <button onClick={() => setCreating(true)}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-orange-600 text-white hover:opacity-90 transition-opacity">
                <Plus className="w-4 h-4" /> New campaign
              </button>
            </>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="hub-card py-3">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={search} onChange={e => setSearch(e.target.value)}
              placeholder="Search campaigns…"
              className="hub-input pl-9 py-1.5" />
          </div>
          <FilterIcon className="w-4 h-4 text-muted-foreground" />
          <select value={status} onChange={e => setStatus(e.target.value as CampaignStatus | '')} className="hub-input py-1.5 text-xs w-32">
            <option value="">Any status</option>
            {Object.entries(STATUS_CFG).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
          {stateFilter && (
            <button onClick={() => setStateFilter('')}
              className="ml-auto inline-flex items-center gap-1 text-xs px-2 py-1 rounded-lg bg-orange-100 text-orange-700 hover:bg-orange-200">
              State: {stateFilter} <X className="w-3 h-3" />
            </button>
          )}
          <span className="text-xs text-muted-foreground ml-auto">{filtered.length} of {campaigns.length} campaigns</span>
        </div>
      </div>

      {/* Body */}
      {view === 'state' ? (
        <div className="hub-card p-0 overflow-x-auto">
          <div className="px-4 py-2.5 border-b border-border text-[11px] text-muted-foreground">
            Reach + engagement by state — click a row to drill into that state's campaigns.
          </div>
          {stateRollup.length === 0 ? (
            <p className="px-3 py-16 text-center text-sm text-muted-foreground">No campaigns match these filters.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-widest text-muted-foreground border-b border-border">
                  <th className="px-3 py-2 w-10">#</th>
                  <th className="px-3 py-2">State</th>
                  <th className="px-3 py-2 text-right">Campaigns</th>
                  <th className="px-3 py-2 text-right">
                    <button onClick={() => setStateSort('reach')}
                      className={`inline-flex items-center gap-1 hover:text-foreground ${stateSort === 'reach' ? 'text-orange-600 font-semibold' : ''}`}>
                      Total Reach {stateSort === 'reach' && <ArrowDown className="w-3 h-3" />}
                    </button>
                  </th>
                  <th className="px-3 py-2 text-right">
                    <button onClick={() => setStateSort('engagement')}
                      className={`inline-flex items-center gap-1 hover:text-foreground ${stateSort === 'engagement' ? 'text-orange-600 font-semibold' : ''}`}>
                      Total Engagement {stateSort === 'engagement' && <ArrowDown className="w-3 h-3" />}
                    </button>
                  </th>
                  <th className="px-3 py-2 w-8"></th>
                </tr>
              </thead>
              <tbody>
                {stateRollup.map((s, i) => (
                  <tr key={s.state} onClick={() => { setStateFilter(s.state); setView('cards') }}
                    title={`View ${s.state} campaigns`}
                    className="border-b border-border last:border-0 hover:bg-accent/40 cursor-pointer transition-colors">
                    <td className="px-3 py-2.5 text-xs text-muted-foreground tabular-nums">{i + 1}</td>
                    <td className="px-3 py-2.5 text-xs font-medium text-foreground">{s.state}</td>
                    <td className="px-3 py-2.5 text-right text-xs font-mono tabular-nums">{s.count}</td>
                    <td className="px-3 py-2.5 text-right text-xs font-mono tabular-nums">{s.reach.toLocaleString('en-IN')}</td>
                    <td className="px-3 py-2.5 text-right text-xs font-mono tabular-nums">{s.engagement.toLocaleString('en-IN')}</td>
                    <td className="px-3 py-2.5"><ChevronRight className="w-4 h-4 text-muted-foreground" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <div className="hub-card text-center py-16">
          <div className="w-12 h-12 rounded-xl bg-orange-50 mx-auto flex items-center justify-center mb-3">
            <Send className="w-6 h-6 text-orange-600" />
          </div>
          <p className="text-sm font-medium text-foreground">No campaigns match these filters.</p>
        </div>
      ) : view === 'cards' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map(({ c, m, scoped }) => (
            <Link key={c.id} to={`/outreach/campaigns/${c.id}`}
              className="hub-card hover:shadow-md transition-shadow block">
              <div className="flex items-start justify-between gap-2 mb-2">
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-semibold text-foreground truncate">{c.name}</h3>
                  <p className="text-[11px] text-muted-foreground">{c.startDate}{c.endDate && ` → ${c.endDate}`}{c.state && ` · ${c.state}`}</p>
                </div>
                <span className={`hub-badge ${STATUS_CFG[c.status].cls} shrink-0`}>{STATUS_CFG[c.status].label}</span>
              </div>
              <p className="text-xs text-muted-foreground mb-3 line-clamp-2">{c.goal || 'No goal set'}</p>

              {/* Progress */}
              <div className="mb-2">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[10px] uppercase tracking-widest text-muted-foreground">Post completion{scoped ? ' · my part' : ''}</span>
                  <span className="text-xs font-mono tabular-nums text-foreground">{Math.round((scoped ? scoped.pct : m.pctConsumed) * 100)}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                  <div className={`h-full ${
                    scoped
                      ? (scoped.pct >= 1 ? 'bg-emerald-500' : scoped.pct >= 0.5 ? 'bg-amber-500' : 'bg-orange-500')
                      : (m.pctConsumed >= 1 ? 'bg-rose-500' : m.pctConsumed >= 0.7 ? 'bg-amber-500' : 'bg-orange-500')}`}
                    style={{ width: `${Math.min(100, (scoped ? scoped.pct : m.pctConsumed) * 100)}%` }} />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center pt-2 border-t border-border">
                <div>
                  <p className="text-sm font-mono tabular-nums text-foreground">{m.postsDelivered}<span className="text-[10px] text-muted-foreground">/{c.budgetPosts}</span></p>
                  <p className="text-[10px] text-muted-foreground">Posts</p>
                </div>
                <div>
                  <p className="text-sm font-mono tabular-nums text-foreground">{m.storiesDelivered}<span className="text-[10px] text-muted-foreground">/{c.budgetStories}</span></p>
                  <p className="text-[10px] text-muted-foreground">Stories</p>
                </div>
                <div>
                  <p className="text-sm font-mono tabular-nums text-foreground">{m.reelsDelivered}<span className="text-[10px] text-muted-foreground">/{c.budgetReels}</span></p>
                  <p className="text-[10px] text-muted-foreground">Reels</p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 mt-3 flex-wrap">
                {c.creativeVariants.map(v => (
                  <span key={v} className="hub-badge bg-muted text-muted-foreground text-[10px]">{v}</span>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground mt-2">
                {c.assignedPageIds.length} pages
                {c.assignedCreatorIds.length > 0 && ` · ${c.assignedCreatorIds.length} creators`} assigned
              </p>
            </Link>
          ))}
        </div>
      ) : (
        <div className="hub-card p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-widest text-muted-foreground border-b border-border">
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2">Dates</th>
                <th className="px-3 py-2">State</th>
                <th className="px-3 py-2 text-right">Budget (P/S/R)</th>
                <th className="px-3 py-2 text-right">Pages + Creators</th>
                <th className="px-3 py-2 text-right">Delivered</th>
                <th className="px-3 py-2 text-right">% consumed</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 w-8"></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(({ c, m, scoped }) => (
                <tr key={c.id} className="border-b border-border last:border-0 hover:bg-accent/40 transition-colors">
                  <td className="px-3 py-2.5">
                    <Link to={`/outreach/campaigns/${c.id}`} className="text-xs font-medium text-foreground hover:underline">{c.name}</Link>
                  </td>
                  <td className="px-3 py-2.5 text-xs text-muted-foreground">{c.startDate}{c.endDate && ` → ${c.endDate}`}</td>
                  <td className="px-3 py-2.5 text-xs text-muted-foreground">{c.state || '—'}</td>
                  <td className="px-3 py-2.5 text-right text-xs font-mono tabular-nums">{c.budgetPosts}/{c.budgetStories}/{c.budgetReels}</td>
                  <td className="px-3 py-2.5 text-right text-xs font-mono tabular-nums">{c.assignedPageIds.length} / {c.assignedCreatorIds.length}</td>
                  <td className="px-3 py-2.5 text-right text-xs font-mono tabular-nums">{m.postsDelivered + m.storiesDelivered + m.reelsDelivered}</td>
                  <td className="px-3 py-2.5 text-right text-xs font-mono tabular-nums">{Math.round((scoped ? scoped.pct : m.pctConsumed) * 100)}%</td>
                  <td className="px-3 py-2.5"><span className={`hub-badge ${STATUS_CFG[c.status].cls}`}>{STATUS_CFG[c.status].label}</span></td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-1">
                      {canEdit && (
                        <button onClick={() => confirmDelete(c)}
                          title="Delete campaign"
                          className="p-1 rounded-md text-muted-foreground hover:bg-rose-50 hover:text-rose-600">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <ChevronRight className="w-4 h-4 text-muted-foreground" />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {creating && (
        <CreateCampaignModal
          pages={pages}
          creators={creators}
          onClose={() => setCreating(false)}
          onCreated={c => {
            setCreating(false)
            // Live posts can now attach to either a page or a creator, so the
            // dialog opens whenever the campaign has at least one assignee of
            // either kind. Otherwise jump to the campaign detail page.
            if (c.assignedPageIds.length + c.assignedCreatorIds.length > 0) {
              setLivePostsFor(c)
            } else {
              navigate(`/outreach/campaigns/${c.id}`)
            }
          }}
        />
      )}

      {livePostsFor && (
        <AddLivePostsDialog
          campaign={livePostsFor}
          onClose={() => setLivePostsFor(null)}
        />
      )}

      {importing && <ImportCampaignsModal onClose={() => setImporting(false)} />}

    </div>
  )
}

// ── Create Campaign Modal ──────────────────────────────────────────────────

function CreateCampaignModal({
  pages, creators, onClose, onCreated,
}: {
  pages: ReturnType<typeof useOutreachData>['pages']
  creators: ReturnType<typeof useOutreachData>['creators']
  onClose: () => void
  /** Fires with the freshly-created campaign so the parent can open the
   *  "add live posts" dialog as a follow-on step. */
  onCreated: (campaign: Campaign) => void
}) {
  const portal = useOutreachPortal()
  const [step, setStep] = useState(1)
  const [form, setForm] = useState({
    name: '', startDate: '', state: '', goal: '',
    budgetPosts: 0, budgetStories: 0, budgetReels: 0,
    variantsRaw: 'set_1, set_2',
    pageIds: [] as string[],
    creatorIds: [] as string[],
    approversRaw: 'Outreach Manager',
  })
  const [pageQuery, setPageQuery] = useState('')
  const [creatorQuery, setCreatorQuery] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  const filteredPages = useMemo(() => {
    const q = pageQuery.trim().toLowerCase()
    return pages.filter(p => !q || p.handle.toLowerCase().includes(q) || p.geography.toLowerCase().includes(q))
  }, [pages, pageQuery])

  const filteredCreators = useMemo(() => {
    const q = creatorQuery.trim().toLowerCase()
    return creators.filter(c => !q || c.handle.toLowerCase().includes(q) || c.geography.toLowerCase().includes(q))
  }, [creators, creatorQuery])

  function togglePage(id: string) {
    setForm(f => ({ ...f, pageIds: f.pageIds.includes(id) ? f.pageIds.filter(x => x !== id) : [...f.pageIds, id] }))
  }

  function toggleCreator(id: string) {
    setForm(f => ({ ...f, creatorIds: f.creatorIds.includes(id) ? f.creatorIds.filter(x => x !== id) : [...f.creatorIds, id] }))
  }

  async function submit() {
    if (submitting) return
    setSubmitting(true)
    setSubmitError(null)
    try {
      const created = await addCampaign({
        portal,
        name: form.name.trim(),
        startDate: form.startDate,
        // Campaigns are open-ended — no end date.
        endDate: '',
        state: form.state.trim(),
        goal: form.goal.trim(),
        status: 'planning',
        budgetPosts: form.budgetPosts,
        budgetStories: form.budgetStories,
        budgetReels: form.budgetReels,
        approvers: form.approversRaw.split(',').map(s => s.trim()).filter(Boolean),
        creativeVariants: form.variantsRaw.split(',').map(s => s.trim()).filter(Boolean),
        assignedPageIds: form.pageIds,
        assignedCreatorIds: form.creatorIds,
      })
      onCreated(created)
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to create campaign.')
      setSubmitting(false)
    }
  }

  // Trimmed, because submit sends the trimmed name: "   " used to pass this
  // step and fail only on the last one with "Invalid campaign payload.".
  const canStep1 = !!form.name.trim() && !!form.startDate
  const canStep2 = form.budgetPosts + form.budgetStories + form.budgetReels > 0
  // No step-3 gate: the server accepts a campaign with nobody assigned and
  // Edit can add pages later. Requiring a tick left a fresh setup — no pages
  // or creators yet — with a greyed-out Next and no reason given.

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 animate-fade-in">
      <div className="bg-card rounded-xl border border-border w-full max-w-2xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between p-4 border-b border-border">
          <div>
            <h2 className="text-base font-serif text-foreground">New campaign</h2>
            <p className="text-xs text-muted-foreground">Step {step} of 4</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-accent text-muted-foreground"><X className="w-4 h-4" /></button>
        </div>

        {/* Stepper */}
        <div className="flex border-b border-border">
          {['Basics', 'Budget', 'Pages & Creators', 'Variants & Approvers'].map((label, i) => (
            <div key={label} className={`flex-1 px-3 py-2 text-center text-[11px] uppercase tracking-widest border-b-2 transition-colors ${
              step === i + 1 ? 'border-orange-600 text-orange-700' : i + 1 < step ? 'border-emerald-500 text-emerald-700' : 'border-transparent text-muted-foreground'
            }`}>
              {i + 1}. {label}
            </div>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {step === 1 && (
            <>
              <div>
                <label className="hub-label">Name *</label>
                <input className="hub-input" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                  placeholder="e.g. Tech Expo April" />
              </div>
              <div>
                <label className="hub-label">Start date *</label>
                <input type="date" className="hub-input" value={form.startDate} onChange={e => setForm(f => ({ ...f, startDate: e.target.value }))} />
              </div>
              <div>
                <label className="hub-label">State</label>
                {/* The master list only. Page states used to be merged in, which
                    offered "gujarat" and "  gujarat  " beside "Gujarat". */}
                <StateSelect value={form.state} onChange={state => setForm(f => ({ ...f, state }))}
                  allowEmpty="Not tied to one state" aria-label="State" />
              </div>
              <div>
                <label className="hub-label">Description</label>
                <textarea className="hub-input resize-none" rows={3} value={form.goal} onChange={e => setForm(f => ({ ...f, goal: e.target.value }))}
                  placeholder="Optional — e.g. 500k reach, 2% engagement rate" />
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <p className="text-xs text-muted-foreground mb-2">Budget = inventory units this campaign should consume across all assigned pages.</p>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="hub-label">Posts</label>
                  <input type="number" min={0} max={MAX_BUDGET} step={1} className="hub-input" value={form.budgetPosts}
                    onChange={e => setForm(f => ({ ...f, budgetPosts: toBudget(e.target.value) }))} />
                </div>
                <div>
                  <label className="hub-label">Stories</label>
                  <input type="number" min={0} max={MAX_BUDGET} step={1} className="hub-input" value={form.budgetStories}
                    onChange={e => setForm(f => ({ ...f, budgetStories: toBudget(e.target.value) }))} />
                </div>
                <div>
                  <label className="hub-label">Reels</label>
                  <input type="number" min={0} max={MAX_BUDGET} step={1} className="hub-input" value={form.budgetReels}
                    onChange={e => setForm(f => ({ ...f, budgetReels: toBudget(e.target.value) }))} />
                </div>
              </div>
              <div className="hub-card bg-orange-50 border-orange-200 text-xs text-orange-900 py-2">
                Total budget: <strong>{form.budgetPosts + form.budgetStories + form.budgetReels}</strong> units across {form.pageIds.length + form.creatorIds.length || '—'} pages + creators
              </div>
              {!canStep2 && (
                <p className="text-[11px] text-muted-foreground">Enter at least one post, story or reel to continue (whole numbers, up to {MAX_BUDGET.toLocaleString('en-IN')} each).</p>
              )}
            </>
          )}

          {step === 3 && (
            <>
              {form.pageIds.length + form.creatorIds.length === 0 && (
                <p className="text-[11px] text-muted-foreground">
                  Nothing selected yet — that's fine; you can assign pages and creators later from the campaign's Edit.
                </p>
              )}
              {/* Pages section */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                    Pages <span className="font-normal normal-case tracking-normal">— {form.pageIds.length} of {pages.length} selected</span>
                  </p>
                  <input value={pageQuery} onChange={e => setPageQuery(e.target.value)} placeholder="Filter pages…" className="hub-input py-1 text-xs w-48" />
                </div>
                <div className="border border-border rounded-lg max-h-48 overflow-y-auto divide-y divide-border">
                  {filteredPages.length === 0 ? (
                    <p className="px-3 py-6 text-xs text-muted-foreground text-center">No pages match.</p>
                  ) : filteredPages.map(p => (
                    <label key={p.id} className="flex items-center gap-3 px-3 py-2 hover:bg-accent cursor-pointer">
                      <input type="checkbox" checked={form.pageIds.includes(p.id)} onChange={() => togglePage(p.id)} />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-foreground truncate">@{p.handle}</p>
                        <p className="text-[11px] text-muted-foreground truncate">{p.geography} · {p.type}</p>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              {/* Creators section */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                    Creators <span className="font-normal normal-case tracking-normal">— {form.creatorIds.length} of {creators.length} selected</span>
                  </p>
                  <input value={creatorQuery} onChange={e => setCreatorQuery(e.target.value)} placeholder="Filter creators…" className="hub-input py-1 text-xs w-48" />
                </div>
                <div className="border border-border rounded-lg max-h-48 overflow-y-auto divide-y divide-border">
                  {filteredCreators.length === 0 ? (
                    <p className="px-3 py-6 text-xs text-muted-foreground text-center">
                      {creators.length === 0 ? 'No creators yet — add them from the Creators page.' : 'No creators match.'}
                    </p>
                  ) : filteredCreators.map(c => (
                    <label key={c.id} className="flex items-center gap-3 px-3 py-2 hover:bg-accent cursor-pointer">
                      <input type="checkbox" checked={form.creatorIds.includes(c.id)} onChange={() => toggleCreator(c.id)} />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-foreground truncate">@{c.handle}</p>
                        <p className="text-[11px] text-muted-foreground truncate">{c.geography} · {c.type}</p>
                      </div>
                    </label>
                  ))}
                </div>
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <div>
                <label className="hub-label">Creative variants (comma-separated)</label>
                <input className="hub-input" value={form.variantsRaw}
                  onChange={e => setForm(f => ({ ...f, variantsRaw: e.target.value }))}
                  placeholder="set_1, set_2, garud, drone" />
                <p className="text-[11px] text-muted-foreground mt-1">Variants tag each post so you can compare which creative pulled best.</p>
              </div>
              <div>
                <label className="hub-label">Approvers (comma-separated)</label>
                <input className="hub-input" value={form.approversRaw}
                  onChange={e => setForm(f => ({ ...f, approversRaw: e.target.value }))}
                  placeholder="Outreach Manager, Brand Lead" />
              </div>
              <div className="hub-card bg-muted text-xs space-y-1">
                <p><strong>{form.name}</strong> · {form.startDate}{form.state && ` · ${form.state}`}</p>
                <p>{form.budgetPosts} posts · {form.budgetStories} stories · {form.budgetReels} reels</p>
                <p>{form.pageIds.length} pages · {form.creatorIds.length} creators · {form.variantsRaw.split(',').filter(Boolean).length} variants</p>
              </div>
            </>
          )}
        </div>

        {submitError && (
          <div className="px-4 py-2 text-xs text-rose-700 bg-rose-50 border-t border-rose-200">{submitError}</div>
        )}
        <div className="flex items-center justify-between p-4 border-t border-border">
          <button onClick={() => step > 1 ? setStep(step - 1) : onClose()}
            disabled={submitting}
            className="px-4 py-2 rounded-lg border border-border text-sm text-muted-foreground hover:bg-accent disabled:opacity-40">
            {step > 1 ? 'Back' : 'Cancel'}
          </button>
          {step < 4 ? (
            <button onClick={() => setStep(step + 1)}
              disabled={(step === 1 && !canStep1) || (step === 2 && !canStep2)}
              className="px-4 py-2 rounded-lg bg-orange-600 text-white text-sm font-medium hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed">
              Next
            </button>
          ) : (
            <button onClick={submit}
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-orange-600 text-white text-sm font-medium hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed">
              {submitting ? 'Creating…' : 'Create campaign'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ── Import Campaigns via Excel ─────────────────────────────────────────────
//
// One sheet creates (or updates) everything: the campaign card, its
// post/story/reel budgets, creative variants, page assignments — creating any
// page the DB doesn't know yet — and the live posts under each page, fetched
// per row via Apify (paid; runs sequentially with a progress line).

interface ImportOutcome {
  campaignsCreated: number
  campaignsUpdated: number
  pagesAssigned: number
  pagesCreated: number
  postsAdded: number
  skipped: string[]
}

function ImportCampaignsModal({ onClose }: { onClose: () => void }) {
  const { campaigns, pages } = useOutreachData()
  const portal = useOutreachPortal()
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [done, setDone] = useState<ImportOutcome | null>(null)

  async function onFile(file: File) {
    setBusy(true)
    const outcome: ImportOutcome = {
      campaignsCreated: 0, campaignsUpdated: 0, pagesAssigned: 0, pagesCreated: 0, postsAdded: 0, skipped: [],
    }
    try {
      setProgress('Reading sheet…')
      const { campaigns: groups, warnings } = await parseCampaignSheet(file)
      outcome.skipped.push(...warnings)
      if (groups.length === 0) {
        outcome.skipped.push('No campaigns found — the sheet needs at least a campaign-name column.')
        setDone(outcome)
        return
      }

      // Local indexes, updated as we create things so later groups see them.
      const campaignByName = new Map(campaigns.map(c => [c.name.trim().toLowerCase(), c]))
      const pageIdByHandle = instagramPageIndex(pages)

      for (const g of groups) {
        try {
          const existing = campaignByName.get(g.name.trim().toLowerCase())

          // 0) Cells the server would refuse — checked before any page is
          //    created, so a campaign that cannot be saved leaves nothing
          //    half-made behind. An impossible date ("31/02/2026") used to
          //    reach Postgres and come back as "Internal server error.".
          const problems: string[] = []
          const badDate = !!g.startDate && !isRealIsoDate(g.startDate)
          if (badDate && !existing) problems.push(`start date ${g.startDate} is not a real date`)
          for (const [label, n] of [['Posts', g.budgetPosts], ['Stories', g.budgetStories], ['Reels', g.budgetReels]] as const) {
            const p = budgetProblem(label, n)
            if (p) problems.push(p)
          }
          if (problems.length > 0) {
            outcome.skipped.push(`"${g.name}" — not imported: ${problems.join('; ')}. Fix the sheet and upload it again.`)
            continue
          }
          if (badDate) outcome.skipped.push(`"${g.name}" — start date ${g.startDate} is not a real date; kept the campaign's current start date.`)

          // The sheet's State, as the master list names it: '' when blank,
          // null when it matches nothing. An unknown state no longer rides in
          // the same request as the page assignments — the server refuses it,
          // and the assignments used to be lost with it.
          const campaignState = canonicalState(g.state)
          if (campaignState === null) {
            outcome.skipped.push(`"${g.name}" — State "${g.state}" is not an Indian state or union territory; ${existing ? "kept the campaign's current state" : 'saved the campaign without a state'}. Fix the sheet or pick the state on the campaign.`)
          }

          // 1) Resolve this group's pages, creating any the DB doesn't have.
          //    The id is whatever the server answers with — it is not always
          //    slug(handle), since a taken id gets a suffix. A page that cannot
          //    be created is reported on its own and the campaign still saves
          //    with the rest; one missing State used to drop the whole campaign.
          const rows: { pageId: string; handle: string; variant: string; links: string[] }[] = []
          for (const row of g.pages) {
            try {
              if (!pageIdByHandle.has(handleKey(row.handle))) {
                setProgress(`"${g.name}" — creating page @${row.handle}…`)
              }
              const { id, created } = await ensureInstagramPage({
                handle: row.handle, geography: g.state, state: g.state,
                type: 'state', followerTier: '3',
                inventoryPosts: 0, inventoryStories: 0,
                notes: `Created by campaign import (${g.name})`,
              }, pageIdByHandle, portal)
              if (created) outcome.pagesCreated++
              rows.push({ pageId: id, handle: row.handle, variant: row.variant, links: row.links })
            } catch (err) {
              outcome.skipped.push(err instanceof PageNeedsPlaceError
                ? `"${g.name}" — @${err.handle} not added: it is a new page and the sheet gives this campaign no State. Add a State column (or add the page on All Pages) and upload again — the campaign is updated, not duplicated.`
                : err instanceof PageStateUnknownError
                  ? `"${g.name}" — @${err.handle} not added: it is a new page and "${err.state}" is not an Indian state or union territory. Fix the State cell (or add the page on All Pages) and upload again.`
                  : `"${g.name}" — @${row.handle} not added: ${err instanceof Error ? err.message : 'failed'}`)
            }
          }

          // 2) Create the campaign — or update it when the name already
          //    exists (pages/variants merge in; non-empty sheet values win).
          setProgress(`"${g.name}" — saving campaign…`)
          let campaign: Campaign
          if (existing) {
            const patch: Partial<Campaign> = {
              assignedPageIds: Array.from(new Set([...existing.assignedPageIds, ...rows.map(r => r.pageId)])),
              creativeVariants: Array.from(new Set([...existing.creativeVariants, ...g.variants])),
            }
            if (g.startDate && !badDate) patch.startDate = g.startDate
            if (campaignState) patch.state = campaignState
            if (g.goal) patch.goal = g.goal
            if (g.budgetPosts) patch.budgetPosts = g.budgetPosts
            if (g.budgetStories) patch.budgetStories = g.budgetStories
            if (g.budgetReels) patch.budgetReels = g.budgetReels
            await updateCampaign(existing.id, patch)
            campaign = { ...existing, ...patch }
            outcome.campaignsUpdated++
          } else {
            // Local day, not toISOString's UTC day — before 05:30 IST that is yesterday.
            const startDate = g.startDate || formatLocalDate(new Date())
            campaign = await addCampaign({
              portal, name: g.name, startDate, endDate: '',
              state: campaignState ?? '', goal: g.goal, status: 'planning',
              budgetPosts: g.budgetPosts, budgetStories: g.budgetStories, budgetReels: g.budgetReels,
              approvers: ['Outreach Manager'], creativeVariants: g.variants,
              assignedPageIds: rows.map(r => r.pageId), assignedCreatorIds: [],
            })
            outcome.campaignsCreated++
          }
          campaignByName.set(g.name.trim().toLowerCase(), campaign)
          outcome.pagesAssigned += rows.length

          // 3) Live posts — one Apify fetch per page row (paid; sequential so
          //    the progress line stays truthful and failures stay attributable).
          for (const row of rows) {
            if (row.links.length === 0) continue
            setProgress(`"${g.name}" — fetching ${row.links.length} post link${row.links.length === 1 ? '' : 's'} for @${row.handle}…`)
            try {
              const res = await addLivePostsByUrl({
                urls: row.links, pageId: row.pageId, campaignId: campaign.id,
                creativeVariant: row.variant || undefined,
              })
              outcome.postsAdded += res.posts.length
              for (const s of res.skipped) outcome.skipped.push(`@${row.handle}: ${s.url} — ${s.reason}`)
            } catch (err) {
              outcome.skipped.push(`@${row.handle} (${row.links.length} link${row.links.length === 1 ? '' : 's'}) — ${err instanceof Error ? err.message : 'failed'}`)
            }
          }
        } catch (err) {
          outcome.skipped.push(`"${g.name}" — ${err instanceof Error ? err.message : 'failed'}`)
        }
      }
      // Pages were created straight through the API; campaigns refetch on
      // save, but a sheet whose campaigns all failed would leave them unseen.
      if (outcome.pagesCreated > 0) await refreshOutreach().catch(() => {})
      setDone(outcome)
    } catch (err) {
      outcome.skipped.push(err instanceof Error ? err.message : 'Could not read the file.')
      setDone(outcome)
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 animate-fade-in" onClick={() => { if (!busy) onClose() }}>
      <div className="bg-card rounded-xl border border-border w-full max-w-lg" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b border-border">
          <div>
            <h2 className="text-base font-serif text-foreground">Import campaigns from Excel</h2>
            <p className="text-xs text-muted-foreground">Campaign details, budgets, variants, pages and their live post links — all from one .xlsx / .csv.</p>
          </div>
          <button onClick={onClose} disabled={busy} className="p-2 rounded-lg hover:bg-accent text-muted-foreground disabled:opacity-40"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-4 space-y-3">
          {!done ? (
            <div className="text-center py-6">
              <Upload className={`w-10 h-10 text-muted-foreground mx-auto mb-3 ${busy ? 'animate-pulse' : ''}`} />
              {busy ? (
                <>
                  <p className="text-sm text-foreground mb-1">Importing…</p>
                  <p className="text-xs text-muted-foreground mb-4">{progress || 'Working…'}</p>
                </>
              ) : (
                <>
                  <p className="text-sm text-foreground mb-1">Choose a spreadsheet to upload</p>
                  <p className="text-xs text-muted-foreground mb-1">
                    Recognised columns: campaign, start, state, description, posts, stories, reels, variant, page, post links.
                  </p>
                  <p className="text-[11px] text-muted-foreground mb-4">
                    One row per page — leave the campaign cells blank on continuation rows (merged cells work).
                    Post links are fetched via Apify and added as live posts under each page.
                    Re-uploading a sheet with an existing campaign name updates that campaign instead of duplicating it.
                  </p>
                </>
              )}
              <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden"
                onChange={e => { const f = e.target.files?.[0]; if (f) onFile(f) }} />
              <button onClick={() => fileRef.current?.click()} disabled={busy}
                className="px-4 py-2 rounded-lg bg-orange-600 text-white text-sm font-medium hover:opacity-90 disabled:opacity-50">
                {busy ? 'Importing…' : 'Select file'}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="hub-card bg-emerald-50 border-emerald-200 text-sm text-emerald-900">
                <p className="flex items-center gap-2 font-semibold"><CheckCircle className="w-4 h-4" /> Import finished</p>
                <ul className="text-xs mt-2 space-y-0.5">
                  <li>· {done.campaignsCreated} campaign{done.campaignsCreated === 1 ? '' : 's'} created{done.campaignsUpdated > 0 && `, ${done.campaignsUpdated} updated`}</li>
                  <li>· {done.pagesAssigned} page assignment{done.pagesAssigned === 1 ? '' : 's'}{done.pagesCreated > 0 && ` (${done.pagesCreated} new page${done.pagesCreated === 1 ? '' : 's'} created)`}</li>
                  <li>· {done.postsAdded} live post{done.postsAdded === 1 ? '' : 's'} added</li>
                </ul>
              </div>
              {done.skipped.length > 0 && (
                <div className="hub-card bg-amber-50 border-amber-200 text-xs text-amber-900">
                  <p className="flex items-center gap-1.5 font-semibold mb-2"><AlertCircle className="w-4 h-4" /> Skipped {done.skipped.length}</p>
                  <ul className="space-y-0.5 max-h-40 overflow-y-auto">
                    {done.skipped.slice(0, 30).map((s, i) => <li key={i}>· {s}</li>)}
                    {done.skipped.length > 30 && <li className="text-amber-700">…and {done.skipped.length - 30} more</li>}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center justify-end gap-2 p-4 border-t border-border">
          <button onClick={onClose} disabled={busy}
            className="px-4 py-2 rounded-lg border border-border text-sm text-muted-foreground hover:bg-accent disabled:opacity-40">
            {done ? 'Done' : busy ? 'Importing…' : 'Cancel'}
          </button>
        </div>
      </div>
    </div>
  )
}
