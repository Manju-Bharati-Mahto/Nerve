import { useMemo, useState } from 'react'
import { PORTAL_LABEL, otherPortal, useOutreachPortal, usePortalState } from '@/lib/outreach-portal'
import { useSearchParams } from 'react-router-dom'
import { Link } from './portal-router'
import {
  FileText, Search, Filter as FilterIcon, Download, Plus,
  ArrowUpDown, ArrowUp, ArrowDown, ExternalLink, Trash2, LinkIcon,
  Upload, Pencil, ArrowRightLeft,
} from 'lucide-react'
import {
  useOutreachData, pageMetrics, removePage,
  pageOpenUrl, isValidInstagramHandle, assignedPageIdSet, toCsv,
  PAGE_CONTENT_TYPES, FOLLOWER_TIERS, type FollowerTier, type PageContentType, type OutreachPage, type Platform,
} from '@/lib/outreach-data'
import ImportPagesDialog from './ImportPagesDialog'
import MoveToPortalDialog from './MoveToPortalDialog'
import { AddPageModal } from './OutreachAnalytics'
import EditPageModal from './EditPageModal'
import { useCanEditPosts, useCanEditTab, useIsOutreachAdmin } from '@/lib/outreach-access'
import AddLivePostsDialog from './AddLivePostsDialog'
import { geographyKey, geographyOptions } from '@/lib/outreach-states'

type SortKey = 'handle' | 'tier' | 'geography' | 'total' | 'consumed' | 'lastPost' | 'status'

/** FR-05 — the latest successful (operator-added) post date, as an unambiguous
 *  "18 Nov 2026"; 'Never posted' when a page has no recorded post. */
function formatLastPost(iso: string | null): string {
  if (!iso) return 'Never posted'
  const d = new Date(iso)
  return isNaN(d.getTime())
    ? 'Never posted'
    : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}
type SortDir = 'asc' | 'desc'

export default function OutreachAllPages() {
  const { pages, posts, campaigns } = useOutreachData()
  /* What this person may change here, by their tabs (Account Tabs
     requirements): Edit on All Pages edits a page; adding or deleting one is
     the outreach manager's. The server refuses the rest whatever is shown;
     this only spares them a button that fails. */
  const canEdit = useCanEditTab('pages')
  const canEditPosts = useCanEditPosts()
  const isAdmin = useIsOutreachAdmin()
  const portal = useOutreachPortal()
  const assigned = useMemo(() => assignedPageIdSet(campaigns), [campaigns])
  const [searchParams] = useSearchParams()
  // Pages to highlight, sourced from ?ids=ID1,ID2 (e.g. coming from the
  // dashboard's "X pages have not posted this month" alert).
  const highlightIds = useMemo(() => {
    const raw = searchParams.get('ids')
    return new Set(raw ? raw.split(',').map(s => s.trim()).filter(Boolean) : [])
  }, [searchParams])

  // Platform sub-tab: Instagram (default) or Facebook. Each shows the full
  // inventory ledger for pages on that platform only.
  // A ?platform= in the link (from another page) wins over the last choice.
  const [platform, setPlatform] = usePortalState<Platform>('outreach.pages.platform', 'instagram', {
    override: searchParams.get('platform') === 'facebook' ? 'facebook'
      : searchParams.get('platform') === 'instagram' ? 'instagram' : null,
  })
  const [search, setSearch] = usePortalState('outreach.pages.search', '')
  const [tier, setTier] = usePortalState<FollowerTier | ''>('outreach.pages.tier', '')
  // Kept as a list in storage; a Set everywhere it is used.
  const [contentTypeList, setContentTypeList] = usePortalState<PageContentType[]>('outreach.pages.contentTypes', [])
  const contentTypeFilter = useMemo(() => new Set(contentTypeList), [contentTypeList])
  const setContentTypeFilter = (next: Set<PageContentType> | ((prev: Set<PageContentType>) => Set<PageContentType>)) =>
    setContentTypeList(prev => [...(typeof next === 'function' ? next(new Set(prev)) : next)])
  const [geography, setGeography] = usePortalState<string>('outreach.pages.geography', '')
  const [invStatus, setInvStatus] = usePortalState<'all' | 'over-used' | 'under-used' | 'on-track' | 'idle'>(
    'outreach.pages.status', 'all',
    // Arriving from the idle-pages alert sets the filter to idle so the
    // user sees the relevant set right away.
    { override: searchParams.get('filter') === 'idle' ? 'idle' : null },
  )
  const [sort, setSort] = usePortalState<{ key: SortKey; dir: SortDir }>('outreach.pages.sort', { key: 'consumed', dir: 'desc' })
  const [creating, setCreating] = useState(false)
  const [importing, setImporting] = useState(false)
  // Which page is currently the target of the "Add live posts" dialog (null = closed).
  const [livePostsPageId, setLivePostsPageId] = useState<string | null>(null)
  // Page currently open in the Edit page dialog.
  const [editingPage, setEditingPage] = useState<OutreachPage | null>(null)
  /* Pages ticked to be moved to the other portal. Ticks stay while the filters
     change, so a person can search, tick, search again and move them together. */
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [moving, setMoving] = useState(false)
  const tickedPages = useMemo(() => pages.filter(p => ticked.has(p.id)), [pages, ticked])
  const tick = (ids: string[], on: boolean) => setTicked(prev => {
    const next = new Set(prev)
    for (const id of ids) { if (on) next.add(id); else next.delete(id) }
    return next
  })

  /* One entry per geography however it was typed ("Start up" / "Startup",
     "MP" / "Madhya pradesh"), sorted without regard to case. The filter holds
     the geography's KEY, so choosing it catches every spelling. */
  const geographies = useMemo(() => geographyOptions(pages.map(p => p.geography)), [pages])
  const geographyLabel = useMemo(() => new Map(geographies.map(g => [g.key, g.label])), [geographies])

  function toggleContentType(t: PageContentType) {
    setContentTypeFilter(prev => {
      const next = new Set(prev)
      if (next.has(t)) next.delete(t); else next.add(t)
      return next
    })
  }

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    const enriched = pages.map(p => {
      const m = pageMetrics(p, posts)
      const total = p.inventoryPosts + p.inventoryStories
      // Consumed inventory is posts only — stories do not draw it down.
      const consumed = m.postsDone
      return { page: p, m, total, consumed }
    })
    const filtered = enriched.filter(({ page, m }) => {
      if (page.platform !== platform) return false
      if (q && !`${page.handle} ${page.geography}`.toLowerCase().includes(q)) return false
      if (tier && page.followerTier !== tier) return false
      if (geography && geographyKey(page.geography) !== geography) return false
      if (invStatus !== 'all' && m.status !== invStatus) return false
      // Content-type filter: page must have AT LEAST ONE of the selected types.
      if (contentTypeFilter.size > 0 && !page.contentTypes.some(t => contentTypeFilter.has(t))) return false
      return true
    })
    const dir = sort.dir === 'asc' ? 1 : -1
    filtered.sort((a, b) => {
      const k = sort.key
      const av: number | string =
        k === 'handle'    ? a.page.handle :
        k === 'tier'      ? a.page.followerTier :
        k === 'geography' ? geographyKey(a.page.geography) :
        k === 'total'     ? a.total :
        k === 'consumed'  ? a.consumed :
        k === 'lastPost'  ? (a.m.lastPostDate ?? '') :
        a.m.status
      const bv: number | string =
        k === 'handle'    ? b.page.handle :
        k === 'tier'      ? b.page.followerTier :
        k === 'geography' ? geographyKey(b.page.geography) :
        k === 'total'     ? b.total :
        k === 'consumed'  ? b.consumed :
        k === 'lastPost'  ? (b.m.lastPostDate ?? '') :
        b.m.status
      if (typeof av === 'string' && typeof bv === 'string') return av.localeCompare(bv) * dir
      return ((av as number) - (bv as number)) * dir
    })
    return filtered
  }, [pages, posts, platform, search, tier, contentTypeFilter, geography, invStatus, sort])

  async function confirmDelete(page: OutreachPage) {
    const linked = posts.filter(p => p.pageId === page.id).length
    const msg = linked > 0
      ? `Delete @${page.handle}? This will also remove ${linked} post${linked === 1 ? '' : 's'}. This cannot be undone.`
      : `Delete @${page.handle}? This cannot be undone.`
    if (!window.confirm(msg)) return
    try { await removePage(page.id) }
    catch (err) { alert(err instanceof Error ? err.message : 'Failed to delete page.') }
  }

  function toggleSort(key: SortKey) {
    setSort(s => s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' })
  }

  function exportCSV() {
    const header = ['handle', 'platform', 'tier', 'geography', 'state', 'total_inventory', 'consumed_inventory', 'last_post', 'status', 'inventory_status']
    const lines = rows.map(({ page, total, consumed, m }) => [
      page.handle, page.platform, page.followerTier, page.geography, page.state, total, consumed, m.lastPostDate ?? 'Never posted', m.status,
      assigned.has(page.id) ? 'assigned' : 'available',
    ])
    const csv = toCsv([header, ...lines])
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${portal === 'meme' ? 'meme' : 'outreach-all'}-pages-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="animate-fade-in space-y-5">

      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-orange-100 flex items-center justify-center">
            <FileText className="w-5 h-5 text-orange-600" />
          </div>
          <div>
            <h1 className="text-2xl font-serif text-foreground">All Pages</h1>
            <p className="text-sm text-muted-foreground">Inventory ledger across every page — total, consumed, and AI-suggested monthly pace.</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <>
              <button onClick={() => setCreating(true)} className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-orange-600 text-white hover:opacity-90">
                <Plus className="w-4 h-4" /> Add page
              </button>
              <button onClick={() => setImporting(true)} className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium border border-border hover:bg-accent">
                <Upload className="w-4 h-4" /> Import Excel
              </button>
            </>
          )}
          <button onClick={exportCSV} className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium border border-border hover:bg-accent">
            <Download className="w-4 h-4" /> Export CSV
          </button>
        </div>
      </div>

      {/* Platform sub-tabs — Insta / FB. Each shows that platform's full
          inventory ledger; counts update live as pages are added. */}
      <div className="flex items-center gap-1 border-b border-border">
        {(['instagram', 'facebook'] as const).map(pl => {
          const count = pages.filter(p => p.platform === pl).length
          const active = platform === pl
          return (
            <button key={pl} onClick={() => setPlatform(pl)}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                active
                  ? pl === 'facebook' ? 'border-blue-600 text-blue-700' : 'border-orange-600 text-orange-700'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}>
              {pl === 'facebook' ? 'Facebook' : 'Instagram'}
              <span className="ml-1.5 text-xs text-muted-foreground">({count})</span>
            </button>
          )
        })}
        {platform === 'facebook' && (
          <span className="ml-auto text-[11px] text-muted-foreground pb-1.5">
            Facebook pages sync the same way Instagram pages do — use Sync now or Add live posts to pull real metrics.
          </span>
        )}
      </div>

      {/* Filters */}
      <div className="hub-card py-3">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={search} onChange={e => setSearch(e.target.value)}
              placeholder="Search handle or geography…"
              className="hub-input pl-9 py-1.5" />
          </div>
          <FilterIcon className="w-4 h-4 text-muted-foreground" />
          <select value={tier} onChange={e => setTier(e.target.value as FollowerTier | '')} className="hub-input py-1.5 text-xs w-28">
            <option value="">Any tier</option>
            {FOLLOWER_TIERS.map(t => <option key={t} value={t}>Tier {t}</option>)}
          </select>
          <select value={geography} onChange={e => setGeography(e.target.value)} className="hub-input py-1.5 text-xs w-36">
            <option value="">Any geography</option>
            {geographies.map(g => <option key={g.key} value={g.key}>{g.label}</option>)}
          </select>
          <select value={invStatus} onChange={e => setInvStatus(e.target.value as typeof invStatus)} className="hub-input py-1.5 text-xs w-36">
            <option value="all">Any status</option>
            <option value="over-used">Over-used</option>
            <option value="on-track">On-track</option>
            <option value="under-used">Under-used</option>
            <option value="idle">Idle</option>
          </select>
          <span className="text-xs text-muted-foreground ml-auto">{rows.length} pages</span>
        </div>
        {/* Content-type chips — multi-select. Page matches if it has at least
            one of the selected content types. */}
        <div className="flex items-center gap-2 mt-2 flex-wrap">
          <span className="text-[11px] uppercase tracking-widest text-muted-foreground">Content type</span>
          {PAGE_CONTENT_TYPES.map(t => {
            const selected = contentTypeFilter.has(t)
            return (
              <button key={t} type="button" onClick={() => toggleContentType(t)}
                className={`text-[11px] px-2.5 py-1 rounded-lg border transition-colors capitalize ${
                  selected
                    ? 'bg-orange-100 border-orange-300 text-orange-700 font-medium'
                    : 'bg-card border-border text-muted-foreground hover:bg-accent'
                }`}>
                {t}
              </button>
            )
          })}
          {contentTypeFilter.size > 0 && (
            <button type="button" onClick={() => setContentTypeFilter(new Set())}
              className="text-[11px] text-muted-foreground hover:text-foreground underline">
              Clear
            </button>
          )}
        </div>
      </div>

      {tickedPages.length > 0 && (
        <div className="hub-card py-2.5 flex items-center gap-3 flex-wrap sticky top-2 z-10">
          <span className="text-sm text-foreground">{tickedPages.length} page{tickedPages.length === 1 ? '' : 's'} selected</span>
          <button onClick={() => setMoving(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-primary text-primary-foreground hover:opacity-90">
            <ArrowRightLeft className="w-3.5 h-3.5" /> Move to {PORTAL_LABEL[otherPortal(portal)]}
          </button>
          <button onClick={() => setTicked(new Set())} className="text-xs text-muted-foreground hover:text-foreground underline">Clear</button>
        </div>
      )}

      {/* Table */}
      <div className="hub-card p-0 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-widest text-muted-foreground border-b border-border">
              {isAdmin && (
                <th className="pl-3 py-2 w-8">
                  <input type="checkbox" aria-label="Select every page listed" disabled={rows.length === 0}
                    checked={rows.length > 0 && rows.every(r => ticked.has(r.page.id))}
                    onChange={e => tick(rows.map(r => r.page.id), e.target.checked)} />
                </th>
              )}
              <Th label="Total Inventory"    sk="total"     sort={sort} onClick={toggleSort} className="text-right" />
              <Th label="Consumed Inventory" sk="consumed"  sort={sort} onClick={toggleSort} className="text-right" />
              <Th label="Page Name"          sk="handle"    sort={sort} onClick={toggleSort} />
              <Th label="Tier"               sk="tier"      sort={sort} onClick={toggleSort} />
              <Th label="Geography"          sk="geography" sort={sort} onClick={toggleSort} />
              <Th label="Last Post"          sk="lastPost"  sort={sort} onClick={toggleSort} />
              <Th label="Status"             sk="status"    sort={sort} onClick={toggleSort} />
              <th className="px-3 py-2 w-8"></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={isAdmin ? 9 : 8} className="px-3 py-12 text-center text-sm text-muted-foreground">
                {portal === 'meme' && pages.length === 0
                  ? isAdmin
                    ? 'No meme pages yet. Add one here, or select pages in Outreach → All Pages and choose Move to Meme Pages.'
                    : 'No meme pages yet.'
                  : 'No pages match these filters.'}
              </td></tr>
            ) : rows.map(({ page, m, consumed }) => (
              <tr key={page.id} className={`border-b border-border last:border-0 transition-colors ${
                highlightIds.has(page.id) ? 'bg-orange-50 hover:bg-orange-100' : 'hover:bg-accent/40'
              }`}>
                {isAdmin && (
                  <td className="pl-3 py-2.5">
                    <input type="checkbox" aria-label={`Select @${page.handle}`} checked={ticked.has(page.id)}
                      onChange={e => tick([page.id], e.target.checked)} />
                  </td>
                )}
                <td className="px-3 py-2.5 text-right text-xs font-mono tabular-nums text-foreground whitespace-nowrap">
                  {page.inventoryPosts} <span className="text-[10px] text-muted-foreground">(Posts)</span>
                  <span className="text-muted-foreground"> & </span>
                  {page.inventoryStories} <span className="text-[10px] text-muted-foreground">(Stories)</span>
                </td>
                <td className="px-3 py-2.5 text-right text-xs font-mono tabular-nums text-foreground whitespace-nowrap">
                  {consumed} <span className="text-[10px] text-muted-foreground">(Posts)</span>
                  <span className="text-[10px] text-muted-foreground"> · {Math.round(m.pctConsumed * 100)}%</span>
                </td>
                <td className="px-3 py-2.5">
                  <div className="flex items-center gap-1.5">
                    <Link to={`/outreach/pages/${page.id}`} className="text-xs font-medium text-foreground hover:underline">@{page.handle}</Link>
                    {(page.pageLink || page.platform === 'facebook' || isValidInstagramHandle(page.handle)) && (
                      <a href={pageOpenUrl(page)} target="_blank" rel="noreferrer"
                        title={`Open @${page.handle} on ${page.platform === 'facebook' ? 'Facebook' : 'Instagram'}`}
                        className="text-muted-foreground hover:text-orange-600">
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  <div className="mt-0.5 text-[10px] text-muted-foreground">
                    {page.contentPreferences.length > 0
                      ? page.contentPreferences.join(' · ')
                      : <span className="italic opacity-70">Content pref: Not set</span>}
                  </div>
                </td>
                <td className="px-3 py-2.5">
                  <span className="hub-badge bg-orange-50 text-orange-700 text-[10px]">Tier {page.followerTier}</span>
                </td>
                <td className="px-3 py-2.5 text-xs text-foreground">{geographyLabel.get(geographyKey(page.geography)) ?? page.geography}</td>
                <td className="px-3 py-2.5 text-xs text-foreground whitespace-nowrap">
                  {formatLastPost(m.lastPostDate)}
                </td>
                <td className="px-3 py-2.5"><StatusBadge status={m.status} /></td>
                <td className="px-3 py-2.5">
                  <div className="flex items-center gap-1">
                    {canEditPosts && (
                      <button onClick={() => setLivePostsPageId(page.id)}
                        title="Add live posts to this page"
                        className="p-1 rounded-md text-muted-foreground hover:bg-orange-50 hover:text-orange-600">
                        <LinkIcon className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canEdit && (
                      <button onClick={() => setEditingPage(page)}
                        title="Edit page — name, link, state, inventory" aria-label={`Edit @${page.handle}`}
                        className="p-1 rounded-md text-muted-foreground hover:bg-orange-50 hover:text-orange-600">
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {isAdmin && (
                      <button onClick={() => confirmDelete(page)}
                        title="Delete page"
                        className="p-1 rounded-md text-muted-foreground hover:bg-rose-50 hover:text-rose-600">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {creating && <AddPageModal defaultPlatform={platform} onClose={() => setCreating(false)} />}
      {editingPage && <EditPageModal page={editingPage} onClose={() => setEditingPage(null)} />}
      {moving && tickedPages.length > 0 && (
        <MoveToPortalDialog pages={tickedPages} onClose={() => setMoving(false)} onMoved={() => setTicked(new Set())} />
      )}
      {importing && <ImportPagesDialog onClose={() => setImporting(false)} />}
      {livePostsPageId && (
        <AddLivePostsDialog
          mode="page"
          pageId={livePostsPageId}
          onClose={() => setLivePostsPageId(null)}
        />
      )}
    </div>
  )
}

function Th({ label, sk, sort, onClick, className = '' }:
  { label: string; sk: SortKey; sort: { key: SortKey; dir: SortDir }; onClick: (k: SortKey) => void; className?: string }) {
  const Icon = sort.key !== sk ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <th className={`px-3 py-2 ${className}`}>
      <button onClick={() => onClick(sk)} className="inline-flex items-center gap-1 hover:text-foreground transition-colors">
        {label} <Icon className="w-3 h-3" />
      </button>
    </th>
  )
}

function StatusBadge({ status }: { status: 'over-used' | 'under-used' | 'on-track' | 'idle' }) {
  const map = {
    'over-used':  { label: 'Over-used',  cls: 'bg-rose-100 text-rose-700' },
    'on-track':   { label: 'On-track',   cls: 'bg-emerald-100 text-emerald-700' },
    'under-used': { label: 'Under-used', cls: 'bg-amber-100 text-amber-700' },
    'idle':       { label: 'Idle',       cls: 'bg-muted text-muted-foreground' },
  }
  const m = map[status]
  return <span className={`hub-badge ${m.cls}`}>{m.label}</span>
}
