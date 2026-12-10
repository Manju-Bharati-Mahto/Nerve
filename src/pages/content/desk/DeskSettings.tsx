import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Copy, RefreshCw, CheckCircle2, ExternalLink, LogIn, Unplug } from 'lucide-react'
import { desk, type GoogleStatus } from '@/lib/content-desk'
import { DeskFrame, Empty, ErrorLine, btn, refreshDeskMe, useDeskMe } from './DeskShell'

export default function DeskSettings() {
  const { me } = useDeskMe()
  const [params, setParams] = useSearchParams()
  const [hours, setHours] = useState(48)
  const [leadLink, setLeadLink] = useState('')
  const [g, setG] = useState<GoogleStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const googleOk = params.get('google')
  const googleErr = params.get('google_error')

  useEffect(() => {
    if (me && !me.user.manager) return
    desk.settings().then(s => { setHours(s.report_hours); setLeadLink(s.lead_link); setG(s.google) })
      .catch(e => setError(e instanceof Error ? e.message : 'Could not load settings.'))
  }, [me])
  useEffect(() => { if (googleOk || googleErr) refreshDeskMe() }, [googleOk, googleErr])

  const flash = (m: string) => { setSaved(m); setTimeout(() => setSaved(null), 3000) }
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setError(null)
    try { await fn(); flash(ok); refreshDeskMe() } catch (e) { setError(e instanceof Error ? e.message : 'That did not work.') }
  }

  if (me && !me.user.manager) return <DeskFrame title="Settings"><Empty>Only the content lead or admin can change desk settings.</Empty></DeskFrame>

  return (
    <DeskFrame title="Settings" subtitle="Deadlines, the public lead link, and the content team's Google account.">
      {googleOk && <Banner tone="ok" onClose={() => { params.delete('google'); setParams(params, { replace: true }) }}>Connected to Google as {googleOk}.</Banner>}
      {googleErr && <Banner tone="err" onClose={() => { params.delete('google_error'); setParams(params, { replace: true }) }}>{googleErr}</Banner>}
      {saved && <Banner tone="ok">{saved}</Banner>}
      <ErrorLine error={error} />

      <section className="hub-card space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Report deadline</h2>
        <div className="flex items-end gap-2 flex-wrap">
          <div>
            <label className="hub-label">Hours after the session</label>
            <input type="number" min={1} max={336} className="hub-input !w-28" value={hours} onChange={e => setHours(Number(e.target.value))} />
          </div>
          <button type="button" className={btn.primary} onClick={() => run(() => desk.saveSettings(hours), 'Deadline saved — it applies to new assignments.')}>Save</button>
        </div>
        <p className="text-[11px] text-muted-foreground">A report sent back always gets 24 hours. Reminders go out 24 h and 6 h before, and when it's overdue; managers are told after a day.</p>
      </section>

      <section className="hub-card space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Lead link for connections</h2>
        <p className="text-xs text-muted-foreground">Share this with club heads, faculty and anyone who tells you about events. They fill a short form — no login — and the lead lands in Leads, with you notified. No more forwarding on WhatsApp.</p>
        <div className="flex gap-2 flex-wrap">
          <input className="hub-input flex-1 min-w-[240px] font-mono text-xs" readOnly value={leadLink} onFocus={e => e.currentTarget.select()} />
          <button type="button" className={btn.secondary} onClick={() => { void navigator.clipboard.writeText(leadLink); flash('Link copied.') }}><Copy className="w-4 h-4" /> Copy</button>
          <button type="button" className={btn.secondary} onClick={() => confirm('Make a new link? The old one stops working.') && run(async () => setLeadLink(await desk.rotateLeadLink()), 'New link made.')}>
            <RefreshCw className="w-4 h-4" /> New link
          </button>
        </div>
      </section>

      {g && <GoogleSection g={g} setG={setG} run={run} />}
    </DeskFrame>
  )
}

function Banner({ tone, children, onClose }: { tone: 'ok' | 'err'; children: React.ReactNode; onClose?: () => void }) {
  return (
    <div className={`rounded-lg p-3 text-sm flex items-start justify-between gap-3 ${tone === 'ok'
      ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300' : 'bg-rose-50 text-rose-800 dark:bg-rose-950/30 dark:text-rose-300'}`}>
      <span>{children}</span>
      {onClose && <button type="button" className="text-xs underline" onClick={onClose}>Dismiss</button>}
    </div>
  )
}

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className={`w-6 h-6 shrink-0 rounded-full text-xs font-semibold flex items-center justify-center ${done ? 'bg-emerald-600 text-[#fff]' : 'bg-muted text-muted-foreground'}`}>
        {done ? <CheckCircle2 className="w-4 h-4" /> : n}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        {children}
      </div>
    </div>
  )
}

function GoogleSection({ g, setG, run }: { g: GoogleStatus; setG: (g: GoogleStatus) => void; run: (fn: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [clientId, setClientId] = useState('')
  const [secret, setSecret] = useState('')
  const [expected, setExpected] = useState(g.expected_email ?? '')
  const [folder, setFolder] = useState('')
  const [sheet, setSheet] = useState('')
  const [tab, setTab] = useState(g.sheet?.tab ?? '')

  async function connect() {
    try { window.location.href = await desk.google.connectUrl() } catch (e) { alert(e instanceof Error ? e.message : 'Could not start the Google sign-in.') }
  }

  return (
    <section className="hub-card space-y-5">
      <div>
        <h2 className="text-sm font-semibold text-foreground">Google — photos in Drive, reports in the tracker sheet</h2>
        <p className="text-xs text-muted-foreground mt-0.5">The content team's own Google account — separate from Outreach and Media Ops.</p>
      </div>

      <Step n={1} done={g.client !== 'none'} title="Google Cloud OAuth client">
        {g.client === 'env' ? <p className="text-xs text-muted-foreground">Provided by the server's configuration.</p> : <>
          <p className="text-xs text-muted-foreground">
            In Google Cloud Console → APIs &amp; Services → Credentials, use (or create) a Web OAuth client, enable the Drive and Sheets APIs, and add this redirect URI:
          </p>
          <code className="block text-[11px] bg-muted rounded px-2 py-1.5 break-all">{g.redirect_uri}</code>
          {g.client === 'app' && <p className="text-[11px] text-emerald-700">Saved: {g.client_id}</p>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input className="hub-input text-xs" value={clientId} onChange={e => setClientId(e.target.value)} placeholder="Client id (…apps.googleusercontent.com)" />
            <input className="hub-input text-xs" type="password" value={secret} onChange={e => setSecret(e.target.value)} placeholder="Client secret" />
          </div>
          <button type="button" className={btn.secondary} disabled={!clientId || !secret}
            onClick={() => run(async () => { setG(await desk.google.saveClient(clientId, secret)); setClientId(''); setSecret('') }, 'OAuth client saved.')}>Save client</button>
        </>}
      </Step>

      <Step n={2} done={g.connected} title="Sign in with the content team's Google account">
        {g.connected ? (
          <p className="text-xs text-muted-foreground">Connected as <b className="text-foreground">{g.account_email}</b>{g.connected_by_name && ` by ${g.connected_by_name}`}.</p>
        ) : <>
          <div className="flex gap-2 flex-wrap items-end">
            <div className="flex-1 min-w-[220px]">
              <label className="text-[11px] text-muted-foreground">Which account (optional — Nerve refuses any other)</label>
              <input className="hub-input text-xs" value={expected} onChange={e => setExpected(e.target.value)} placeholder="content.team@paruluniversity.ac.in" />
            </div>
            {expected && expected !== g.expected_email && (
              <button type="button" className={btn.small} onClick={() => run(async () => setG(await desk.google.expected(expected)), 'Account saved.')}>Save account</button>
            )}
          </div>
        </>}
        <div className="flex gap-2 flex-wrap">
          <button type="button" className={btn.primary} disabled={g.client === 'none'} onClick={connect}>
            <LogIn className="w-4 h-4" /> {g.connected ? 'Reconnect' : 'Connect with Google'}
          </button>
          {g.connected && (
            <button type="button" className={btn.secondary} onClick={() => confirm('Disconnect Google? Photos and the tracker stop until it is connected again.') && run(async () => setG(await desk.google.disconnect()), 'Disconnected.')}>
              <Unplug className="w-4 h-4" /> Disconnect
            </button>
          )}
        </div>
      </Step>

      <Step n={3} done={!!g.folder} title="Photo folder">
        {g.folder && (
          <a href={g.folder.url} target="_blank" rel="noreferrer" className="text-xs text-blue-600 hover:underline inline-flex items-center gap-1">
            {g.folder.name ?? 'Content Desk'} <ExternalLink className="w-3 h-3" />
          </a>
        )}
        <p className="text-[11px] text-muted-foreground">Each report gets its own folder inside, by month. To use the team's existing photo folder instead, paste its link.</p>
        <div className="flex gap-2 flex-wrap">
          <input className="hub-input text-xs flex-1 min-w-[220px]" value={folder} onChange={e => setFolder(e.target.value)} placeholder="https://drive.google.com/drive/folders/…" disabled={!g.connected} />
          <button type="button" className={btn.small} disabled={!g.connected || !folder}
            onClick={() => run(async () => { setG(await desk.google.folder(folder)); setFolder('') }, 'Photo folder set.')}>Use this folder</button>
        </div>
      </Step>

      <Step n={4} done={!!g.sheet} title="PU internal tracker (Google Sheet)">
        {g.sheet && (
          <a href={g.sheet.url} target="_blank" rel="noreferrer" className="text-xs text-blue-600 hover:underline inline-flex items-center gap-1">
            {g.sheet.title} → {g.sheet.tab} <ExternalLink className="w-3 h-3" />
          </a>
        )}
        <p className="text-[11px] text-muted-foreground">
          Share the sheet with {g.account_email ?? 'the connected account'} as an editor. Each report sent adds one row: date, title, domain, venue, reporters, report, people, LinkedIn, photos folder, reviewer, Nerve link. An empty tab gets the headings first.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_160px_auto] gap-2">
          <input className="hub-input text-xs" value={sheet} onChange={e => setSheet(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" disabled={!g.connected} />
          <input className="hub-input text-xs" value={tab} onChange={e => setTab(e.target.value)} placeholder="Tab (first if empty)" disabled={!g.connected} />
          <button type="button" className={btn.small} disabled={!g.connected || !(sheet || g.sheet)}
            onClick={() => run(async () => { setG(await desk.google.sheet(sheet || g.sheet!.url, tab)); setSheet('') }, 'Tracker sheet set.')}>Use this sheet</button>
        </div>
      </Step>
    </section>
  )
}
