import { createContext, useContext, useEffect, useState, ReactNode } from 'react'
import { api } from '@/lib/api'
import type { AppRole, AppTeam } from '@/lib/constants'
import type { AppUser, CreatorStanding, UserAppearance } from '@/lib/app-types'
import { isActiveCreator } from '@/lib/creator-access'
import { applyUserAppearance, clearAppearanceUser, setAppearanceSaver } from '@/pages/branding/theme'

// ── Types ──────────────────────────────────────────────────────────────────

export interface Profile {
  id: string
  full_name: string
  department: string
  email: string
  avatar_url?: string | null
  // Per-user capability grants — drives capability-gated routes / sidebar entries.
  capabilities?: string[]
  // Standing on the Creator Network, or null. Read-only routing information.
  creator?: CreatorStanding | null
  // Dashboard look the user last chose; applied on sign-in on any device.
  appearance?: UserAppearance | null
}

interface AuthContextType {
  user: Profile | null
  profile: Profile | null
  role: AppRole | null
  team: AppTeam | null
  loading: boolean
  signIn: (email: string, password: string) => Promise<void>
  signUp: (email: string, password: string, fullName: string) => Promise<void>
  signOut: () => Promise<void>
  refreshProfile: () => Promise<void>
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser]       = useState<Profile | null>(null)
  const [role, setRole]       = useState<AppRole | null>(null)
  const [team, setTeam]       = useState<AppTeam | null>(null)
  const [loading, setLoading] = useState(true)

  function applyRecord(record: AppUser | null, restoreAppearance = true) {
    if (!record) return
    setUser({
      id: record.id,
      full_name: record.full_name,
      email: record.email,
      department: record.department,
      avatar_url: record.avatar_url,
      capabilities: record.capabilities ?? [],
      creator: record.creator ?? null,
      appearance: record.appearance ?? null,
    })
    setRole(record.role)
    setTeam(record.team)
    // The look this person last chose comes back with them, on any device.
    if (restoreAppearance) applyUserAppearance(record.id, record.appearance ?? null, record.email)
  }

  // Appearance changes made with the paintbrush are saved on the account.
  useEffect(() => {
    setAppearanceSaver(a => api.updateMe({ appearance: a }))
    return () => setAppearanceSaver(null)
  }, [])

  useEffect(() => {
    let active = true

    async function restoreSession() {
      try {
        const { user: me } = await api.getMe()
        if (!active) return
        if (me) applyRecord(me)
      } finally {
        if (active) setLoading(false)
      }
    }

    void restoreSession()
    return () => {
      active = false
    }
  }, [])

  async function signIn(email: string, password: string) {
    const { user: me } = await api.login(email, password)
    applyRecord(me)
  }

  async function signUp(_e: string, _p: string, _n: string) {
    throw new Error('Registration is by invitation only.')
  }

  async function signOut() {
    await api.logout()
    setUser(null); setRole(null); setTeam(null)
    clearAppearanceUser()
  }

  async function refreshProfile() {
    const { user: me } = await api.getMe()
    if (me) applyRecord(me, false)
  }

  return (
    <AuthContext.Provider value={{ user, profile: user, role, team, loading, signIn, signUp, signOut, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)

/** Home route based on role + team, and Creator Network standing. */
export function getRoleDashboard(
  role: AppRole | null,
  team: AppTeam | null,
  creator?: CreatorStanding | null,
): string {
  if (role === 'super_admin')           return '/super-admin/dashboard'
  if (role === 'outreach_manager')      return '/outreach/dashboard'
  if (role === 'outreach_editor')       return '/outreach/video/my-videos'
  if (role === 'outreach_publisher')    return '/outreach/video/queue'
  // A State User reads influencer data for their states and has no video workflow.
  if (role === 'outreach_state_user')   return '/outreach/dashboard'
  // BrandOps is an Inventory Manager's entire workspace.
  if (role === 'inventory_manager')     return '/branding/ops/dashboard'
  // Ops managers sit above leads/members: Brand Ops owns the inventory
  // workspace, Design Ops owns the branding admin workspace (their tabs are
  // granted per-manager via capabilities).
  if (role === 'brand_ops_manager')     return '/branding/ops/dashboard'
  if (role === 'design_ops_manager')    return '/branding/dashboard'
  if (role === 'branding_reports_admin') return '/branding/dashboard'
  if (role === 'design_reports_admin')  return '/design/dashboard'
  // Media Crew uses the self-contained Media Ops app, which adapts its own UI
  // to the user's role internally — every media-team role lands on /media.
  // SMC members live in that same app: they are ordinary NERVE users who also
  // carry institute coverage, so they land there too rather than falling through
  // to the branding dashboard, which is a different product entirely.
  if (team === 'media' || team === 'smc') return '/media'
  /* The Creator Network is a vertical inside that same app, like SMC. An active
     member goes there whatever their Nerve role says, because their Nerve role
     is 'user' and the branches below would otherwise drop all three creator
     roles — Creator Admin included — onto the Knowledge Hub, whose own guard
     then refuses them and bounces them back here. That loop rendered a blank
     page. Checked after the media/smc line so enrolled staff keep their
     existing way in, and before the generic role branches so it wins. */
  if (isActiveCreator(creator)) return '/media'
  // An admin on the outreach team is the video workflow's Admin (PRD §4.1),
  // whose home is the workflow dashboard rather than branding's.
  if (role === 'admin')                 return team === 'content' ? '/content/dashboard'   : team === 'design' ? '/design/dashboard' : team === 'outreach' ? '/outreach/video/dashboard' : '/branding/dashboard'
  if (role === 'sub_admin')             return team === 'content' ? '/content/sub-admin'   : team === 'design' ? '/design/sub-admin' : '/branding/sub-admin'
  // Task Owner: a branding/design lead variant with project-assign rights. Lands
  // on the shared team dashboard (projects / reports / team / assign).
  if (role === 'task_owner')            return team === 'design' ? '/design/user' : '/branding/user'
  if (role === 'task_manager')          return team === 'design' ? '/design/user' : '/branding/user'
  if (role === 'user')                  return team === 'content' ? '/content/user'        : team === 'design' ? '/design/user' : '/branding/user'
  return '/login'
}
