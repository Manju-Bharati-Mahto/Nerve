import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ExternalLink, Send, CheckCircle2, Undo2, Globe, Trash2, PenLine, FolderOpen, Sparkles } from 'lucide-react'
import {
  desk, fmtWhen, BLOG_STATUS_LABEL, BLOG_STATUS_TONE,
  type ActivityItem, type AskAiState, type Blog, type DeskPerson, type DeskUser, type Report, type StoredDoc,
} from '@/lib/content-desk'
import { DeskFrame, Empty, ErrorLine, activityText, btn, useDeskMe } from './DeskShell'
import { ReportDocLinks } from './DeskReport'
import { DocChips } from './DeskHistory'

type Data = Awaited<ReturnType<typeof desk.blogs>>

/**
 * Approved report → the Content Admin writes the blog (a doc) and picks a
 * reviewer → the reviewer passes it on → the publisher puts it live and
 * attaches the link.
 */
export default function DeskBlogs() {
  const { me } = useDeskMe()
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const blogId = params.get('blog')
  const reportId = params.get('report')

  const load = useCallback(() => {
    desk.blogs().then(d => { setData(d); setError(null) }).catch(e => setError(e instanceof Error ? e.message : 'Could not load the blogs.'))
  }, [])
  useEffect(() => { load() }, [load])

  const u = me?.user
  if (u && !u.blogs.write && !u.blogs.review && !u.blogs.publish) {
    return <DeskFrame title="Blogs"><Empty>Blogs are with the Content Admin, the blog reviewers and the publisher.</Empty></DeskFrame>
  }

  const select = (key: 'blog' | 'report', id: string) => setParams({ [key]: id })
  const blogs = data?.blogs ?? []
  const by = (s: Blog['status'][]) => blogs.filter(b => s.includes(b.status))
  const myReviews = blogs.filter(b => b.status === 'in_review' && (b.reviewer_id === u?.id))
  const published = by(['published']).slice(0, 30)

  return (
    <DeskFrame title="Blogs" subtitle="From approved reports to live blogs: write, review, publish.">
      <ErrorLine error={error} />
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(280px,360px)_1fr] gap-5 items-start">
        <aside className="space-y-4">
          {u?.blogs.write && (
            <>
              <Lane title={`Ready to write (${data?.ready.length ?? 0})`} hint="Approved reports with no blog yet.">
                {data?.ready.map(r => (
                  <Item key={r.id} active={reportId === r.id} onOpen={() => select('report', r.id)}
                    title={r.headline || r.lead_title} sub={`${r.author_name} · approved ${fmtWhen(r.approved_at)}`} />
                ))}
              </Lane>
              <Lane title={`Writing (${by(['writing', 'changes_requested']).length})`}>
                {by(['writing', 'changes_requested']).map(b => <BlogItem key={b.id} b={b} active={blogId === b.id} onOpen={() => select('blog', b.id)} />)}
              </Lane>
              <Lane title={`With reviewers (${by(['in_review']).length})`}>
                {by(['in_review']).map(b => <BlogItem key={b.id} b={b} active={blogId === b.id} onOpen={() => select('blog', b.id)} />)}
              </Lane>
            </>
          )}
          {u && !u.blogs.write && u.blogs.review && (
            <Lane title={`To review (${myReviews.length})`}>
              {myReviews.map(b => <BlogItem key={b.id} b={b} active={blogId === b.id} onOpen={() => select('blog', b.id)} />)}
            </Lane>
          )}
          {u && (u.blogs.write || u.blogs.publish) && (
            <Lane title={`To publish (${by(['reviewed']).length})`}>
              {by(['reviewed']).map(b => <BlogItem key={b.id} b={b} active={blogId === b.id} onOpen={() => select('blog', b.id)} />)}
            </Lane>
          )}
          <Lane title="Published">
            {published.map(b => <BlogItem key={b.id} b={b} active={blogId === b.id} onOpen={() => select('blog', b.id)} />)}
          </Lane>
        </aside>
        <main>
          {u && blogId ? <BlogPane key={blogId} id={blogId} me={u} reviewers={data?.reviewers ?? []} onChanged={load} />
            : u && reportId ? <StartBlog key={reportId} reportId={reportId} me={u} reviewers={data?.reviewers ?? []}
                onCreated={b => { load(); select('blog', b.id) }} />
            : <Empty>{u?.blogs.write ? 'Choose an approved report to write up, or a blog to follow.' : 'Choose a blog.'}</Empty>}
        </main>
      </div>
    </DeskFrame>
  )
}

function Lane({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const empty = !children || (Array.isArray(children) && children.length === 0)
  return (
    <section className="space-y-2">
      <h2 className="text-xs uppercase tracking-widest text-muted-foreground">{title}</h2>
      {empty ? <p className="text-xs text-muted-foreground">{hint ?? 'Nothing here.'}</p> : children}
    </section>
  )
}

function Item({ title, sub, active, onOpen, badge }: { title: string; sub: string; active: boolean; onOpen: () => void; badge?: ReactNode }) {
  return (
    <button type="button" onClick={onOpen}
      className={`w-full text-left hub-card !p-3 hover:shadow-md transition-shadow ${active ? 'ring-2 ring-blue-500' : ''}`}>
      <span className="block text-sm text-foreground font-medium truncate">{title}</span>
      <span className="block text-[11px] text-muted-foreground truncate">{sub}</span>
      {badge && <span className="flex items-center gap-1 mt-1 flex-wrap">{badge}</span>}
    </button>
  )
}

function BlogItem({ b, active, onOpen }: { b: Blog; active: boolean; onOpen: () => void }) {
  const who = b.status === 'in_review' ? b.reviewer_name : b.status === 'published' ? b.publisher_name : b.writer_name
  return (
    <Item title={b.title} sub={`${b.lead_title}${who ? ` · ${who}` : ''}`} active={active} onOpen={onOpen}
      badge={<span className={`hub-badge ${BLOG_STATUS_TONE[b.status]}`}>{BLOG_STATUS_LABEL[b.status]}</span>} />
  )
}

/** Who can review: the named blog reviewers, and the Content Admin themself. */
function ReviewerSelect({ value, onChange, reviewers, me }: { value: string; onChange: (v: string) => void; reviewers: DeskPerson[]; me: DeskUser }) {
  const options = reviewers.some(r => r.id === me.id) ? reviewers : [...reviewers, { id: me.id, name: `${me.name} (me)`, email: '', role: me.role }]
  return (
    <div>
      <label className="hub-label">Blog reviewer</label>
      <select className="hub-input" value={value} onChange={e => onChange(e.target.value)}>
        <option value="">Choose a reviewer…</option>
        {options.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
      </select>
      {reviewers.length === 0 && <p className="text-[11px] text-muted-foreground mt-1">Name the blog reviewers in Desk settings → Blog reviewers & publishers.</p>}
    </div>
  )
}

/** The approved report, as the writer and reviewers see it. */
function SourceReport({ report }: { report: Report }) {
  return (
    <div className="rounded-lg border border-border p-3 space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-sm font-medium text-foreground">From {report.author_name}'s report</h3>
        {report.photo_folder_url && (
          <a href={report.photo_folder_url} target="_blank" rel="noreferrer" className="text-xs text-blue-600 hover:underline inline-flex items-center gap-1">
            <FolderOpen className="w-3.5 h-3.5" /> Photos
          </a>
        )}
      </div>
      <p className="text-sm text-foreground">{report.headline || report.lead_title}</p>
      <p className="text-[11px] text-muted-foreground">{report.lead_title} · {report.domain} · {fmtWhen(report.starts_at)}{report.reviewer_name && ` · approved by ${report.reviewer_name}`}</p>
      <ReportDocLinks report={report} />
      {report.body.trim() && <p className="text-xs text-muted-foreground whitespace-pre-line">{report.body}</p>}
      {report.people.length > 0 && (
        <ul className="text-xs text-muted-foreground list-disc pl-4">
          {report.people.map((p, i) => <li key={i}>{[p.name, p.designation].filter(Boolean).join(', ')}{p.quote && ` — “${p.quote}”`}</li>)}
        </ul>
      )}
    </div>
  )
}

function StartBlog({ reportId, me, reviewers, onCreated }: { reportId: string; me: DeskUser; reviewers: DeskPerson[]; onCreated: (b: Blog) => void }) {
  const [report, setReport] = useState<Report | null>(null)
  const [title, setTitle] = useState('')
  const [docUrl, setDocUrl] = useState('')
  const [reviewer, setReviewer] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    desk.report(reportId).then(r => { setReport(r.report); setTitle(r.report.headline || r.report.lead_title) })
      .catch(e => setError(e instanceof Error ? e.message : 'Report not found.'))
  }, [reportId])

  if (!me.blogs.write) return <Empty>Only the Content Admin writes blogs.</Empty>
  if (!report) return <div className="hub-card text-sm text-muted-foreground">{error ?? 'Loading…'}</div>

  async function create(andSubmit: boolean) {
    setBusy(true); setError(null)
    try {
      let b = await desk.createBlog({ report_id: reportId, title, doc_url: docUrl, reviewer_id: reviewer || null })
      if (andSubmit) b = await desk.submitBlog(b.id)
      onCreated(b)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not start the blog.') } finally { setBusy(false) }
  }

  return (
    <div className="hub-card space-y-4">
      <h2 className="text-lg font-serif text-foreground inline-flex items-center gap-2"><PenLine className="w-4 h-4" /> Write a blog</h2>
      <SourceReport report={report} />
      <div>
        <label className="hub-label">Working title</label>
        <input className="hub-input" value={title} onChange={e => setTitle(e.target.value)} />
      </div>
      <div>
        <label className="hub-label">Blog document link</label>
        <input className="hub-input" type="url" value={docUrl} onChange={e => setDocUrl(e.target.value.trim())} placeholder="https://docs.google.com/document/d/…" />
        <p className="text-[11px] text-muted-foreground mt-1">Write the blog in a Google Doc shared with the team. You can add the link later.</p>
      </div>
      <ReviewerSelect value={reviewer} onChange={setReviewer} reviewers={reviewers} me={me} />
      <div className="flex items-center gap-2 flex-wrap border-t border-border pt-3">
        <button type="button" className={btn.primary} disabled={busy || !docUrl || !reviewer} onClick={() => create(true)}
          title={!docUrl || !reviewer ? 'Add the doc link and a reviewer to send it now' : undefined}>
          <Send className="w-4 h-4" /> Send to reviewer
        </button>
        <button type="button" className={btn.secondary} disabled={busy} onClick={() => create(false)}>Save as writing</button>
        <span className="text-[11px] text-muted-foreground">One report can become more than one blog — come back to start another.</span>
      </div>
      <ErrorLine error={error} />
    </div>
  )
}

function BlogPane({ id, me, reviewers, onChanged }: { id: string; me: DeskUser; reviewers: DeskPerson[]; onChanged: () => void }) {
  const [blog, setBlog] = useState<Blog | null>(null)
  const [report, setReport] = useState<Report | null>(null)
  const [activity, setActivity] = useState<ActivityItem[]>([])
  const [form, setForm] = useState({ title: '', doc_url: '', reviewer_id: '' })
  const [links, setLinks] = useState({ live_url: '', medium_url: '' })
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const [copies, setCopies] = useState<StoredDoc[]>([])
  const [askAi, setAskAi] = useState<AskAiState | null>(null)

  const show = useCallback((b: Blog) => {
    setBlog(b)
    setForm({ title: b.title, doc_url: b.doc_url, reviewer_id: b.reviewer_id ?? '' })
    setLinks({ live_url: b.live_url, medium_url: b.medium_url })
  }, [])

  const loadReport = useCallback((reportId: string, blogId: string) => {
    desk.report(reportId).then(r => {
      setReport(r.report)
      setActivity(r.activity.filter(a => a.detail.blog_id === blogId))
    }).catch(() => undefined)
  }, [])

  /* The versions Nerve kept at each hand-off (sent for review, reviewed, published). */
  const loadCopies = useCallback(() => {
    desk.blogWithCopies(id).then(r => { setCopies(r.documents ?? []); setAskAi(r.ask_ai) }).catch(() => undefined)
  }, [id])

  useEffect(() => {
    desk.blogWithCopies(id).then(r => { show(r.blog); setCopies(r.documents ?? []); setAskAi(r.ask_ai); loadReport(r.blog.report_id, r.blog.id) })
      .catch(e => setError(e instanceof Error ? e.message : 'Blog not found.'))
  }, [id, show, loadReport])
  // A copy is taken a moment after the hand-off; look again while one is on its way.
  const copying = copies.some(d => d.status === 'pending') || (askAi?.status === 'pending' && askAi.configured)
  useEffect(() => {
    if (!copying) return
    const t = window.setTimeout(loadCopies, 6000)
    return () => window.clearTimeout(t)
  }, [copying, copies, askAi, loadCopies])

  if (!blog) return <div className="hub-card text-sm text-muted-foreground">{error ?? 'Loading…'}</div>

  const isAdmin = me.desk_role === 'content_admin'
  const canWrite = me.blogs.write && blog.status !== 'published'
  const canReview = blog.status === 'in_review' && (blog.reviewer_id === me.id || isAdmin)
  const canPublish = blog.status === 'reviewed' && me.blogs.publish
  const dirty = form.title !== blog.title || form.doc_url !== blog.doc_url || form.reviewer_id !== (blog.reviewer_id ?? '')

  async function run(fn: () => Promise<Blog>, done: string) {
    setBusy(true); setError(null); setFlash(null)
    try {
      const b = await fn()
      show(b); setNote(''); setFlash(done); onChanged(); loadReport(b.report_id, b.id); loadCopies()
    } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong.') } finally { setBusy(false) }
  }
  const save = () => desk.updateBlog(blog.id, { title: form.title, doc_url: form.doc_url, reviewer_id: form.reviewer_id || null, version: blog.version })
  async function saveThen(next?: (b: Blog) => Promise<Blog>) {
    const b = dirty ? await save() : blog!
    return next ? next(b) : b
  }

  return (
    <div className="hub-card space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-lg font-serif text-foreground">{blog.title}</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Written by {blog.writer_name ?? '—'}{blog.reviewer_name && ` · reviewer ${blog.reviewer_name}`}{blog.publisher_name && ` · published by ${blog.publisher_name}`}
          </p>
        </div>
        <span className={`hub-badge ${BLOG_STATUS_TONE[blog.status]}`}>{BLOG_STATUS_LABEL[blog.status]}</span>
      </div>

      {flash && <p className="text-sm text-emerald-700 bg-emerald-50 rounded-lg p-2 dark:bg-emerald-950/30 dark:text-emerald-300">{flash}</p>}
      {blog.status === 'changes_requested' && blog.review_note && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200">
          <p className="font-medium">Changes asked for</p>
          <p className="mt-1 whitespace-pre-line">{blog.review_note}</p>
        </div>
      )}

      {blog.status === 'published' && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm space-y-1 dark:bg-emerald-950/30 dark:border-emerald-900">
          <p className="font-medium text-emerald-900 dark:text-emerald-200">Live since {fmtWhen(blog.published_at)}</p>
          <a href={blog.live_url} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline inline-flex items-center gap-1 break-all"><Globe className="w-3.5 h-3.5" /> {blog.live_url}</a>
          {blog.medium_url && <a href={blog.medium_url} target="_blank" rel="noreferrer" className="block text-blue-600 hover:underline text-xs break-all">Medium: {blog.medium_url}</a>}
          <div className="flex items-center gap-2 flex-wrap text-xs text-emerald-900 dark:text-emerald-200 pt-1">
            <Sparkles className="w-3.5 h-3.5" />
            <span>
              {askAi?.status === 'imported' ? `In Ask AI since ${fmtWhen(askAi.imported_at)}: the doc's link and what is in it.`
                : askAi?.status === 'failed' ? `Not in Ask AI. ${askAi.note ?? ''}`
                : askAi ? (askAi.note ?? 'Being added to Ask AI…')
                : 'Not in Ask AI yet.'}
            </span>
            {(me.blogs.write || me.blogs.publish) && (
              <button type="button" className={btn.small} disabled={busy}
                onClick={() => desk.addToAskAi(blog.id).then(s => { setAskAi(s); loadCopies() }).catch(e => setError(e instanceof Error ? e.message : 'Could not add it.'))}>
                {askAi?.status === 'imported' ? 'Fetch the doc again' : askAi?.status === 'failed' ? 'Try again' : 'Add to Ask AI'}
              </button>
            )}
          </div>
        </div>
      )}

      {(blog.doc_url || blog.photo_folder_url) && (
        <div className="flex items-center gap-2 flex-wrap">
          {blog.doc_url && (
            <a href={blog.doc_url} target="_blank" rel="noreferrer" className={btn.secondary}>
              <ExternalLink className="w-4 h-4" /> {blog.status === 'reviewed' || blog.status === 'published' ? 'Open the final blog' : 'Open the blog doc'}
            </a>
          )}
          {blog.photo_folder_url && (
            <a href={blog.photo_folder_url} target="_blank" rel="noreferrer" className={btn.secondary}>
              <FolderOpen className="w-4 h-4" /> Photos
            </a>
          )}
        </div>
      )}

      {canWrite && (
        <div className="rounded-lg border border-border p-3 space-y-3">
          <div>
            <label className="hub-label">Title</label>
            <input className="hub-input" value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} />
          </div>
          <div>
            <label className="hub-label">Blog document link</label>
            <input className="hub-input" type="url" value={form.doc_url} onChange={e => setForm(f => ({ ...f, doc_url: e.target.value.trim() }))} placeholder="https://docs.google.com/document/d/…" />
          </div>
          <ReviewerSelect value={form.reviewer_id} onChange={v => setForm(f => ({ ...f, reviewer_id: v }))} reviewers={reviewers} me={me} />
          <div className="flex items-center gap-2 flex-wrap">
            {(blog.status === 'writing' || blog.status === 'changes_requested') && (
              <button type="button" className={btn.primary} disabled={busy || !form.doc_url || !form.reviewer_id}
                onClick={() => run(() => saveThen(b => desk.submitBlog(b.id)), 'Sent to the reviewer.')}>
                <Send className="w-4 h-4" /> {blog.status === 'changes_requested' ? 'Send back for review' : 'Send to reviewer'}
              </button>
            )}
            {isAdmin && blog.status !== 'reviewed' && (
              <button type="button" className={btn.secondary} disabled={busy || !form.doc_url}
                title="The blog is final: send it straight to the publisher"
                onClick={() => run(() => saveThen(b => desk.passBlog(b.id)), 'Passed to the publisher.')}>
                <CheckCircle2 className="w-4 h-4" /> Pass to publisher{blog.status === 'in_review' ? '' : ' (no review)'}
              </button>
            )}
            <button type="button" className={btn.secondary} disabled={busy || !dirty} onClick={() => run(save, 'Saved.')}>Save</button>
            <button type="button" className="text-[11px] text-rose-600 hover:underline inline-flex items-center gap-1 ml-auto" disabled={busy}
              onClick={async () => {
                if (!confirm(`Remove the blog “${blog.title}”? The report stays approved.`)) return
                await desk.deleteBlog(blog.id).then(() => { onChanged(); window.history.back() }).catch(e => setError(e instanceof Error ? e.message : 'Could not remove it.'))
              }}>
              <Trash2 className="w-3 h-3" /> Remove
            </button>
          </div>
        </div>
      )}

      {canReview && (
        <div className="rounded-lg border border-violet-200 p-3 space-y-2 dark:border-violet-900">
          <h3 className="text-sm font-medium text-foreground">Your review</h3>
          <p className="text-[11px] text-muted-foreground">Read the blog doc. Leave suggestions in the doc itself; pass it on when it's ready, or send it back with a note.</p>
          <div className="flex items-center gap-2 flex-wrap">
            <button type="button" className={btn.primary} disabled={busy} onClick={() => run(() => desk.approveBlog(blog.id), 'Reviewed — the publisher has been told.')}>
              <CheckCircle2 className="w-4 h-4" /> Reviewed — pass to publisher
            </button>
          </div>
          <SendBack note={note} setNote={setNote} busy={busy} onSend={() => run(() => desk.sendBackBlog(blog.id, note), 'Sent back to the writer.')} />
        </div>
      )}

      {canPublish && (
        <div className="rounded-lg border border-blue-200 p-3 space-y-2 dark:border-blue-900">
          <h3 className="text-sm font-medium text-foreground">Publish</h3>
          <div>
            <label className="hub-label">Live link</label>
            <input className="hub-input" type="url" value={links.live_url} onChange={e => setLinks(l => ({ ...l, live_url: e.target.value.trim() }))} placeholder="https://paruluniversity.ac.in/blog/…" />
          </div>
          <div>
            <label className="hub-label">Medium link (optional)</label>
            <input className="hub-input" type="url" value={links.medium_url} onChange={e => setLinks(l => ({ ...l, medium_url: e.target.value.trim() }))} placeholder="https://medium.com/…" />
          </div>
          <button type="button" className={btn.primary} disabled={busy || !links.live_url}
            onClick={() => run(() => desk.publishBlog(blog.id, links.live_url, links.medium_url), 'Published — the writer, reviewer and reporter have been told.')}>
            <Globe className="w-4 h-4" /> Mark published
          </button>
          <SendBack note={note} setNote={setNote} busy={busy} label="Return to the writer"
            onSend={() => run(() => desk.sendBackBlog(blog.id, note), 'Returned to the writer.')} />
        </div>
      )}

      {blog.status === 'published' && me.blogs.publish && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">Correct the links</summary>
          <div className="mt-2 space-y-2">
            <input className="hub-input" type="url" value={links.live_url} onChange={e => setLinks(l => ({ ...l, live_url: e.target.value.trim() }))} />
            <input className="hub-input" type="url" value={links.medium_url} onChange={e => setLinks(l => ({ ...l, medium_url: e.target.value.trim() }))} placeholder="Medium link (optional)" />
            <button type="button" className={btn.small} disabled={busy || !links.live_url}
              onClick={() => run(() => desk.updateBlog(blog.id, { ...links, version: blog.version }), 'Links updated.')}>Save links</button>
          </div>
        </details>
      )}

      <ErrorLine error={error} />
      {copies.length > 0 && (
        <div className="border-t border-border pt-3">
          <h3 className="text-xs uppercase tracking-widest text-muted-foreground mb-1">Kept in Nerve</h3>
          <p className="text-[11px] text-muted-foreground">A copy of the blog at each hand-off — it stays here even if the doc is changed or unshared later.</p>
          <DocChips docs={copies} onRetry={me.manager ? d => { desk.retryDoc(d.id).then(loadCopies).catch(() => undefined) } : undefined} />
        </div>
      )}
      {report && <SourceReport report={report} />}

      {activity.length > 0 && (
        <div className="border-t border-border pt-3">
          <h3 className="text-xs uppercase tracking-widest text-muted-foreground mb-2">History</h3>
          <ul className="space-y-1">
            {activity.map(a => (
              <li key={a.id} className="text-xs text-muted-foreground"><span className="text-foreground">{a.actor_name ?? 'Nerve'}</span> {activityText(a.action, a.detail)} · {fmtWhen(a.at)}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function SendBack({ note, setNote, busy, onSend, label = 'Send back to the writer' }: {
  note: string; setNote: (s: string) => void; busy: boolean; onSend: () => void; label?: string
}) {
  return (
    <div className="space-y-1.5">
      <textarea className="hub-input min-h-16" value={note} onChange={e => setNote(e.target.value)} placeholder="What needs changing — the writer sees this note." />
      <button type="button" className={btn.secondary} disabled={busy || note.trim().length < 5} onClick={onSend}>
        <Undo2 className="w-4 h-4" /> {label}
      </button>
    </div>
  )
}
