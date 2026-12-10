import { describe, expect, it } from 'vitest'
import { deadlineText, fromLocalInput, parseWhatsAppLead, toLocalInput } from './content-desk'

// 10 Dec 2026, 09:00 IST
const NOW = new Date('2026-12-10T03:30:00Z')
const ist = (iso: string | null) => iso && new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
}).format(new Date(iso))

describe('Paste from WhatsApp', () => {
  it('reads a typical forwarded session notice', () => {
    const p = parseWhatsAppLead(`*Guest Lecture on Intellectual Property Rights*
📅 12th Dec 2026
⏰ 10:00 AM – 12:00 PM
📍 Seminar Hall, Faculty of Law
All students are invited.`, NOW)
    expect(p.title).toBe('Guest Lecture on Intellectual Property Rights')
    expect(ist(p.starts_at)).toBe('12 Dec 2026, 10:00')
    expect(ist(p.ends_at)).toBe('12 Dec 2026, 12:00')
    expect(p.venue).toBe('Seminar Hall, Faculty of Law')
    expect(p.domain).toBe('Session / lecture')
  })

  it('reads numeric dates and an afternoon range without am/pm', () => {
    const p = parseWhatsAppLead('NCIRR research paper presentations\nDate: 15/12/2026\nTime: 2 to 4\nVenue: Central Library', NOW)
    expect(ist(p.starts_at)).toBe('15 Dec 2026, 14:00')
    expect(ist(p.ends_at)).toBe('15 Dec 2026, 16:00')
    expect(p.venue).toBe('Central Library')
    expect(p.domain).toBe('Research')
  })

  it('understands "tomorrow" and a single time', () => {
    const p = parseWhatsAppLead('MoU signing with XYZ Pvt Ltd tomorrow at 11.30 am', NOW)
    expect(ist(p.starts_at)).toBe('11 Dec 2026, 11:30')
    expect(p.ends_at).toBeNull()
    expect(p.domain).toBe('MoU')
  })

  it('rolls a past month into next year when no year is given', () => {
    const p = parseWhatsAppLead('Placement drive results\nJan 8 · 3 pm', NOW)
    expect(ist(p.starts_at)).toBe('08 Jan 2027, 15:00')
    expect(p.domain).toBe('Placement')
  })

  it('handles "10 - 12 pm" as ten in the morning to noon', () => {
    const p = parseWhatsAppLead('Workshop\n20 Dec, 10 - 12 pm', NOW)
    expect(ist(p.starts_at)).toBe('20 Dec 2026, 10:00')
    expect(ist(p.ends_at)).toBe('20 Dec 2026, 12:00')
  })

  it('leaves the time empty rather than guess when there is no date or time', () => {
    const p = parseWhatsAppLead('Our students won the state hackathon!', NOW)
    expect(p.starts_at).toBeNull()
    expect(p.domain).toBe('Innovation')
    expect(p.details).toContain('hackathon')
  })
})

describe('time helpers', () => {
  it('round-trips the IST wall clock of a datetime-local input', () => {
    expect(fromLocalInput('2026-12-12T10:00')).toBe('2026-12-12T04:30:00.000Z')
    expect(toLocalInput('2026-12-12T04:30:00.000Z')).toBe('2026-12-12T10:00')
  })
  it('says how long is left, or how late', () => {
    expect(deadlineText('2026-12-10T08:30:00Z', NOW)).toBe('due in 5 h')
    expect(deadlineText('2026-12-13T03:30:00Z', NOW)).toBe('due in 3 d')
    expect(deadlineText('2026-12-10T01:30:00Z', NOW)).toBe('2 h overdue')
  })
})
