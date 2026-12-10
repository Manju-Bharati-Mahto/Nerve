import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { DOMAINS, fromLocalInput, publicLeads } from '@/lib/content-desk'

/**
 * The lead link (/lead/:token): anyone the content team shares it with —
 * club heads, faculty, centres — tells the team about something worth
 * covering. No account; the token is the only key, and the team can replace it.
 */
export default function PublicLeadForm() {
  const { token = '' } = useParams<{ token: string }>()
  const [state, setState] = useState<'checking' | 'ok' | 'dead' | 'sent'>('checking')
  const [f, setF] = useState({ title: '', details: '', domain: 'Session / lecture', venue: '', starts: '', ends: '', contact_name: '', contact_phone: '', organisation: '', website: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f, v: string) => setF(cur => ({ ...cur, [k]: v }))

  useEffect(() => {
    document.title = 'Tell the Content Team — Parul University'
    publicLeads.check(token).then(() => setState('ok')).catch(() => setState('dead'))
  }, [token])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const starts_at = fromLocalInput(f.starts)
    if (!starts_at) return setError('When is it? Add the date and start time.')
    setBusy(true); setError(null)
    try {
      await publicLeads.submit(token, {
        title: f.title, details: f.details, domain: f.domain, venue: f.venue, starts_at, ends_at: fromLocalInput(f.ends),
        contact_name: f.contact_name, contact_phone: f.contact_phone, organisation: f.organisation, website: f.website,
      })
      setState('sent')
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not send. Please try again.') } finally { setBusy(false) }
  }

  return (
    <div className="min-h-screen bg-muted/40 py-10 px-4">
      <div className="max-w-xl mx-auto">
        <p className="text-xs uppercase tracking-widest text-muted-foreground">Parul University · Content Team</p>
        <h1 className="text-2xl font-serif text-foreground mt-1">Tell us about something worth covering</h1>
        <p className="text-sm text-muted-foreground mt-1">A session, a placement, an MoU, research, an achievement — the content team will see it straight away.</p>

        <div className="hub-card mt-5">
          {state === 'checking' && <p className="text-sm text-muted-foreground inline-flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Opening…</p>}
          {state === 'dead' && <p className="text-sm text-foreground">This link is no longer active. Please ask the content team for the current one.</p>}
          {state === 'sent' && (
            <div className="text-center py-6 space-y-2">
              <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
              <p className="text-base text-foreground font-medium">Thank you — the content team has it.</p>
              <p className="text-sm text-muted-foreground">Someone will be in touch if they need more details.</p>
              <button type="button" className="text-sm text-blue-600 underline" onClick={() => { setF(cur => ({ ...cur, title: '', details: '', venue: '', starts: '', ends: '' })); setState('ok') }}>Tell us about another</button>
            </div>
          )}
          {state === 'ok' && (
            <form onSubmit={submit} className="space-y-3">
              <div>
                <label className="hub-label" htmlFor="pl-title">What is happening? *</label>
                <input id="pl-title" className="hub-input" required minLength={3} value={f.title} onChange={e => set('title', e.target.value)} placeholder="Guest lecture by … / Students placed at … / MoU with …" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="hub-label" htmlFor="pl-start">Starts *</label>
                  <input id="pl-start" type="datetime-local" className="hub-input" required value={f.starts} onChange={e => set('starts', e.target.value)} />
                </div>
                <div>
                  <label className="hub-label" htmlFor="pl-end">Ends</label>
                  <input id="pl-end" type="datetime-local" className="hub-input" value={f.ends} onChange={e => set('ends', e.target.value)} />
                </div>
                <div>
                  <label className="hub-label" htmlFor="pl-domain">Kind</label>
                  <select id="pl-domain" className="hub-input" value={f.domain} onChange={e => set('domain', e.target.value)}>
                    {DOMAINS.map(d => <option key={d}>{d}</option>)}
                  </select>
                </div>
                <div>
                  <label className="hub-label" htmlFor="pl-venue">Where</label>
                  <input id="pl-venue" className="hub-input" value={f.venue} onChange={e => set('venue', e.target.value)} placeholder="Building, hall or room" />
                </div>
              </div>
              <div>
                <label className="hub-label" htmlFor="pl-details">Details</label>
                <textarea id="pl-details" className="hub-input min-h-24" value={f.details} onChange={e => set('details', e.target.value)} placeholder="Speakers, agenda, who to meet there" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="hub-label" htmlFor="pl-name">Your name *</label>
                  <input id="pl-name" className="hub-input" required minLength={2} value={f.contact_name} onChange={e => set('contact_name', e.target.value)} />
                </div>
                <div>
                  <label className="hub-label" htmlFor="pl-phone">Phone</label>
                  <input id="pl-phone" className="hub-input" inputMode="tel" value={f.contact_phone} onChange={e => set('contact_phone', e.target.value)} />
                </div>
                <div>
                  <label className="hub-label" htmlFor="pl-org">Club / department</label>
                  <input id="pl-org" className="hub-input" value={f.organisation} onChange={e => set('organisation', e.target.value)} />
                </div>
              </div>
              {/* Left empty by people; bots fill it. */}
              <input tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" value={f.website} onChange={e => set('website', e.target.value)} name="website" />
              {error && <p className="text-xs text-rose-600" role="alert">{error}</p>}
              <button type="submit" disabled={busy} className="w-full text-sm px-3 py-2.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
                {busy ? 'Sending…' : 'Send to the content team'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
