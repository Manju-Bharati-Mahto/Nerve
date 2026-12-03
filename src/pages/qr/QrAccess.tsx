/**
 * QR access, shared across the app: one fetch of /api/qr/access/me, consumed by
 * the sidebar (to show the nav item) and by the route guard. A Super Admin
 * always has access; everyone else only if their department was switched on.
 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { qrApi, type QrAccessMe } from '@/lib/qr-api'

interface QrAccessState {
  loading: boolean
  access: QrAccessMe | null
  refresh: () => void
}

const Ctx = createContext<QrAccessState>({ loading: true, access: null, refresh: () => {} })

export function QrAccessProvider({ children }: { children: ReactNode }) {
  const { role, loading: authLoading } = useAuth()
  const [loading, setLoading] = useState(true)
  const [access, setAccess] = useState<QrAccessMe | null>(null)

  const refresh = useCallback(() => {
    if (!role) { setAccess(null); setLoading(false); return }
    setLoading(true)
    qrApi.myAccess()
      .then(a => setAccess(a))
      .catch(() => setAccess(null))
      .finally(() => setLoading(false))
  }, [role])

  useEffect(() => { if (!authLoading) refresh() }, [authLoading, refresh])

  return <Ctx.Provider value={{ loading, access, refresh }}>{children}</Ctx.Provider>
}

export function useQrAccess() {
  return useContext(Ctx)
}

/** Lets Super Admins and switched-on departments through; sends everyone else home. */
export function QrAccessGuard({ children }: { children: ReactNode }) {
  const { loading, access } = useQrAccess()
  if (loading) return null
  if (!access?.canAccess) return <Navigate to="/" replace />
  return <>{children}</>
}
