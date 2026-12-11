import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { isActiveCreator } from '@/lib/creator-access'
import {
  LayoutDashboard, Search, PlusCircle, Users, Download,
  LogOut, BookOpen, MessageSquare, Newspaper,
  Crown, UserCheck, User, Settings, Palette, FileText,
  Megaphone, Send, Calendar, BarChart3, Sparkles,
  Award, CalendarOff, Settings2, AlertTriangle,
  Film, Inbox, Share2, CheckCircle2, ListChecks, Bell, ClipboardList, UserCog, History,
  ShieldCheck, HardDrive, MapPin, CalendarClock, ListTodo, ChevronsUpDown,
  QrCode, Laugh, ArrowLeft, Camera, ClipboardCheck, PenLine, Table2,
} from 'lucide-react'
import ProfileModal from './ProfileModal'
import BrandLogo from './BrandLogo'
import { L, cx } from '@/pages/branding/ds2'
import { useOutreachData, computeOutreachAlerts } from '@/lib/outreach-data'
import { listNotifications } from '@/lib/outreach-video-data'
import { canUseTab, portalHome, useOutreachAccess, type OutreachAccess } from '@/lib/outreach-access'
import { MEME_TAB, OutreachPortalContext, portalOfPath, portalPath } from '@/lib/outreach-portal'
import { useQrAccess } from '@/pages/qr/QrAccess'
import { OUTREACH_TABS } from '@/lib/outreach-tabs'
import { CAPABILITY_META, OV_CAPABILITY_ORDER } from '@/lib/capabilities'

type NavItem =
  | { path: string; label: string; icon: React.ElementType; badge?: 'outreach-alerts' | 'video-notifications' }
  | { action: 'open-profile'; label: string; icon: React.ElementType }
type SectionConfig = { heading?: string; items: NavItem[] }
type RoleConfig = {
  label: string
  icon: React.ElementType
  iconColor: string
  iconBg: string
  sections: SectionConfig[]
}

function cfg(
  label: string,
  icon: React.ElementType,
  iconColor: string,
  iconBg: string,
  sections: SectionConfig[]
): RoleConfig {
  return { label, icon, iconColor, iconBg, sections }
}


/**
 * Tabs this person was granted but their role's own menu does not list.
 *
 * The outreach manager switches tabs on per person (PRD §6), so a granted tab
 * has to appear in the nav of someone whose role would never show it — an
 * editor given the publishing queue, say. Entries already in the role's menu
 * are skipped so nothing appears twice, and the order follows the capability
 * catalogue rather than the order the grants happen to be stored in.
 *
 * This only ADDS. A tab the role already shows stays shown: capabilities widen
 * access, they never narrow it, and the route guard says the same.
 */
function grantedOutreachItems(
  capabilities: string[] | undefined,
  sections: SectionConfig[],
): NavItem[] {
  if (!capabilities?.length) return []
  const alreadyShown = new Set(
    sections.flatMap(sec => sec.items.map(i => ('path' in i ? i.path : ''))),
  )
  return OV_CAPABILITY_ORDER
    .filter(key => capabilities.includes(key))
    .map(key => CAPABILITY_META[key])
    .filter(meta => !alreadyShown.has(meta.route))
    .map(meta => ({ path: meta.route, label: meta.sidebarLabel, icon: Film }))
}

/* Icons and badges for menus built from tabs (a configured person's). */
const TAB_ICON: Record<string, React.ElementType> = {
  dashboard: LayoutDashboard, campaigns: Send, calendar: Calendar, analytics: BarChart3,
  alerts: AlertTriangle, states: MapPin, pages: FileText, creators: Users, ai: Sparkles, meme: Laugh,
  video_dashboard: BarChart3, users: UserCog, drive: HardDrive, video_campaigns: Film,
  review: ShieldCheck, event_calendar: Calendar, all_videos: Film, queue: Inbox,
  published: CheckCircle2, editor_log: ClipboardList, activity: History, notifications: Bell,
  my_videos: Film, scheduled: CalendarClock, todo: ListTodo, social_pages: Share2,
}
const TAB_BADGE: Record<string, 'outreach-alerts' | 'video-notifications'> = {
  alerts: 'outreach-alerts', notifications: 'video-notifications',
}

/**
 * FR-03 — the Video Campaign tab is retired from the product's navigation. Its
 * route, component and access-registry entry stay in OUTREACH_TABS (so the route
 * guard still recognises it and any existing grant or bookmarked deep link keeps
 * working), but it is shown in no menu, for any role or viewport. The hardcoded
 * role menus already omit it; this keeps it out of a configured person's menu,
 * which is built from OUTREACH_TABS.
 */
const RETIRED_OUTREACH_TABS = new Set<string>(['video_campaigns'])

/**
 * The menu of somebody an admin has configured (Account Tabs requirements
 * §1): exactly their tabs, influencer first, in the order the requirements
 * list them. Used only for a configured person on team outreach; everyone
 * else keeps the per-role menus below.
 */
function configuredOutreachConfig(access: OutreachAccess, base: RoleConfig): RoleConfig {
  const section = (group: 'influencer' | 'video', heading: string): SectionConfig | null => {
    const items: NavItem[] = OUTREACH_TABS
      .filter(t => t.group === group && !RETIRED_OUTREACH_TABS.has(t.id) && canUseTab(access, t.id))
      .map(t => ({ path: t.path, label: t.label, icon: TAB_ICON[t.id] ?? FileText, badge: TAB_BADGE[t.id] }))
    return items.length ? { heading, items } : null
  }
  return {
    ...base,
    sections: [section('influencer', 'Outreach'), section('video', 'Video workflow')]
      .filter((x): x is SectionConfig => x !== null),
  }
}

/**
 * The menu inside the Meme Pages portal: the portal's own screens, and the
 * way back. It replaces the person's usual menu there, so the two portals'
 * entries — which have the same names — are never side by side.
 */
function memePortalConfig(access: OutreachAccess, base: RoleConfig): RoleConfig {
  const back = portalHome(access, 'outreach')
    ?? OUTREACH_TABS.find(t => t.id !== MEME_TAB && canUseTab(access, t.id))?.path
  const items: NavItem[] = OUTREACH_TABS
    .filter(t => t.group === 'influencer' && t.id !== MEME_TAB)
    .map(t => ({ path: portalPath('meme', t.path), label: t.label, icon: TAB_ICON[t.id] ?? FileText, badge: TAB_BADGE[t.id] }))
  return {
    ...base,
    sections: [
      ...(back ? [{ items: [{ path: back, label: 'Back to Outreach', icon: ArrowLeft }] }] : []),
      { heading: 'Meme Pages', items },
    ],
  }
}

// Sidebar config keyed by `${role}:${team}`
const SIDEBAR: Record<string, RoleConfig> = {

  'super_admin:': cfg('Super Admin', Crown, 'text-purple-600', 'bg-purple-100', [
    { items: [
      { path: '/super-admin/overview',  label: 'Overview',       icon: LayoutDashboard },
      { path: '/super-admin/dashboard', label: 'Dashboard',      icon: BarChart3 },
      { path: '/super-admin/users',     label: 'All users',      icon: Users },
      { path: '/super-admin/settings',  label: 'Settings',       icon: Settings },
    ]},
    { heading: 'Content', items: [
      { path: '/browse',       label: 'Browse all',  icon: Search },
      { path: '/admin/export', label: 'Export data', icon: Download },
    ]},
    /* Influencer outreach. Without these, the only "Campaigns" in this menu
       was the video workflow's — Drive-backed, so it cannot work until Google
       Drive is connected — and the influencer campaigns had no way in at all. */
    { heading: 'Outreach', items: [
      { path: '/outreach/dashboard', label: 'Outreach Dashboard', icon: LayoutDashboard },
      { path: '/outreach/campaigns', label: 'Campaigns',          icon: Send },
      { path: '/outreach/calendar',  label: 'Calendar',           icon: Calendar },
      { path: '/outreach/analytics', label: 'Analytics',          icon: BarChart3 },
      { path: '/outreach/alerts',    label: 'Alerts',             icon: AlertTriangle, badge: 'outreach-alerts' },
      { path: '/outreach/states',    label: 'State',              icon: MapPin },
      { path: '/outreach/pages',     label: 'All Pages',          icon: FileText },
      { path: '/outreach/creators',  label: 'Creators',           icon: Users },
      { path: '/outreach/meme',      label: 'Meme Pages',         icon: Laugh },
    ]},
    { heading: 'Video workflow', items: [
      { path: '/outreach/video/dashboard',  label: 'Video Dashboard',  icon: BarChart3 },
      { path: '/outreach/video/users',      label: 'Workflow Users',   icon: UserCog },
      { path: '/outreach/video/drive',      label: 'Google Drive',     icon: HardDrive },
      { path: '/outreach/video/review',     label: 'Review Queue',     icon: Inbox },
      { path: '/outreach/video/all',        label: 'All Videos',       icon: Film },
      { path: '/outreach/video/calendar',   label: 'Event Calendar',   icon: Calendar },
      { path: '/outreach/video/editor-log', label: 'Editor Video Log', icon: ClipboardList },
      { path: '/outreach/video/activity',   label: 'Activity Logs',    icon: History },
    ]},
    { heading: 'AI', items: [
      { path: '/ai/query',      label: 'Ask AI',     icon: MessageSquare },
      { path: '/ai/newsletter', label: 'Newsletter', icon: Newspaper },
    ]},
  ]),

  /* The PRD's Admin role (§4.1) as it appears for a Nerve admin sitting on the
     outreach team: full workflow management, no editor/manager/publisher gate. */
  'admin:outreach': cfg('Video Workflow Admin', Crown, 'text-orange-600', 'bg-orange-100', [
    { items: [
      { path: '/outreach/video/dashboard',  label: 'Dashboard',        icon: LayoutDashboard },
      { path: '/outreach/video/users',      label: 'Users',            icon: UserCog },
      { path: '/outreach/video/drive',      label: 'Google Drive',     icon: HardDrive },
      { path: '/outreach/video/review',     label: 'Review Queue',     icon: Inbox },
      { path: '/outreach/video/all',        label: 'All Videos',       icon: Film },
      { path: '/outreach/video/calendar',   label: 'Event Calendar',   icon: Calendar },
    ]},
    { heading: 'Reports', items: [
      { path: '/outreach/video/editor-log', label: 'Editor Video Log', icon: ClipboardList },
      { path: '/outreach/video/activity',   label: 'Activity Logs',    icon: History },
      { path: '/outreach/video/published',  label: 'Published',        icon: CheckCircle2 },
      { path: '/outreach/video/notifications', label: 'Notifications', icon: Bell, badge: 'video-notifications' },
    ]},
  ]),

  'admin:branding': cfg('Branding Admin', Palette, 'text-pink-600', 'bg-pink-100', [
    { items: [
      { path: '/branding/dashboard',  label: 'Dashboard',         icon: LayoutDashboard },
      { path: '/branding/browse',     label: 'Design Gallery',    icon: Search },
      { path: '/branding/kra',        label: 'KRA Management',    icon: Award },
      { path: '/branding/leaves',     label: 'Leave Requests',    icon: CalendarOff },
      { path: '/branding/categories', label: 'Manage Categories', icon: Settings2 },
    ]},
    { heading: 'Team', items: [
      { path: '/branding/team',  label: 'Team members', icon: Users },
      { path: '/admin/export',   label: 'Export data',  icon: Download },
    ]},
  ]),

  // Reports-admin: read all daily reports + manage work categories. No KRA,
  // no leaves. Same look as the full admin but a stripped-down nav.
  'branding_reports_admin:branding': cfg('Branding Reports Admin', Palette, 'text-pink-600', 'bg-pink-100', [
    { items: [
      { path: '/branding/dashboard',  label: 'Daily Reports',     icon: LayoutDashboard },
      { path: '/branding/categories', label: 'Manage Categories', icon: Settings2 },
    ]},
    { heading: 'Account', items: [
      { action: 'open-profile', label: 'My Profile',  icon: User },
    ]},
  ]),

  'admin:content': cfg('Content Admin', FileText, 'text-blue-600', 'bg-blue-100', [
    { items: [
      { path: '/content/dashboard', label: 'Dashboard',  icon: LayoutDashboard },
      { path: '/browse',            label: 'Browse',     icon: Search },
      { path: '/add',               label: 'Add entry',  icon: PlusCircle },
    ]},
    { heading: 'Content Desk', items: [
      { path: '/content/desk',          label: 'Desk',             icon: CalendarClock },
      { path: '/content/desk/board',    label: 'Live board',       icon: Table2 },
      { path: '/content/desk/leads',    label: 'Leads',            icon: Inbox },
      { path: '/content/desk/review',   label: 'Review',           icon: ClipboardCheck },
      { path: '/content/desk/tracker',  label: 'Photos & tracker', icon: Camera },
      { path: '/content/desk/blogs',    label: 'Blogs',            icon: PenLine },
      { path: '/content/desk/archive',  label: 'Past work',        icon: History },
      { path: '/content/desk/my-work',  label: 'My work',          icon: ListTodo },
      { path: '/content/desk/settings', label: 'Desk settings',    icon: Settings2 },
    ]},
    { heading: 'Team', items: [
      { path: '/content/team', label: 'Team members', icon: Users },
      { path: '/admin/export', label: 'Export data',  icon: Download },
    ]},
    { heading: 'AI', items: [
      { path: '/ai/query',      label: 'Ask AI',     icon: MessageSquare },
      { path: '/ai/newsletter', label: 'Newsletter', icon: Newspaper },
    ]},
  ]),

  'sub_admin:branding': cfg('Branding Lead', UserCheck, 'text-pink-600', 'bg-pink-100', [
    { items: [
      { path: '/branding/sub-admin', label: 'Dashboard',      icon: LayoutDashboard },
      { path: '/branding/browse',    label: 'Design Gallery', icon: Search },
      { path: '/branding/team',      label: 'My team',        icon: Users },
    ]},
  ]),

  'sub_admin:content': cfg('Content Lead', UserCheck, 'text-blue-600', 'bg-blue-100', [
    { items: [
      { path: '/content/sub-admin', label: 'Dashboard', icon: LayoutDashboard },
      { path: '/browse',            label: 'Browse',    icon: Search },
      { path: '/add',               label: 'Add entry', icon: PlusCircle },
      { path: '/content/team',      label: 'My team',   icon: Users },
    ]},
    { heading: 'Content Desk', items: [
      { path: '/content/desk',          label: 'Desk',             icon: CalendarClock },
      { path: '/content/desk/board',    label: 'Live board',       icon: Table2 },
      { path: '/content/desk/leads',    label: 'Leads',            icon: Inbox },
      { path: '/content/desk/review',   label: 'Review',           icon: ClipboardCheck },
      { path: '/content/desk/tracker',  label: 'Photos & tracker', icon: Camera },
      { path: '/content/desk/blogs',    label: 'Blogs',            icon: PenLine },
      { path: '/content/desk/archive',  label: 'Past work',        icon: History },
      { path: '/content/desk/my-work',  label: 'My work',          icon: ListTodo },
    ]},
    { heading: 'AI', items: [
      { path: '/ai/query',      label: 'Ask AI',     icon: MessageSquare },
      { path: '/ai/newsletter', label: 'Newsletter', icon: Newspaper },
    ]},
  ]),

  'user:branding': cfg('Branding Team', User, 'text-pink-600', 'bg-pink-100', [
    { items: [
      { path: '/branding/user',   label: 'My Dashboard',   icon: LayoutDashboard },
      { path: '/branding/browse', label: 'Design Gallery', icon: Search },
    ]},
  ]),

  'user:content': cfg('Content Team', User, 'text-blue-600', 'bg-blue-100', [
    { items: [
      { path: '/content/user', label: 'My Dashboard', icon: LayoutDashboard },
      { path: '/add',          label: 'Add entry',    icon: PlusCircle },
      { path: '/browse',       label: 'Browse',       icon: Search },
      { path: '/admin/export', label: 'Export data',  icon: Download },
    ]},
    { heading: 'Content Desk', items: [
      { path: '/content/desk/my-work', label: 'My work', icon: ListTodo },
      { path: '/content/desk/leads',   label: 'Leads',   icon: Inbox },
      { path: '/content/desk/blogs',   label: 'Blogs',   icon: PenLine },
    ]},
    { heading: 'AI', items: [
      { path: '/ai/query',      label: 'Ask AI',     icon: MessageSquare },
      { path: '/ai/newsletter', label: 'Newsletter', icon: Newspaper },
    ]},
  ]),

  'outreach_manager:outreach': cfg('Outreach Manager', Megaphone, 'text-orange-600', 'bg-orange-100', [
    { items: [
      { path: '/outreach/dashboard', label: 'Dashboard',  icon: LayoutDashboard },
      { path: '/outreach/campaigns', label: 'Campaigns',  icon: Send },
      { path: '/outreach/calendar',  label: 'Calendar',   icon: Calendar },
      { path: '/outreach/analytics', label: 'Analytics',  icon: BarChart3 },
      { path: '/outreach/alerts',    label: 'Alerts',     icon: AlertTriangle, badge: 'outreach-alerts' },
    ]},
    { heading: 'Content', items: [
      { path: '/outreach/states',   label: 'State',     icon: MapPin },
      { path: '/outreach/pages',    label: 'All Pages', icon: FileText },
      { path: '/outreach/creators', label: 'Creators',  icon: Users },
      { path: '/outreach/meme',     label: 'Meme Pages', icon: Laugh },
    ]},
    { heading: 'Video workflow', items: [
      { path: '/outreach/video/dashboard',    label: 'Video Dashboard',  icon: BarChart3 },
      /* The outreach manager administers the team (PRD §2/§6) and reviews
         its content (§11), so both tabs belong in their own menu. */
      { path: '/outreach/video/users',        label: 'Users',            icon: UserCog },
      { path: '/outreach/video/drive',        label: 'Google Drive',     icon: HardDrive },
      { path: '/outreach/video/review',       label: 'Review Queue',     icon: ShieldCheck },
      { path: '/outreach/video/calendar',     label: 'Event Calendar',   icon: Calendar },
      { path: '/outreach/video/all',          label: 'All Videos',       icon: Film },
      { path: '/outreach/video/queue',        label: 'Publishing Queue', icon: Inbox },
      { path: '/outreach/video/published',    label: 'Published',        icon: CheckCircle2 },
      { path: '/outreach/video/editor-log',   label: 'Editor Video Log', icon: ClipboardList },
      { path: '/outreach/video/activity',     label: 'Activity',         icon: History },
      { path: '/outreach/video/social-pages', label: 'Social Pages',     icon: Share2 },
      { path: '/outreach/video/notifications', label: 'Notifications',   icon: Bell, badge: 'video-notifications' },
    ]},
    { heading: 'AI', items: [
      { path: '/outreach/ai', label: 'AI', icon: Sparkles },
    ]},
  ]),

  /* Media Agency Video Workflow PRD §27. The Editor's navigation deliberately
     has no analytics entry anywhere — §8.2 puts performance data out of reach
     for this role, and the API enforces it too. */
  'outreach_editor:outreach': cfg('Video Editor', Film, 'text-orange-600', 'bg-orange-100', [
    { items: [
      { path: '/outreach/video/my-videos',    label: 'My Videos',   icon: Film },
      { path: '/outreach/video/todo',         label: 'To-Do List',  icon: ListChecks },
      { path: '/outreach/video/all',          label: 'Search',      icon: Search },
      { path: '/outreach/video/published',    label: 'Published',   icon: CheckCircle2 },
      { path: '/outreach/video/activity',     label: 'Activity',    icon: History },
      { path: '/outreach/video/notifications', label: 'Notifications', icon: Bell, badge: 'video-notifications' },
    ]},
    { heading: 'Reference', items: [
      { path: '/outreach/video/social-pages', label: 'Social Media Pages', icon: Share2 },
    ]},
  ]),

  'outreach_publisher:outreach': cfg('Publisher', Send, 'text-orange-600', 'bg-orange-100', [
    { items: [
      { path: '/outreach/video/queue',        label: 'Publishing Queue', icon: Inbox },
      { path: '/outreach/video/published',    label: 'Published',        icon: CheckCircle2 },
      { path: '/outreach/video/all',          label: 'Search',           icon: Search },
      { path: '/outreach/video/editor-log',   label: 'Editor Video Log', icon: ClipboardList },
      { path: '/outreach/video/activity',     label: 'Activity',         icon: History },
      { path: '/outreach/video/notifications', label: 'Notifications',   icon: Bell, badge: 'video-notifications' },
    ]},
    { heading: 'Reference', items: [
      { path: '/outreach/video/social-pages', label: 'Social Media Pages', icon: Share2 },
    ]},
  ]),
}

/* A Creator Network member belongs in the Media Ops app, and getRoleDashboard()
   sends them there. This exists for the paths that do not go through it — an
   AppLayout route with no guard of its own, a bookmark, a stale tab — so they
   get a way back to their own application rather than the generic fallback,
   whose single "Browse" link is a dead end for somebody who has no Knowledge
   Hub content. It grants nothing: /media is guarded, and so is every endpoint
   behind it. */
const CREATOR_SIDEBAR: RoleConfig = cfg('Creator Network', Sparkles, 'text-cyan-600', 'bg-cyan-100', [
  { items: [{ path: '/media', label: 'Creator Network', icon: Sparkles }] },
])

const FALLBACK: RoleConfig = cfg('User', User, 'text-muted-foreground', 'bg-muted', [
  { items: [{ path: '/browse', label: 'Browse', icon: Search }] },
])

export default function AppSidebar() {
  const { profile, role, team, signOut } = useAuth()
  // Outreach-only: asks the server nothing for anyone outside the outreach team.
  const { access: outreachAccess, loading: outreachLoading } = useOutreachAccess()
  const { access: qrAccess } = useQrAccess()
  const location = useLocation()
  const isActive = (path: string) => location.pathname === path
  const [profileOpen, setProfileOpen] = useState(false)

  // Branding users and leads have their own full internal sidebar — hide the global one
  // Branding-team pages own their own custom green-themed sidebar
  // (BrandingAdminShell wraps /branding/browse, /team and /admin/export via
  // MaybeBrandingAdminShell). Hide the global one for everyone on the
  // branding team so we never stack two sidebars.
  if (team === 'branding' && (role === 'user' || role === 'sub_admin' || role === 'admin' || role === 'branding_reports_admin' || role === 'task_owner' || role === 'task_manager' || role === 'inventory_manager')) return null
  // Design-team pages own their own DesignAdminShell sidebar — hide the global one.
  if (team === 'design' && (role === 'user' || role === 'sub_admin' || role === 'admin' || role === 'design_reports_admin' || role === 'task_owner' || role === 'task_manager')) return null

  const key = `${role ?? ''}:${team ?? ''}`
  const baseConfig = SIDEBAR[key]
    ?? (isActiveCreator(profile?.creator) ? CREATOR_SIDEBAR : FALLBACK)

  /* Granted outreach tabs join the menu under their own heading, so it is
     obvious they were switched on for this person rather than coming with
     the role. */
  const granted = team === 'outreach'
    ? grantedOutreachItems(profile?.capabilities, baseConfig.sections)
    : []
  /* Until an outreach person's access has loaded, the menu stays empty: the
     role's default menu would flash tabs they may not have, and its badges
     would ask the server for them. Admins are answered without loading. */
  const portal = portalOfPath(location.pathname)
  const config: RoleConfig = portal === 'meme' && outreachAccess && portalHome(outreachAccess, 'meme')
    ? memePortalConfig(outreachAccess, baseConfig)
    : team === 'outreach' && outreachLoading
    ? { ...baseConfig, sections: [] }
    : team === 'outreach' && outreachAccess?.configured
    ? configuredOutreachConfig(outreachAccess, baseConfig)
    : granted.length
      ? { ...baseConfig, sections: [...baseConfig.sections, { heading: 'Granted access', items: granted }] }
      : baseConfig

  /* QR Codes joins the menu for a Super Admin and for anyone whose department a
     Super Admin has switched the module on for. */
  const finalConfig: RoleConfig = qrAccess?.canAccess
    ? { ...config, sections: [...config.sections, { heading: 'Tools', items: [{ path: '/qr', label: 'QR Codes', icon: QrCode }] }] }
    : config
  const BadgeIcon = finalConfig.icon

  return (
    <aside className="w-56 bg-[#F3F4F6] border-r border-[#C5CAD1] flex flex-col h-full shrink-0 p-3">

      {/* Brand — same lockup, padding and size as the branding shell. */}
      <div className="shrink-0 flex justify-start pl-1 pt-1.5 pb-0.5">
        <BrandLogo variant="nerve" className="w-[155px] md:w-[175px]" />
      </div>

      {/* Team badge — neutral chip, name preserved (hidden for super admin). */}
      {team && (
        <div className="mt-2.5 px-2.5 py-1.5 rounded-[6px] flex items-center gap-2 bg-white border border-[#C5CAD1]">
          <BadgeIcon className="w-3.5 h-3.5 text-[#6B7280]" strokeWidth={1.75} />
          <span className="text-[12px] font-medium text-[#374151]">
            {team === 'branding' ? 'Branding Team'
              : team === 'content' ? 'Content Team'
              : team === 'outreach' ? 'Outreach Team'
              : `${team.charAt(0).toUpperCase()}${team.slice(1)} Team`}
          </span>
        </div>
      )}

      {/* Nav — scrolls inside the fixed sidebar, like the branding shell. */}
      <nav className="flex-1 overflow-y-auto scrollbar-none -mx-1 px-1 pb-2 mt-2">
        {finalConfig.sections.map((section, si) => (
          <div key={si}>
            {section.heading && (
              <p className={L.navGroup}>{section.heading}</p>
            )}
            <div className="space-y-0.5">
            {section.items.map((item, ii) => {
              if ('action' in item) {
                // Action items (e.g. "My Profile") trigger UI affordances
                // instead of navigating to a route.
                return (
                  <button
                    key={`action-${si}-${ii}`}
                    type="button"
                    onClick={() => { if (item.action === 'open-profile') setProfileOpen(true) }}
                    className={cx(L.nav, L.navOff)}
                  >
                    <item.icon className={L.navIcon} strokeWidth={1.75} />
                    <span className="flex-1 truncate">{item.label}</span>
                  </button>
                )
              }
              const active = isActive(item.path)
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  className={cx(L.nav, active ? L.navOn : L.navOff)}
                  aria-current={active ? 'page' : undefined}
                >
                  <item.icon className={active ? L.navIconOn : L.navIcon} strokeWidth={1.75} />
                  <span className="flex-1 truncate">{item.label}</span>
                  {'badge' in item && item.badge === 'outreach-alerts' && (
                    <OutreachPortalContext.Provider value={portal}><OutreachAlertsBadge /></OutreachPortalContext.Provider>
                  )}
                  {'badge' in item && item.badge === 'video-notifications' && <VideoNotificationsBadge />}
                </Link>
              )
            })}
            </div>
          </div>
        ))}
      </nav>

      {/* User card — matches the branding shell's bottom card. */}
      <div className="shrink-0 pt-3 border-t border-[#C5CAD1]">
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setProfileOpen(true)}
            className="flex-1 min-w-0 flex items-center gap-2.5 p-2 rounded-[6px] bg-white border border-[#C5CAD1] hover:border-[#9CA3AF] transition-colors text-left cursor-pointer"
            title="View profile"
          >
            {profile?.avatar_url ? (
              <img src={profile.avatar_url} alt="avatar" className="w-8 h-8 rounded-full object-cover shrink-0 border border-[#C5CAD1]" />
            ) : (
              <div className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 bg-[var(--nerve-primary)] text-[var(--nerve-on-primary)] text-[12px] font-semibold uppercase">
                {(profile?.full_name?.trim() || profile?.email || 'U').charAt(0)}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-[#111827] truncate">{profile?.full_name || 'User'}</p>
              <p className="text-[11px] text-[#6B7280] truncate">{config.label}</p>
            </div>
            <ChevronsUpDown className="w-3.5 h-3.5 text-[#9CA3AF] shrink-0" strokeWidth={1.75} />
          </button>
          <button
            onClick={signOut}
            className={cx(L.iconGhost, 'shrink-0')}
            title="Sign out"
          >
            <LogOut className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      <ProfileModal open={profileOpen} onClose={() => setProfileOpen(false)} />
    </aside>
  )
}

// Live count of pending outreach alerts, shown as a red pill on the Alerts nav
// item (spec 1.4: a badge so the user sees pending alerts without opening the
// section). Only mounts inside the outreach sidebar config, so useOutreachData
// (which hits /api/outreach/*) never fires for non-outreach roles.
function OutreachAlertsBadge() {
  const { campaigns, pages, creators, posts } = useOutreachData()
  const count = computeOutreachAlerts(campaigns, pages, creators, posts).length
  if (count === 0) return null
  return (
    <span className="shrink-0 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-semibold inline-flex items-center justify-center">
      {count > 99 ? '99+' : count}
    </span>
  )
}

// §19 — unread count on the Notifications nav item. Polls rather than pushes:
// the workflow store lives in Drive, so a socket would buy very little over a
// minute-scale refresh, and this only mounts for the four video roles.
function VideoNotificationsBadge() {
  const [count, setCount] = useState(0)
  useEffect(() => {
    let alive = true
    const tick = () => {
      listNotifications()
        .then(r => { if (alive) setCount(r.unread) })
        .catch(() => { /* an unreachable badge shouldn't shout */ })
    }
    tick()
    const id = window.setInterval(tick, 60_000)
    return () => { alive = false; window.clearInterval(id) }
  }, [])
  if (count === 0) return null
  return (
    <span className="shrink-0 min-w-[18px] h-[18px] px-1 rounded-full bg-orange-600 text-white text-[10px] font-semibold inline-flex items-center justify-center">
      {count > 99 ? '99+' : count}
    </span>
  )
}
