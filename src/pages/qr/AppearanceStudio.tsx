import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, ImagePlus, Loader2, RotateCcw, Trash2, Upload } from 'lucide-react'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { qrApi, DEFAULT_QR_STYLE, type QrCode, type QrStyle, type QrModuleStyle, type QrEyeStyle } from '@/lib/qr-api'
import { logoFileToDataUri } from './artwork'

/** Merge a stored (possibly partial / legacy) appearance onto the defaults. */
export function styleOf(qr: QrCode): QrStyle {
  const a = qr.appearance ?? {}
  const logo = typeof a.logo === 'string' && a.logo.startsWith('data:image/') ? a.logo : null
  return { ...DEFAULT_QR_STYLE, ...a, logo, gradient: a.gradient ?? null, frame: a.frame ?? null, eyeColor: a.eyeColor ?? null }
}

const PRESETS: { name: string; style: Partial<QrStyle> }[] = [
  { name: 'Classic', style: { dark: '#000000', light: '#ffffff', gradient: null, moduleStyle: 'square', eyeStyle: 'square', eyeColor: null } },
  { name: 'Parul navy', style: { dark: '#0b2a5b', light: '#ffffff', gradient: null, moduleStyle: 'rounded', eyeStyle: 'rounded', eyeColor: '#c2410c' } },
  { name: 'Sunset', style: { gradient: { type: 'linear', from: '#9d174d', to: '#c2410c', angle: 45 }, moduleStyle: 'rounded', eyeStyle: 'rounded', eyeColor: null, light: '#ffffff' } },
  { name: 'Ocean dots', style: { gradient: { type: 'radial', from: '#0c4a6e', to: '#0f766e', angle: 0 }, moduleStyle: 'dots', eyeStyle: 'circle', eyeColor: null, light: '#ffffff' } },
  { name: 'Royal', style: { gradient: { type: 'linear', from: '#312e81', to: '#6d28d9', angle: 135 }, moduleStyle: 'dots', eyeStyle: 'rounded', eyeColor: '#1e1b4b', light: '#ffffff' } },
  { name: 'Forest', style: { dark: '#14532d', light: '#f7fee7', gradient: null, moduleStyle: 'rounded', eyeStyle: 'circle', eyeColor: null } },
]

const CAPTIONS = ['Scan me', 'Scan to apply', 'Scan for details', 'Scan to register']

export default function AppearanceStudio({ qr, onSaved }: { qr: QrCode; onSaved: () => void }) {
  const saved = useMemo(() => styleOf(qr), [qr])
  const [style, setStyle] = useState<QrStyle>(saved)
  const [svg, setSvg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [rendering, setRendering] = useState(false)
  const [saving, setSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const [logoErr, setLogoErr] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => { setStyle(saved) }, [saved])
  const dirty = JSON.stringify(style) !== JSON.stringify(saved)
  const set = (patch: Partial<QrStyle>) => { setJustSaved(false); setStyle(s => ({ ...s, ...patch })) }

  // Live, server-validated preview (debounced).
  useEffect(() => {
    const ctl = new AbortController()
    setRendering(true)
    const t = setTimeout(() => {
      qrApi.previewSvg(qr.qr_id, style, ctl.signal)
        .then(text => { setSvg(text); setError(null) })
        .catch(e => { if (e.name !== 'AbortError') setError(e.message) })
        .finally(() => setRendering(false))
    }, 220)
    return () => { clearTimeout(t); ctl.abort() }
  }, [qr.qr_id, style])

  const save = () => {
    setSaving(true)
    qrApi.setAppearance(qr.qr_id, style)
      .then(() => { setJustSaved(true); onSaved() })
      .catch(e => setError(e.message))
      .finally(() => setSaving(false))
  }

  const onLogo = (f: File | undefined) => {
    if (!f) return
    setLogoErr(null)
    logoFileToDataUri(f).then(logo => set({ logo })).catch(e => setLogoErr(e.message))
  }

  const isGradient = !!style.gradient
  const previewSrc = svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : null

  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_360px] gap-6 items-start">
      {/* ── Controls ─────────────────────────────────────────────── */}
      <div className="space-y-5">
        <Section title="Presets" hint="Start from a look, then fine-tune it.">
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
            {PRESETS.map(p => (
              <button key={p.name} type="button" onClick={() => set({ ...p.style, frame: style.frame ? { ...style.frame, color: p.style.gradient?.from ?? p.style.dark ?? style.frame.color } : null })}
                className="group rounded-xl border border-border bg-background p-2 text-left hover:border-indigo-300 hover:shadow-sm transition">
                <PresetSwatch style={{ ...DEFAULT_QR_STYLE, ...p.style }} />
                <div className="mt-1.5 text-[11px] font-medium text-foreground truncate text-center">{p.name}</div>
              </button>
            ))}
          </div>
        </Section>

        <Section title="Colours" hint="Codes must stay dark on a light background to scan.">
          <ToggleGroup type="single" value={isGradient ? 'gradient' : 'solid'} className="justify-start mb-4"
            onValueChange={v => {
              if (v === 'gradient') set({ gradient: { type: 'linear', from: style.dark, to: '#6d28d9', angle: 45 } })
              if (v === 'solid') set({ gradient: null })
            }}>
            <ToggleGroupItem value="solid" className="text-xs px-3">Solid</ToggleGroupItem>
            <ToggleGroupItem value="gradient" className="text-xs px-3">Gradient</ToggleGroupItem>
          </ToggleGroup>

          {style.gradient ? (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <FieldLabel>Type</FieldLabel>
                  <ToggleGroup type="single" value={style.gradient.type} className="justify-start"
                    onValueChange={v => v && set({ gradient: { ...style.gradient!, type: v as 'linear' | 'radial' } })}>
                    <ToggleGroupItem value="linear" className="text-xs px-3">Linear</ToggleGroupItem>
                    <ToggleGroupItem value="radial" className="text-xs px-3">Radial</ToggleGroupItem>
                  </ToggleGroup>
                </div>
                <ColorField label="From" value={style.gradient.from} onChange={from => set({ gradient: { ...style.gradient!, from } })} />
                <ColorField label="To" value={style.gradient.to} onChange={to => set({ gradient: { ...style.gradient!, to } })} />
              </div>
              {style.gradient.type === 'linear' && (
                <div>
                  <FieldLabel>Angle · {Math.round(style.gradient.angle)}°</FieldLabel>
                  <Slider value={[style.gradient.angle]} min={0} max={360} step={5}
                    onValueChange={([angle]) => set({ gradient: { ...style.gradient!, angle } })} />
                </div>
              )}
              <ColorField label="Background" value={style.light} onChange={light => set({ light })} />
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 gap-3">
              <ColorField label="Foreground" value={style.dark} onChange={dark => set({ dark })} />
              <ColorField label="Background" value={style.light} onChange={light => set({ light })} />
            </div>
          )}

          <div className="mt-4 flex items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2.5">
            <div>
              <div className="text-sm text-foreground">Custom corner colour</div>
              <div className="text-[11px] text-muted-foreground">Colour the three corner squares separately.</div>
            </div>
            <div className="flex items-center gap-3">
              {style.eyeColor && <ColorSwatchInput value={style.eyeColor} onChange={eyeColor => set({ eyeColor })} />}
              <Switch checked={!!style.eyeColor} onCheckedChange={on => set({ eyeColor: on ? '#c2410c' : null })} />
            </div>
          </div>
        </Section>

        <Section title="Shape">
          <div className="grid sm:grid-cols-2 gap-5">
            <div>
              <FieldLabel>Modules</FieldLabel>
              <ToggleGroup type="single" value={style.moduleStyle} className="justify-start"
                onValueChange={v => v && set({ moduleStyle: v as QrModuleStyle })}>
                {(['square', 'rounded', 'dots'] as const).map(m => (
                  <ToggleGroupItem key={m} value={m} className="flex-col h-auto py-2 px-3 gap-1">
                    <ModuleIcon kind={m} /><span className="text-[11px] capitalize">{m}</span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
            <div>
              <FieldLabel>Corners</FieldLabel>
              <ToggleGroup type="single" value={style.eyeStyle} className="justify-start"
                onValueChange={v => v && set({ eyeStyle: v as QrEyeStyle })}>
                {(['square', 'rounded', 'circle'] as const).map(e => (
                  <ToggleGroupItem key={e} value={e} className="flex-col h-auto py-2 px-3 gap-1">
                    <EyeIcon kind={e} /><span className="text-[11px] capitalize">{e}</span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          </div>
        </Section>

        <Section title="Logo" hint="Uploaded into the code itself. A logo switches to high error-correction (H) so the code still scans.">
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden"
            onChange={e => { onLogo(e.target.files?.[0]); e.target.value = '' }} />
          {style.logo ? (
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-lg border border-border bg-[repeating-conic-gradient(#f1f5f9_0%_25%,#fff_0%_50%)] bg-[length:12px_12px] flex items-center justify-center overflow-hidden">
                <img src={style.logo} alt="Logo" className="max-w-full max-h-full object-contain" />
              </div>
              <div className="flex-1 min-w-0 space-y-2">
                <FieldLabel>Size · {Math.round(style.logoSize * 100)}% of the code</FieldLabel>
                <Slider value={[style.logoSize]} min={0.12} max={0.22} step={0.01} onValueChange={([logoSize]) => set({ logoSize })} />
              </div>
              <div className="flex flex-col gap-1.5">
                <button type="button" onClick={() => fileRef.current?.click()} className="text-xs px-2.5 py-1.5 rounded-lg border border-border hover:bg-accent inline-flex items-center gap-1"><Upload className="w-3.5 h-3.5" /> Replace</button>
                <button type="button" onClick={() => set({ logo: null })} className="text-xs px-2.5 py-1.5 rounded-lg border border-border hover:bg-accent text-rose-600 inline-flex items-center gap-1"><Trash2 className="w-3.5 h-3.5" /> Remove</button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => fileRef.current?.click()}
              onDragOver={e => e.preventDefault()}
              onDrop={e => { e.preventDefault(); onLogo(e.dataTransfer.files?.[0]) }}
              className="w-full rounded-xl border-2 border-dashed border-border hover:border-indigo-300 hover:bg-indigo-50/40 transition py-7 flex flex-col items-center gap-2 text-muted-foreground">
              <ImagePlus className="w-6 h-6" />
              <span className="text-sm"><b className="text-foreground">Upload a logo</b> or drop an image here</span>
              <span className="text-[11px]">PNG, JPG, WebP or SVG · resized automatically</span>
            </button>
          )}
          {logoErr && <p className="text-xs text-rose-600 mt-2">{logoErr}</p>}
        </Section>

        <Section title="Frame" hint="A caption band under the code — outside the scan area.">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-foreground">Add a caption frame</span>
            <Switch checked={!!style.frame} onCheckedChange={on => set({ frame: on ? { text: 'Scan me', color: style.gradient?.from ?? style.dark } : null })} />
          </div>
          {style.frame && (
            <div className="mt-4 space-y-3">
              <div className="grid sm:grid-cols-[1fr_auto] gap-3 items-end">
                <div>
                  <FieldLabel>Caption</FieldLabel>
                  <input className="hub-input" maxLength={24} value={style.frame.text}
                    onChange={e => set({ frame: { ...style.frame!, text: e.target.value } })} />
                </div>
                <ColorField label="Frame colour" value={style.frame.color} onChange={color => set({ frame: { ...style.frame!, color } })} />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CAPTIONS.map(c => (
                  <button key={c} type="button" onClick={() => set({ frame: { ...style.frame!, text: c } })}
                    className={`text-[11px] px-2.5 py-1 rounded-full border transition ${style.frame!.text === c ? 'border-indigo-400 bg-indigo-50 text-indigo-700' : 'border-border text-muted-foreground hover:border-indigo-300'}`}>{c}</button>
                ))}
              </div>
            </div>
          )}
        </Section>
      </div>

      {/* ── Live preview ─────────────────────────────────────────── */}
      <div className="lg:sticky lg:top-4 space-y-3">
        <div className="hub-card p-5">
          <div className="flex items-center justify-between mb-3">
            <span className="text-[11px] uppercase tracking-wider text-muted-foreground">Live preview</span>
            {rendering ? <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />
              : dirty ? <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">Unsaved</span>
              : <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 inline-flex items-center gap-1"><Check className="w-3 h-3" />Saved</span>}
          </div>
          <div className={`rounded-xl bg-[repeating-conic-gradient(#f1f5f9_0%_25%,#fff_0%_50%)] bg-[length:16px_16px] p-5 flex items-center justify-center min-h-[280px] transition-opacity ${error ? 'opacity-40' : ''}`}>
            {previewSrc ? <img src={previewSrc} alt="QR preview" className="w-full max-w-[260px] h-auto drop-shadow-sm" />
              : <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />}
          </div>
          {error && (
            <div className="mt-3 flex gap-2 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{error}</span>
            </div>
          )}
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={save} disabled={!dirty || saving || !!error}
              className="flex-1 text-sm py-2.5 rounded-lg bg-indigo-600 text-white font-medium hover:opacity-90 disabled:opacity-40 inline-flex items-center justify-center gap-1.5">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              {justSaved && !dirty ? 'Saved' : 'Save design'}
            </button>
            <button type="button" onClick={() => setStyle(saved)} disabled={!dirty}
              className="text-sm px-3 py-2.5 rounded-lg border border-border hover:bg-accent disabled:opacity-40" title="Discard changes">
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
          <p className="text-[11px] text-muted-foreground mt-3 leading-relaxed">
            Every design encodes the same link, so changing it never needs a reprint of the URL — only of the artwork.
          </p>
        </div>
      </div>
    </div>
  )
}

/* ─── small building blocks ─────────────────────────────────────────── */

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="hub-card p-5">
      <div className="mb-4">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {hint && <p className="text-[11px] text-muted-foreground mt-0.5">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground mb-2">{children}</div>
}

function ColorSwatchInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="relative w-9 h-9 rounded-lg border border-border overflow-hidden cursor-pointer shrink-0" style={{ background: value }}>
      <input type="color" value={value} onChange={e => onChange(e.target.value)} className="absolute inset-0 opacity-0 cursor-pointer" aria-label="Pick colour" />
    </label>
  )
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return (
    <div>
      <FieldLabel>{label}</FieldLabel>
      <div className="flex items-center gap-2">
        <ColorSwatchInput value={value} onChange={onChange} />
        <input className="hub-input font-mono text-xs uppercase" value={text} maxLength={7} aria-label={`${label} hex`}
          onChange={e => { setText(e.target.value); if (/^#[0-9a-f]{6}$/i.test(e.target.value)) onChange(e.target.value.toLowerCase()) }} />
      </div>
    </div>
  )
}

function PresetSwatch({ style }: { style: QrStyle }) {
  const ink = style.gradient ? `linear-gradient(${style.gradient.angle}deg, ${style.gradient.from}, ${style.gradient.to})` : style.dark
  const r = style.moduleStyle === 'dots' ? '50%' : style.moduleStyle === 'rounded' ? '30%' : '0'
  const cells = [1, 0, 1, 0, 1, 1, 1, 1, 0]
  return (
    <div className="w-12 h-12 mx-auto rounded-lg p-1.5 grid grid-cols-3 gap-[3px]" style={{ background: style.light, border: '1px solid rgba(0,0,0,.06)' }}>
      {cells.map((on, i) => <span key={i} style={{ background: on ? ink : 'transparent', borderRadius: r }} />)}
    </div>
  )
}

function ModuleIcon({ kind }: { kind: QrModuleStyle }) {
  const cells = [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]]
  return (
    <svg width="22" height="22" viewBox="0 0 3 3" aria-hidden="true">
      {cells.map(([x, y]) => kind === 'dots'
        ? <circle key={`${x}${y}`} cx={x + 0.5} cy={y + 0.5} r={0.42} fill="currentColor" />
        : <rect key={`${x}${y}`} x={x + 0.06} y={y + 0.06} width={0.88} height={0.88} rx={kind === 'rounded' ? 0.3 : 0} fill="currentColor" />)}
    </svg>
  )
}

function EyeIcon({ kind }: { kind: QrEyeStyle }) {
  return (
    <svg width="22" height="22" viewBox="0 0 7 7" aria-hidden="true">
      {kind === 'circle' ? (<>
        <circle cx="3.5" cy="3.5" r="3.5" fill="currentColor" /><circle cx="3.5" cy="3.5" r="2.5" fill="white" /><circle cx="3.5" cy="3.5" r="1.5" fill="currentColor" />
      </>) : (<>
        <rect width="7" height="7" rx={kind === 'rounded' ? 2 : 0} fill="currentColor" />
        <rect x="1" y="1" width="5" height="5" rx={kind === 'rounded' ? 1.4 : 0} fill="white" />
        <rect x="2" y="2" width="3" height="3" rx={kind === 'rounded' ? 0.9 : 0} fill="currentColor" />
      </>)}
    </svg>
  )
}
