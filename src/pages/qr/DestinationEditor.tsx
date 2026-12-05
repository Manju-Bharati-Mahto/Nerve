import { Plus, Trash2 } from 'lucide-react'
import type { DestinationPayload, QrDestinationType, QrFormField, QrLink } from '@/lib/qr-api'

const TYPES: { value: QrDestinationType; label: string; hint: string }[] = [
  { value: 'url', label: 'Website / link', hint: 'Redirect to any web address' },
  { value: 'profile', label: 'Profile / link hub', hint: 'A phone-first page with link buttons' },
  { value: 'contact', label: 'Contact card', hint: 'Details + a downloadable vCard' },
  { value: 'file', label: 'File', hint: 'A document or download' },
  { value: 'form', label: 'Form', hint: 'Collect responses' },
]

export function emptyDestination(type: QrDestinationType = 'url'): DestinationPayload {
  switch (type) {
    case 'url': return { destinationType: 'url', destinationUrl: 'https://' }
    case 'profile': return { destinationType: 'profile', config: { displayName: '', links: [] } }
    case 'contact': return { destinationType: 'contact', config: { contact: {} } }
    case 'file': return { destinationType: 'file', config: { file: { url: 'https://' } } }
    case 'form': return { destinationType: 'form', config: { form: { fields: [] } } }
  }
}

export default function DestinationEditor({ value, onChange }: {
  value: DestinationPayload; onChange: (v: DestinationPayload) => void
}) {
  const cfg = value.config ?? {}
  const setCfg = (patch: Partial<NonNullable<DestinationPayload['config']>>) =>
    onChange({ ...value, config: { ...cfg, ...patch } })

  return (
    <div className="space-y-3">
      <div>
        <label className="hub-label">Destination type</label>
        <select className="hub-input" value={value.destinationType}
          onChange={e => onChange(emptyDestination(e.target.value as QrDestinationType))}>
          {TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
        <p className="text-[11px] text-muted-foreground mt-1">{TYPES.find(t => t.value === value.destinationType)?.hint}</p>
      </div>

      {value.destinationType === 'url' && (
        <div>
          <label className="hub-label">Destination URL *</label>
          <input className="hub-input" value={value.destinationUrl ?? ''}
            onChange={e => onChange({ ...value, destinationUrl: e.target.value })} placeholder="https://paruluniversity.ac.in/…" />
        </div>
      )}

      {value.destinationType === 'profile' && (
        <div className="space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <div><label className="hub-label">Display name *</label>
              <input className="hub-input" value={cfg.displayName ?? ''} onChange={e => setCfg({ displayName: e.target.value })} /></div>
            <div><label className="hub-label">Headline</label>
              <input className="hub-input" value={cfg.headline ?? ''} onChange={e => setCfg({ headline: e.target.value })} placeholder="Dept. of Computer Science" /></div>
            <div className="sm:col-span-2"><label className="hub-label">Bio</label>
              <textarea className="hub-input" rows={2} value={cfg.bio ?? ''} onChange={e => setCfg({ bio: e.target.value })} /></div>
            <div className="sm:col-span-2"><label className="hub-label">Avatar image URL</label>
              <input className="hub-input" value={cfg.avatarUrl ?? ''} onChange={e => setCfg({ avatarUrl: e.target.value })} placeholder="https://…" /></div>
          </div>
          <LinkRows links={cfg.links ?? []} onChange={links => setCfg({ links })} />
        </div>
      )}

      {value.destinationType === 'contact' && (
        <div className="grid sm:grid-cols-2 gap-3">
          {([['name', 'Name *'], ['title', 'Title'], ['org', 'Organisation'], ['email', 'Email'], ['phone', 'Phone'], ['website', 'Website'], ['address', 'Address']] as const).map(([k, label]) => (
            <div key={k} className={k === 'address' ? 'sm:col-span-2' : ''}>
              <label className="hub-label">{label}</label>
              <input className="hub-input" value={(cfg.contact as Record<string, string> | undefined)?.[k] ?? ''}
                onChange={e => setCfg({ contact: { ...cfg.contact, [k]: e.target.value } })} />
            </div>
          ))}
        </div>
      )}

      {value.destinationType === 'file' && (
        <div className="grid sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2"><label className="hub-label">File link (URL) *</label>
            <input className="hub-input" value={cfg.file?.url ?? ''} onChange={e => setCfg({ file: { ...cfg.file, url: e.target.value } })} placeholder="https://…/brochure.pdf" /></div>
          <div><label className="hub-label">Title</label>
            <input className="hub-input" value={cfg.file?.title ?? ''} onChange={e => setCfg({ file: { ...cfg.file, title: e.target.value } })} /></div>
          <div className="grid grid-cols-2 gap-2">
            <div><label className="hub-label">Format</label>
              <input className="hub-input" value={cfg.file?.format ?? ''} onChange={e => setCfg({ file: { ...cfg.file, format: e.target.value } })} placeholder="PDF" /></div>
            <div><label className="hub-label">Size</label>
              <input className="hub-input" value={cfg.file?.sizeLabel ?? ''} onChange={e => setCfg({ file: { ...cfg.file, sizeLabel: e.target.value } })} placeholder="2.4 MB" /></div>
          </div>
        </div>
      )}

      {value.destinationType === 'form' && (
        <div className="space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <div><label className="hub-label">Intro</label>
              <input className="hub-input" value={cfg.form?.intro ?? ''} onChange={e => setCfg({ form: { ...cfg.form, intro: e.target.value } })} /></div>
            <div><label className="hub-label">Success message</label>
              <input className="hub-input" value={cfg.form?.successMessage ?? ''} onChange={e => setCfg({ form: { ...cfg.form, successMessage: e.target.value } })} placeholder="Thanks — we'll be in touch." /></div>
          </div>
          <FieldRows fields={cfg.form?.fields ?? []} onChange={fields => setCfg({ form: { ...cfg.form, fields } })} />
        </div>
      )}
    </div>
  )
}

function LinkRows({ links, onChange }: { links: QrLink[]; onChange: (l: QrLink[]) => void }) {
  const set = (i: number, patch: Partial<QrLink>) => onChange(links.map((l, j) => j === i ? { ...l, ...patch } : l))
  return (
    <div className="space-y-2">
      <label className="hub-label">Links</label>
      {links.map((l, i) => (
        <div key={i} className="flex gap-2">
          <input className="hub-input flex-1" placeholder="Label" value={l.label} onChange={e => set(i, { label: e.target.value })} />
          <input className="hub-input flex-[2]" placeholder="https://…" value={l.url} onChange={e => set(i, { url: e.target.value })} />
          <button type="button" onClick={() => onChange(links.filter((_, j) => j !== i))} className="p-2 rounded-lg border border-border hover:bg-accent"><Trash2 className="w-4 h-4 text-muted-foreground" /></button>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...links, { label: '', url: 'https://' }])}
        className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg border border-border hover:bg-accent"><Plus className="w-3.5 h-3.5" /> Add link</button>
    </div>
  )
}

function FieldRows({ fields, onChange }: { fields: QrFormField[]; onChange: (f: QrFormField[]) => void }) {
  const set = (i: number, patch: Partial<QrFormField>) => onChange(fields.map((f, j) => j === i ? { ...f, ...patch } : f))
  return (
    <div className="space-y-2">
      <label className="hub-label">Fields</label>
      {fields.map((f, i) => (
        <div key={i} className="flex gap-2 items-center">
          <input className="hub-input flex-1" placeholder="Field label" value={f.label} onChange={e => set(i, { label: e.target.value, key: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '_') })} />
          <select className="hub-input w-28" value={f.type} onChange={e => set(i, { type: e.target.value as QrFormField['type'] })}>
            <option value="text">Text</option><option value="email">Email</option><option value="tel">Phone</option><option value="textarea">Long text</option>
          </select>
          <label className="text-xs text-muted-foreground inline-flex items-center gap-1">
            <input type="checkbox" checked={f.required} onChange={e => set(i, { required: e.target.checked })} /> Req.
          </label>
          <button type="button" onClick={() => onChange(fields.filter((_, j) => j !== i))} className="p-2 rounded-lg border border-border hover:bg-accent"><Trash2 className="w-4 h-4 text-muted-foreground" /></button>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...fields, { key: '', label: '', type: 'text', required: false }])}
        className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg border border-border hover:bg-accent"><Plus className="w-3.5 h-3.5" /> Add field</button>
    </div>
  )
}
