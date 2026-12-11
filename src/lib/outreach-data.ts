/**
 * Outreach domain data — pages, campaigns, posts.
 *
 * Backed by the server (/api/outreach/*). The in-memory store is hydrated
 * on first `useOutreachData()` call and refreshed after every mutation.
 * Components consume camelCase shapes; we translate to/from the server's
 * snake_case at the boundary.
 *
 * No seed data lives here on purpose — the server seeds the page directory
 * once on first boot, and metrics come from the Apify sync.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { useAuth } from '@/hooks/useAuth'
import { useOutreachAccess, type OutreachAccess } from './outreach-access'
import { readablePortals, useOutreachPortal, type OutreachPortal } from './outreach-portal'
import { api, type ServerOutreachPage, type ServerOutreachCreator, type ServerOutreachCampaign, type ServerOutreachPost } from './api'
import { OUTREACH_STATE_NAMES, canonicalState, stateKey as matchKey, tidyText } from './outreach-states'

// ── Types (camelCase, frontend-facing) ─────────────────────────────────────

export const PAGE_TYPES = ['state', 'pu'] as const
export type PageType = typeof PAGE_TYPES[number]

// Which social network a page / post lives on. Instagram is the default;
// Facebook is synced via its own Apify scraper, same workflow either way.
export const PLATFORMS = ['instagram', 'facebook'] as const
export type Platform = typeof PLATFORMS[number]

export const POST_TYPES = ['static', 'reel', 'story', 'carousel'] as const
export type PostType = typeof POST_TYPES[number]

export const POST_STATUSES = ['draft', 'scheduled', 'pending_approval', 'published'] as const
export type PostStatus = typeof POST_STATUSES[number]

export const CAMPAIGN_STATUSES = ['planning', 'active', 'completed', 'paused'] as const
export type CampaignStatus = typeof CAMPAIGN_STATUSES[number]

export const FOLLOWER_TIERS = ['1', '2', '3', '4', '5'] as const
export type FollowerTier = typeof FOLLOWER_TIERS[number]

export const PAGE_CONTENT_TYPES = ['static', 'reel', 'carousel'] as const
export type PageContentType = typeof PAGE_CONTENT_TYPES[number]

// PRD 6.5 — content preference/category a page is known for (multi-select,
// configurable). Distinct from PAGE_CONTENT_TYPES (post format). Feeds the Smart
// Page Recommendation engine (6.4) and the Underperformance reason (6.6).
export const PAGE_CONTENT_PREFERENCES = [
  'Comedy', 'News', 'Motivational', 'Devotional', 'Local Info', 'Reels-only',
] as const
export type PageContentPreference = typeof PAGE_CONTENT_PREFERENCES[number]

export interface OutreachPage {
  id: string
  /** Which portal it is in; absent means Outreach. */
  portal?: OutreachPortal
  handle: string
  platform: Platform
  geography: string
  state: string
  type: PageType
  followerTier: FollowerTier
  contentTypes: PageContentType[]
  // PRD 6.5 — content preference/category (multi-select). Empty = "Not Set".
  contentPreferences: string[]
  followers: number
  inventoryPosts: number
  inventoryStories: number
  notes: string
  lastSyncedAt: string | null
  /** The page's own address, typed by a person ('' = not set — fall back to profileUrlForPage). */
  pageLink: string
  contactPerson: string
  /** 'active' | 'inactive' — whether we still post here (video workflow §8). */
  status: string
}

/** What a person may change on a page through the Edit page dialog (PRD 6.5). The platform is fixed. */
export type PageEdit = Partial<Omit<OutreachPage, 'id' | 'platform' | 'portal' | 'lastSyncedAt'>>

// Creators have the same shape as pages today but live in their own table —
// they don't show up in the All Pages ledger and have their own list view.
export interface OutreachCreator {
  id: string
  portal?: OutreachPortal
  handle: string
  geography: string
  state: string
  type: PageType
  followerTier: FollowerTier
  contentTypes: PageContentType[]
  followers: number
  inventoryPosts: number
  inventoryStories: number
  notes: string
  lastSyncedAt: string | null
}

export interface Campaign {
  id: string
  portal?: OutreachPortal
  name: string
  startDate: string
  endDate: string
  // State this campaign targets (e.g. "Gujarat"). Empty = unscoped.
  state: string
  goal: string
  status: CampaignStatus
  budgetPosts: number
  budgetStories: number
  budgetReels: number
  approvers: string[]
  creativeVariants: string[]
  assignedPageIds: string[]
  assignedCreatorIds: string[]
}

export interface Post {
  id: string
  platform: Platform
  date: string
  // Exactly one of pageId / creatorId is set. Mirrors the DB CHECK constraint.
  pageId: string | null
  creatorId: string | null
  campaignId: string | null
  type: PostType
  creativeVariant: string | null
  caption: string
  status: PostStatus
  likes: number
  comments: number
  views: number
  saves: number
  shares: number
  mediaUrl?: string | null
  permalink?: string | null
  // True when explicitly added via AddLivePostsDialog. Page analytics +
  // inventory only count these — auto-synced posts are excluded.
  addedAsLive: boolean
}

/**
 * Instagram and Facebook report a view/play count only for videos and reels.
 * A static image or a carousel has no view number — the sync stores views = 0
 * for them (see bestViewCount in server/integrations/apify.ts). So their reach
 * is estimated from engagement at a fixed rate: likes × 20.
 *
 * This is the one place that rule lives. Every reach total and every per-post
 * view number on the influencer side reads through effectiveViews, so a static
 * post or a carousel shows its estimate and a reel shows its real plays. The
 * raw `views` column is left untouched — nothing persists the estimate.
 */
export const ESTIMATED_VIEWS_PER_LIKE = 20

export function effectiveViews(post: Pick<Post, 'type' | 'views' | 'likes'>): number {
  if (post.type === 'static' || post.type === 'carousel') return post.likes * ESTIMATED_VIEWS_PER_LIKE
  return post.views
}

/** Whether a post's shown views are the likes × 20 estimate rather than real plays. */
export function isEstimatedViews(post: Pick<Post, 'type'>): boolean {
  return post.type === 'static' || post.type === 'carousel'
}

interface OutreachDB {
  pages: OutreachPage[]
  creators: OutreachCreator[]
  campaigns: Campaign[]
  posts: Post[]
  /** Alert ids this browser has dismissed. Lives in the store so dismissing
   *  re-renders every alert consumer (Dashboard, Alerts page, sidebar badge). */
  dismissedAlertIds: Set<string>
  loaded: boolean
  loading: boolean
  error: string | null
}

// ── Translation layer ──────────────────────────────────────────────────────

function toPage(p: ServerOutreachPage): OutreachPage {
  return {
    id: p.id,
    portal: p.portal ?? 'outreach',
    handle: p.handle,
    platform: p.platform === 'facebook' ? 'facebook' : 'instagram',
    geography: p.geography,
    state: normaliseState(p.state),
    type: p.type,
    followerTier: p.follower_tier,
    contentTypes: Array.isArray(p.content_types) ? p.content_types : [],
    contentPreferences: Array.isArray(p.content_preferences) ? p.content_preferences : [],
    followers: p.followers,
    inventoryPosts: p.inventory_posts,
    inventoryStories: p.inventory_stories,
    notes: p.notes,
    lastSyncedAt: p.last_synced_at,
    pageLink: p.page_link ?? '',
    contactPerson: p.contact_person ?? '',
    status: p.status ?? 'active',
  }
}

/** A new page as the create endpoint takes it — link, contact and status are set later, by editing. */
export type NewPage = Omit<OutreachPage, 'id' | 'lastSyncedAt' | 'pageLink' | 'contactPerson' | 'status'>

function fromPage(p: NewPage): Partial<ServerOutreachPage> {
  return {
    portal: p.portal,
    handle: p.handle,
    platform: p.platform,
    geography: p.geography,
    state: normaliseState(p.state),
    type: p.type,
    follower_tier: p.followerTier,
    content_types: p.contentTypes,
    content_preferences: p.contentPreferences,
    followers: p.followers,
    inventory_posts: p.inventoryPosts,
    inventory_stories: p.inventoryStories,
    notes: p.notes,
  }
}

function toCreator(c: ServerOutreachCreator): OutreachCreator {
  return {
    id: c.id,
    portal: c.portal ?? 'outreach',
    handle: c.handle,
    geography: c.geography,
    state: normaliseState(c.state),
    type: c.type,
    followerTier: c.follower_tier,
    contentTypes: Array.isArray(c.content_types) ? c.content_types : [],
    followers: c.followers,
    inventoryPosts: c.inventory_posts,
    inventoryStories: c.inventory_stories,
    notes: c.notes,
    lastSyncedAt: c.last_synced_at,
  }
}

function fromCreator(c: Omit<OutreachCreator, 'id' | 'lastSyncedAt'> & Partial<Pick<OutreachCreator, 'id' | 'lastSyncedAt'>>): Partial<ServerOutreachCreator> {
  return {
    portal: c.portal,
    handle: c.handle,
    geography: c.geography,
    state: normaliseState(c.state),
    type: c.type,
    follower_tier: c.followerTier,
    content_types: c.contentTypes,
    followers: c.followers,
    inventory_posts: c.inventoryPosts,
    inventory_stories: c.inventoryStories,
    notes: c.notes,
  }
}

function toCampaign(c: ServerOutreachCampaign): Campaign {
  return {
    id: c.id,
    portal: c.portal ?? 'outreach',
    name: c.name,
    startDate: c.start_date,
    endDate: c.end_date,
    state: normaliseState(c.state),
    goal: c.goal,
    status: c.status,
    budgetPosts: c.budget_posts,
    budgetStories: c.budget_stories,
    budgetReels: c.budget_reels,
    approvers: c.approvers,
    creativeVariants: c.creative_variants,
    assignedPageIds: c.assigned_page_ids,
    // Pre-creator-split campaigns won't have this field; default to empty so
    // existing rows render correctly.
    assignedCreatorIds: Array.isArray(c.assigned_creator_ids) ? c.assigned_creator_ids : [],
  }
}

function fromCampaign(c: Omit<Campaign, 'id'> & Partial<Pick<Campaign, 'id'>>): Partial<ServerOutreachCampaign> {
  return {
    portal: c.portal,
    name: c.name,
    start_date: c.startDate,
    end_date: c.endDate,
    state: normaliseState(c.state),
    goal: c.goal,
    status: c.status,
    budget_posts: c.budgetPosts,
    budget_stories: c.budgetStories,
    budget_reels: c.budgetReels,
    approvers: c.approvers,
    creative_variants: c.creativeVariants,
    assigned_page_ids: c.assignedPageIds,
    assigned_creator_ids: c.assignedCreatorIds,
  }
}

function toPost(p: ServerOutreachPost): Post {
  return {
    id: p.id,
    platform: p.platform === 'facebook' ? 'facebook' : 'instagram',
    date: p.date,
    pageId: p.page_id,
    creatorId: p.creator_id,
    campaignId: p.campaign_id,
    type: p.type,
    creativeVariant: p.creative_variant,
    caption: p.caption,
    status: p.status,
    likes: p.likes,
    comments: p.comments,
    views: p.views,
    saves: p.saves,
    shares: p.shares,
    mediaUrl: p.media_url,
    permalink: p.permalink,
    addedAsLive: (p as ServerOutreachPost & { added_as_live?: boolean }).added_as_live ?? false,
  }
}

// ── Dismissed alerts (client-only, persisted per browser) ──────────────────
// Alerts are derived (recomputed each render), so "dismiss" is a local
// acknowledgement stored in localStorage keyed by the alert's stable id
// (`${campaignId}:${subjectId}`). Adding the missing post still auto-clears the
// alert regardless of dismissal, since it drops out of computeOutreachAlerts.
const DISMISSED_ALERTS_KEY = 'outreach.dismissedAlerts'

export function getDismissedAlertIds(): Set<string> {
  try {
    const raw = localStorage.getItem(DISMISSED_ALERTS_KEY)
    return new Set(raw ? (JSON.parse(raw) as string[]) : [])
  } catch { return new Set() }
}

/**
 * Marks an alert dismissed and returns the updated set (for React state).
 *
 * The set is also pushed into the store. It used to live only in the
 * Dashboard's own state, so the Alerts page and the sidebar badge never heard
 * about a dismissal and kept counting the alert.
 */
export function dismissAlert(id: string): Set<string> {
  const ids = getDismissedAlertIds()
  ids.add(id)
  try { localStorage.setItem(DISMISSED_ALERTS_KEY, JSON.stringify([...ids])) } catch { /* storage unavailable */ }
  setStore({ dismissedAlertIds: ids })
  return ids
}

// ── In-memory store with subscribers ───────────────────────────────────────

let store: OutreachDB = {
  pages: [], creators: [], campaigns: [], posts: [], dismissedAlertIds: getDismissedAlertIds(),
  loaded: false, loading: false, error: null,
}
const listeners = new Set<() => void>()

// A dismissal in another tab only reaches this one through the storage event.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', e => {
    if (e.key === DISMISSED_ALERTS_KEY) setStore({ dismissedAlertIds: getDismissedAlertIds() })
  })
}

function setStore(patch: Partial<OutreachDB>) {
  store = { ...store, ...patch }
  for (const l of listeners) l()
}

function subscribe(cb: () => void) {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}

function getSnapshot(): OutreachDB {
  return store
}

/* Whose data the store holds: the signed-in person and the states they may
   see. Signing out and back in as somebody else does not reload the page, so
   without this the next person was shown the previous person's lists — a
   Gujarat-only user saw the manager's every state, and the manager's overall
   reach on their dashboard. */
let owner: string | null = null
/* Bumped on every fetch, so an answer that arrives after a newer fetch began
   (or after the person changed) is dropped instead of overwriting it. */
let generation = 0

function emptyStore(): Partial<OutreachDB> {
  return { pages: [], creators: [], campaigns: [], posts: [], loaded: false, loading: false, error: null }
}

async function fetchAll() {
  const gen = ++generation
  setStore({ loading: true, error: null })
  try {
    const [{ pages }, { creators }, { campaigns }, { posts }] = await Promise.all([
      api.listOutreachPages(),
      api.listOutreachCreators(),
      api.listOutreachCampaigns(),
      api.listOutreachPosts(),
    ])
    if (gen !== generation) return
    setStore({
      pages: pages.map(toPage),
      creators: creators.map(toCreator),
      campaigns: campaigns.map(toCampaign),
      posts: posts.map(toPost),
      loaded: true,
      loading: false,
      error: null,
    })
  } catch (err) {
    if (gen !== generation) return
    setStore({ loading: false, error: err instanceof Error ? err.message : 'Failed to load outreach data.' })
  }
}

let inflight: Promise<void> | null = null
function ensureLoaded() {
  if (store.loaded || inflight) return
  inflight = fetchAll().finally(() => { inflight = null })
}

/**
 * The store's owner key: who is signed in, and what they may see. A change of
 * person, or of their states or portals (the manager edits them; the access hook
 * refetches on focus), empties the store and loads it again.
 */
function ownerKey(userId: string | null | undefined, access: OutreachAccess | null): string {
  const scope = !access ? 'none'
    : access.admin || access.scope.kind === 'all' ? 'all'
    : [...access.scope.states].sort().join(',')
  // Being given or losing a portal changes what the server answers, as a state does.
  const portals = readablePortals(access).join('+')
  return `${userId ?? ''}|${access?.configured ? 'c' : 'u'}|${scope}|${portals}`
}

function takeOwnership(key: string) {
  if (owner === key) return
  owner = key
  generation++            // whatever is still in flight belongs to the previous owner
  inflight = null
  setStore(emptyStore())
}

export function useOutreachStore() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

const LOADING_VIEW: OutreachDB = {
  pages: [], creators: [], campaigns: [], posts: [], dismissedAlertIds: new Set(),
  loaded: false, loading: true, error: null,
}

/* One store holds both portals (one load, and moving a page between them is a
   refetch); each screen is given only its own. Kept per snapshot, so every
   component reading a portal shares the same arrays and memos hold. */
const portalViews = new WeakMap<OutreachDB, Partial<Record<OutreachPortal, OutreachDB>>>()

/**
 * The part of `db` that belongs to `portal`. A post belongs where its page or
 * creator does. One still attributed to a campaign of the other portal (its
 * page was moved) keeps its numbers here, but names no campaign: that
 * campaign is not this portal's to show.
 */
export function portalView(db: OutreachDB, portal: OutreachPortal): OutreachDB {
  const cached = portalViews.get(db) ?? {}
  portalViews.set(db, cached)
  const hit = cached[portal]
  if (hit) return hit

  const isHere = (x: { portal?: OutreachPortal }) => (x.portal ?? 'outreach') === portal
  const elsewhere = (rows: Array<{ id: string; portal?: OutreachPortal }>) =>
    new Set(rows.filter(r => (r.portal ?? 'outreach') !== portal).map(r => r.id))
  const here = (rows: Array<{ id: string; portal?: OutreachPortal }>) => new Set(rows.filter(isHere).map(r => r.id))
  const pagesHere = here(db.pages), pagesElsewhere = elsewhere(db.pages)
  const creatorsHere = here(db.creators), creatorsElsewhere = elsewhere(db.creators)
  const campaignsElsewhere = elsewhere(db.campaigns)
  /* A post whose owner is not in the store counts as Outreach, where it was
     before there were portals; Meme Pages takes only what is known to be its. */
  const postIsHere = (p: Post) => portal === 'meme'
    ? pagesHere.has(p.pageId ?? '') || creatorsHere.has(p.creatorId ?? '')
    : !pagesElsewhere.has(p.pageId ?? '') && !creatorsElsewhere.has(p.creatorId ?? '')

  const view: OutreachDB = {
    ...db,
    pages: db.pages.filter(isHere),
    creators: db.creators.filter(isHere),
    campaigns: db.campaigns.filter(isHere),
    posts: db.posts.filter(postIsHere)
      .map(p => p.campaignId && campaignsElsewhere.has(p.campaignId) ? { ...p, campaignId: null } : p),
  }
  cached[portal] = view
  return view
}

/** Hook every outreach page uses. Loads the signed-in person's own data, reloads it when they or their states change, and gives this portal's part of it. */
export function useOutreachData() {
  const db = useOutreachStore()
  const portal = useOutreachPortal()
  const { user } = useAuth()
  const { access, loading: accessLoading } = useOutreachAccess()
  const key = accessLoading ? null : ownerKey(user?.id, access)

  useEffect(() => {
    if (key === null) return
    takeOwnership(key)
    ensureLoaded()
  }, [key])

  /* Until this person's own data is in, show nothing rather than whatever the
     store last held — even for one frame. */
  if (key === null || owner !== key) return { ...LOADING_VIEW, dismissedAlertIds: db.dismissedAlertIds }
  return portalView(db, portal)
}

/** Force a refetch — useful after a sync to pick up fresh data. */
export function refreshOutreach() {
  return fetchAll()
}

// ── Mutators (async; refetch on success) ───────────────────────────────────

/** Creates a page and returns it as the server stored it — its id is the server's, not slug(handle). */
export async function addPage(page: NewPage): Promise<OutreachPage> {
  const { page: created } = await api.createOutreachPage(fromPage(page))
  await fetchAll()
  return toPage(created)
}

/**
 * Sends only the fields given. The server's edit schema is strict, so a field
 * it does not take is a 400 rather than silently dropped — and sending only
 * what changed keeps one person's edit from overwriting another's.
 */
export async function updatePage(id: string, patch: PageEdit) {
  const serverPatch: Partial<ServerOutreachPage> = {}
  if (patch.handle !== undefined) serverPatch.handle = patch.handle
  if (patch.geography !== undefined) serverPatch.geography = patch.geography
  if (patch.state !== undefined) serverPatch.state = normaliseState(patch.state)
  if (patch.type !== undefined) serverPatch.type = patch.type
  if (patch.followerTier !== undefined) serverPatch.follower_tier = patch.followerTier
  if (patch.contentTypes !== undefined) serverPatch.content_types = patch.contentTypes
  if (patch.contentPreferences !== undefined) serverPatch.content_preferences = patch.contentPreferences
  if (patch.followers !== undefined) serverPatch.followers = patch.followers
  if (patch.inventoryPosts !== undefined) serverPatch.inventory_posts = patch.inventoryPosts
  if (patch.inventoryStories !== undefined) serverPatch.inventory_stories = patch.inventoryStories
  if (patch.notes !== undefined) serverPatch.notes = patch.notes
  if (patch.pageLink !== undefined) serverPatch.page_link = patch.pageLink
  if (patch.contactPerson !== undefined) serverPatch.contact_person = patch.contactPerson
  if (patch.status !== undefined) serverPatch.status = patch.status
  await api.updateOutreachPage(id, serverPatch)
  await fetchAll()
}

export async function addCampaign(campaign: Omit<Campaign, 'id'>): Promise<Campaign> {
  const { campaign: created } = await api.createOutreachCampaign(fromCampaign(campaign))
  await fetchAll()
  return toCampaign(created)
}

/**
 * Deletes a campaign and refreshes the store. Posts that were attributed to
 * the campaign survive (the FK is ON DELETE SET NULL) — their `campaignId`
 * becomes null so they appear as unattributed on dashboards/analytics.
 */
export async function removeCampaign(id: string) {
  await api.deleteOutreachCampaign(id)
  await fetchAll()
}

/**
 * Deletes a page and refreshes the store. CASCADES to outreach_posts so any
 * posts tied to this page are removed too. There is no undo.
 */
export async function removePage(id: string) {
  await api.deleteOutreachPage(id)
  await fetchAll()
}

export async function updateCampaign(id: string, patch: Partial<Campaign>) {
  const serverPatch: Partial<ServerOutreachCampaign> = {}
  if (patch.name !== undefined) serverPatch.name = patch.name
  if (patch.startDate !== undefined) serverPatch.start_date = patch.startDate
  if (patch.endDate !== undefined) serverPatch.end_date = patch.endDate
  if (patch.state !== undefined) serverPatch.state = normaliseState(patch.state)
  if (patch.goal !== undefined) serverPatch.goal = patch.goal
  if (patch.status !== undefined) serverPatch.status = patch.status
  if (patch.budgetPosts !== undefined) serverPatch.budget_posts = patch.budgetPosts
  if (patch.budgetStories !== undefined) serverPatch.budget_stories = patch.budgetStories
  if (patch.budgetReels !== undefined) serverPatch.budget_reels = patch.budgetReels
  if (patch.approvers !== undefined) serverPatch.approvers = patch.approvers
  if (patch.creativeVariants !== undefined) serverPatch.creative_variants = patch.creativeVariants
  if (patch.assignedPageIds !== undefined) serverPatch.assigned_page_ids = patch.assignedPageIds
  if (patch.assignedCreatorIds !== undefined) serverPatch.assigned_creator_ids = patch.assignedCreatorIds
  await api.updateOutreachCampaign(id, serverPatch)
  await fetchAll()
}

// ── Creator mutators ──────────────────────────────────────────────────────

export async function addCreator(creator: Omit<OutreachCreator, 'id' | 'lastSyncedAt'>): Promise<OutreachCreator> {
  const { creator: created } = await api.createOutreachCreator(fromCreator(creator))
  await fetchAll()
  return toCreator(created)
}

export async function updateCreator(id: string, patch: Partial<Omit<OutreachCreator, 'id'>>) {
  const serverPatch: Partial<ServerOutreachCreator> = {}
  if (patch.handle !== undefined) serverPatch.handle = patch.handle
  if (patch.geography !== undefined) serverPatch.geography = patch.geography
  if (patch.state !== undefined) serverPatch.state = normaliseState(patch.state)
  if (patch.type !== undefined) serverPatch.type = patch.type
  if (patch.followerTier !== undefined) serverPatch.follower_tier = patch.followerTier
  if (patch.contentTypes !== undefined) serverPatch.content_types = patch.contentTypes
  if (patch.followers !== undefined) serverPatch.followers = patch.followers
  if (patch.inventoryPosts !== undefined) serverPatch.inventory_posts = patch.inventoryPosts
  if (patch.inventoryStories !== undefined) serverPatch.inventory_stories = patch.inventoryStories
  if (patch.notes !== undefined) serverPatch.notes = patch.notes
  await api.updateOutreachCreator(id, serverPatch)
  await fetchAll()
}

export async function removeCreator(id: string) {
  await api.deleteOutreachCreator(id)
  await fetchAll()
}

export async function addPostsBulk(posts: Omit<Post, 'id'>[]) {
  if (posts.length === 0) return
  const payload: Partial<ServerOutreachPost>[] = posts.map(p => ({
    page_id: p.pageId ?? null,
    creator_id: p.creatorId ?? null,
    campaign_id: p.campaignId,
    date: p.date,
    type: p.type,
    creative_variant: p.creativeVariant,
    caption: p.caption,
    status: p.status,
  }))
  await api.createOutreachPosts(payload)
  await fetchAll()
}

// ── Moving between portals ────────────────────────────────────────────────

/** Moves pages, creators and campaigns to `portal` together. Their posts and reach go with the pages and creators. */
export async function moveToPortal(portal: OutreachPortal, what: { pageIds?: string[]; creatorIds?: string[]; campaignIds?: string[] }) {
  const { moved } = await api.moveOutreachPortal(portal, what)
  await fetchAll()
  return moved
}

/** The campaigns in `campaigns` that use any of these pages or creators: wholly, or along with others that stay. */
export function campaignsUsing(campaigns: Campaign[], pageIds: string[], creatorIds: string[]): { wholly: Campaign[]; partly: Campaign[] } {
  const moving = new Set([...pageIds, ...creatorIds])
  const wholly: Campaign[] = []
  const partly: Campaign[] = []
  for (const c of campaigns) {
    const members = [...c.assignedPageIds, ...c.assignedCreatorIds]
    if (!members.some(id => moving.has(id))) continue
    ;(members.every(id => moving.has(id)) ? wholly : partly).push(c)
  }
  return { wholly, partly }
}

/** Triggers a server-side Apify sync for the given handles (or every page in a portal). */
export async function syncNow(handles?: string[], portal?: OutreachPortal) {
  const result = await api.syncOutreach(handles, portal)
  await fetchAll()
  return result
}

/**
 * Re-scrapes the reach/views of every tracked live post across a portal's pages
 * (on-demand; no profile scrape). Refetches the store so dashboards/tables
 * pick up the fresh numbers.
 */
export async function refreshReachNow(portal?: OutreachPortal) {
  const result = await api.refreshOutreachReach(portal)
  await fetchAll()
  return result
}

/**
 * Per-campaign sync: re-scrapes only the live posts attributed to one campaign
 * and refreshes the store. Facebook posts are reported as skipped (no FB
 * scraper yet), never attempted.
 */
export async function syncCampaignNow(campaignId: string) {
  const result = await api.syncOutreachCampaign(campaignId)
  await fetchAll()
  return result
}

/**
 * Where "Open on Instagram/Facebook" goes: the link a person set for the page
 * when there is one, otherwise the profile URL built from its handle.
 */
export function pageOpenUrl(page: Pick<OutreachPage, 'handle' | 'platform'> & Partial<Pick<OutreachPage, 'pageLink'>>): string {
  return page.pageLink?.trim() || profileUrlForPage(page)
}

/** Public profile URL for a page on its own platform. */
export function profileUrlForPage(page: Pick<OutreachPage, 'handle' | 'platform'>): string {
  return page.platform === 'facebook'
    ? `https://www.facebook.com/${page.handle.trim().replace(/^@/, '')}`
    : instagramUrlForHandle(page.handle)
}

/**
 * Pulls metrics for specific Instagram post/reel URLs and persists them under
 * either a page (campaign required) or a creator (campaign optional). Returns
 * the saved posts plus any URLs that were skipped (bad URL, owner mismatch,
 * Apify failure). Triggers a store refetch so dashboards / analytics pick up
 * the new rows.
 */
export async function addLivePostsByUrl(args: {
  urls: string[]
  pageId?: string
  creatorId?: string
  campaignId?: string
  creativeVariant?: string
}) {
  const result = await api.fetchOutreachPostsByUrls({
    urls: args.urls,
    page_id: args.pageId,
    creator_id: args.creatorId,
    campaign_id: args.campaignId,
    creative_variant: args.creativeVariant,
  })
  await fetchAll()
  return {
    ok: result.ok,
    posts: result.posts.map(toPost),
    skipped: result.skipped,
  }
}

// ── Pure helpers — used by analytics widgets, no store state ───────────────

export interface PageMetrics {
  /** All-time count of posts (non-story) the team has placed on this page. */
  postsDone: number
  /** All-time count of stories placed on this page. Reported, not consumed — see pctConsumed. */
  storiesDone: number
  /** Share of the page's POST inventory used: postsDone / inventoryPosts. Stories are not counted. */
  pctConsumed: number
  avgEngagement: number
  lastPostDate: string | null
  status: 'over-used' | 'under-used' | 'on-track' | 'idle'
}

export function pageMetrics(page: OutreachPage, posts: Post[]): PageMetrics {
  // Analytics + inventory only count posts explicitly added via AddLivePostsDialog
  // (server: addLivePosts). Auto-synced Apify posts are excluded so the figures
  // reflect what the team has actually placed, not what the page ran on IG.
  //
  // "Consumed" is LIFETIME, not month-to-date: inventory is a fixed capacity the
  // team draws down as it places posts, so every added live post counts toward
  // consumption regardless of its publish month. (A post added for a campaign
  // that ran last month must still show as consumed.)
  const pagePosts = posts.filter(p => p.pageId === page.id && p.addedAsLive)
  const postsCount = pagePosts.filter(p => p.type !== 'story').length
  const storyCount = pagePosts.filter(p => p.type === 'story').length
  /* Consumed inventory is POSTS ONLY. Stories are still counted (storiesDone)
     but do not draw down inventory.

     This used to average the post and story percentages, which mis-stated
     every page whose two inventories were used at different rates — and made
     any page with no story inventory look half-empty: 10 of 10 posts used read
     as 50% and "on-track" rather than full and "over-used". */
  const pctConsumed = page.inventoryPosts ? postsCount / page.inventoryPosts : 0
  // Apify can't read saves/shares, so engagement here is likes + comments only.
  const totalEng = pagePosts.reduce((s, p) => s + p.likes + p.comments, 0)
  const avgEngagement = pagePosts.length ? Math.round(totalEng / pagePosts.length) : 0
  const last = [...pagePosts].sort((a, b) => b.date.localeCompare(a.date))[0]
  let status: PageMetrics['status'] = 'on-track'
  if (pagePosts.length === 0) status = 'idle'
  else if (pctConsumed >= 0.9) status = 'over-used'
  else if (pctConsumed < 0.3) status = 'under-used'
  return { postsDone: postsCount, storiesDone: storyCount, pctConsumed, avgEngagement, lastPostDate: last?.date ?? null, status }
}

export interface CampaignMetrics {
  postsDelivered: number
  storiesDelivered: number
  reelsDelivered: number
  totalBudget: number
  pctConsumed: number
  totalEngagement: number
  totalReach: number
}

export function campaignMetrics(campaign: Campaign, posts: Post[]): CampaignMetrics {
  // Only operator-added live posts count toward a campaign's delivery/reach —
  // the profile sync auto-attributes backlog posts by caption match, and those
  // must not inflate "post completion" or analytics.
  const cp = posts.filter(p => p.campaignId === campaign.id && p.addedAsLive)
  const postsDelivered = cp.filter(p => p.type === 'static' || p.type === 'carousel').length
  const storiesDelivered = cp.filter(p => p.type === 'story').length
  const reelsDelivered = cp.filter(p => p.type === 'reel').length
  const totalBudget = campaign.budgetPosts + campaign.budgetStories + campaign.budgetReels
  const totalDelivered = postsDelivered + storiesDelivered + reelsDelivered
  const pctConsumed = totalBudget ? totalDelivered / totalBudget : 0
  const totalEngagement = cp.reduce((s, p) => s + p.likes + p.comments, 0)
  const totalReach = cp.reduce((s, p) => s + effectiveViews(p), 0)
  return { postsDelivered, storiesDelivered, reelsDelivered, totalBudget, pctConsumed, totalEngagement, totalReach }
}

export interface ProgressLine {
  delivered: number
  target: number
}

export interface CampaignProgress {
  /** Deliverables counted toward the target (each type capped at its target). */
  delivered: number
  /** This viewer's part of the campaign's targets — the denominator. */
  target: number
  /** delivered / target, 0..1. */
  pct: number
  remaining: number
  /** How many of the campaign's assigned pages are in scope. */
  pageCount: number
  /** How many pages the campaign is assigned to in all. */
  totalPages: number
  posts: ProgressLine
  stories: ProgressLine
  reels: ProgressLine
  /** Reach and engagement of the in-scope live posts. */
  reach: number
  engagement: number
  /**
   * 'budget' — targets are the campaign's post/story/reel budgets, apportioned
   * to the in-scope pages. 'pages' — the campaign has no budgets, so the target
   * is one post per in-scope page.
   */
  basis: 'budget' | 'pages'
}

/** A share of a campaign budget: never 0 for someone who has pages and a budget to work to. */
function shareOf(budget: number, share: number, hasPages: boolean): number {
  if (budget <= 0 || !hasPages) return 0
  return share >= 1 ? budget : Math.max(1, Math.round(budget * share))
}

/**
 * A viewer's part of one campaign, and how much of it is done.
 *
 * `scopeStates` null means the whole campaign (admin / all states): the
 * targets are the campaign's own post, story and reel budgets, and every live
 * post of the campaign counts.
 *
 * A list of states means one person's part: the campaign's pages in those
 * states, and the budgets apportioned by how many of the campaign's pages
 * those are. (9 of a campaign's 27 pages, 179 reels budgeted → their part is
 * 60 reels.) Only live posts on those pages count, so somebody else's states
 * can neither inflate nor hold back their figure. Each type is capped at its
 * target, so 10 extra reels cannot stand in for missing posts.
 *
 * This used to measure a state user against the post INVENTORY of their pages
 * (a page's lifetime capacity, 24 a year) — so a campaign asking for one post
 * per page read "3 / 648 · 0%" however much of it was done.
 */
export function campaignProgressForScope(
  campaign: Campaign, pages: OutreachPage[], posts: Post[], scopeStates: string[] | null,
): CampaignProgress {
  const assigned = new Set(campaign.assignedPageIds)
  const totalPages = assigned.size
  const scopedPages = pages.filter(p =>
    assigned.has(p.id) && (!scopeStates || scopeStates.some(s => sameState(p.state, s))))
  const inScope = new Set(scopedPages.map(p => p.id))
  const live = posts.filter(x => x.campaignId === campaign.id && x.addedAsLive
    && (!scopeStates || (x.pageId != null && inScope.has(x.pageId))))

  const count = (pred: (x: Post) => boolean) => live.filter(pred).length
  const postsDone = count(x => x.type === 'static' || x.type === 'carousel')
  const storiesDone = count(x => x.type === 'story')
  const reelsDone = count(x => x.type === 'reel')
  const reach = live.reduce((s, x) => s + effectiveViews(x), 0)
  const engagement = live.reduce((s, x) => s + x.likes + x.comments, 0)

  const budget = campaign.budgetPosts + campaign.budgetStories + campaign.budgetReels
  const hasPages = scopeStates ? scopedPages.length > 0 : true
  const share = !scopeStates ? 1 : totalPages ? scopedPages.length / totalPages : 0

  let postsT: number, storiesT: number, reelsT: number
  let basis: CampaignProgress['basis'] = 'budget'
  if (budget > 0) {
    postsT = shareOf(campaign.budgetPosts, share, hasPages)
    storiesT = shareOf(campaign.budgetStories, share, hasPages)
    reelsT = shareOf(campaign.budgetReels, share, hasPages)
  } else {
    // No budgets set: one post (of any kind) per page is the campaign.
    basis = 'pages'
    postsT = scopeStates ? scopedPages.length : totalPages
    storiesT = 0
    reelsT = 0
  }

  const line = (delivered: number, target: number): ProgressLine => ({ delivered, target })
  const target = postsT + storiesT + reelsT
  const delivered = basis === 'pages'
    ? Math.min(target, new Set(live.map(x => x.pageId ?? x.creatorId)).size)
    : Math.min(postsDone, postsT) + Math.min(storiesDone, storiesT) + Math.min(reelsDone, reelsT)
  const pct = target ? Math.min(1, delivered / target) : 0
  return {
    delivered, target, pct, remaining: Math.max(0, target - delivered),
    pageCount: scopeStates ? scopedPages.length : totalPages, totalPages,
    posts: line(postsDone, postsT), stories: line(storiesDone, storiesT), reels: line(reelsDone, reelsT),
    reach, engagement, basis,
  }
}

export function suggestedMonthlyUsage(page: OutreachPage, posts: Post[]): number {
  // Suggestion is for posts only — stories are excluded from the pacing target.
  if (page.inventoryPosts <= 0) return 0
  const m = pageMetrics(page, posts)
  // The pace is set from the full inventory, but it can never ask for more
  // slots than are left. It used to ignore consumption, so a page with every
  // post slot used still showed "1 per month" — advice to overbook it.
  const remaining = Math.max(0, page.inventoryPosts - m.postsDone)
  if (remaining === 0) return 0
  let pace = page.inventoryPosts / 12
  if (m.avgEngagement >= 4000) pace *= 1.2
  else if (m.avgEngagement > 0 && m.avgEngagement < 500) pace *= 0.7
  return Math.min(remaining, Math.max(1, Math.round(pace)))
}

// ── Smart page recommendation (PRD 6.4) ────────────────────────────────────

export interface PageRecommendation {
  page: OutreachPage
  /** Average reach (views) across this page's historical live posts. */
  avgReach: number
  /** Average engagement (likes + comments) across this page's live posts. */
  avgEngagement: number
  postsConsidered: number
  stateMatch: boolean
  prefMatch: boolean
  score: number
}

/**
 * Ranks pages to recommend for a campaign, using ONLY data already captured
 * (PRD 6.4). Priority tiers: state match → content-preference match →
 * historical performance (avg reach, then avg engagement). Pages already
 * assigned (excludeIds) and pages with no signal at all (no state/pref match
 * and no history) are dropped. Recommendations are suggestions only.
 */
export function recommendPages(
  pages: OutreachPage[],
  posts: Post[],
  opts: { campaignState?: string; preference?: string; excludeIds?: Set<string>; limit?: number },
): PageRecommendation[] {
  const limit = opts.limit ?? 5
  const exclude = opts.excludeIds ?? new Set<string>()
  const recs: PageRecommendation[] = []
  for (const page of pages) {
    if (exclude.has(page.id)) continue
    const pp = posts.filter(p => p.pageId === page.id && p.addedAsLive)
    const avgReach = pp.length ? Math.round(pp.reduce((s, p) => s + effectiveViews(p), 0) / pp.length) : 0
    const avgEngagement = pp.length ? Math.round(pp.reduce((s, p) => s + p.likes + p.comments, 0) / pp.length) : 0
    const stateMatch = !!opts.campaignState && sameState(page.state, opts.campaignState)
    const prefMatch = !!opts.preference && page.contentPreferences.includes(opts.preference)
    // Tiered score: state match dominates, then preference match, then measured
    // performance. The large constants keep the tiers from bleeding into each other.
    const score = (stateMatch ? 1_000_000 : 0) + (prefMatch ? 500_000 : 0) + avgReach + avgEngagement * 5
    if (score <= 0) continue
    recs.push({ page, avgReach, avgEngagement, postsConsidered: pp.length, stateMatch, prefMatch, score })
  }
  return recs.sort((a, b) => b.score - a.score).slice(0, limit)
}

// ── Underperformance analysis (PRD 6.6) ─────────────────────────────────────

export interface PostPerformanceAnalysis {
  /** True when this post's reach (views) is below the page's historical average. */
  underperforming: boolean
  /** False when the page has too little history to judge ("Not enough data yet"). */
  enoughData: boolean
  pageAvgReach: number
  /** Likely causes, pattern-matched against the page's own history. Not certainties. */
  reasons: string[]
  /** Content format that has historically performed best on this page, if any. */
  alternate: PostType | null
}

const DOW_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
/** Minimum live posts on a page before we'll attempt an underperformance call. */
export const UNDERPERF_MIN_HISTORY = 3

/**
 * Flags a post as underperforming (reach below the page's average) and offers
 * likely reasons + a better content format, using ONLY the page's own history
 * (PRD 6.6). `pageLivePosts` should be the page's operator-added live posts
 * (including this one). Presented as a likely cause, never a certainty.
 */
export function analyzePostPerformance(
  page: OutreachPage,
  post: Post,
  pageLivePosts: Post[],
): PostPerformanceAnalysis {
  const live = pageLivePosts.filter(p => p.addedAsLive)
  if (live.length < UNDERPERF_MIN_HISTORY) {
    return { underperforming: false, enoughData: false, pageAvgReach: 0, reasons: [], alternate: null }
  }
  const pageAvgReach = Math.round(live.reduce((s, p) => s + effectiveViews(p), 0) / live.length)

  // Best-performing format on this page (by avg reach) — also the alternate suggestion.
  const byFormat = new Map<PostType, { sum: number; n: number }>()
  for (const p of live) {
    const e = byFormat.get(p.type) ?? { sum: 0, n: 0 }
    e.sum += effectiveViews(p); e.n++; byFormat.set(p.type, e)
  }
  const formatRank = [...byFormat.entries()]
    .map(([t, e]) => ({ t, avg: e.sum / e.n }))
    .sort((a, b) => b.avg - a.avg)
  const alternate = formatRank[0]?.t ?? null

  if (effectiveViews(post) >= pageAvgReach) {
    return { underperforming: false, enoughData: true, pageAvgReach, reasons: [], alternate }
  }

  const reasons: string[] = []
  // 1) Format mismatch — the post's format historically reaches less than the best.
  if (alternate && post.type !== alternate && byFormat.size > 1) {
    reasons.push(`This is a ${post.type}; ${alternate}s have historically reached more on this page.`)
  }
  // 2) Content-preference mismatch — a "Reels-only" page running a non-reel.
  if (page.contentPreferences.includes('Reels-only') && post.type !== 'reel') {
    reasons.push(`This page is set to "Reels-only", but this post is a ${post.type}.`)
  }
  // 3) Timing — the post's weekday historically underperforms the page's best day.
  const byDow = new Map<number, { sum: number; n: number }>()
  for (const p of live) {
    const d = new Date(`${p.date}T00:00:00`).getDay()
    const e = byDow.get(d) ?? { sum: 0, n: 0 }
    e.sum += effectiveViews(p); e.n++; byDow.set(d, e)
  }
  const dowRank = [...byDow.entries()].map(([d, e]) => ({ d, avg: e.sum / e.n })).sort((a, b) => b.avg - a.avg)
  const postDow = new Date(`${post.date}T00:00:00`).getDay()
  if (dowRank.length > 1 && dowRank[0].d !== postDow) {
    reasons.push(`Published on a ${DOW_NAMES[postDow]}; ${DOW_NAMES[dowRank[0].d]} has performed best for this page.`)
  }
  if (reasons.length === 0) {
    reasons.push('Reached below this page’s average — no single pattern stands out.')
  }
  return { underperforming: true, enoughData: true, pageAvgReach, reasons, alternate }
}

// ── AI Suggestions: matching + predicted reach ─────────────────────────────

/**
 * True for a post whose metrics were actually measured: added live by the
 * team, or published on the page (synced). Draft / scheduled posts carry zero
 * metrics, and counting them dragged every average and median down.
 */
export function isMeasuredPost(p: Post): boolean {
  return p.addedAsLive || p.status === 'published'
}

function postEngagement(p: Post): number {
  return p.likes + p.comments + p.saves + p.shares
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

export interface PostTypeMatch {
  page: OutreachPage
  avgEngagement: number
  samples: number
  /** The page is in the selected campaign's state. */
  stateMatch: boolean
  /** The page is already assigned to the selected campaign. */
  assigned: boolean
}

/**
 * Ranks pages for a post of `type` by their measured average engagement on
 * that format. With a campaign selected, pages in the campaign's state rank
 * first (the same tier PRD 6.4 uses for recommendPages) — the campaign picker
 * used to be stored and never read, so every choice gave the same table.
 */
export function matchPagesForPostType(
  pages: OutreachPage[],
  posts: Post[],
  type: PostType,
  campaign: Campaign | null = null,
  limit = 10,
): PostTypeMatch[] {
  const assignedIds = new Set(campaign?.assignedPageIds ?? [])
  return pages
    .map(page => {
      const hist = posts.filter(p => p.pageId === page.id && p.type === type && isMeasuredPost(p))
      const avgEngagement = hist.length ? hist.reduce((s, p) => s + postEngagement(p), 0) / hist.length : 0
      return {
        page,
        avgEngagement,
        samples: hist.length,
        stateMatch: !!campaign?.state && sameState(page.state, campaign.state),
        assigned: assignedIds.has(page.id),
      }
    })
    .filter(r => r.samples > 0)
    .sort((a, b) => Number(b.stateMatch) - Number(a.stateMatch) || b.avgEngagement - a.avgEngagement)
    .slice(0, limit)
}

/** Below this many samples a reach prediction is flagged as low-confidence. */
export const REACH_PREDICTION_MIN_SAMPLES = 10

export interface ReachPrediction {
  samples: number
  medianReach: number
  avgReach: number
  medianEngagement: number
  /** Median engagement of every measured post of this format, across all pages. */
  benchmarkEngagement: number
  /** How many pages the benchmark is drawn from. */
  benchmarkPages: number
  /** Share of this page's posts of this format that reached the benchmark. */
  successProb: number
}

/**
 * Predicts reach for a post of `type` on a page from its measured history.
 *
 * Success probability is the share of the page's posts that reach the
 * cross-page median engagement for the format. It used to be the share above
 * the page's OWN median, which is ~50% for any page by construction and 0%
 * whenever its posts performed alike — it said nothing about the page.
 */
export function predictReach(pageId: string, type: PostType, posts: Post[]): ReachPrediction | null {
  const measured = posts.filter(p => p.pageId && p.type === type && isMeasuredPost(p))
  const hist = measured.filter(p => p.pageId === pageId)
  if (hist.length === 0) return null
  const benchmarkEngagement = median(measured.map(postEngagement))
  const reach = hist.map(effectiveViews)
  return {
    samples: hist.length,
    medianReach: Math.round(median(reach)),
    avgReach: Math.round(reach.reduce((s, x) => s + x, 0) / reach.length),
    medianEngagement: Math.round(median(hist.map(postEngagement))),
    benchmarkEngagement: Math.round(benchmarkEngagement),
    benchmarkPages: new Set(measured.map(p => p.pageId)).size,
    successProb: hist.filter(p => postEngagement(p) >= benchmarkEngagement).length / hist.length,
  }
}

export function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)
}

/**
 * Builds CSV text, quoting any cell that holds a comma, quote or line break
 * (RFC 4180). Free-text fields such as geography ("Vadodara, Gujarat") used to
 * be joined raw, which split them across columns and shifted the rest of the row.
 */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows.map(r => r.map(csvCell).join(',')).join('\n')
}

function csvCell(v: string | number | null | undefined): string {
  const s = v == null ? '' : String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/**
 * Normalises a handle input: accepts a bare username, `@username`, or any
 * Instagram URL form (instagram.com/username, with/without protocol, with
 * trailing path / querystring) and returns the canonical handle.
 *
 * Returns empty string if nothing usable can be extracted.
 */
export function parseInstagramHandle(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) return ''
  // URL form — pull the first path segment after instagram.com.
  const urlMatch = trimmed.match(/instagram\.com\/([^/?#\s]+)/i)
  if (urlMatch) return urlMatch[1].replace(/^@/, '')
  // Bare handle (allow leading @, strip query / path leftovers just in case).
  return trimmed.replace(/^@/, '').split(/[/?#\s]/)[0]
}

/** Returns the public Instagram profile URL for a handle. */
export function instagramUrlForHandle(handle: string): string {
  const h = handle.trim().replace(/^@/, '')
  return `https://www.instagram.com/${encodeURIComponent(h)}/`
}

/**
 * Returns true if `handle` is a syntactically valid Instagram username.
 * Legacy seed entries that contained spaces or other display-only text
 * fail this check, so callers can hide a broken "Open on Instagram" link.
 */
export function isValidInstagramHandle(handle: string): boolean {
  return /^[A-Za-z0-9._]{1,30}$/.test(handle.trim().replace(/^@/, ''))
}

/**
 * Formats a Date as a local-time YYYY-MM-DD string. Important: `toISOString`
 * uses UTC, which shifts the day by ±1 in non-UTC timezones (e.g. IST).
 * Every date bucket in this domain (post.date, campaign dates) is a local
 * calendar day, so we must format in local time to compare correctly.
 */
export function formatLocalDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

// ── State-wise filtering (Dashboard / Analytics) ───────────────────────────

/* The master list and the matching rule live in ./outreach-states, a
   byte-for-byte copy of the server's, so the browser groups and compares
   states exactly as the server stores and scopes them. These helpers used to
   carry their own rule — a 22-state list and a key that kept inner spaces —
   which left "Tamilnadu" and "Tamil Nadu" as two states here while the server
   (and a State User's access) would treat them as one. */

/** Every state and union territory a page, creator or campaign may carry, plus "Pan India". */
export const INDIAN_STATES = OUTREACH_STATE_NAMES

/**
 * Canonical spelling of a state ("gujarat" → "Gujarat", "Tamilnadu" →
 * "Tamil Nadu"). A value that matches nothing on the list — a legacy row the
 * server's migration could not place — comes back tidied, not dropped, so it
 * stays visible and can be corrected.
 */
export function normaliseState(state: string | null | undefined): string {
  return canonicalState(state) || tidyText(state)
}

/** One key per state for grouping and comparing; unrecognised values key by their own text. */
export function stateKey(state: string | null | undefined): string {
  const canonical = normaliseState(state)
  return matchKey(canonical) || canonical.toLowerCase()
}

/** True when two state names refer to the same state (see stateKey). */
export function sameState(a: string | null | undefined, b: string | null | undefined): boolean {
  return stateKey(a) === stateKey(b)
}

/** Distinct, sorted list of states actually in use across pages + campaigns,
 *  one entry per state whatever its capitalisation on the records. */
export function outreachStates(pages: OutreachPage[], campaigns: Campaign[]): string[] {
  const byKey = new Map<string, string>()
  for (const s of [...pages.map(p => p.state), ...campaigns.map(c => c.state)]) {
    const key = stateKey(s)
    if (key && !byKey.has(key)) byKey.set(key, normaliseState(s))
  }
  return Array.from(byKey.values()).sort()
}

/** Returns the state a post should be attributed to — its page's state, or its
 *  creator's state. Empty string when the subject has no state set. */
export function buildPostStateLookup(
  pages: OutreachPage[],
  creators: OutreachCreator[],
): (post: Post) => string {
  const pm = new Map(pages.map(p => [p.id, p.state]))
  const cm = new Map(creators.map(c => [c.id, c.state]))
  return (post) =>
    post.pageId ? (pm.get(post.pageId) ?? '')
      : post.creatorId ? (cm.get(post.creatorId) ?? '')
      : ''
}

// ── Aggregate totals (Dashboard summary cards) ─────────────────────────────

export interface OutreachTotals {
  reach: number
  views: number
  likes: number
  comments: number
  shares: number
  engagement: number
  posts: number
}

/**
 * Sums the five headline metrics across the given posts. Note: the public
 * Instagram scrape only exposes plays/likes/comments — `reach` is proxied by
 * post views (plays) and `shares` is 0 unless explicitly recorded. Engagement
 * is likes + comments (the metrics we can actually read).
 */
export function aggregateTotals(posts: Post[]): OutreachTotals {
  let views = 0, likes = 0, comments = 0, shares = 0
  for (const p of posts) { views += effectiveViews(p); likes += p.likes; comments += p.comments; shares += p.shares }
  return { reach: views, views, likes, comments, shares, engagement: likes + comments, posts: posts.length }
}

export interface DailyTrendPoint {
  /** Local calendar day, YYYY-MM-DD. */
  date: string
  /** Axis label, D/M. */
  day: string
  posts: number
  reach: number
}

/**
 * One point per local calendar day for the `days` days ending on `ref`.
 * Bucket key and label both come from the local day: the key used to come
 * from toISOString (UTC), so between 00:00 and 05:30 IST every bucket held
 * the previous day's posts under today's label.
 */
export function dailyTrend(posts: Post[], days: number, ref = new Date()): DailyTrendPoint[] {
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - (days - 1 - i))
    const date = formatLocalDate(d)
    const same = posts.filter(p => p.date === date)
    return {
      date,
      day: `${d.getDate()}/${d.getMonth() + 1}`,
      posts: same.length,
      reach: same.reduce((s, p) => s + effectiveViews(p), 0),
    }
  })
}

// ── Campaign date status (Calendar colour-coding) ──────────────────────────

export type CampaignDateStatus = 'upcoming' | 'active' | 'completed'

/**
 * Date-derived status used by the calendar. Per spec: a campaign turns GREEN
 * (completed) once its end date has passed, is YELLOW (active) while live, and
 * neutral (upcoming) before it starts. Independent of the manually-set
 * `campaign.status` so the calendar updates automatically as time passes.
 */
export function campaignDateStatus(c: Campaign, ref = new Date()): CampaignDateStatus {
  const today = formatLocalDate(ref)
  if (c.startDate && today < c.startDate) return 'upcoming'
  if (c.endDate && today > c.endDate) return 'completed'
  return 'active'
}

/**
 * Moves the calendar cursor one month or one week. A month step lands on the
 * 1st: stepping with setMonth kept today's day-of-month, so from Oct 31 "next"
 * asked for Nov 31, rolled over to Dec 1 and November could not be reached.
 */
export function shiftCalendarCursor(cursor: Date, view: 'month' | 'week', dir: -1 | 1): Date {
  if (view === 'month') return new Date(cursor.getFullYear(), cursor.getMonth() + dir, 1)
  const d = new Date(cursor)
  d.setDate(d.getDate() + dir * 7)
  return d
}

/** Set of every page id assigned to at least one campaign (inventory "in use"). */
export function assignedPageIdSet(campaigns: Campaign[]): Set<string> {
  const s = new Set<string>()
  for (const c of campaigns) for (const id of c.assignedPageIds) s.add(id)
  return s
}

// ── Alerts: 24h "page assigned but no post yet" rule ───────────────────────

export interface OutreachAlert {
  /** Stable id = `${campaignId}:${subjectId}` so list keys stay consistent. */
  id: string
  campaignId: string
  campaignName: string
  subjectId: string
  subjectKind: 'page' | 'creator'
  handle: string
  /** Whole hours elapsed since the 24h-after-start deadline passed. */
  hoursOverdue: number
}

/**
 * Computes the standing alerts: for every campaign whose start date is more
 * than 24h in the past, each assigned page/creator that still has no live post
 * attributed to that campaign is overdue. Resolves automatically once a post
 * link is added for that subject. Completed campaigns are excluded.
 *
 * Alerts the user dismissed are left out here, in the one helper every alert
 * consumer calls. Only the Dashboard used to filter them, so the Alerts page
 * and the sidebar badge kept counting alerts the user had already dismissed.
 * `dismissed` defaults to the store's set; pass it explicitly from a memo so
 * the memo re-runs on a dismissal.
 */
export function computeOutreachAlerts(
  campaigns: Campaign[],
  pages: OutreachPage[],
  creators: OutreachCreator[],
  posts: Post[],
  ref = new Date(),
  dismissed: ReadonlySet<string> = store.dismissedAlertIds,
): OutreachAlert[] {
  const out: OutreachAlert[] = []
  const now = ref.getTime()
  const pageById = new Map(pages.map(p => [p.id, p]))
  const creatorById = new Map(creators.map(c => [c.id, c]))
  for (const c of campaigns) {
    if (!c.startDate || c.status === 'completed') continue
    // Local midnight of the start date + 24h grace window.
    const deadline = new Date(`${c.startDate}T00:00:00`).getTime() + 24 * 3600_000
    if (Number.isNaN(deadline) || now < deadline) continue
    const hoursOverdue = Math.floor((now - deadline) / 3600_000)
    for (const pid of c.assignedPageIds) {
      const page = pageById.get(pid)
      if (!page) continue
      const posted = posts.some(p => p.pageId === pid && p.campaignId === c.id && p.addedAsLive)
      if (!posted) out.push({ id: `${c.id}:${pid}`, campaignId: c.id, campaignName: c.name, subjectId: pid, subjectKind: 'page', handle: page.handle, hoursOverdue })
    }
    for (const cid of c.assignedCreatorIds) {
      const creator = creatorById.get(cid)
      if (!creator) continue
      const posted = posts.some(p => p.creatorId === cid && p.campaignId === c.id && p.addedAsLive)
      if (!posted) out.push({ id: `${c.id}:${cid}`, campaignId: c.id, campaignName: c.name, subjectId: cid, subjectKind: 'creator', handle: creator.handle, hoursOverdue })
    }
  }
  return out.filter(a => !dismissed.has(a.id)).sort((a, b) => b.hoursOverdue - a.hoursOverdue)
}
