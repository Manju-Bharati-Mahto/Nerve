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
  const [f, setF] = useState({ title: '', details: '', domain: 'Session / lecture', venue: '', starts: '', ends: '', contact_name: '', contact_phone: '', contact_email: '', organisation: '', speakers: '', audience: '', website: '' })
  const [coverage, setCoverage] = useState<string[]>([])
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
    const ends_at = fromLocalInput(f.ends)
    if (ends_at && ends_at <= starts_at) return setError('The end time is before the start.')
    setBusy(true); setError(null)
    try {
      await publicLeads.submit(token, {
        title: f.title, details: f.details, domain: f.domain, venue: f.venue, starts_at, ends_at,
        contact_name: f.contact_name, contact_phone: f.contact_phone, contact_email: f.contact_email, speakers: f.speakers, audience: f.audience, coverage, organisation: f.organisation, website: f.website,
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
              <p className="text-sm text-muted-foreground">Once someone is assigned, we will email <span className="text-foreground break-all">{f.contact_email}</span> with who is attending.</p>
              <button type="button" className="text-sm text-blue-600 underline" onClick={() => { setF(cur => ({ ...cur, title: '', details: '', venue: '', starts: '', ends: '', speakers: '', audience: '' })); setCoverage([]); setError(null); setState('ok') }}>Tell us about another</button>
            </div>
          )}
          {state === 'ok' && (
            <form onSubmit={submit} className="space-y-4">
              <h2 className="text-sm font-semibold text-foreground">The event</h2>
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
                  <input id="pl-end" type="datetime-local" className="hub-input" min={f.starts || undefined} value={f.ends} onChange={e => set('ends', e.target.value)} />
                </div>
                <div>
                  <label className="hub-label" htmlFor="pl-domain">Kind</label>
                  <select id="pl-domain" className="hub-input" value={f.domain} onChange={e => set('domain', e.target.value)}>
                    {DOMAINS.map(d => <option key={d}>{d}</option>)}
                  </select>
                </div>
                <div>
                  <label className="hub-label" htmlFor="pl-venue">Where *</label>
                  <input id="pl-venue" className="hub-input" required value={f.venue} onChange={e => set('venue', e.target.value)} placeholder="Building, hall or room" />
                </div>
              </div>
              <div>
                <label className="hub-label" htmlFor="pl-details">Details</label>
                <textarea id="pl-details" className="hub-input min-h-24" value={f.details} onChange={e => set('details', e.target.value)} placeholder="What it is about, the agenda, who to meet there" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="hub-label" htmlFor="pl-speakers">Speakers / guests</label>
                  <input id="pl-speakers" className="hub-input" maxLength={500} value={f.speakers} onChange={e => set('speakers', e.target.value)} placeholder="Name, designation" />
                </div>
                <div>
                  <label className="hub-label" htmlFor="pl-audience">How many people are expected?</label>
                  <input id="pl-audience" className="hub-input" maxLength={80} value={f.audience} onChange={e => set('audience', e.target.value)} placeholder="About 150 students" />
                </div>
              </div>
              <fieldset>
                <legend className="hub-label">What would you like from us?</legend>
                <div className="flex gap-x-5 gap-y-2 flex-wrap">
                  {['Report / article', 'Photographs', 'Interviews'].map(c => (
                    <label key={c} className="inline-flex items-center gap-2 text-sm text-foreground py-1">
                      <input type="checkbox" className="w-4 h-4" checked={coverage.includes(c)} onChange={e => setCoverage(cur => e.target.checked ? [...cur, c] : cur.filter(x => x !== c))} /> {c}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="border-t border-border pt-4">
                <h2 className="text-sm font-semibold text-foreground">How to reach you</h2>
                <p className="text-xs text-muted-foreground mt-0.5">We will email you who is attending from our team.</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="hub-label" htmlFor="pl-name">Your name *</label>
                  <input id="pl-name" className="hub-input" required minLength={2} autoComplete="name" value={f.contact_name} onChange={e => set('contact_name', e.target.value)} />
                </div>
                <div>
                  <label className="hub-label" htmlFor="pl-org">Club / department</label>
                  <input id="pl-org" className="hub-input" autoComplete="organization" value={f.organisation} onChange={e => set('organisation', e.target.value)} />
                </div>
                <div>
                  <label className="hub-label" htmlFor="pl-email">Email *</label>
                  <input id="pl-email" type="email" className="hub-input" required autoComplete="email" value={f.contact_email} onChange={e => set('contact_email', e.target.value)} />
                </div>
                <div>
                  <label className="hub-label" htmlFor="pl-phone">Phone *</label>
                  <input id="pl-phone" type="tel" className="hub-input" required minLength={6} autoComplete="tel" value={f.contact_phone} onChange={e => set('contact_phone', e.target.value)} />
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
