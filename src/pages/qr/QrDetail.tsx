import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowLeft, Copy, Check, Download, Pause, Play, Archive, Loader2, History, Pencil,
} from 'lucide-react'
import { qrApi, type QrCode, type QrVersion, type QrAuditEntry, type QrLifetimeMode } from '@/lib/qr-api'

const cap = (s: string) => s ? s[0].toUpperCase() + s.slice(1) : s

export default function QrDetail() {
  const { id = '' } = useParams()
  const [qr, setQr] = useState<QrCode | null>(null)
  const [versions, setVersions] = useState<QrVersion[]>([])
  const [audit, setAudit] = useState<QrAuditEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    qrApi.get(id)
      .then(r => { setQr(r.qr); setVersions(r.versions); setAudit(r.audit) })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false))
  }, [id])
  useEffect(load, [load])

  if (loading) return <div className="hub-card flex items-center gap-2 text-sm text-muted-foreground py-10 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
  if (error || !qr) return <div className="hub-card text-sm text-rose-600">{error ?? 'Not found.'}</div>

  return (
    <div className="animate-fade-in space-y-6 max-w-4xl">
      <Link to="/qr" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="w-4 h-4" /> All QR codes
      </Link>

      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-serif text-foreground">{qr.title}</h1>
          <p className="text-sm text-muted-foreground">
            {qr.team ? `${cap(qr.team)} · ` : ''}{qr.lifetime_mode === 'permanent' ? 'Permanent' : `Temporary`} · {cap(qr.state)}
          </p>
        </div>
      </div>

      <div className="grid md:grid-cols-[220px_1fr] gap-6">
        <QrArtwork id={qr.qr_id} title={qr.title} />
        <div className="space-y-6">
          <PublicUrl url={qr.public_url} />
          <Destination qr={qr} onSaved={load} />
          <Lifecycle qr={qr} onChanged={load} />
        </div>
      </div>

      <VersionsAndAudit versions={versions} audit={audit} />
    </div>
  )
}

/* ─── QR image + export ───────────────────────────────────────────────────── */
function QrArtwork({ id, title }: { id: string; title: string }) {
  const svgUrl = qrApi.svgUrl(id)

  const download = (href: string, name: string) => {
    const a = document.createElement('a'); a.href = href; a.download = name; a.click()
  }
  const downloadPng = async () => {
    const svgText = await (await fetch(svgUrl, { credentials: 'same-origin' })).text()
    const blob = new Blob([svgText], { type: 'image/svg+xml' })
    const objUrl = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      const size = 1024
      const canvas = document.createElement('canvas'); canvas.width = size; canvas.height = size
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size)
      ctx.drawImage(img, 0, 0, size, size)
      URL.revokeObjectURL(objUrl)
      download(canvas.toDataURL('image/png'), `${title.replace(/[^\w.-]+/g, '_')}.png`)
    }
    img.src = objUrl
  }

  return (
    <div className="hub-card flex flex-col items-center gap-3">
      <img src={svgUrl} alt={`QR code for ${title}`} className="w-40 h-40" />
      <div className="flex gap-2">
        <button onClick={() => download(svgUrl, `${title.replace(/[^\w.-]+/g, '_')}.svg`)}
          className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg border border-border hover:bg-accent">
          <Download className="w-3.5 h-3.5" /> SVG
        </button>
        <button onClick={downloadPng}
          className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg border border-border hover:bg-accent">
          <Download className="w-3.5 h-3.5" /> PNG
        </button>
      </div>
      <p className="text-[11px] text-muted-foreground text-center">Both exports resolve to the same URL.</p>
    </div>
  )
}

function PublicUrl({ url }: { url: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div>
      <label className="hub-label">Printed URL (never changes)</label>
      <div className="flex items-center gap-2 mt-1">
        <code className="flex-1 text-xs bg-muted rounded-lg px-3 py-2 truncate">{url}</code>
        <button onClick={() => { navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500) }}
          className="p-2 rounded-lg border border-border hover:bg-accent">
          {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4 text-muted-foreground" />}
        </button>
      </div>
    </div>
  )
}

/* ─── Edit destination — URL/token stay the same ──────────────────────────── */
function Destination({ qr, onSaved }: { qr: QrCode; onSaved: () => void }) {
  const [url, setUrl] = useState(qr.destination_url)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const dirty = url.trim() !== qr.destination_url

  const save = () => {
    setErr(null); setBusy(true)
    qrApi.updateDestination(qr.qr_id, url.trim()).then(onSaved).catch(e => setErr(e.message)).finally(() => setBusy(false))
  }
  return (
    <div>
      <label className="hub-label flex items-center gap-1.5"><Pencil className="w-3.5 h-3.5" /> Destination</label>
      <div className="flex items-center gap-2 mt-1">
        <input className="hub-input flex-1" value={url} onChange={e => setUrl(e.target.value)} />
        <button onClick={save} disabled={!dirty || busy}
          className="text-sm px-3 py-2 rounded-lg bg-indigo-600 text-white hover:opacity-90 disabled:opacity-40">
          {busy ? 'Saving…' : 'Update'}
        </button>
      </div>
      {err && <p className="text-xs text-rose-600 mt-1">{err}</p>}
      <p className="text-[11px] text-muted-foreground mt-1">Updating the destination publishes a new version — the printed QR is unaffected.</p>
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
function VersionsAndAudit({ versions, audit }: { versions: QrVersion[]; audit: QrAuditEntry[] }) {
  return (
    <div className="grid md:grid-cols-2 gap-5">
      <div className="hub-card">
        <h2 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-1.5"><History className="w-4 h-4" /> Destination history</h2>
        <ul className="space-y-2">
          {versions.map((v, i) => (
            <li key={v.version_id} className="text-xs">
              <span className="text-muted-foreground">{new Date(v.created_at).toLocaleString()} </span>
              {i === 0 && <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 mr-1">current</span>}
              <span className="text-foreground break-all">{v.destination_url}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="hub-card">
        <h2 className="text-sm font-semibold text-foreground mb-3">Audit log</h2>
        <ul className="space-y-2">
          {audit.map(a => (
            <li key={a.id} className="text-xs">
              <span className="text-muted-foreground">{new Date(a.created_at).toLocaleString()} · </span>
              <span className="font-medium text-foreground">{a.action.replace(/_/g, ' ')}</span>
              {a.after_val && <span className="text-muted-foreground"> → {a.after_val}</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
