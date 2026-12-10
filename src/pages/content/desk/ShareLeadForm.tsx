import { useEffect, useState } from 'react'
import { Copy, ExternalLink, Mail, MessageCircle, MessageSquare } from 'lucide-react'
import { desk } from '@/lib/content-desk'
import { ErrorLine, Modal, btn } from './DeskShell'

const message = (link: string) =>
  `Hello! If something is coming up that the Parul University Content Team should cover — a session, placement drive, MoU, research or achievement — please fill in this short form (2 minutes, no login):\n\n${link}\n\nWe will email you back with who is attending from our team.`

/** Emails pasted any way people paste them: commas, spaces, new lines, "Name <a@b>". */
const addresses = (s: string) => [...new Set((s.match(/[^\s,;<>"()]+@[^\s,;<>"()]+\.[^\s,;<>"()]+/g) ?? []).map(x => x.toLowerCase()))]

/** Sends the lead form to the people who know about events: by email, WhatsApp or text message. */
export function ShareLeadForm({ onClose }: { onClose: () => void }) {
  const [link, setLink] = useState('')
  const [to, setTo] = useState('')
  const [note, setNote] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const emails = addresses(to)

  useEffect(() => {
    desk.leadLink().then(l => { setLink(l); setText(message(l)) }).catch(e => setError(e instanceof Error ? e.message : 'Could not load the link.'))
  }, [])

  const copy = async (what: string, label: string) => {
    try { await navigator.clipboard.writeText(what); setDone(`${label} copied.`) }
    catch { setError('Could not copy — select the text and copy it yourself.') }
  }
  async function send() {
    setBusy(true); setError(null); setDone(null)
    try {
      const r = await desk.emailLeadLink(emails, note)
      setDone(`Emailed to ${r.sent.join(', ')}.`)
      if (r.failed.length) { setError(`Could not send to ${r.failed.join(', ')}.`); setTo(r.failed.join(', ')) }
      else { setTo(''); setNote('') }
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not send.') } finally { setBusy(false) }
  }

  // The same form, on the site being used right now.
  const here = link ? `${window.location.origin}${new URL(link).pathname}` : ''

  return (
    <Modal title="Send the lead form" onClose={onClose} wide>
      <p className="text-sm text-muted-foreground">
        They open the link, fill in what is happening, when, where and how to reach them, and it lands in Leads. Once you assign people, they are emailed who is attending.
      </p>
      <div className="flex gap-2 flex-wrap">
        <input className="hub-input flex-1 min-w-[220px] font-mono text-xs" readOnly value={link} aria-label="Lead form link" onFocus={e => e.currentTarget.select()} />
        <button type="button" className={btn.secondary} disabled={!link} onClick={() => copy(link, 'Link')}><Copy className="w-4 h-4" /> Copy</button>
        {here && <a className={btn.secondary} href={here} target="_blank" rel="noreferrer"><ExternalLink className="w-4 h-4" /> Open the form</a>}
      </div>

      <section className="rounded-lg border border-border p-3 space-y-2">
        <h3 className="text-sm font-medium text-foreground inline-flex items-center gap-1.5"><Mail className="w-4 h-4" /> Email it</h3>
        <div>
          <label className="hub-label" htmlFor="sl-to">To</label>
          <textarea id="sl-to" className="hub-input min-h-16 text-sm" value={to} onChange={e => setTo(e.target.value)} placeholder="Email addresses, separated by commas or new lines" />
        </div>
        <div>
          <label className="hub-label" htmlFor="sl-note">Message (optional)</label>
          <textarea id="sl-note" className="hub-input min-h-16 text-sm" value={note} maxLength={1500} onChange={e => setNote(e.target.value)} placeholder="Leave empty to use the standard invitation" />
        </div>
        <button type="button" className={btn.primary} onClick={send} disabled={busy || emails.length === 0 || emails.length > 20}>
          {busy ? 'Sending…' : emails.length > 1 ? `Email ${emails.length} people` : 'Email it'}
        </button>
        {emails.length > 20 && <p className="text-xs text-amber-700">Up to 20 addresses at a time.</p>}
      </section>

      <section className="rounded-lg border border-border p-3 space-y-2">
        <h3 className="text-sm font-medium text-foreground inline-flex items-center gap-1.5"><MessageCircle className="w-4 h-4" /> Send it as a message</h3>
        <textarea className="hub-input min-h-32 text-sm" aria-label="Message" value={text} onChange={e => setText(e.target.value)} />
        <div className="flex gap-2 flex-wrap">
          <a className={btn.secondary} href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer"><MessageCircle className="w-4 h-4" /> WhatsApp</a>
          <a className={btn.secondary} href={`sms:?&body=${encodeURIComponent(text)}`}><MessageSquare className="w-4 h-4" /> Text message</a>
          <button type="button" className={btn.secondary} onClick={() => copy(text, 'Message')}><Copy className="w-4 h-4" /> Copy message</button>
        </div>
      </section>
      {done && <p className="text-sm text-emerald-700 dark:text-emerald-300" role="status">{done}</p>}
      <ErrorLine error={error} />
    </Modal>
  )
}
