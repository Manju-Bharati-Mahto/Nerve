import { describe, expect, it, vi } from 'vitest'
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }))
import { portalOfPath, portalPath, readablePortals } from './outreach-portal'
import { campaignsUsing, portalView, type Campaign, type Post } from './outreach-data'
import type { OutreachAccess } from './outreach-access'
import { editsPortal, readablePortals as serverPortals } from '../../server/outreach-scope'

const configured = (tabs: OutreachAccess['tabs']): OutreachAccess => ({ admin: false, configured: true, tabs, scope: { kind: 'all' } })

describe('addresses', () => {
  it('belong to Meme Pages only under /outreach/meme', () => {
    expect(portalOfPath('/outreach/meme')).toBe('meme')
    expect(portalOfPath('/outreach/meme/pages/x')).toBe('meme')
    expect(portalOfPath('/outreach/memes')).toBe('outreach')
    expect(portalOfPath('/super-admin/dashboard')).toBe('outreach')
  })
  it('stay in the portal, apart from the video workflow', () => {
    expect(portalPath('meme', '/outreach/pages/x?ids=1')).toBe('/outreach/meme/pages/x?ids=1')
    expect(portalPath('meme', '/outreach/alerts')).toBe('/outreach/meme/alerts')
    expect(portalPath('meme', '/outreach/meme/alerts')).toBe('/outreach/meme/alerts')
    expect(portalPath('meme', '/outreach/video/queue')).toBe('/outreach/video/queue')
    expect(portalPath('outreach', '/outreach/pages')).toBe('/outreach/pages')
  })
})

describe('who may read which portal (browser and server agree)', () => {
  it.each([
    [configured({ pages: 'view' }), ['outreach']],
    [configured({ meme: 'view' }), ['meme']],
    [configured({ pages: 'edit', meme: 'view' }), ['outreach', 'meme']],
    [configured({ queue: 'edit' }), []],
    [{ ...configured({ meme: 'edit' }), configured: false }, []],
    [null, []],
  ])('%o → %o', (access, portals) => {
    expect(readablePortals(access)).toEqual(portals)
    expect(serverPortals(access)).toEqual(portals)
  })
  it('lets a tab change only its own portal', () => {
    expect(editsPortal(configured({ pages: 'edit' }), 'pages', 'outreach')).toBe(true)
    expect(editsPortal(configured({ pages: 'edit' }), 'pages', 'meme')).toBe(false)
    expect(editsPortal(configured({ meme: 'edit' }), 'pages', 'meme')).toBe(true)
    expect(editsPortal(configured({ meme: 'edit' }), 'pages', 'outreach')).toBe(false)
  })
})

describe('a portal’s view of the store', () => {
  const post = (id: string, pageId: string | null, campaignId: string | null, creatorId: string | null = null) =>
    ({ id, pageId, creatorId, campaignId }) as Post
  const db = {
    pages: [{ id: 'po', portal: 'outreach' }, { id: 'pm', portal: 'meme' }, { id: 'old' }],
    creators: [{ id: 'cm', portal: 'meme' }],
    campaigns: [{ id: 'ko', portal: 'outreach' }, { id: 'km', portal: 'meme' }],
    posts: [post('1', 'po', 'ko'), post('2', 'pm', 'km'), post('3', 'pm', 'ko'), post('4', 'old', null), post('5', null, 'km', 'cm')],
    dismissedAlertIds: new Set(), loaded: true, loading: false, error: null,
  } as unknown as Parameters<typeof portalView>[0]
  const ids = (rows: Array<{ id: string }>) => rows.map(r => r.id)

  it('puts every post in exactly one portal', () => {
    const o = portalView(db, 'outreach'), m = portalView(db, 'meme')
    expect(ids(o.posts)).toEqual(['1', '4'])
    expect(ids(m.posts)).toEqual(['2', '3', '5'])
    expect(ids(o.pages)).toEqual(['po', 'old'])
    expect(ids(m.campaigns)).toEqual(['km'])
  })
  it('shows a moved page’s post under no campaign of the other portal', () => {
    expect(portalView(db, 'meme').posts.find(p => p.id === '3')?.campaignId).toBeNull()
  })
  it('is the same object until the store changes, so memos hold', () => {
    expect(portalView(db, 'meme')).toBe(portalView(db, 'meme'))
  })
})

describe('campaigns that use pages being moved', () => {
  const c = (id: string, pages: string[], creators: string[] = []) => ({ id, assignedPageIds: pages, assignedCreatorIds: creators }) as unknown as Campaign
  it('tells the ones that use nothing else from the ones that do', () => {
    const { wholly, partly } = campaignsUsing([c('a', ['1', '2']), c('b', ['1', '3']), c('c', ['3']), c('d', ['1'], ['x']), c('e', [])], ['1', '2'], [])
    expect(wholly.map(x => x.id)).toEqual(['a'])
    expect(partly.map(x => x.id)).toEqual(['b', 'd'])
  })
})
