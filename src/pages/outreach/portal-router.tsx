/**
 * Link and useNavigate for the screens the Outreach and Meme Pages portals
 * share. An address written as '/outreach/pages/x' opens in the portal the
 * person is already in, so nobody wanders from one into the other.
 */
import { useCallback } from 'react'
import { Link as RouterLink, useNavigate as useRouterNavigate, type LinkProps } from 'react-router-dom'
import { portalPath, useOutreachPortal } from '@/lib/outreach-portal'

export function Link({ to, ...rest }: LinkProps) {
  const portal = useOutreachPortal()
  return <RouterLink to={typeof to === 'string' ? portalPath(portal, to) : to} {...rest} />
}

export function useNavigate() {
  const portal = useOutreachPortal()
  const navigate = useRouterNavigate()
  return useCallback((to: string) => navigate(portalPath(portal, to)), [navigate, portal])
}
