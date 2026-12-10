import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CalendarClock, Inbox, ClipboardCheck, Image as ImageIcon, FileSpreadsheet, Timer, Sparkles } from 'lucide-react'
import { desk, fmtDay, fmtTime, fmtWhen, type DeskSummary, type PersonStats } from '@/lib/content-desk'
import { usePersistedState } from '@/hooks/usePersistedState'
import { DeadlineChip, DeskFrame, Empty, ErrorLine, PriorityBadge, useDeskMe, useNow } from './DeskShell'

export default function DeskHome() {
  const { me } = useDeskMe()
  const now = useNow()
  const [s, setS] = useState<DeskSummary | null>(null)
  const [stats, setStats] = useState<PersonStats[] | null>(null)
  const [days, setDays] = usePersistedState<number>('content.desk.home.days', 30)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { desk.summary().then(setS).catch(e => setError(e instanceof Error ? e.message : 'Could not load the desk.')) }, [])
  useEffect(() => { desk.stats(days).then(r => setStats(r.people)).catch(() => setStats([])) }, [days])

  if (me && !me.user.manager) {
    return <DeskFrame title="Desk"><Empty>This overview is for the content lead and admin. <Link className="text-blue-600 underline" to="/content/desk/my-work">Go to your work</Link>.</Empty></DeskFrame>
  }

  const c = s?.counts
  const tiles: Array<{ label: string; value: number | undefined; to: string; icon: React.ElementType; tone: string }> = [
    { label: 'Sessions today', value: c?.sessions_today, to: '/content/desk/leads', icon: CalendarClock, tone: 'text-blue-600 bg-blue-50' },
    { label: 'Leads with nobody on them', value: c?.new_leads, to: '/content/desk/leads', icon: Inbox, tone: 'text-amber-600 bg-amber-50' },
    { label: 'Reports due in 24 h', value: c?.due_24h, to: '/content/desk/review', icon: Timer, tone: 'text-orange-600 bg-orange-50' },
    { label: 'Overdue', value: c?.overdue, to: '/content/desk/review', icon: AlertTriangle, tone: 'text-rose-600 bg-rose-50' },
    { label: 'Waiting for review', value: c?.to_review, to: '/content/desk/review', icon: ClipboardCheck, tone: 'text-violet-600 bg-violet-50' },
    { label: 'Approved, not in tracker', value: c?.approved, to: '/content/desk/tracker', icon: ImageIcon, tone: 'text-emerald-600 bg-emerald-50' },
    { label: 'Sent this week', value: c?.sent_7d, to: '/content/desk/tracker', icon: FileSpreadsheet, tone: 'text-teal-600 bg-teal-50' },
  ]

  return (
    <DeskFrame title="Desk" subtitle="What's happening today, what's late, and who needs a nudge.">
      <ErrorLine error={error} />
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-7 gap-3">
        {tiles.map(t => (
          <Link key={t.label} to={t.to} className="hub-card !p-3 hover:shadow-md transition-shadow">
            <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${t.tone} dark:bg-transparent`}><t.icon className="w-4 h-4" /></div>
            <div className="text-2xl font-serif text-foreground mt-2 tabular-nums">{t.value ?? '–'}</div>
            <div className="text-[11px] text-muted-foreground leading-tight">{t.label}</div>
          </Link>
        ))}
      </div>

      {(s?.clashes.length ?? 0) > 0 && (
        <div className="hub-card border-amber-200 bg-amber-50/60 dark:bg-amber-950/20 dark:border-amber-900 space-y-1.5">
          <h2 className="text-sm font-semibold text-amber-900 dark:text-amber-200 inline-flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" /> Double-booked this week</h2>
          {s!.clashes.map((x, i) => (
            <p key={i} className="text-xs text-amber-900 dark:text-amber-200">
              <b>{x.user_name}</b>, {fmtDay(`${x.day}T12:00:00+05:30`)}: {x.items.join(' + ')} — {x.overlap ? 'the times overlap' : 'two domains the same day'}. Set the priority so they know which report comes first.
            </p>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="hub-card space-y-2">
          <h2 className="text-sm font-semibold text-foreground">Today</h2>
          {s && s.today.length === 0 && <p className="text-sm text-muted-foreground">No sessions today.</p>}
          {s?.today.map(l => (
            <Link key={l.id} to={`/content/desk/leads?lead=${l.id}`} className="flex items-start gap-3 rounded-lg px-2 py-1.5 hover:bg-accent/50">
              <span className="text-xs font-mono tabular-nums text-muted-foreground w-16 shrink-0 pt-0.5">{fmtTime(l.starts_at)}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-foreground truncate">{l.title}</span>
                <span className="block text-[11px] text-muted-foreground truncate">
                  {l.assignments.length ? l.assignments.map(a => a.user_name.split(' ')[0]).join(', ') : <span className="text-amber-700">Nobody assigned</span>}
                  {l.venue && ` · ${l.venue}`}
                </span>
              </span>
              <PriorityBadge priority={l.priority} />
            </Link>
          ))}
        </section>

        <section className="hub-card space-y-2">
          <h2 className="text-sm font-semibold text-foreground">Overdue reports</h2>
          {s && s.overdue.length === 0 && <p className="text-sm text-muted-foreground">Nothing overdue. 👏</p>}
          {s?.overdue.map(r => (
            <div key={r.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5">
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-foreground truncate">{r.lead_title}</span>
                <span className="block text-[11px] text-muted-foreground">{r.author_name} · session {fmtWhen(r.starts_at)}</span>
              </span>
              <DeadlineChip dueAt={r.due_at} submitted={false} now={now} />
            </div>
          ))}
          {(s?.overdue.length ?? 0) > 0 && <p className="text-[11px] text-muted-foreground">Reporters are reminded automatically at 24 h, 6 h and when overdue; you're told after a day.</p>}
        </section>
      </div>

      <section className="hub-card p-0 overflow-hidden">
        <div className="flex items-center justify-between gap-3 p-4 border-b border-border flex-wrap">
          <h2 className="text-sm font-semibold text-foreground">On-time board</h2>
          <div className="flex gap-1">
            {[30, 90].map(d => (
              <button key={d} type="button" onClick={() => setDays(d)}
                className={`text-[11px] px-2.5 py-1 rounded-lg border ${days === d ? 'bg-foreground/10 border-foreground/20 text-foreground font-medium' : 'bg-card border-border text-muted-foreground'}`}>
                {d} days
              </button>
            ))}
          </div>
        </div>
        {!stats ? <p className="p-4 text-xs text-muted-foreground">Loading…</p> : stats.length === 0 ? <p className="p-4 text-sm text-muted-foreground">No reports in this period yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[620px]">
              <thead><tr className="text-[10px] uppercase tracking-widest text-muted-foreground border-b border-border">
                <th className="text-left font-medium px-4 py-2">Person</th>
                <th className="text-right font-medium px-3 py-2">Assigned</th>
                <th className="text-right font-medium px-3 py-2">In on time</th>
                <th className="text-right font-medium px-3 py-2">Late</th>
                <th className="text-right font-medium px-3 py-2">Overdue now</th>
                <th className="text-right font-medium px-3 py-2">Sent back</th>
                <th className="text-right font-medium px-3 py-2">Avg. hours</th>
                <th className="text-left font-medium px-4 py-2 w-40">On-time rate</th>
              </tr></thead>
              <tbody>
                {stats.map(p => {
                  const pct = p.on_time_rate == null ? null : Math.round(p.on_time_rate * 100)
                  return (
                    <tr key={p.user_id} className="border-b border-border last:border-0">
                      <td className="px-4 py-2 text-foreground">{p.name}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{p.assigned}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{p.on_time}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{p.late}</td>
                      <td className={`px-3 py-2 text-right tabular-nums ${p.overdue_open ? 'text-rose-600 font-medium' : ''}`}>{p.overdue_open}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{p.sent_back}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{p.avg_hours_to_submit ?? '—'}</td>
                      <td className="px-4 py-2">
                        {pct == null ? <span className="text-xs text-muted-foreground">—</span> : (
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 flex-1 rounded-full bg-muted overflow-hidden">
                              <div className={`h-full ${pct >= 80 ? 'bg-emerald-500' : pct >= 50 ? 'bg-amber-500' : 'bg-rose-500'}`} style={{ width: `${pct}%` }} />
                            </div>
                            <span className="text-xs tabular-nums w-9 text-right">{pct}%</span>
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {(s?.upcoming.length ?? 0) > 0 && (
        <section className="hub-card space-y-1">
          <h2 className="text-sm font-semibold text-foreground inline-flex items-center gap-1.5"><Sparkles className="w-4 h-4 text-blue-600" /> Coming up</h2>
          {s!.upcoming.map(l => (
            <Link key={l.id} to={`/content/desk/leads?lead=${l.id}`} className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-accent/50 text-sm">
              <span className="text-xs text-muted-foreground w-32 shrink-0">{fmtWhen(l.starts_at)}</span>
              <span className="truncate flex-1 text-foreground">{l.title}</span>
              {l.assignments.length === 0 && <span className="hub-badge bg-amber-100 text-amber-800">Nobody yet</span>}
            </Link>
          ))}
        </section>
      )}
    </DeskFrame>
  )
}
