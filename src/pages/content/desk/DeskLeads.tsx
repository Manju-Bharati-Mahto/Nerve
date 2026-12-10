import { TopicHistory } from './DeskHistory'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, Send, Mail, ClipboardPaste, AlertTriangle, Trash2, MapPin, Clock, UserPlus, Layers } from 'lucide-react'
import {
  desk, DOMAINS, SOURCE_LABEL, ROLE_LABEL, fmtDay, fmtTime, fmtWhen, istDay, toLocalInput, fromLocalInput, parseWhatsAppLead,
  type ActivityItem, type AssignmentRole, type Clash, type DeskPerson, type Lead, type LeadInput, type LeadSource, type Priority, type Series,
} from '@/lib/content-desk'
import { usePersistedState } from '@/hooks/usePersistedState'
import {
  DeskFrame, Empty, ErrorLine, Modal, PriorityBadge, StatusBadge, activityText, btn, useDeskMe,
} from './DeskShell'
import { ShareLeadForm } from './ShareLeadForm'

type View = 'upcoming' | 'unassigned' | 'past'

export default function DeskLeads() {
  const { me } = useDeskMe()
  const manager = !!me?.user.can.assign
  const [params, setParams] = useSearchParams()
  const [view, setView] = usePersistedState<View>('content.desk.leads.view', 'upcoming')
  const [domain, setDomain] = usePersistedState('content.desk.leads.domain', '')
  const [leads, setLeads] = useState<Lead[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [series, setSeries] = useState<Series[]>([])
  const openId = params.get('lead')

  const load = useCallback(() => {
    const now = Date.now()
    const q = view === 'past'
      ? { from: new Date(now - 30 * 86_400_000).toISOString(), to: new Date(now).toISOString() }
      : { from: new Date(now - 86_400_000).toISOString() }
    desk.leads(q).then(l => { setLeads(view === 'past' ? l.reverse() : l); setError(null) })
      .catch(e => setError(e instanceof Error ? e.message : 'Could not load leads.'))
    desk.series().then(setSeries).catch(() => undefined)
  }, [view])
  useEffect(() => { load() }, [load])

  const shown = useMemo(() => (leads ?? [])
    .filter(l => !domain || l.domain === domain)
    .filter(l => view !== 'unassigned' || (l.status === 'new' && l.assignments.length === 0)), [leads, domain, view])

  const byDay = useMemo(() => {
    const m = new Map<string, Lead[]>()
    for (const l of shown) { const k = istDay(l.starts_at); m.set(k, [...(m.get(k) ?? []), l]) }
    return [...m.entries()]
  }, [shown])

  const close = () => { params.delete('lead'); setParams(params, { replace: true }) }

  return (
    <DeskFrame
      title="Leads"
      subtitle="Everything coming up that the team could cover — and who is going."
      actions={<>
        {manager && <button type="button" className={btn.secondary} onClick={() => setSharing(true)}><Send className="w-4 h-4" /> Send the lead form</button>}
        <button type="button" className={btn.primary} onClick={() => setCreating(true)}><Plus className="w-4 h-4" /> New lead</button>
      </>}>
      <div className="flex items-center gap-2 flex-wrap">
        {([['upcoming', 'Upcoming'], ['unassigned', 'Nobody assigned'], ['past', 'Past 30 days']] as const).map(([v, label]) => (
          <button key={v} type="button" onClick={() => setView(v)}
            className={`text-xs px-3 py-1.5 rounded-lg border ${view === v ? 'bg-foreground/10 border-foreground/20 font-medium text-foreground' : 'bg-card border-border text-muted-foreground hover:bg-accent'}`}>
            {label}
          </button>
        ))}
        <select className="hub-input !w-auto text-xs" value={domain} onChange={e => setDomain(e.target.value)} aria-label="Domain">
          <option value="">All domains</option>
          {DOMAINS.map(d => <option key={d}>{d}</option>)}
        </select>
      </div>

      <ErrorLine error={error} />
      {!leads ? null : byDay.length === 0 ? (
        <Empty>{view === 'unassigned' ? 'Every lead has someone on it.' : 'No leads here yet. Add one, or paste one from WhatsApp.'}</Empty>
      ) : byDay.map(([day, list]) => (
        <section key={day} className="space-y-2">
          <h2 className="text-xs uppercase tracking-widest text-muted-foreground">{fmtDay(list[0].starts_at)}{day === istDay(new Date()) && ' · today'}</h2>
          <div className="hub-card p-0 divide-y divide-border">
            {list.map(l => <LeadRow key={l.id} lead={l} onOpen={() => { params.set('lead', l.id); setParams(params) }} />)}
          </div>
        </section>
      ))}

      {sharing && <ShareLeadForm onClose={() => setSharing(false)} />}
      {creating && (
        <LeadForm manager={manager} series={series} onClose={() => setCreating(false)}
          onSaved={l => { setCreating(false); load(); params.set('lead', l.id); setParams(params) }}
          onSeries={s => setSeries(cur => [s, ...cur])} />
      )}
      {openId && <LeadDetail id={openId} manager={manager} meId={me?.user.id ?? ''} series={series} onClose={close} onChanged={load} />}
    </DeskFrame>
  )
}

function LeadRow({ lead: l, onOpen }: { lead: Lead; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="w-full text-left px-4 py-3 hover:bg-accent/40 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
      <div className="text-xs font-mono tabular-nums text-muted-foreground w-28 shrink-0">
        {fmtTime(l.starts_at)}{l.ends_at && `–${fmtTime(l.ends_at)}`}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`text-sm font-medium text-foreground ${l.status === 'dropped' ? 'line-through opacity-60' : ''}`}>{l.title}</span>
          <PriorityBadge priority={l.priority} />
          {l.series_name && <span className="hub-badge bg-indigo-100 text-indigo-700">{l.series_name}</span>}
        </div>
        <div className="text-[11px] text-muted-foreground mt-0.5 truncate">
          {l.domain}{l.venue && ` · ${l.venue}`} · {SOURCE_LABEL[l.source]}
        </div>
      </div>
      <div className="flex items-center gap-1.5 flex-wrap sm:justify-end">
        {l.status === 'dropped' ? <span className="hub-badge bg-muted text-muted-foreground">Not covering</span>
          : l.assignments.length === 0 ? <span className="hub-badge bg-amber-100 text-amber-800">Nobody assigned</span>
          : l.assignments.map(a => (
            <span key={a.id} className="hub-badge bg-muted text-foreground" title={`${ROLE_LABEL[a.role]} · ${a.report_status}`}>
              {a.user_name.split(' ')[0]}
            </span>
          ))}
      </div>
    </button>
  )
}

// ── New / edit lead ────────────────────────────────────────────────────────

const BLANK: LeadInput = {
  title: '', details: '', domain: 'Session / lecture', venue: '', starts_at: '', ends_at: null,
  source: 'watcher_group', source_note: '', contact_name: '', contact_phone: '', contact_email: '', priority: 2, series_id: null,
}

function LeadForm({ manager, series, initial, onClose, onSaved, onSeries }: {
  manager: boolean; series: Series[]; initial?: Lead
  onClose: () => void; onSaved: (l: Lead) => void; onSeries: (s: Series) => void
}) {
  const [f, setF] = useState<LeadInput>(() => initial ? { ...initial } : BLANK)
  const [paste, setPaste] = useState('')
  const [pasted, setPasted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [newSeries, setNewSeries] = useState('')
  const set = <K extends keyof LeadInput>(k: K, v: LeadInput[K]) => setF(cur => ({ ...cur, [k]: v }))

  function fill() {
    const p = parseWhatsAppLead(paste)
    setF(cur => ({ ...cur, title: p.title || cur.title, details: p.details, domain: p.domain, venue: p.venue || cur.venue,
      starts_at: p.starts_at ?? cur.starts_at, ends_at: p.ends_at ?? cur.ends_at, source: 'watcher_group' }))
    setPasted(true)
  }

  async function addSeries() {
    if (newSeries.trim().length < 3) return
    try {
      const s = await desk.createSeries({ name: newSeries.trim(), domain: f.domain, starts_on: null, ends_on: null, hold_reports: true })
      onSeries({ ...s, submitted: 0, total: 0, complete: false })
      set('series_id', s.id); setNewSeries('')
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not create the series.') }
  }

  async function save() {
    if (!f.title.trim()) return setError('Give the lead a title.')
    if (!f.starts_at) return setError('When is it? Add the date and start time.')
    setBusy(true); setError(null)
    try {
      const l = initial ? await desk.updateLead(initial.id, f) : await desk.createLead(f)
      onSaved(l)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save the lead.') } finally { setBusy(false) }
  }

  return (
    <Modal title={initial ? 'Edit lead' : 'New lead'} onClose={onClose} wide
      footer={<>
        <button type="button" className={btn.secondary} onClick={onClose}>Cancel</button>
        <button type="button" className={btn.primary} onClick={save} disabled={busy}>{busy ? 'Saving…' : initial ? 'Save' : 'Add lead'}</button>
      </>}>
      {!initial && (
        <div className="rounded-lg border border-dashed border-border p-3 space-y-2 bg-muted/30">
          <label className="hub-label flex items-center gap-1.5"><ClipboardPaste className="w-3.5 h-3.5" /> Paste from WhatsApp</label>
          <textarea className="hub-input min-h-20 text-sm" value={paste} onChange={e => { setPaste(e.target.value); setPasted(false) }}
            placeholder="Paste the message from the content research group — the title, date, time and venue are filled in for you." />
          <div className="flex items-center gap-2">
            <button type="button" className={btn.small} onClick={fill} disabled={!paste.trim()}>Fill in the form</button>
            {pasted && <span className="text-[11px] text-emerald-700">Filled in — check the date and time below.</span>}
          </div>
        </div>
      )}
      <div>
        <label className="hub-label">Title *</label>
        <input className="hub-input" value={f.title} onChange={e => set('title', e.target.value)} placeholder="Guest lecture on IPR — Faculty of Law" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="hub-label">Starts *</label>
          <input type="datetime-local" className="hub-input" value={toLocalInput(f.starts_at)} onChange={e => set('starts_at', fromLocalInput(e.target.value) ?? '')} />
        </div>
        <div>
          <label className="hub-label">Ends</label>
          <input type="datetime-local" className="hub-input" value={toLocalInput(f.ends_at)} onChange={e => set('ends_at', fromLocalInput(e.target.value))} />
        </div>
        <div>
          <label className="hub-label">Domain</label>
          <select className="hub-input" value={f.domain} onChange={e => set('domain', e.target.value)}>
            {DOMAINS.map(d => <option key={d}>{d}</option>)}
          </select>
        </div>
        <div>
          <label className="hub-label">Venue</label>
          <input className="hub-input" value={f.venue} onChange={e => set('venue', e.target.value)} placeholder="Seminar Hall, Faculty of Law" />
        </div>
        <div>
          <label className="hub-label">Where the lead came from</label>
          <select className="hub-input" value={f.source} onChange={e => set('source', e.target.value as LeadSource)}>
            {(['watcher_group', 'connection', 'self', 'other'] as LeadSource[]).map(s => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}
            {f.source === 'public_link' && <option value="public_link">{SOURCE_LABEL.public_link}</option>}
          </select>
        </div>
        <div>
          <label className="hub-label">{f.source === 'connection' ? 'Who told you' : 'Source note'}</label>
          <input className="hub-input" value={f.source_note} onChange={e => set('source_note', e.target.value)} placeholder={f.source === 'connection' ? 'Dr. Mehta, Robotics Club' : ''} />
        </div>
        <div>
          <label className="hub-label">Contact person</label>
          <input className="hub-input" value={f.contact_name} onChange={e => set('contact_name', e.target.value)} />
        </div>
        <div>
          <label className="hub-label">Contact number</label>
          <input className="hub-input" value={f.contact_phone} onChange={e => set('contact_phone', e.target.value)} inputMode="tel" />
        </div>
        <div className="sm:col-span-2">
          <label className="hub-label">Contact email</label>
          <input type="email" className="hub-input" value={f.contact_email} onChange={e => set('contact_email', e.target.value)} placeholder="They are emailed who is attending, once you assign people" />
        </div>
      </div>
      {manager && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="hub-label">Priority</label>
            <select className="hub-input" value={f.priority} onChange={e => set('priority', Number(e.target.value) as Priority)}>
              <option value={1}>Top — report this first</option>
              <option value={2}>Normal</option>
              <option value={3}>Low — when there is time</option>
            </select>
          </div>
          <div>
            <label className="hub-label flex items-center gap-1"><Layers className="w-3.5 h-3.5" /> Part of a multi-day event</label>
            <select className="hub-input" value={f.series_id ?? ''} onChange={e => set('series_id', e.target.value || null)}>
              <option value="">No — a one-off</option>
              {series.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <div className="flex gap-1.5 mt-1.5">
              <input className="hub-input text-xs" value={newSeries} onChange={e => setNewSeries(e.target.value)} placeholder="…or name a new one" />
              <button type="button" className={btn.small} onClick={addSeries} disabled={newSeries.trim().length < 3}>Add</button>
            </div>
            <p className="text-[11px] text-muted-foreground mt-1">Its reports wait until everyone's is in, then go to review together.</p>
          </div>
        </div>
      )}
      <div>
        <label className="hub-label">Details</label>
        <textarea className="hub-input min-h-24" value={f.details} onChange={e => set('details', e.target.value)} placeholder="Speakers, agenda, anything the person covering it should know" />
      </div>
      <ErrorLine error={error} />
    </Modal>
  )
}

// ── One lead: details, people, history ─────────────────────────────────────

function LeadDetail({ id, manager, meId, series, onClose, onChanged }: {
  id: string; manager: boolean; meId: string; series: Series[]; onClose: () => void; onChanged: () => void
}) {
  const [lead, setLead] = useState<Lead | null>(null)
  const [activity, setActivity] = useState<ActivityItem[]>([])
  const [people, setPeople] = useState<DeskPerson[]>([])
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [dropping, setDropping] = useState(false)
  const [reason, setReason] = useState('')
  // The Content Admin and Content Leads see the topic's whole story, blogs and comments included.
  const fullHistory = !!useDeskMe().me?.user.manager

  const load = useCallback(() => {
    desk.lead(id).then(r => { setLead(r.lead); setActivity(r.activity) }).catch(e => setError(e instanceof Error ? e.message : 'Lead not found.'))
  }, [id])
  useEffect(() => { load(); if (manager) desk.people().then(setPeople).catch(() => undefined) }, [load, manager])

  const changed = (l: Lead) => { setLead(l); onChanged(); desk.lead(id).then(r => setActivity(r.activity)).catch(() => undefined) }
  const canEdit = manager || (lead?.created_by === meId && lead?.status === 'new')

  async function setStatus(status: 'dropped' | 'new') {
    try { changed(await desk.updateLead(id, { status, drop_reason: status === 'dropped' ? reason : '' })); setDropping(false) }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not update the lead.') }
  }
  async function remove() {
    if (!lead || !confirm(`Delete “${lead.title}”? Its reports go with it.`)) return
    await desk.deleteLead(id); onChanged(); onClose()
  }

  if (editing && lead) {
    return <LeadForm manager={manager} series={series} initial={lead} onClose={() => setEditing(false)} onSaved={l => { setEditing(false); changed(l) }} onSeries={() => undefined} />
  }

  return (
    <Modal title={lead?.title ?? 'Lead'} onClose={onClose} wide
      footer={lead && <>
        {manager && <button type="button" className={btn.secondary} onClick={remove}><Trash2 className="w-4 h-4" /> Delete</button>}
        {manager && lead.status !== 'dropped' && <button type="button" className={btn.secondary} onClick={() => setDropping(d => !d)}>Not covering</button>}
        {manager && lead.status === 'dropped' && <button type="button" className={btn.secondary} onClick={() => setStatus('new')}>Cover it after all</button>}
        {canEdit && <button type="button" className={btn.primary} onClick={() => setEditing(true)}>Edit</button>}
      </>}>
      <ErrorLine error={error} />
      {!lead ? <p className="text-sm text-muted-foreground">Loading…</p> : <>
        <div className="flex items-center gap-2 flex-wrap text-sm">
          <span className="inline-flex items-center gap-1 text-foreground"><Clock className="w-3.5 h-3.5" /> {fmtWhen(lead.starts_at)}{lead.ends_at && ` – ${fmtTime(lead.ends_at)}`}</span>
          {lead.venue && <span className="inline-flex items-center gap-1 text-muted-foreground"><MapPin className="w-3.5 h-3.5" /> {lead.venue}</span>}
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="hub-badge bg-blue-100 text-blue-700">{lead.domain}</span>
          <PriorityBadge priority={lead.priority} />
          {lead.series_name && <span className="hub-badge bg-indigo-100 text-indigo-700">{lead.series_name}</span>}
          <span className="hub-badge bg-muted text-muted-foreground">{SOURCE_LABEL[lead.source]}{lead.source_note && `: ${lead.source_note}`}</span>
          {lead.status === 'dropped' && <span className="hub-badge bg-muted text-muted-foreground">Not covering{lead.drop_reason && ` — ${lead.drop_reason}`}</span>}
        </div>
        {(lead.contact_name || lead.contact_phone || lead.contact_email) && (
          <p className="text-xs text-muted-foreground">Contact: {lead.contact_name} {lead.contact_phone && <a className="text-blue-600 hover:underline" href={`tel:${lead.contact_phone}`}>{lead.contact_phone}</a>} {lead.contact_email && <a className="text-blue-600 hover:underline break-all" href={`mailto:${lead.contact_email}`}>{lead.contact_email}</a>}</p>
        )}
        {lead.details && <p className="text-sm text-foreground whitespace-pre-line bg-muted/30 rounded-lg p-3 max-h-48 overflow-y-auto">{lead.details}</p>}

        {dropping && (
          <div className="rounded-lg border border-border p-3 space-y-2">
            <label className="hub-label">Why aren't we covering it?</label>
            <input className="hub-input" value={reason} onChange={e => setReason(e.target.value)} placeholder="Cancelled / clashes with convocation / not university-level" />
            <button type="button" className={btn.small} onClick={() => setStatus('dropped')}>Mark as not covering</button>
          </div>
        )}

        <section className="space-y-2">
          <h3 className="text-xs uppercase tracking-widest text-muted-foreground">Who is going</h3>
          {lead.assignments.length === 0 && <p className="text-sm text-muted-foreground">Nobody yet.</p>}
          {lead.assignments.map(a => (
            <div key={a.id} className="flex items-center gap-2 flex-wrap rounded-lg border border-border px-3 py-2">
              <span className="text-sm text-foreground font-medium">{a.user_name}</span>
              <span className="text-[11px] text-muted-foreground">{ROLE_LABEL[a.role]}{a.slot_start && ` · ${fmtTime(a.slot_start)}${a.slot_end ? `–${fmtTime(a.slot_end)}` : ''}`}</span>
              <StatusBadge status={a.report_status} />
              <span className="text-[11px] text-muted-foreground">report due {fmtWhen(a.due_at)}</span>
              {manager && a.report_status === 'draft' && (
                <button type="button" className="ml-auto text-[11px] text-rose-600 hover:underline"
                  onClick={async () => { try { changed(await desk.unassign(a.id)) } catch (e) { setError(e instanceof Error ? e.message : 'Could not remove.') } }}>
                  Remove
                </button>
              )}
            </div>
          ))}
          {manager && <ContactNotice lead={lead} onChanged={changed} />}
          {manager && lead.status !== 'dropped' && <AssignForm lead={lead} people={people} onAssigned={changed} />}
        </section>

        {fullHistory ? (
          <section className="space-y-1.5">
            <h3 className="text-xs uppercase tracking-widest text-muted-foreground">Full history</h3>
            <TopicHistory key={activity.length} leadId={id} />
          </section>
        ) : activity.length > 0 && (
          <section className="space-y-1">
            <h3 className="text-xs uppercase tracking-widest text-muted-foreground">History</h3>
            <ul className="text-xs text-muted-foreground space-y-1">
              {activity.slice(0, 12).map(a => (
                <li key={a.id}><span className="text-foreground">{a.actor_name ?? 'Lead link'}</span> {activityText(a.action, a.detail)} · {fmtWhen(a.at)}</li>
              ))}
            </ul>
          </section>
        )}
      </>}
    </Modal>
  )
}

/** Whether the person who told us about this knows who is coming. */
function ContactNotice({ lead: l, onChanged }: { lead: Lead; onChanged: (l: Lead) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const who = l.contact_name || 'The contact'
  const started = new Date(l.starts_at).getTime() <= Date.now()
  const team = l.status !== 'dropped' && l.assignments.length > 0
  // The mail goes a few minutes after the last change; look again once it should have gone.
  useEffect(() => {
    if (!l.contact_due_at) return
    const t = setTimeout(() => { desk.lead(l.id).then(r => onChanged(r.lead)).catch(() => undefined) }, Math.max(15_000, new Date(l.contact_due_at).getTime() - Date.now() + 15_000))
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [l.id, l.contact_due_at])

  if (started || (!team && !l.contact_told_at)) return null
  if (!l.contact_email) return <p className="text-xs text-muted-foreground inline-flex items-center gap-1.5"><Mail className="w-3.5 h-3.5" /> No contact email on this lead, so nobody outside the desk is told who is attending. Add one with Edit.</p>

  async function send() {
    setBusy(true); setError(null)
    try { onChanged(await desk.tellContact(l.id)) } catch (e) { setError(e instanceof Error ? e.message : 'Could not send.') } finally { setBusy(false) }
  }
  return (
    <div className="rounded-lg bg-muted/40 px-3 py-2 space-y-1">
      <div className="flex items-center gap-2 flex-wrap text-xs">
        <Mail className="w-3.5 h-3.5 text-muted-foreground" />
        <span className="text-foreground">
          {l.contact_due_at ? `${who} will be emailed ${l.contact_told_at ? 'the change' : 'who is attending'} in a few minutes.`
            : l.contact_told_at ? `${who} was emailed who is attending on ${fmtWhen(l.contact_told_at)}.`
            : `${who} has not been told who is attending.`}
        </span>
        {(team || l.contact_due_at) && <button type="button" className={`${btn.small} ml-auto`} onClick={send} disabled={busy}>{busy ? 'Sending…' : l.contact_told_at && !l.contact_due_at ? 'Send again' : 'Send now'}</button>}
      </div>
      {l.contact_error && <p className="text-xs text-rose-600">The email did not go: {l.contact_error}</p>}
      <ErrorLine error={error} />
    </div>
  )
}

function AssignForm({ lead, people, onAssigned }: { lead: Lead; people: DeskPerson[]; onAssigned: (l: Lead) => void }) {
  const [userId, setUserId] = useState('')
  const [role, setRole] = useState<AssignmentRole>('reporter')
  const [slotStart, setSlotStart] = useState('')
  const [slotEnd, setSlotEnd] = useState('')
  const [note, setNote] = useState('')
  const [clashes, setClashes] = useState<Clash[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const taken = new Set(lead.assignments.map(a => a.user_id))

  useEffect(() => {
    if (!userId) { setClashes([]); return }
    const t = setTimeout(() => {
      desk.clashes(lead.id, userId, fromLocalInput(slotStart), fromLocalInput(slotEnd)).then(setClashes).catch(() => setClashes([]))
    }, 250)
    return () => clearTimeout(t)
  }, [lead.id, userId, slotStart, slotEnd])

  async function save() {
    if (!userId) return setError('Choose who is going.')
    setBusy(true); setError(null)
    try {
      const r = await desk.assign(lead.id, { user_id: userId, role, slot_start: fromLocalInput(slotStart), slot_end: fromLocalInput(slotEnd), note })
      onAssigned(r.lead); setUserId(''); setNote(''); setSlotStart(''); setSlotEnd('')
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not assign.') } finally { setBusy(false) }
  }

  return (
    <div className="rounded-lg border border-dashed border-border p-3 space-y-2">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <select className="hub-input" value={userId} onChange={e => setUserId(e.target.value)} aria-label="Person">
          <option value="">Assign someone…</option>
          {people.filter(p => !taken.has(p.id)).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select className="hub-input" value={role} onChange={e => setRole(e.target.value as AssignmentRole)} aria-label="Role">
          {(Object.keys(ROLE_LABEL) as AssignmentRole[]).map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </select>
        <div>
          <label className="text-[11px] text-muted-foreground">Their slot from (optional)</label>
          <input type="datetime-local" className="hub-input" value={slotStart} onChange={e => setSlotStart(e.target.value)} />
        </div>
        <div>
          <label className="text-[11px] text-muted-foreground">to</label>
          <input type="datetime-local" className="hub-input" value={slotEnd} onChange={e => setSlotEnd(e.target.value)} />
        </div>
      </div>
      <input className="hub-input" value={note} onChange={e => setNote(e.target.value)} placeholder="Note for them (optional) — e.g. interview the chief guest" />
      {clashes.length > 0 && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-xs text-amber-900 space-y-1 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200">
          <p className="font-medium inline-flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Heads up — they already have:</p>
          {clashes.map(c => (
            <p key={c.with.lead_id}>
              {c.with.title} ({c.with.domain}), {fmtWhen(c.with.starts_at)} — {c.overlap ? 'the times overlap' : 'a different domain the same day'}
            </p>
          ))}
          <p>You can still assign them; set the priority so they know which report comes first.</p>
        </div>
      )}
      <ErrorLine error={error} />
      <button type="button" className={btn.primary} onClick={save} disabled={busy || !userId}>
        <UserPlus className="w-4 h-4" /> {busy ? 'Assigning…' : 'Assign'}
      </button>
    </div>
  )
}
