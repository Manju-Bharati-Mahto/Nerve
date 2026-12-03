import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { QrCode, Plus, Search, ShieldCheck, ExternalLink, Loader2, Upload, Download, FileSpreadsheet, BarChart3, Users, ShieldAlert, Clock, Check, X } from 'lucide-react'
import { qrApi, type QrCode as Qr, type QrLifetimeMode, type DestinationPayload, type BulkSummary, type BulkRow, type QrAnalytics, type QrTeamMember, type QrPendingChange } from '@/lib/qr-api'
import { useQrAccess } from './QrAccess'
import DestinationEditor, { emptyDestination } from './DestinationEditor'

const TYPE_LABEL: Record<string, string> = {
  url: 'Link', profile: 'Profile', contact: 'Contact', file: 'File', form: 'Form',
}

function domainOf(url: string): string {
  try { return new URL(url).hostname } catch { return url }
}
const cap = (s: string) => s ? s[0].toUpperCase() + s.slice(1) : s

function StateBadge({ state }: { state: Qr['state'] }) {
  const map: Record<string, string> = {
    active: 'bg-emerald-100 text-emerald-700',
    paused: 'bg-amber-100 text-amber-700',
    expired: 'bg-rose-100 text-rose-700',
    archived: 'bg-muted text-muted-foreground',
    draft: 'bg-sky-100 text-sky-700',
    suspended: 'bg-rose-100 text-rose-700',
  }
  return <span className={`text-[11px] px-2 py-0.5 rounded-full ${map[state] ?? ''}`}>{cap(state)}</span>
}

export default function QrDashboard() {
  const { access } = useQrAccess()
  const [qrs, setQrs] = useState<Qr[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [creating, setCreating] = useState(false)
  const [bulking, setBulking] = useState(false)

  const load = () => {
    setLoading(true)
    qrApi.list()
      .then(r => setQrs(r.qrs))
      .catch(e => setError(e.message))
      .finally(() => setLoading(false))
  }
  useEffect(load, [])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return qrs
    return qrs.filter(x => x.title.toLowerCase().includes(q) || x.destination_url.toLowerCase().includes(q))
  }, [qrs, search])

  return (
    <div className="animate-fade-in space-y-6 max-w-5xl">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center">
          <QrCode className="w-5 h-5 text-indigo-600" />
        </div>
        <div>
          <h1 className="text-2xl font-serif text-foreground">QR Codes</h1>
          <p className="text-sm text-muted-foreground">
            One printed code per asset — edit where it points without reprinting.
          </p>
        </div>
      </div>

      <NoticesPanel />
      {access?.canManageAccess && <AccessPanel />}
      {access?.canManageTeam && <TeamAccessPanel />}
      {(access?.canManageTeam || access?.canManageAccess) && <ApprovalsPanel />}

      <AnalyticsPanel />

      <div className="flex items-center gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            className="hub-input pl-9 w-full" placeholder="Search by name or destination…"
            value={search} onChange={e => setSearch(e.target.value)}
          />
        </div>
        <button onClick={() => { setBulking(v => !v); setCreating(false) }}
          className="inline-flex items-center gap-1.5 text-sm px-3.5 py-2 rounded-lg border border-border text-foreground hover:bg-accent">
          <Upload className="w-4 h-4" /> Bulk
        </button>
        <button onClick={() => { setCreating(v => !v); setBulking(false) }}
          className="inline-flex items-center gap-1.5 text-sm px-3.5 py-2 rounded-lg bg-indigo-600 text-white hover:opacity-90">
          <Plus className="w-4 h-4" /> Create QR
        </button>
      </div>

      {creating && <CreateForm team={access?.team ?? null} canChooseTeam={!!access?.canManageAccess}
        onCreated={() => { setCreating(false); load() }} onCancel={() => setCreating(false)} />}
      {bulking && <BulkImport onDone={load} />}

      {error && <div className="hub-card text-sm text-rose-600">{error}</div>}

      {loading ? (
        <div className="hub-card flex items-center gap-2 text-sm text-muted-foreground py-10 justify-center">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading…
        </div>
      ) : filtered.length === 0 ? (
        <div className="hub-card text-center py-12 text-sm text-muted-foreground">
          {qrs.length === 0 ? 'No QR codes yet. Create your first one.' : 'No codes match your search.'}
        </div>
      ) : (
        <div className="hub-card p-0 overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b border-border">
                <th className="px-4 py-2.5">Name</th>
                <th className="px-4 py-2.5">Destination</th>
                <th className="px-4 py-2.5">Lifetime</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Updated</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(q => (
                <tr key={q.qr_id} className="border-b border-border/60 hover:bg-accent/40">
                  <td className="px-4 py-3">
                    <Link to={`/qr/${q.qr_id}`} className="font-medium text-foreground hover:text-indigo-600">
                      {q.title}
                    </Link>
                    {q.team && <div className="text-[11px] text-muted-foreground">{cap(q.team)}</div>}
                  </td>
                  <td className="px-4 py-3">
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 mr-1.5">{TYPE_LABEL[q.destination_type]}</span>
                    <span className="inline-flex items-center gap-1 text-muted-foreground">
                      {q.destination_type === 'url'
                        ? <>{domainOf(q.destination_url)} <ExternalLink className="w-3 h-3" /></>
                        : (q.destination_config.displayName || q.destination_config.contact?.name || q.destination_config.file?.title || '—')}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-muted text-foreground">
                      {q.lifetime_mode === 'permanent' ? 'Permanent'
                        : `Until ${new Date(q.expires_at!).toLocaleDateString()}`}
                    </span>
                  </td>
                  <td className="px-4 py-3"><StateBadge state={q.state} /></td>
                  <td className="px-4 py-3 text-muted-foreground">{new Date(q.updated_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

/* ─── Department access + safety + approval (Super Admin) ──────────────────── */
function AccessPanel() {
  const { refresh } = useQrAccess()
  const [allTeams, setAllTeams] = useState<string[]>([])
  const [enabled, setEnabled] = useState<Set<string>>(new Set())
  const [approval, setApproval] = useState<Set<string>>(new Set())
  const [blocked, setBlocked] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    qrApi.accessConfig().then(c => {
      setAllTeams(c.allTeams); setEnabled(new Set(c.enabledTeams))
      setApproval(new Set(c.approvalTeams)); setBlocked(c.blockedHosts.join('\n'))
    }).catch(() => {})
  }, [])

  const toggle = (set: Set<string>, setter: (s: Set<string>) => void, t: string) => {
    setSaved(false); const n = new Set(set); if (n.has(t)) n.delete(t); else n.add(t); setter(n)
  }
  const save = () => {
    setSaving(true)
    Promise.all([
      qrApi.saveAccess([...enabled]),
      qrApi.saveApprovalTeams([...approval]),
      qrApi.saveBlockedHosts(blocked.split('\n').map(s => s.trim()).filter(Boolean)),
    ]).then(() => { setSaved(true); refresh() }).finally(() => setSaving(false))
  }

  const Chips = ({ set, setter }: { set: Set<string>; setter: (s: Set<string>) => void }) => (
    <div className="flex flex-wrap gap-2">
      {allTeams.map(t => (
        <button key={t} onClick={() => toggle(set, setter, t)}
          className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${
            set.has(t) ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-background text-muted-foreground border-border hover:border-indigo-300'}`}>
          {cap(t)}
        </button>
      ))}
      {allTeams.length === 0 && <span className="text-xs text-muted-foreground">No departments found.</span>}
    </div>
  )

  return (
    <div className="hub-card space-y-4 border-indigo-200">
      <div>
        <div className="flex items-center gap-2 mb-2">
          <ShieldCheck className="w-4 h-4 text-indigo-600" />
          <h2 className="text-sm font-semibold text-foreground">Department access</h2>
          <span className="text-[11px] text-muted-foreground">Which departments can use QR codes.</span>
        </div>
        <Chips set={enabled} setter={setEnabled} />
      </div>
      <div>
        <div className="flex items-center gap-2 mb-2">
          <Check className="w-4 h-4 text-indigo-600" />
          <h2 className="text-sm font-semibold text-foreground">Require approval</h2>
          <span className="text-[11px] text-muted-foreground">Destination changes by non-managers wait for an approver.</span>
        </div>
        <Chips set={approval} setter={setApproval} />
      </div>
      <div>
        <div className="flex items-center gap-2 mb-1">
          <ShieldAlert className="w-4 h-4 text-indigo-600" />
          <h2 className="text-sm font-semibold text-foreground">Blocked hosts</h2>
          <span className="text-[11px] text-muted-foreground">One hostname per line; its subdomains are blocked too.</span>
        </div>
        <textarea className="hub-input font-mono text-xs" rows={2} value={blocked}
          onChange={e => { setSaved(false); setBlocked(e.target.value) }} placeholder="bad-domain.example" />
      </div>
      <div className="flex items-center gap-3">
        <button onClick={save} disabled={saving}
          className="text-xs px-3 py-1.5 rounded-lg bg-foreground text-background hover:opacity-90 disabled:opacity-40">
          {saving ? 'Saving…' : 'Save settings'}
        </button>
        {saved && <span className="text-xs text-emerald-600">Saved. Super Admin always has access.</span>}
      </div>
    </div>
  )
}

/* ─── Approvals (department approver / Super Admin) ────────────────────────── */
function ApprovalsPanel() {
  const [pending, setPending] = useState<QrPendingChange[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const load = () => qrApi.approvals().then(r => setPending(r.pending)).catch(() => {})
  useEffect(() => { load() }, [])
  if (pending.length === 0) return null

  const act = (id: string, approve: boolean) => {
    setBusyId(id)
    const p = approve ? qrApi.approveChange(id) : qrApi.rejectChange(id)
    p.then(() => setPending(ps => ps.filter(x => x.id !== id))).finally(() => setBusyId(null))
  }
  const dest = (c: QrPendingChange) => c.destination_type === 'url' ? c.destination_url
    : `${c.destination_type}: ${c.destination_config.displayName || c.destination_config.contact?.name || c.destination_config.file?.title || '(page)'}`

  return (
    <div className="hub-card space-y-2 border-amber-200">
      <div className="flex items-center gap-2">
        <Clock className="w-4 h-4 text-amber-600" />
        <h2 className="text-sm font-semibold text-foreground">Pending approvals ({pending.length})</h2>
      </div>
      <ul className="divide-y divide-border">
        {pending.map(c => (
          <li key={c.id} className="flex items-center justify-between gap-3 py-2 text-sm">
            <div className="min-w-0">
              <Link to={`/qr/${c.qr_id}`} className="text-foreground hover:text-indigo-600">{c.qr_title}</Link>
              <div className="text-[11px] text-muted-foreground truncate">→ {dest(c)}</div>
            </div>
            <div className="flex gap-1.5 shrink-0">
              <button disabled={busyId === c.id} onClick={() => act(c.id, true)}
                className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg bg-emerald-600 text-white hover:opacity-90 disabled:opacity-40"><Check className="w-3.5 h-3.5" /> Approve</button>
              <button disabled={busyId === c.id} onClick={() => act(c.id, false)}
                className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg border border-border hover:bg-accent"><X className="w-3.5 h-3.5" /> Reject</button>
            </div>
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-muted-foreground">You can't approve a change you requested yourself.</p>
    </div>
  )
}

/* ─── Team access (department admin/manager grants users) ──────────────────── */
function TeamAccessPanel() {
  const [members, setMembers] = useState<QrTeamMember[]>([])
  const [team, setTeam] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  useEffect(() => { qrApi.teamAccess().then(r => { setTeam(r.team); setMembers(r.members) }).catch(() => {}) }, [])

  const toggle = (m: QrTeamMember) => {
    setBusyId(m.id)
    qrApi.setTeamAccess(m.id, !m.granted)
      .then(() => setMembers(ms => ms.map(x => x.id === m.id ? { ...x, granted: !x.granted } : x)))
      .finally(() => setBusyId(null))
  }

  return (
    <div className="hub-card space-y-3 border-indigo-200">
      <div className="flex items-center gap-2">
        <Users className="w-4 h-4 text-indigo-600" />
        <h2 className="text-sm font-semibold text-foreground">Team access</h2>
        <span className="text-[11px] text-muted-foreground">Choose who in {cap(team) || 'your team'} can use QR codes.</span>
      </div>
      {members.length === 0 ? (
        <p className="text-xs text-muted-foreground">No other members in your department.</p>
      ) : (
        <ul className="divide-y divide-border">
          {members.map(m => (
            <li key={m.id} className="flex items-center justify-between py-2 text-sm">
              <div>
                <span className="text-foreground">{m.full_name || m.email}</span>
                <span className="text-[11px] text-muted-foreground ml-2">{m.role.replace(/_/g, ' ')}</span>
              </div>
              {m.is_manager ? (
                <span className="text-[11px] text-emerald-600">Always has access</span>
              ) : (
                <button onClick={() => toggle(m)} disabled={busyId === m.id}
                  className={`text-xs px-3 py-1 rounded-full border transition-colors ${
                    m.granted ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-background text-muted-foreground border-border hover:border-indigo-300'}`}>
                  {m.granted ? 'Has access' : 'No access'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="text-[11px] text-muted-foreground">Admins and managers of this department always have access. You can grant or remove it for everyone else.</p>
    </div>
  )
}

/* ─── Notices: expiring soon / exhausted (§10.4) ──────────────────────────── */
function NoticesPanel() {
  const [notices, setNotices] = useState<{ qr_id: string; title: string; kind: string; detail: string }[]>([])
  useEffect(() => { qrApi.notices().then(r => setNotices(r.notices)).catch(() => {}) }, [])
  if (notices.length === 0) return null
  return (
    <div className="hub-card border-amber-200 bg-amber-50/50 space-y-1.5">
      <div className="flex items-center gap-2"><Clock className="w-4 h-4 text-amber-600" />
        <h2 className="text-sm font-semibold text-foreground">Needs attention ({notices.length})</h2></div>
      <ul className="space-y-1">
        {notices.slice(0, 8).map((n, i) => (
          <li key={i} className="text-xs flex justify-between gap-2">
            <Link to={`/qr/${n.qr_id}`} className="text-foreground hover:text-indigo-600 truncate">{n.title}</Link>
            <span className={`shrink-0 ${n.kind === 'exhausted' ? 'text-rose-600' : 'text-amber-700'}`}>{n.detail}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/* ─── Analytics overview (§7) ──────────────────────────────────────────────── */
function AnalyticsPanel() {
  const [a, setA] = useState<QrAnalytics | null>(null)
  const [open, setOpen] = useState(true)
  useEffect(() => { qrApi.analytics(30).then(r => setA(r.analytics)).catch(() => {}) }, [])
  if (!a) return null

  const n = (k: string) => a.byType[k] ?? 0
  const kpis = [
    { label: 'Scans', value: n('qr_resolved') },
    { label: 'Page views', value: n('page_view') },
    { label: 'Link clicks', value: n('social_link_click') },
    { label: 'Redemptions', value: n('redemption_granted') },
    { label: 'Form responses', value: n('form_submitted') },
    { label: 'Downloads', value: n('file_download') + n('vcard_download') },
  ]
  const max = Math.max(1, ...a.byDay.map(d => d.count))

  return (
    <div className="hub-card space-y-3">
      <button onClick={() => setOpen(o => !o)} className="w-full flex items-center gap-2 text-sm font-semibold text-foreground">
        <BarChart3 className="w-4 h-4 text-indigo-600" /> Analytics <span className="text-[11px] font-normal text-muted-foreground">last 30 days</span>
        <span className="ml-auto text-xs text-muted-foreground">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && (
        <>
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
            {kpis.map(k => (
              <div key={k.label} className="rounded-lg bg-muted/50 px-2.5 py-2">
                <div className="text-lg font-serif text-foreground leading-none">{k.value}</div>
                <div className="text-[10px] text-muted-foreground mt-1">{k.label}</div>
              </div>
            ))}
          </div>
          {a.byDay.length > 0 && (
            <div className="flex items-end gap-0.5 h-16">
              {a.byDay.map(d => (
                <div key={d.day} title={`${d.day}: ${d.count}`} className="flex-1 bg-indigo-400/70 rounded-t"
                  style={{ height: `${Math.max(4, (d.count / max) * 100)}%` }} />
              ))}
            </div>
          )}
          {a.top.length > 0 && (
            <div>
              <div className="text-[11px] uppercase tracking-wider text-muted-foreground mb-1.5">Top codes</div>
              <ul className="space-y-1">
                {a.top.slice(0, 5).map(t => (
                  <li key={t.qr_id} className="flex justify-between text-xs">
                    <Link to={`/qr/${t.qr_id}`} className="text-foreground hover:text-indigo-600 truncate">{t.title}</Link>
                    <span className="text-muted-foreground shrink-0 ml-2">{t.hits}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/* ─── Bulk import (XLSX / CSV) ─────────────────────────────────────────────── */
function BulkImport({ onDone }: { onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [summary, setSummary] = useState<BulkSummary | null>(null)
  const [rows, setRows] = useState<BulkRow[]>([])
  const [committed, setCommitted] = useState(false)
  const [manifest, setManifest] = useState<string | null>(null)
  const [op, setOp] = useState<'create' | 'update' | 'upsert'>('create')

  const run = (mode: 'validate' | 'commit') => {
    if (!file) return
    setErr(null); setBusy(true)
    qrApi.bulk(file, mode, op)
      .then(r => { setSummary(r.summary); setRows(r.rows); setManifest(r.manifest); if (mode === 'commit') { setCommitted(true); onDone() } })
      .catch(e => setErr(e.message))
      .finally(() => setBusy(false))
  }
  const downloadManifest = () => {
    if (!manifest) return
    const a = document.createElement('a'); a.href = `data:text/csv;charset=utf-8,${encodeURIComponent(manifest)}`; a.download = 'qr-manifest.csv'; a.click()
  }

  return (
    <div className="hub-card space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-foreground flex items-center gap-1.5"><FileSpreadsheet className="w-4 h-4" /> Bulk create from spreadsheet</h2>
        <a href={qrApi.bulkTemplateUrl()} className="text-xs text-indigo-600 inline-flex items-center gap-1"><Download className="w-3.5 h-3.5" /> Template</a>
      </div>
      <p className="text-[11px] text-muted-foreground">Columns: external_reference_id, name, url, lifetime, expires, usage, limit, reset. Up to 2000 URL codes per file.</p>
      <div className="flex items-center gap-2">
        <select className="hub-input w-40" value={op} onChange={e => { setOp(e.target.value as typeof op); setSummary(null); setCommitted(false) }}>
          <option value="create">Create new</option>
          <option value="upsert">Create or update</option>
          <option value="update">Update only</option>
        </select>
        <input type="file" accept=".csv,.xlsx,.xls" className="hub-input flex-1"
          onChange={e => { setFile(e.target.files?.[0] ?? null); setSummary(null); setCommitted(false); setRows([]) }} />
      </div>
      {op !== 'create' && <p className="text-[11px] text-muted-foreground">Update/upsert match on <b>external_reference_id</b> and keep each code's token and URL.</p>}
      {err && <p className="text-xs text-rose-600">{err}</p>}
      <div className="flex items-center gap-2">
        <button onClick={() => run('validate')} disabled={!file || busy}
          className="text-sm px-3.5 py-2 rounded-lg border border-border hover:bg-accent disabled:opacity-40">Validate</button>
        <button onClick={() => run('commit')} disabled={!file || busy || !summary || summary.valid === 0 || committed}
          className="text-sm px-3.5 py-2 rounded-lg bg-indigo-600 text-white hover:opacity-90 disabled:opacity-40">
          {committed ? 'Created' : `Create ${summary?.valid ?? ''} valid`}
        </button>
        {committed && manifest && <button onClick={downloadManifest} className="text-xs px-3 py-2 rounded-lg border border-border hover:bg-accent inline-flex items-center gap-1"><Download className="w-3.5 h-3.5" /> Manifest</button>}
      </div>
      {summary && (
        <div className="text-xs">
          <p className="text-muted-foreground mb-2">
            {committed ? <><b className="text-emerald-600">{summary.created}</b> created, </> : <><b>{summary.valid}</b> valid, </>}
            <b className={summary.errors ? 'text-rose-600' : ''}>{summary.errors}</b> with errors of {summary.total} rows.
          </p>
          {rows.filter(r => r.status === 'error').length > 0 && (
            <div className="max-h-40 overflow-auto border border-border rounded-lg">
              <table className="w-full">
                <tbody>
                  {rows.filter(r => r.status === 'error').map(r => (
                    <tr key={r.row} className="border-b border-border/60">
                      <td className="px-2 py-1 text-muted-foreground whitespace-nowrap">Row {r.row}</td>
                      <td className="px-2 py-1">{r.name || '—'}</td>
                      <td className="px-2 py-1 text-rose-600">{r.errors?.join('; ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/* ─── Create a QR (any destination type) ──────────────────────────────────── */
function CreateForm({ team, canChooseTeam, onCreated, onCancel }: {
  team: string | null; canChooseTeam: boolean; onCreated: () => void; onCancel: () => void
}) {
  const [title, setTitle] = useState('')
  const [dest, setDest] = useState<DestinationPayload>(emptyDestination('url'))
  const [mode, setMode] = useState<QrLifetimeMode>('permanent')
  const [durKind, setDurKind] = useState<'duration' | 'date'>('duration')
  const [durValue, setDurValue] = useState('7')
  const [durUnit, setDurUnit] = useState<'minute' | 'hour' | 'day' | 'week' | 'month'>('day')
  const [firstAccess, setFirstAccess] = useState(false)
  const [expiresAt, setExpiresAt] = useState('')
  const [teamChoice, setTeamChoice] = useState(team ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const submit = () => {
    setErr(null); setBusy(true)
    const temp = mode === 'temporary'
    qrApi.create({
      title, ...dest, lifetimeMode: mode,
      expiresAt: temp && durKind === 'date' ? expiresAt : null,
      durationValue: temp && durKind === 'duration' && durValue ? Number(durValue) : undefined,
      durationUnit: temp && durKind === 'duration' ? durUnit : undefined,
      startRule: temp && durKind === 'duration' && firstAccess ? 'first_access' : undefined,
      team: canChooseTeam && teamChoice ? teamChoice : undefined,
    })
      .then(onCreated)
      .catch(e => setErr(e.message))
      .finally(() => setBusy(false))
  }

  return (
    <div className="hub-card space-y-3">
      <h2 className="text-sm font-semibold text-foreground">New QR code</h2>
      <div>
        <label className="hub-label">Name *</label>
        <input className="hub-input" value={title} onChange={e => setTitle(e.target.value)} placeholder="Admissions poster 2026" />
      </div>

      <DestinationEditor value={dest} onChange={setDest} />

      <div className="grid sm:grid-cols-2 gap-3 pt-1">
        <div>
          <label className="hub-label">Lifetime</label>
          <select className="hub-input" value={mode} onChange={e => setMode(e.target.value as QrLifetimeMode)}>
            <option value="permanent">Permanent</option>
            <option value="temporary">Temporary</option>
          </select>
        </div>
        {mode === 'temporary' && (
          <div className="sm:col-span-2">
            <label className="hub-label">Expiry</label>
            <div className="flex flex-wrap items-center gap-2">
              <select className="hub-input w-32" value={durKind} onChange={e => setDurKind(e.target.value as 'duration' | 'date')}>
                <option value="duration">After a duration</option>
                <option value="date">On a date</option>
              </select>
              {durKind === 'duration' ? (
                <>
                  <input type="number" min={1} className="hub-input w-20" value={durValue} onChange={e => setDurValue(e.target.value)} />
                  <select className="hub-input w-28" value={durUnit} onChange={e => setDurUnit(e.target.value as typeof durUnit)}>
                    <option value="minute">minutes</option><option value="hour">hours</option><option value="day">days</option><option value="week">weeks</option><option value="month">months</option>
                  </select>
                  <label className="text-xs text-muted-foreground inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={firstAccess} onChange={e => setFirstAccess(e.target.checked)} />
                    Start the countdown on first open
                  </label>
                </>
              ) : (
                <input type="datetime-local" className="hub-input flex-1" value={expiresAt} onChange={e => setExpiresAt(e.target.value)} />
              )}
            </div>
          </div>
        )}
        {canChooseTeam && (
          <div>
            <label className="hub-label">Department</label>
            <input className="hub-input" value={teamChoice} onChange={e => setTeamChoice(e.target.value)} placeholder="(optional)" />
          </div>
        )}
      </div>
      {err && <p className="text-xs text-rose-600">{err}</p>}
      <div className="flex items-center gap-2">
        <button onClick={submit} disabled={busy}
          className="text-sm px-3.5 py-2 rounded-lg bg-indigo-600 text-white hover:opacity-90 disabled:opacity-40">
          {busy ? 'Creating…' : 'Generate QR'}
        </button>
        <button onClick={onCancel} className="text-sm px-3.5 py-2 rounded-lg border border-border text-muted-foreground hover:bg-accent">
          Cancel
        </button>
      </div>
    </div>
  )
}
