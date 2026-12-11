import { Outlet } from 'react-router-dom'
import { MEME_TAB, OutreachPortalContext } from '@/lib/outreach-portal'
import OutreachTabGuard from './OutreachTabGuard'
import PortalTabs from './PortalTabs'

/** The Meme Pages portal: every outreach screen, over meme pages only. */
export default function MemePortal() {
  return (
    <OutreachTabGuard tab={MEME_TAB} allowed={['super_admin', 'outreach_manager']}>
      <OutreachPortalContext.Provider value="meme">
        <PortalTabs />
        <Outlet />
      </OutreachPortalContext.Provider>
    </OutreachTabGuard>
  )
}
