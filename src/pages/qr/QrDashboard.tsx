import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { QrCode, Plus, Search, ShieldCheck, ExternalLink, Loader2 } from 'lucide-react'
import { qrApi, type QrCode as Qr, type QrLifetimeMode, type DestinationPayload } from '@/lib/qr-api'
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

      {access?.canManageAccess && <AccessPanel />}

      <div className="flex items-center gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            className="hub-input pl-9 w-full" placeholder="Search by name or destination…"
            value={search} onChange={e => setSearch(e.target.value)}
          />
        </div>
        <button onClick={() => setCreating(v => !v)}
          className="inline-flex items-center gap-1.5 text-sm px-3.5 py-2 rounded-lg bg-indigo-600 text-white hover:opacity-90">
          <Plus className="w-4 h-4" /> Create QR
        </button>
      </div>

      {creating && <CreateForm team={access?.team ?? null} canChooseTeam={!!access?.canManageAccess}
        onCreated={() => { setCreating(false); load() }} onCancel={() => setCreating(false)} />}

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

/* ─── Department access (Super Admin) ─────────────────────────────────────── */
function AccessPanel() {
  const { refresh } = useQrAccess()
  const [allTeams, setAllTeams] = useState<string[]>([])
  const [enabled, setEnabled] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    qrApi.accessConfig().then(c => { setAllTeams(c.allTeams); setEnabled(new Set(c.enabledTeams)) }).catch(() => {})
  }, [])

  const toggle = (t: string) => {
    setSaved(false)
    setEnabled(prev => { const n = new Set(prev); if (n.has(t)) n.delete(t); else n.add(t); return n })
  }
  const save = () => {
    setSaving(true)
    qrApi.saveAccess([...enabled])
      .then(() => { setSaved(true); refresh() })
      .finally(() => setSaving(false))
  }

  return (
    <div className="hub-card space-y-3 border-indigo-200">
      <div className="flex items-center gap-2">
        <ShieldCheck className="w-4 h-4 text-indigo-600" />
        <h2 className="text-sm font-semibold text-foreground">Department access</h2>
        <span className="text-[11px] text-muted-foreground">Choose which departments can use QR codes.</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {allTeams.map(t => {
          const on = enabled.has(t)
          return (
            <button key={t} onClick={() => toggle(t)}
              className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${
                on ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-background text-muted-foreground border-border hover:border-indigo-300'}`}>
              {cap(t)}
            </button>
          )
        })}
        {allTeams.length === 0 && <span className="text-xs text-muted-foreground">No departments found.</span>}
      </div>
      <div className="flex items-center gap-3">
        <button onClick={save} disabled={saving}
          className="text-xs px-3 py-1.5 rounded-lg bg-foreground text-background hover:opacity-90 disabled:opacity-40">
          {saving ? 'Saving…' : 'Save access'}
        </button>
        {saved && <span className="text-xs text-emerald-600">Saved. Super Admin always has access.</span>}
      </div>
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
  const [expiresAt, setExpiresAt] = useState('')
  const [teamChoice, setTeamChoice] = useState(team ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const submit = () => {
    setErr(null); setBusy(true)
    qrApi.create({
      title, ...dest, lifetimeMode: mode,
      expiresAt: mode === 'temporary' ? expiresAt : null,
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
          <div>
            <label className="hub-label">Expires</label>
            <input type="datetime-local" className="hub-input" value={expiresAt} onChange={e => setExpiresAt(e.target.value)} />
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
