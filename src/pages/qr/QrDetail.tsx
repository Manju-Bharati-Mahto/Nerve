import { useCallback, useEffect, useState } from 'react'
import { Link, useParams, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, Copy, Check, Download, Pause, Play, Archive, Loader2, History, Pencil, ExternalLink, Inbox, Ticket,
  CopyPlus, ShieldAlert, ShieldCheck, UserCog, RotateCcw, Send, Printer, LayoutDashboard, Palette, Settings2,
  Globe, User, Contact, FileText, ClipboardList, AlertTriangle, ArrowRight,
} from 'lucide-react'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import {
  qrApi, type QrCode, type QrVersion, type QrAuditEntry, type QrLifetimeMode,
  type DestinationPayload, type QrSubmission, type QrUsageMode, type QrResetPeriod, type QrUsageSummary,
} from '@/lib/qr-api'
import DestinationEditor from './DestinationEditor'
import AppearanceStudio from './AppearanceStudio'
import { downloadPngFromSvg, downloadSvgText } from './artwork'
import { useQrAccess } from './QrAccess'

const cap = (s: string) => s ? s[0].toUpperCase() + s.slice(1) : s

const TYPE_META: Record<string, { label: string; icon: React.ElementType }> = {
  url: { label: 'Website link', icon: Globe },
  profile: { label: 'Profile', icon: User },
  contact: { label: 'Contact card', icon: Contact },
  file: { label: 'File', icon: FileText },
  form: { label: 'Form', icon: ClipboardList },
}
const STATE_STYLE: Record<string, string> = {
  active: 'bg-emerald-100 text-emerald-700', paused: 'bg-amber-100 text-amber-800', expired: 'bg-rose-100 text-rose-700',
  archived: 'bg-muted text-muted-foreground', draft: 'bg-sky-100 text-sky-700', suspended: 'bg-rose-100 text-rose-700',
}
const TABS = ['overview', 'content', 'appearance', 'usage', 'lifecycle', 'history'] as const

export default function QrDetail() {
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const [qr, setQr] = useState<QrCode | null>(null)
  const [versions, setVersions] = useState<QrVersion[]>([])
  const [audit, setAudit] = useState<QrAuditEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? params.get('tab')! : 'overview'
  const setTab = (t: string) => setParams(p => { p.set('tab', t); return p }, { replace: true })

  const load = useCallback(() => {
    qrApi.get(id)
      .then(r => { setQr(r.qr); setVersions(r.versions); setAudit(r.audit); setError(null) })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false))
  }, [id])
  useEffect(load, [load])

  if (loading) return <div className="hub-card flex items-center gap-2 text-sm text-muted-foreground py-10 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
  if (error || !qr) return <div className="hub-card text-sm text-rose-600">{error ?? 'Not found.'}</div>

  return (
    <div className="animate-fade-in space-y-5 max-w-6xl">
      <Link to="/qr" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="w-4 h-4" /> All QR codes
      </Link>

      <Header qr={qr} />

      {qr.state === 'draft' && (
        <div className="hub-card border-sky-300 bg-sky-50 flex items-center justify-between gap-3">
          <p className="text-sm text-sky-800">This code is a <b>draft</b> — its link won't open until you publish it.</p>
          <button onClick={() => qrApi.publish(qr.qr_id).then(load)}
            className="text-sm px-3.5 py-2 rounded-lg bg-sky-600 text-white hover:opacity-90 inline-flex items-center gap-1.5"><Send className="w-4 h-4" /> Publish</button>
        </div>
      )}
      {qr.state === 'suspended' && (
        <div className="hub-card border-rose-300 bg-rose-50 text-sm text-rose-700 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4" /> This code is <b>suspended</b> pending review and will not open. Only a department admin or Super Admin can lift it.
        </div>
      )}

      <Tabs value={tab} onValueChange={setTab} className="w-full">
        <TabsList className="w-full justify-start gap-1 flex-wrap h-auto p-1">
          <TabsTrigger value="overview" className="gap-1.5"><LayoutDashboard className="w-4 h-4" /> Overview</TabsTrigger>
          <TabsTrigger value="content" className="gap-1.5"><Pencil className="w-4 h-4" /> Content</TabsTrigger>
          <TabsTrigger value="appearance" className="gap-1.5"><Palette className="w-4 h-4" /> Appearance</TabsTrigger>
          <TabsTrigger value="usage" className="gap-1.5"><Ticket className="w-4 h-4" /> Usage &amp; access</TabsTrigger>
          <TabsTrigger value="lifecycle" className="gap-1.5"><Settings2 className="w-4 h-4" /> Lifecycle</TabsTrigger>
          <TabsTrigger value="history" className="gap-1.5"><History className="w-4 h-4" /> History</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-5">
          <Overview qr={qr} onCustomize={() => setTab('appearance')} />
        </TabsContent>

        <TabsContent value="content" className="mt-5 space-y-5">
          <div className="hub-card p-5 max-w-3xl"><Destination qr={qr} onSaved={load} /></div>
          {qr.destination_type === 'form' && <Submissions id={qr.qr_id} />}
        </TabsContent>

        <TabsContent value="appearance" className="mt-5">
          <AppearanceStudio qr={qr} onSaved={load} />
        </TabsContent>

        <TabsContent value="usage" className="mt-5">
          <div className="hub-card p-5 max-w-2xl"><Usage qr={qr} onChanged={load} /></div>
        </TabsContent>

        <TabsContent value="lifecycle" className="mt-5">
          <div className="grid lg:grid-cols-2 gap-5 items-start">
            <div className="hub-card p-5"><Lifecycle qr={qr} onChanged={load} /></div>
            <div className="hub-card p-5"><Manage qr={qr} onChanged={load} /></div>
          </div>
        </TabsContent>

        <TabsContent value="history" className="mt-5">
          <VersionsAndAudit versions={versions} audit={audit} qrId={qr.qr_id} onRestore={load} />
        </TabsContent>
      </Tabs>
    </div>
  )
}

/* ─── Header: identity + the actions people reach for most ──────────────── */
function Header({ qr }: { qr: QrCode }) {
  const meta = TYPE_META[qr.destination_type] ?? TYPE_META.url
  const Icon = meta.icon
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex items-start gap-3 min-w-0">
        <div className="w-11 h-11 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0"><Icon className="w-5 h-5" /></div>
        <div className="min-w-0">
          <h1 className="text-2xl font-serif text-foreground truncate">{qr.title}</h1>
          <div className="flex flex-wrap items-center gap-1.5 mt-1">
            <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${STATE_STYLE[qr.state] ?? ''}`}>{cap(qr.state)}</span>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-muted text-foreground">{meta.label}</span>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-muted text-foreground">{qr.lifetime_mode === 'permanent' ? 'Permanent' : 'Temporary'}</span>
            {qr.team && <span className="text-[11px] px-2 py-0.5 rounded-full bg-muted text-muted-foreground">{cap(qr.team)}</span>}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button onClick={() => { navigator.clipboard.writeText(qr.public_url); setCopied(true); setTimeout(() => setCopied(false), 1500) }}
          className="text-sm px-3 py-2 rounded-lg border border-border hover:bg-accent inline-flex items-center gap-1.5">
          {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />} {copied ? 'Copied' : 'Copy link'}
        </button>
        <a href={qr.public_url} target="_blank" rel="noreferrer"
          className="text-sm px-3 py-2 rounded-lg bg-indigo-600 text-white hover:opacity-90 inline-flex items-center gap-1.5">
          <ExternalLink className="w-4 h-4" /> Open
        </a>
      </div>
    </div>
  )
}

/* ─── Overview: artwork, the printed link, and the code at a glance ─────── */
function Overview({ qr, onCustomize }: { qr: QrCode; onCustomize: () => void }) {
  const svgUrl = `${qrApi.svgUrl(qr.qr_id)}?v=${encodeURIComponent(qr.updated_at)}`
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const localOnly = /\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:|\/)/.test(qr.public_url)

  const fetchSvg = async () => (await fetch(svgUrl, { credentials: 'same-origin' })).text()
  const dl = (kind: 'svg' | 'png') => {
    setErr(null); setBusy(kind)
    fetchSvg()
      .then(svg => kind === 'svg' ? downloadSvgText(svg, qr.title) : downloadPngFromSvg(svg, qr.title))
      .catch(e => setErr(e.message)).finally(() => setBusy(null))
  }

  const usage = qr.usage_mode === 'unlimited' ? 'Unlimited'
    : qr.usage_mode === 'single' ? `Single use · ${qr.used_total >= 1 ? 'used' : 'unused'}`
    : qr.usage_mode === 'total' ? `${qr.used_total} of ${qr.usage_limit} uses`
    : `${qr.usage_limit} per ${qr.reset_period}`
  const lifetime = qr.lifetime_mode === 'permanent' ? 'Permanent — never expires'
    : qr.start_rule === 'first_access' && !qr.first_access_at ? 'Starts on first open'
    : qr.expires_at ? `Expires ${new Date(qr.expires_at).toLocaleString()}` : 'Temporary'
  const dest = qr.destination_type === 'url' ? qr.destination_url
    : qr.destination_config.displayName || qr.destination_config.contact?.name || qr.destination_config.file?.title
      || (qr.destination_type === 'form' ? `${qr.destination_config.form?.fields?.length ?? 0} field form` : '—')

  return (
    <div className="grid lg:grid-cols-[360px_minmax(0,1fr)] gap-6 items-start">
      <div className="hub-card p-5">
        <div className="rounded-xl bg-[repeating-conic-gradient(#f1f5f9_0%_25%,#fff_0%_50%)] bg-[length:16px_16px] p-6 flex items-center justify-center">
          <img src={svgUrl} alt={`QR code for ${qr.title}`} className="w-full max-w-[260px] h-auto drop-shadow-sm" />
        </div>
        <div className="grid grid-cols-3 gap-2 mt-4">
          <button onClick={() => dl('svg')} disabled={!!busy} className="text-xs py-2 rounded-lg border border-border hover:bg-accent inline-flex items-center justify-center gap-1">
            {busy === 'svg' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} SVG
          </button>
          <button onClick={() => dl('png')} disabled={!!busy} className="text-xs py-2 rounded-lg border border-border hover:bg-accent inline-flex items-center justify-center gap-1">
            {busy === 'png' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} PNG
          </button>
          <a href={qrApi.printUrl(qr.qr_id)} target="_blank" rel="noreferrer" className="text-xs py-2 rounded-lg border border-border hover:bg-accent inline-flex items-center justify-center gap-1">
            <Printer className="w-3.5 h-3.5" /> Print
          </a>
        </div>
        {err && <p className="text-[11px] text-rose-600 mt-2">{err}</p>}
        <button onClick={onCustomize} className="mt-3 w-full text-sm py-2.5 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 inline-flex items-center justify-center gap-1.5 font-medium">
          <Palette className="w-4 h-4" /> Customize design <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      <div className="space-y-5 min-w-0">
        <div className="hub-card p-5">
          <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground mb-2">Printed link · never changes</div>
          <div className="flex items-center gap-2">
            <code className="flex-1 min-w-0 text-sm bg-muted rounded-lg px-3 py-2.5 truncate">{qr.public_url}</code>
            <button onClick={() => { navigator.clipboard.writeText(qr.public_url); setCopied(true); setTimeout(() => setCopied(false), 1500) }}
              className="p-2.5 rounded-lg border border-border hover:bg-accent" aria-label="Copy link">
              {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4 text-muted-foreground" />}
            </button>
          </div>
          {localOnly && (
            <div className="mt-3 flex gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>This is a <b>development</b> address — a phone will decode it but can't open it. Codes created on the live site encode its public https address instead.</span>
            </div>
          )}
        </div>

        <div className="hub-card p-5">
          <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground mb-3">At a glance</div>
          <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-3 text-sm">
            <Fact label="Opens" title={dest}>{TYPE_META[qr.destination_type]?.label} · <span className="text-muted-foreground">{dest}</span></Fact>
            <Fact label="Status">{cap(qr.state)}</Fact>
            <Fact label="Lifetime">{lifetime}</Fact>
            <Fact label="Usage">{usage}</Fact>
            <Fact label="Department">{qr.team ? cap(qr.team) : '—'}</Fact>
            <Fact label="Last updated">{new Date(qr.updated_at).toLocaleString()}</Fact>
          </dl>
        </div>

        <div>
          <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground mb-2">Activity</div>
          <QrStats id={qr.qr_id} />
        </div>
      </div>
    </div>
  )
}

function Fact({ label, title, children }: { label: string; title?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="text-foreground mt-0.5 truncate" title={title}>{children}</dd>
    </div>
  )
}

/* ─── Per-code activity (§7) ──────────────────────────────────────────────── */
function QrStats({ id }: { id: string }) {
  const [c, setC] = useState<Record<string, number> | null>(null)
  useEffect(() => { qrApi.qrAnalytics(id).then(r => setC(r.byType)).catch(() => {}) }, [id])
  if (!c) return null
  const n = (k: string) => c[k] ?? 0
  const tiles = [
    { label: 'Scans', value: n('qr_resolved') },
    { label: 'Page views', value: n('page_view') },
    { label: 'Link clicks', value: n('social_link_click') },
    { label: 'Redemptions', value: n('redemption_granted') },
    { label: 'Responses', value: n('form_submitted') },
    { label: 'Downloads', value: n('file_download') + n('vcard_download') },
  ]
  return (
    <div className="grid grid-cols-3 xl:grid-cols-6 gap-2">
      {tiles.map(t => (
        <div key={t.label} className="hub-card px-3 py-3">
          <div className="text-xl font-serif text-foreground leading-none">{t.value}</div>
          <div className="text-[11px] text-muted-foreground mt-1.5">{t.label}</div>
        </div>
      ))}
    </div>
  )
}

/* ─── Edit destination — URL/token stay the same ──────────────────────────── */
function Destination({ qr, onSaved }: { qr: QrCode; onSaved: () => void }) {
  const [dest, setDest] = useState<DestinationPayload>({
    destinationType: qr.destination_type,
    destinationUrl: qr.destination_url || undefined,
    config: qr.destination_config,
  })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const save = () => {
    setErr(null); setPending(false); setBusy(true)
    qrApi.updateDestination(qr.qr_id, dest)
      .then(r => { if (r.pending) setPending(true); else onSaved() })
      .catch(e => setErr(e.message)).finally(() => setBusy(false))
  }
  return (
    <div>
      <label className="hub-label flex items-center gap-1.5 mb-1"><Pencil className="w-3.5 h-3.5" /> Destination</label>
      <DestinationEditor value={dest} onChange={setDest} />
      {err && <p className="text-xs text-rose-600 mt-1">{err}</p>}
      {pending && <p className="text-xs text-amber-600 mt-1">Sent for approval — a department approver must publish this change.</p>}
      <div className="flex items-center gap-3 mt-2">
        <button onClick={save} disabled={busy}
          className="text-sm px-3 py-2 rounded-lg bg-indigo-600 text-white hover:opacity-90 disabled:opacity-40">
          {busy ? 'Saving…' : 'Publish update'}
        </button>
        <a href={qr.public_url} target="_blank" rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <ExternalLink className="w-3.5 h-3.5" /> Open public page
        </a>
      </div>
      <p className="text-[11px] text-muted-foreground mt-1">Publishing a change creates a new version — the printed QR is unaffected.</p>
    </div>
  )
}

/* ─── Usage & redemption limits (QR-11…22) ────────────────────────────────── */
function Usage({ qr, onChanged }: { qr: QrCode; onChanged: () => void }) {
  const [mode, setMode] = useState<QrUsageMode>(qr.usage_mode)
  const [limit, setLimit] = useState<string>(qr.usage_limit ? String(qr.usage_limit) : '')
  const [reset, setReset] = useState<QrResetPeriod>(qr.reset_period === 'none' ? 'day' : qr.reset_period)
  const [summary, setSummary] = useState<QrUsageSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => { qrApi.usage(qr.qr_id).then(r => setSummary(r.usage)).catch(() => {}) }, [qr.qr_id, qr.updated_at])

  const save = () => {
    setErr(null); setBusy(true)
    qrApi.setUsage(qr.qr_id, { mode, limit: limit ? Number(limit) : undefined, resetPeriod: reset })
      .then(() => onChanged()).catch(e => setErr(e.message)).finally(() => setBusy(false))
  }
  const doReset = () => { setBusy(true); qrApi.resetQuota(qr.qr_id).then(() => onChanged()).finally(() => setBusy(false)) }

  return (
    <div className="space-y-2">
      <label className="hub-label flex items-center gap-1.5"><Ticket className="w-3.5 h-3.5" /> Usage limit</label>
      {summary && summary.restricted && (
        <p className="text-[11px] text-muted-foreground">
          Used <b>{summary.used}</b>{summary.limit != null && <> of <b>{summary.limit}</b></>}
          {summary.remaining != null && <> · {summary.remaining} remaining</>}
          {summary.resetPeriod !== 'none' && <> · resets each {summary.resetPeriod}</>}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <select className="hub-input w-40" value={mode} onChange={e => setMode(e.target.value as QrUsageMode)}>
          <option value="unlimited">Unlimited</option>
          <option value="single">Single use</option>
          <option value="total">Total uses</option>
          <option value="recurring">Uses per period</option>
        </select>
        {(mode === 'total' || mode === 'recurring') && (
          <input className="hub-input w-24" type="number" min={1} placeholder="e.g. 5" value={limit} onChange={e => setLimit(e.target.value)} />
        )}
        {mode === 'recurring' && (
          <select className="hub-input w-28" value={reset} onChange={e => setReset(e.target.value as QrResetPeriod)}>
            <option value="day">per day</option><option value="week">per week</option><option value="month">per month</option>
          </select>
        )}
        <button onClick={save} disabled={busy} className="text-xs px-3 py-2 rounded-lg border border-border hover:bg-accent">Apply</button>
        {summary?.restricted && <button onClick={doReset} disabled={busy} className="text-xs px-3 py-2 rounded-lg border border-border hover:bg-accent text-muted-foreground">Reset counter</button>}
      </div>
      {err && <p className="text-xs text-rose-600">{err}</p>}
      <p className="text-[11px] text-muted-foreground">Restricted codes show a confirmation gate before opening; a scan or refresh never consumes a use.</p>
    </div>
  )
}

/* ─── Manage: duplicate, suspend, transfer (page 8 — Operate) ─────────────── */
function Manage({ qr, onChanged }: { qr: QrCode; onChanged: () => void }) {
  const navigate = useNavigate()
  const { access } = useQrAccess()
  const isAdmin = !!access?.canManageAccess || !!access?.canManageTeam
  const [busy, setBusy] = useState(false)
  const [members, setMembers] = useState<{ id: string; full_name: string; email: string }[]>([])
  const [transferTo, setTransferTo] = useState('')

  useEffect(() => {
    if (isAdmin && qr.team) qrApi.teamAccess(qr.team).then(r => setMembers(r.members)).catch(() => {})
  }, [isAdmin, qr.team])

  const run = (p: Promise<unknown>, after?: (r: unknown) => void) => {
    setBusy(true); p.then(r => after?.(r)).catch(() => {}).finally(() => setBusy(false))
  }

  return (
    <div className="space-y-2">
      <label className="hub-label">Manage</label>
      <div className="flex flex-wrap gap-2">
        <button disabled={busy} onClick={() => run(qrApi.duplicate(qr.qr_id), (r) => navigate(`/qr/${(r as { qr: QrCode }).qr.qr_id}`))}
          className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg border border-border hover:bg-accent"><CopyPlus className="w-3.5 h-3.5" /> Duplicate</button>
        {isAdmin && (qr.state === 'suspended'
          ? <button disabled={busy} onClick={() => run(qrApi.unsuspend(qr.qr_id), onChanged)}
              className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg border border-emerald-300 text-emerald-700 hover:bg-emerald-50"><ShieldCheck className="w-3.5 h-3.5" /> Lift suspension</button>
          : <button disabled={busy || qr.state === 'archived'} onClick={() => run(qrApi.suspend(qr.qr_id), onChanged)}
              className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 disabled:opacity-40"><ShieldAlert className="w-3.5 h-3.5" /> Suspend</button>)}
      </div>
      {isAdmin && members.length > 0 && (
        <div className="flex gap-2 items-center">
          <UserCog className="w-4 h-4 text-muted-foreground shrink-0" />
          <select className="hub-input flex-1 text-xs" value={transferTo} onChange={e => setTransferTo(e.target.value)}>
            <option value="">Transfer ownership to…</option>
            {members.map(m => <option key={m.id} value={m.id}>{m.full_name || m.email}</option>)}
          </select>
          <button disabled={busy || !transferTo} onClick={() => run(qrApi.transfer(qr.qr_id, transferTo), () => { setTransferTo(''); onChanged() })}
            className="text-xs px-3 py-2 rounded-lg border border-border hover:bg-accent disabled:opacity-40">Transfer</button>
        </div>
      )}
    </div>
  )
}

/* ─── Form submissions ────────────────────────────────────────────────────── */
function Submissions({ id }: { id: string }) {
  const [rows, setRows] = useState<QrSubmission[]>([])
  const [loading, setLoading] = useState(true)
  useEffect(() => { qrApi.submissions(id).then(r => setRows(r.submissions)).catch(() => {}).finally(() => setLoading(false)) }, [id])
  const keys = Array.from(new Set(rows.flatMap(r => Object.keys(r.data))))
  return (
    <div className="hub-card">
      <h2 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-1.5"><Inbox className="w-4 h-4" /> Responses ({rows.length})</h2>
      {loading ? <p className="text-xs text-muted-foreground">Loading…</p>
        : rows.length === 0 ? <p className="text-xs text-muted-foreground">No responses yet.</p>
        : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-muted-foreground border-b border-border">
                <th className="py-2 pr-3">When</th>{keys.map(k => <th key={k} className="py-2 pr-3">{k}</th>)}
              </tr></thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.id} className="border-b border-border/60">
                    <td className="py-2 pr-3 text-muted-foreground whitespace-nowrap">{new Date(r.created_at).toLocaleString()}</td>
                    {keys.map(k => <td key={k} className="py-2 pr-3">{r.data[k] ?? ''}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </div>
  )
}

/* ─── Lifecycle + lifetime ────────────────────────────────────────────────── */
function Lifecycle({ qr, onChanged }: { qr: QrCode; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const act = (fn: Promise<unknown>) => { setBusy(true); fn.then(onChanged).finally(() => setBusy(false)) }

  const [mode, setMode] = useState<QrLifetimeMode>(qr.lifetime_mode)
  const [expiresAt, setExpiresAt] = useState(qr.expires_at ? qr.expires_at.slice(0, 16) : '')

  return (
    <div className="space-y-3">
      <label className="hub-label">Lifecycle</label>
      <div className="flex flex-wrap gap-2">
        {qr.state === 'paused'
          ? <button disabled={busy} onClick={() => act(qrApi.setState(qr.qr_id, 'active'))}
              className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg border border-border hover:bg-accent"><Play className="w-3.5 h-3.5" /> Resume</button>
          : <button disabled={busy || qr.state === 'archived'} onClick={() => act(qrApi.setState(qr.qr_id, 'paused'))}
              className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg border border-border hover:bg-accent disabled:opacity-40"><Pause className="w-3.5 h-3.5" /> Pause</button>}
        <button disabled={busy || qr.state === 'archived'} onClick={() => act(qrApi.setState(qr.qr_id, 'archived'))}
          className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg border border-border hover:bg-accent disabled:opacity-40"><Archive className="w-3.5 h-3.5" /> Archive</button>
      </div>

      <div className="flex flex-wrap items-end gap-2 pt-1">
        <div>
          <span className="text-[11px] text-muted-foreground">Lifetime</span>
          <select className="hub-input mt-0.5" value={mode} onChange={e => setMode(e.target.value as QrLifetimeMode)}>
            <option value="permanent">Permanent</option>
            <option value="temporary">Temporary</option>
          </select>
        </div>
        {mode === 'temporary' && (
          <div>
            <span className="text-[11px] text-muted-foreground">Expires</span>
            <input type="datetime-local" className="hub-input mt-0.5" value={expiresAt} onChange={e => setExpiresAt(e.target.value)} />
          </div>
        )}
        <button disabled={busy} onClick={() => act(qrApi.setLifetime(qr.qr_id, mode, mode === 'temporary' ? expiresAt : null))}
          className="text-xs px-3 py-2 rounded-lg border border-border hover:bg-accent">Apply</button>
      </div>
    </div>
  )
}

/* ─── Versions & audit ────────────────────────────────────────────────────── */
/* ─── History: destination versions + a readable audit trail ─────────────── */

/** "url:https://…" / "form:(page)" → something a person reads. */
function destText(v: string | null): string {
  if (!v) return ''
  const m = /^(url|profile|contact|file|form):(.*)$/.exec(v)
  if (!m) return v
  return m[2] === '(page)' ? `${cap(m[1])} page` : m[2]
}

/** Summarise a stored design without ever printing raw JSON or an embedded image. */
function designSummary(v: string | null): string {
  if (!v || !v.trim().startsWith('{')) return ''
  try {
    const d = JSON.parse(v) as Record<string, unknown>
    const parts: string[] = []
    if (d.moduleStyle && d.moduleStyle !== 'square') parts.push(`${d.moduleStyle} modules`)
    if (d.eyeStyle && d.eyeStyle !== 'square') parts.push(`${d.eyeStyle} corners`)
    parts.push(d.gradient ? `${(d.gradient as { type?: string }).type ?? 'linear'} gradient` : `colour ${String(d.dark ?? '').toUpperCase()}`)
    if (d.eyeColor) parts.push('custom corner colour')
    if (d.logo) parts.push(typeof d.logo === 'string' && d.logo.startsWith('data:') || d.logo === 'uploaded' ? 'logo' : 'logo (web link — not shown)')
    if (d.frame && typeof d.frame === 'object') parts.push(`frame “${(d.frame as { text?: string }).text ?? ''}”`)
    return parts.join(' · ')
  } catch { return '' }
}

const AUDIT_LABEL: Record<string, string> = {
  qr_created: 'Created', destination_changed: 'Destination changed', qr_edited: 'Design updated',
  lifetime_changed: 'Lifetime changed', usage_policy_changed: 'Usage limit changed', quota_reset: 'Usage counter reset',
  qr_paused: 'Paused', qr_resumed: 'Resumed', qr_archived: 'Archived', qr_published: 'Published',
  qr_duplicated: 'Duplicated', rolled_back: 'Restored an earlier version', owner_transferred: 'Ownership transferred',
  admin_suspended: 'Suspended', change_requested: 'Change sent for approval', approval_granted: 'Change approved',
  approval_rejected: 'Change rejected',
}

function auditDetail(a: QrAuditEntry): string {
  switch (a.action) {
    case 'qr_created': return destText(a.after_val)
    case 'destination_changed': return destText(a.after_val)
    case 'qr_edited': return designSummary(a.after_val)
    case 'lifetime_changed': case 'usage_policy_changed': return [a.before_val, a.after_val].filter(Boolean).join(' → ')
    case 'quota_reset': return a.before_val ? `was ${a.before_val}` : ''
    case 'approval_rejected': return a.after_val ?? ''
    default: return ''
  }
}

const fmtWhen = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

function VersionsAndAudit({ versions, audit, qrId, onRestore }: {
  versions: QrVersion[]; audit: QrAuditEntry[]; qrId: string; onRestore: () => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const restore = (vid: string) => { setBusy(vid); qrApi.restore(qrId, vid).then(onRestore).finally(() => setBusy(null)) }
  const label = (v: QrVersion) => v.destination_type === 'url' ? v.destination_url
    : `${TYPE_META[v.destination_type]?.label ?? v.destination_type}: ${v.destination_config.displayName || v.destination_config.contact?.name || v.destination_config.file?.title || 'page'}`
  return (
    <div className="grid lg:grid-cols-2 gap-5 items-start">
      <div className="hub-card p-5 min-w-0">
        <h2 className="text-sm font-semibold text-foreground mb-1 flex items-center gap-1.5"><History className="w-4 h-4" /> Destination history</h2>
        <p className="text-[11px] text-muted-foreground mb-4">Restoring republishes that destination as a new version — the printed code never changes.</p>
        <ul className="divide-y divide-border">
          {versions.map((v, i) => (
            <li key={v.version_id} className="py-3 first:pt-0 last:pb-0 flex items-center gap-3 min-w-0">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                  {fmtWhen(v.created_at)}
                  {i === 0 && <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 font-medium">Current</span>}
                </div>
                <div className="text-sm text-foreground truncate mt-0.5" title={label(v)}>{label(v)}</div>
              </div>
              {i !== 0 && (
                <button disabled={busy === v.version_id} onClick={() => restore(v.version_id)}
                  className="shrink-0 inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg border border-border hover:bg-accent text-muted-foreground disabled:opacity-40">
                  {busy === v.version_id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />} Restore
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>

      <div className="hub-card p-5 min-w-0">
        <h2 className="text-sm font-semibold text-foreground mb-1">Audit log</h2>
        <p className="text-[11px] text-muted-foreground mb-4">Every change to this code, newest first.</p>
        <ol className="relative border-l border-border ml-1.5 space-y-4">
          {audit.map(a => {
            const detail = auditDetail(a)
            return (
              <li key={a.id} className="pl-4 relative min-w-0">
                <span className="absolute -left-[5px] top-1.5 w-2.5 h-2.5 rounded-full bg-indigo-500 ring-4 ring-background" />
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-sm font-medium text-foreground">{AUDIT_LABEL[a.action] ?? cap(a.action.replace(/_/g, ' '))}</span>
                  <span className="text-[11px] text-muted-foreground">{fmtWhen(a.created_at)}</span>
                </div>
                {detail && <div className="text-xs text-muted-foreground mt-0.5 truncate" title={detail.slice(0, 500)}>{detail}</div>}
              </li>
            )
          })}
        </ol>
      </div>
    </div>
  )
}
