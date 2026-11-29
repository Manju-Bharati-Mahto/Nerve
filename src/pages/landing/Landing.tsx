/**
 * Nerve — public landing page.
 *
 * A self-contained marketing page in its own visual language (see landing.css),
 * modelled on the DOSS Operations Cloud site's structure and feel but written
 * from scratch for Nerve — Parul University's unified operations platform. The
 * whole page is a centred "screen" floating over a warm studio background; it
 * alternates near-black tech panels with warm stone editorial panels, on strict
 * hairline grids, labelled in uppercase monospace, with isometric wireframes and
 * a royal-blue accent. Everything is scoped to `.nrv`.
 *
 * Shown at `/` to logged-out visitors (App RootRoute); logged-in users go to
 * their dashboard. Content is honest: Nerve is internal (no public sign-up), so
 * there are no fabricated customers, logos, metrics or testimonials.
 */
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ClipboardList, Award, Boxes, FileCheck2, ReceiptText, Images, KanbanSquare,
  Megaphone, Clapperboard, Send, BarChart3, Sparkles, CalendarDays, Newspaper,
  Download, ArrowRight, ArrowUpRight, Menu, X, Search, SlidersHorizontal, Settings2,
} from 'lucide-react'
import './landing.css'

/* ── Scroll reveal ───────────────────────────────────────────────────────── */
function useReveal() {
  useEffect(() => {
    const els = Array.from(document.querySelectorAll('.nrv [data-reveal]'))
    if (!('IntersectionObserver' in window) || els.length === 0) { els.forEach(e => e.classList.add('in')); return }
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) } }), { threshold: 0.15, rootMargin: '0px 0px -8% 0px' })
    els.forEach(e => io.observe(e))
    return () => io.disconnect()
  }, [])
}

/* ── Count-up stat ───────────────────────────────────────────────────────── */
function Stat({ to, suffix = '', label }: { to: number; suffix?: string; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    const el = ref.current; if (!el) return
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return
      io.disconnect()
      const dur = 1100, t0 = performance.now()
      const tick = (t: number) => { const p = Math.min(1, (t - t0) / dur); setN(Math.round((1 - Math.pow(1 - p, 3)) * to)); if (p < 1) requestAnimationFrame(tick) }
      requestAnimationFrame(tick)
    }, { threshold: 0.5 })
    io.observe(el); return () => io.disconnect()
  }, [to])
  return (
    <div ref={ref}>
      <div className="nrv-display" style={{ fontSize: 'clamp(38px,5.5vw,62px)', fontWeight: 600 }}>{n}{suffix}</div>
      <div className="nrv-mono" style={{ fontSize: 11, color: 'var(--mut-l)', marginTop: 8 }}>{label}</div>
    </div>
  )
}

function Wordmark({ onDark = true, size = 19 }: { onDark?: boolean; size?: number }) {
  return (
    <span className="nrv-display" style={{ display: 'inline-flex', alignItems: 'center', gap: 10, fontWeight: 700, fontSize: size, letterSpacing: '-0.01em', color: onDark ? 'var(--fg-d)' : 'var(--fg-l)' }}>
      <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
        <path d="M3 13 L10 3 L13 3 L6 13 Z" fill="var(--accent)" />
        <path d="M8 17 L15 7 L18 7 L11 17 Z" fill={onDark ? 'rgba(244,241,235,.85)' : 'var(--fg-l)'} />
      </svg>
      NERVE
    </span>
  )
}

/* ── Glossy isometric renderer ───────────────────────────────────────────── */
/* [top-light, top-dark, left-light, left-dark, right-light, right-dark] */
const ISO_SETS: Record<string, [string, string, string, string, string, string]> = {
  blue:   ['#8198FF', '#3E5EF2', '#3E58E8', '#2742C4', '#2A44BE', '#152780'],
  yellow: ['#FBDC7C', '#F0BE45', '#E3AE33', '#C89A2E', '#C8932B', '#99701A'],
  red:    ['#F6948A', '#E8584C', '#D74A40', '#B83A30', '#B5362C', '#842620'],
  dark:   ['#2B2621', '#17130F', '#191510', '#0F0D0A', '#120F0B', '#070605'],
  plat:   ['#F5F2EC', '#E7E3DB', '#DCD7CD', '#CBC5B8', '#CFC9BC', '#B6AF9F'],
}
function IsoDefs() {
  return (
    <defs>
      {Object.entries(ISO_SETS).map(([k, c]) => (
        <g key={k}>
          <linearGradient id={`top-${k}`} x1="0" y1="0" x2="0.85" y2="1"><stop offset="0" stopColor={c[0]} /><stop offset="1" stopColor={c[1]} /></linearGradient>
          <linearGradient id={`lft-${k}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={c[2]} /><stop offset="1" stopColor={c[3]} /></linearGradient>
          <linearGradient id={`rgt-${k}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={c[4]} /><stop offset="1" stopColor={c[5]} /></linearGradient>
        </g>
      ))}
      <linearGradient id="iso-gloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0.55" /><stop offset="0.65" stopColor="#fff" stopOpacity="0" /></linearGradient>
      <filter id="iso-sh" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="6" /></filter>
    </defs>
  )
}
/* One glossy isometric cube; (cx, topY) = top vertex, w = half-width, h = face height. */
function isoCube(key: string, cx: number, topY: number, w: number, h: number, k: string,
  opts: { label?: string; labelColor?: string; shadow?: boolean } = {}) {
  const my = topY + w * 0.5, by = topY + w, ld = my + h, bd = by + h
  const st = 'rgba(0,0,0,.26)'
  return (
    <g key={key}>
      {opts.shadow !== false && <ellipse cx={cx} cy={bd + 7} rx={w * 1.12} ry={w * 0.4} fill="#000" opacity="0.3" filter="url(#iso-sh)" />}
      <path d={`M${cx},${by} L${cx + w},${my} L${cx + w},${ld} L${cx},${bd} Z`} fill={`url(#rgt-${k})`} stroke={st} strokeWidth="1" strokeLinejoin="round" />
      <path d={`M${cx - w},${my} L${cx},${by} L${cx},${bd} L${cx - w},${ld} Z`} fill={`url(#lft-${k})`} stroke={st} strokeWidth="1" strokeLinejoin="round" />
      <path d={`M${cx},${topY} L${cx + w},${my} L${cx},${by} L${cx - w},${my} Z`} fill={`url(#top-${k})`} stroke={st} strokeWidth="1" strokeLinejoin="round" />
      <path d={`M${cx},${topY} L${cx + w * 0.5},${topY + w * 0.25} L${cx},${topY + w * 0.5} L${cx - w * 0.5},${topY + w * 0.25} Z`} fill="url(#iso-gloss)" opacity="0.5" />
      {opts.label && <text x={cx + w * 0.42} y={my + h * 0.64} textAnchor="middle" style={{ fontSize: Math.max(6, w * 0.19), fontWeight: 700, fill: opts.labelColor ?? '#fff', fontFamily: 'var(--font-mono)', letterSpacing: '.03em' }}>{opts.label}</text>}
    </g>
  )
}

/* ── Hero: glossy royal-blue block floating over a reflective glow ───────── */
function WireGlobe() {
  return (
    <svg viewBox="0 0 420 420" width="100%" height="100%" aria-hidden="true" style={{ overflow: 'visible' }}>
      <IsoDefs />
      <g className="nrv-spin-slow" style={{ transformOrigin: '210px 232px' }}>
        <ellipse cx="210" cy="232" rx="168" ry="62" className="nrv-wire" strokeWidth="1" opacity="0.22" />
        <ellipse cx="210" cy="232" rx="168" ry="62" className="nrv-wire" strokeWidth="1" opacity="0.22" transform="rotate(60 210 232)" />
        <ellipse cx="210" cy="232" rx="168" ry="62" className="nrv-wire" strokeWidth="1" opacity="0.22" transform="rotate(120 210 232)" />
      </g>
      <ellipse cx="210" cy="306" rx="132" ry="34" fill="var(--accent)" opacity="0.22" filter="url(#iso-sh)" />
      <g className="nrv-float">{isoCube('hero', 210, 118, 88, 72, 'blue', { label: 'NERVE' })}</g>
      <g className="nrv-float" style={{ animationDelay: '1.2s' }}>{isoCube('s1', 334, 148, 22, 18, 'blue', { shadow: false })}</g>
      <g className="nrv-float" style={{ animationDelay: '2s' }}>{isoCube('s2', 92, 252, 18, 15, 'blue', { shadow: false })}</g>
      <circle cx="334" cy="150" r="3" className="nrv-glow-dot" />
      <circle cx="92" cy="254" r="3" className="nrv-glow-dot" style={{ animationDelay: '1.4s' }} />
    </svg>
  )
}

/* ── Module rail: glowing cube + orbiting node pills (per module) ────────── */
function ModuleOrbit({ code, nodes }: { code: string; nodes: string[] }) {
  return (
    <div key={code} className="nrv-fade" style={{ position: 'relative', width: '100%', aspectRatio: '1 / 1' }}>
      <svg viewBox="0 0 400 400" width="100%" height="100%" aria-hidden="true" style={{ position: 'absolute', inset: 0 }}>
        <IsoDefs />
        <g transform="translate(200,212)">
          <ellipse rx="170" ry="78" className="nrv-wire" strokeWidth="1" opacity="0.25" />
          <ellipse rx="170" ry="78" className="nrv-wire" strokeWidth="1" opacity="0.25" transform="rotate(60)" />
          <ellipse rx="170" ry="78" className="nrv-wire" strokeWidth="1" opacity="0.25" transform="rotate(120)" />
        </g>
        <ellipse cx="200" cy="296" rx="70" ry="20" fill="var(--accent)" opacity="0.22" filter="url(#iso-sh)" />
        <g className="nrv-float">{isoCube('mc', 200, 150, 60, 52, 'blue', { label: code })}</g>
      </svg>
      {/* node pills around the orbit */}
      {nodes.map((label, i) => {
        const ang = (i / nodes.length) * Math.PI * 2 - Math.PI / 2
        const left = 50 + Math.cos(ang) * 42
        const top = 50 + Math.sin(ang) * 40
        return (
          <span key={label} className="nrv-node-pill" style={{ left: `${left}%`, top: `${top}%`, animationDelay: `${0.15 + i * 0.1}s` }}>
            <span className="nrv-node-dot" />{label}
          </span>
        )
      })}
    </div>
  )
}

/* ── "Streamline" — three numbered wireframe cubes ───────────────────────── */
function StreamlineIso() {
  const cubes = [['01', 'Daily work'], ['02', 'Shared data'], ['03', 'Governance']]
  return (
    <svg viewBox="0 0 460 300" width="100%" height="100%" aria-hidden="true">
      <line x1="230" y1="18" x2="230" y2="282" className="nrv-wire" strokeWidth="1" opacity="0.3" />
      <g transform="translate(214,8)">
        <path d="M0,10 L16,0 L32,10 L16,20 Z" className="nrv-wire-accent" strokeWidth="1.4" />
      </g>
      {cubes.map(([num, label], i) => {
        const x = 230 + (i === 1 ? -120 : i === 2 ? 0 : 120)
        const y = 70 + i * 62
        return (
          <g key={num} transform={`translate(${x - 34},${y})`}>
            <path d="M0,20 L34,0 L68,20 L34,40 Z" className="nrv-wire" strokeWidth="1.3" />
            <path d="M0,20 L0,58 L34,78 L34,40 Z" className="nrv-wire" strokeWidth="1.3" opacity="0.8" />
            <path d="M68,20 L68,58 L34,78 L34,40 Z" className="nrv-wire" strokeWidth="1.3" opacity="0.6" />
            <g transform="translate(70,30)">
              <rect x="0" y="0" width="12" height="9" fill="#fff" />
              <text x="6" y="7" textAnchor="middle" style={{ fontSize: 7, fontWeight: 700, fill: '#000', fontFamily: 'var(--font-mono)' }}>{num}</text>
              <rect x="0" y="10" width={label.length * 6.1 + 6} height="10" fill="#fff" />
              <text x="4" y="18" style={{ fontSize: 8, fill: '#000', fontFamily: 'var(--font-mono)' }}>{label}</text>
            </g>
          </g>
        )
      })}
    </svg>
  )
}

/* ── Department scene: glossy colored blocks on a rendered NERVE platform ── */
function DeptIso({ blocks, tags }: { blocks: [string, string][]; tags: string[] }) {
  const keys = ['yellow', 'blue', 'red']
  const lblC = ['#1A1511', '#fff', '#fff']
  const pos: [number, number][] = [[202, 156], [262, 140], [322, 124]]
  return (
    <svg key={blocks.map(b => b[0]).join()} viewBox="0 0 520 380" width="100%" height="100%" aria-hidden="true" className="nrv-fade">
      <IsoDefs />
      {/* platform */}
      {isoCube('base', 262, 186, 150, 18, 'plat')}
      <circle cx="140" cy="300" r="4" fill="#0B0807" />
      <text x="152" y="304" className="nrv-mono" style={{ fontSize: 11, fill: '#3A352F', fontWeight: 700 }}>NERVE</text>
      {/* colored cubes on the platform */}
      {blocks.slice(0, 3).map(([label], i) => isoCube(`c${i}`, pos[i][0], pos[i][1], 40, 42, keys[i], { label, labelColor: lblC[i] }))}
      {/* connector tags */}
      {tags.slice(0, 2).map((t, i) => {
        const tp = i === 0 ? [242, 54] : [372, 44]
        const to = i === 0 ? pos[0] : pos[2]
        const w = t.length * 5.4 + 16
        return (
          <g key={t}>
            <path d={`M${to[0]},${to[1]} L${tp[0] + w / 2},${tp[1] + 22}`} stroke="#0B0807" strokeWidth="1" opacity="0.45" />
            <rect x={tp[0]} y={tp[1]} width={w} height="22" rx="3" fill="#0B0807" />
            <text x={tp[0] + w / 2} y={tp[1] + 14} textAnchor="middle" className="nrv-mono" style={{ fontSize: 8, fill: '#fff' }}>{t}</text>
          </g>
        )
      })}
    </svg>
  )
}

/* ── Data ────────────────────────────────────────────────────────────────── */
const NAV = [{ label: 'Platform', href: '#platform' }, { label: 'Modules', href: '#modules' }, { label: 'Departments', href: '#departments' }, { label: 'Security', href: '#security' }]

const CAPS = [['Report', 'your day'], ['Approve', 'what ships'], ['Track', 'every asset'], ['Publish', 'at scale'], ['Measure', 'what matters'], ['Ask', 'your knowledge base']]

const SHEET: [string, string, string, string, string, string, string][] = [
  ['NRV-1042', 'Brochure — Conference', 'Design', 'Design team', 'In review', 'amber', '—'],
  ['NRV-1043', 'Frame · F-220', 'Branding', 'Inventory', 'Allocated', 'blue', '1'],
  ['NRV-1044', 'Reel · ICCSUMIT', 'Outreach', 'Editor', 'Pending', 'grey', '—'],
  ['NRV-1045', 'Quotation · Q-88', 'BrandOps', 'Manager', 'Approved', 'green', '₹42,000'],
  ['NRV-1046', 'Daily report', 'Content', 'J.P.', 'Filed', 'green', '2.5 h'],
  ['NRV-1047', 'Campaign · CRITICONN', 'Outreach', 'Publisher', 'Queued', 'blue', '12'],
  ['NRV-1048', 'Newsletter · July', 'Media', 'Media team', 'Draft', 'grey', '—'],
  ['NRV-1049', 'KRA · Q2 review', 'Branding', 'Admin', 'Scored', 'green', '4.6'],
]

const DIFF: [string, string, string][] = [
  ['Department-shaped, not one-size-fits-all',
    'Every team keeps its own way of working.',
    'Branding, Design, Outreach, Media and Content each get their own tabs, roles and workflow — frame inventory and quotations for one, a Kanban and gallery for another, a governed publishing queue for a third — all inside one workspace, on one login.'],
  ['Granted centrally, enforced everywhere',
    'Access is a decision, not a maintenance chore.',
    'A Super Admin grants roles and per-tab capabilities; Nerve enforces them on every action. People see exactly the departments, tabs and records they should — and, for outreach, only the states they cover — with nothing shared further than it should be.'],
  ['More signal, less busywork',
    'The work moves instead of the spreadsheets.',
    'Daily reports, KRAs, approvals, inventory and analytics live together, so a report takes two minutes with a timer, an approval is one click with the context attached, and the numbers people act on come from the same source the work is logged in.'],
]

const STATS = [{ to: 6, suffix: '+', label: 'Departments, one login' }, { to: 15, suffix: '+', label: 'Modules in the workspace' }, { to: 100, suffix: '%', label: 'Role-scoped access' }]

const WALK = [
  { code: 'WRK', name: 'Workspace', head: 'Run the day-to-day in one place.', body: 'The operations core: daily reports with a built-in timer, KRA scoring, task and project hand-offs, and approvals — each attributed, each tracked, each landing where the next person expects it.', nodes: ['DAILY REPORT', 'KRA', 'TASKS', 'APPROVALS', 'PROJECTS', 'TEAM'], link: 'Explore Workspace' },
  { code: 'KNW', name: 'Knowledge', head: 'One record for every asset and document.', body: 'The data layer: frame inventory, allocations and returns, branding requests and quotations, plus the knowledge base you upload documents into — unified into one adaptive model the rest of the workspace reads from.', nodes: ['DOCUMENTS', 'INVENTORY', 'REQUESTS', 'QUOTATIONS', 'UPLOADS', 'RECORDS'], link: 'Explore Knowledge' },
  { code: 'INS', name: 'Insights', head: 'Turn live work into decisions.', body: 'Dashboards and analytics built on the same operational data people log into — campaign progress scoped to a viewer’s states, page and reach metrics, exports, and one-click newsletters generated from the knowledge base.', nodes: ['DASHBOARDS', 'ANALYTICS', 'NEWSLETTERS', 'EXPORTS', 'REACH', 'KPIS'], link: 'Explore Insights' },
  { code: 'ASK', name: 'Ask AI', head: 'Answers grounded in your own files.', body: 'The copilot: ask a question and get an answer built from your uploaded documents with the exact source cited — PDFs and web links you can open — so the knowledge base does the reading and your team does the deciding.', nodes: ['QUESTIONS', 'ANSWERS', 'SOURCES', 'SUMMARIES', 'CHAT', 'RAG'], link: 'Explore Ask AI' },
]

const MODULES: [string, React.ElementType][] = [
  ['Daily Reports', ClipboardList], ['KRA Management', Award], ['Frame Inventory', Boxes], ['Branding Requests', FileCheck2], ['Quotations', ReceiptText],
  ['Design Gallery', Images], ['Kanban Board', KanbanSquare], ['Outreach Campaigns', Megaphone], ['Video Workflow', Clapperboard], ['Publishing Queue', Send],
  ['Analytics', BarChart3], ['Ask AI', Sparkles], ['Newsletters', Newspaper], ['Leave & Calendar', CalendarDays], ['Data Exports', Download],
]

const DEPARTMENTS = [
  { k: 'Branding', line: 'Frame inventory, allocations, branding requests and quotations — the full BrandOps pipeline with a clean audit trail, plus daily reports and KRAs.', blocks: [['INVENTORY', ''], ['REQUESTS', ''], ['QUOTES', '']] as [string, string][], tags: ['FRAME RETURNS', 'KRA SCORING'] },
  { k: 'Design', line: 'A shared gallery and a Kanban that moves work forward, with project hand-offs that land straight in designers’ daily reports.', blocks: [['GALLERY', ''], ['KANBAN', ''], ['BRIEFS', '']] as [string, string][], tags: ['PROJECT HANDOFF', 'REVIEW'] },
  { k: 'Outreach', line: 'Creator campaigns, the video workflow and a state-scoped publishing queue — review against the publishing page, release under control.', blocks: [['CAMPAIGNS', ''], ['PAGES', ''], ['QUEUE', '']] as [string, string][], tags: ['STATE SCOPE', 'PUBLISH'] },
  { k: 'Media', line: 'Media operations and deliverables organised by project and tracked to delivery, inside the same workspace as every other team.', blocks: [['PROJECTS', ''], ['DELIVER', ''], ['ASSETS', '']] as [string, string][], tags: ['TRACKING', 'HANDOFF'] },
  { k: 'SMC', line: 'Social performance and tracking brought together, so the numbers people act on live beside the work they came from.', blocks: [['POSTS', ''], ['REACH', ''], ['TRACK', '']] as [string, string][], tags: ['METRICS', 'SYNC'] },
  { k: 'Content', line: 'Content operations with the dashboards, approvals and daily reporting every team at Parul shares.', blocks: [['DRAFTS', ''], ['APPROVE', ''], ['REPORT', '']] as [string, string][], tags: ['APPROVALS', 'KRA'] },
]

/* ── Page ────────────────────────────────────────────────────────────────── */
export default function Landing() {
  useReveal()
  const [scrolled, setScrolled] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [activeStep, setActiveStep] = useState(0)
  const [dept, setDept] = useState(0)
  const deptHover = useRef(false)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24)
    onScroll(); window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    const steps = Array.from(document.querySelectorAll<HTMLElement>('[data-step]'))
    if (!steps.length) return
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) setActiveStep(Number((e.target as HTMLElement).dataset.step)) }), { threshold: 0.6 })
    steps.forEach(s => io.observe(s)); return () => io.disconnect()
  }, [])

  useEffect(() => {
    const id = window.setInterval(() => { if (!deptHover.current) setDept(d => (d + 1) % DEPARTMENTS.length) }, 3400)
    return () => window.clearInterval(id)
  }, [])

  return (
    <div className="nrv">
      <div className="nrv-bg" aria-hidden="true" />
      <div className="nrv-corner nrv-corner-tl" aria-hidden="true">NERVE<br />WORKSPACE EVOLVED<br />UNIFIED OPERATIONS PLATFORM</div>
      <div className="nrv-corner nrv-corner-tr" aria-hidden="true">PARUL UNIVERSITY</div>

      {/* ── Nav ─────────────────────────────────────────────────────────── */}
      <header style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 50, transition: 'background .3s, border-color .3s, backdrop-filter .3s', background: scrolled ? 'rgba(11,8,7,.82)' : 'transparent', backdropFilter: scrolled ? 'blur(10px)' : 'none', borderBottom: `1px solid ${scrolled ? 'var(--line-d)' : 'transparent'}` }}>
        <div style={{ maxWidth: 'var(--maxw)', marginInline: 'auto', height: 64, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 20, paddingInline: 'clamp(20px,4vw,52px)' }}>
          <Wordmark />
          <nav className="nrv-navlinks" style={{ display: 'flex', alignItems: 'center', gap: 26 }}>
            {NAV.map(n => <a key={n.href} href={n.href} className="nrv-mono" style={{ fontSize: 11, color: scrolled ? 'var(--mut-d)' : '#3A352F' }}>{n.label}</a>)}
          </nav>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <Link to="/login" className="nrv-mono nrv-signin" style={{ fontSize: 11, color: scrolled ? 'var(--fg-d)' : '#1A1511', textDecoration: 'none' }}>Sign in</Link>
            <Link to="/contact" className="nrv-btn nrv-btn-primary">Request access</Link>
            <button className="nrv-menu-btn" aria-label="Menu" onClick={() => setMenuOpen(o => !o)} style={{ background: 'none', border: 0, color: scrolled ? 'var(--fg-d)' : '#1A1511', cursor: 'pointer' }}>{menuOpen ? <X size={20} /> : <Menu size={20} />}</button>
          </div>
        </div>
        {menuOpen && (
          <div className="nrv-mobile-menu nrv-dark" style={{ borderTop: '1px solid var(--line-d)', padding: '14px 0 20px' }}>
            <div style={{ maxWidth: 'var(--maxw)', marginInline: 'auto', paddingInline: 'clamp(20px,4vw,52px)', display: 'flex', flexDirection: 'column', gap: 14 }}>
              {NAV.map(n => <a key={n.href} href={n.href} onClick={() => setMenuOpen(false)} className="nrv-mono" style={{ fontSize: 13, color: 'var(--fg-d)' }}>{n.label}</a>)}
              <Link to="/login" onClick={() => setMenuOpen(false)} className="nrv-mono" style={{ fontSize: 13, color: 'var(--fg-d)', borderTop: '1px solid var(--line-d)', paddingTop: 14 }}>Sign in</Link>
            </div>
          </div>
        )}
      </header>

      {/* ── The stage (centred screen) ──────────────────────────────────── */}
      <div className="nrv-stage">

        {/* Hero (dark) */}
        <section className="nrv-dark nrv-grid-bg-d" style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', paddingTop: 64, overflow: 'hidden' }}>
          <div className="nrv-wrap nrv-hero" style={{ flex: 1, display: 'grid', gridTemplateColumns: '1.1fr 0.9fr', alignItems: 'center', gap: 40, paddingBlock: 'clamp(40px,8vh,88px)' }}>
            <div>
              <div data-reveal className="nrv-eyebrow" style={{ marginBottom: 22 }}>Unified operations platform</div>
              <h1 data-reveal data-delay="1" className="nrv-display" style={{ fontSize: 'clamp(36px,5.4vw,72px)', fontWeight: 500, maxWidth: 680 }}>Nerve is where Parul’s creative work actually runs.</h1>
              <p data-reveal data-delay="2" style={{ marginTop: 24, maxWidth: 480, color: 'var(--mut-d)', fontSize: 'clamp(15px,1.3vw,17px)', lineHeight: 1.6 }}>One platform for branding, design, outreach and media — daily reports, approvals, inventory and an AI knowledge hub, unified across every team and scoped to every role.</p>
              <div data-reveal data-delay="3" style={{ marginTop: 32, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                <Link to="/contact" className="nrv-btn nrv-btn-primary">Request access <ArrowRight size={14} /></Link>
                <a href="#platform" className="nrv-btn nrv-btn-ghost-d">See the platform</a>
              </div>
            </div>
            <div data-reveal data-delay="2" className="nrv-hero-art" style={{ aspectRatio: '1 / 1', maxWidth: 440, marginInline: 'auto', width: '100%' }}><WireGlobe /></div>
          </div>
          <div className="nrv-wrap" data-reveal data-delay="3">
            <div className="nrv-cap-grid" style={{ borderTop: '1px solid var(--line-d2)', paddingTop: 18, paddingBottom: 26, gap: 14 }}>
              {CAPS.map(([a, b], i) => (
                <div key={i} style={{ paddingRight: 10 }}>
                  <div className="nrv-display" style={{ fontSize: 15, fontWeight: 600 }}>{a}</div>
                  <div className="nrv-mono" style={{ fontSize: 9.5, color: 'var(--mut-d)', marginTop: 4 }}>{b}</div>
                  <div style={{ height: 2, width: 26, background: 'var(--accent)', marginTop: 10 }} />
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Pinned capability bar + records sheet (light) */}
        <section className="nrv-light">
          <div className="nrv-pinbar">
            <div className="nrv-wrap" style={{ paddingInline: 0 }}>
              <div className="nrv-pinbar-track nrv-cap-grid">
                {CAPS.map(([a, b], i) => (
                  <div key={i}><div className="nrv-display" style={{ fontSize: 12, fontWeight: 600 }}>{a}</div><div className="nrv-mono" style={{ fontSize: 8.5, color: 'var(--mut-l)', marginTop: 2 }}>{b}</div></div>
                ))}
              </div>
            </div>
          </div>
          <div className="nrv-wrap" style={{ paddingBlock: 'clamp(52px,8vh,100px)' }}>
            <div data-reveal className="nrv-eyebrow" style={{ marginBottom: 16 }}>One workspace, every record</div>
            <h2 data-reveal data-delay="1" className="nrv-display" style={{ fontSize: 'clamp(24px,3.4vw,44px)', fontWeight: 500, maxWidth: 720, marginBottom: 'clamp(28px,4vh,44px)' }}>Watch your operations assemble in one place.</h2>
            <div data-reveal className="nrv-sheet" style={{ border: '1px solid var(--line-l2)', background: 'var(--paper)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '13px 18px', borderBottom: '1px solid var(--line-l2)' }}>
                <Settings2 size={15} style={{ color: 'var(--mut-l)' }} />
                <span className="nrv-mono" style={{ fontSize: 11, color: 'var(--fg-l)' }}>All records</span>
                <span style={{ flex: 1 }} />
                {[['Search', Search], ['Filter', SlidersHorizontal]].map(([t, I]) => { const Ic = I as React.ElementType; return <span key={t as string} className="nrv-mono" style={{ fontSize: 10, color: 'var(--mut-l)', border: '1px solid var(--line-l2)', padding: '5px 10px', borderRadius: 2, display: 'inline-flex', alignItems: 'center', gap: 6 }}><Ic size={12} />{t as string}</span> })}
              </div>
              <div style={{ overflowX: 'auto' }}>
                <div style={{ minWidth: 640 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '0.9fr 1.6fr 1fr 1fr 1fr 0.8fr', padding: '10px 18px', borderBottom: '1px solid var(--line-l2)', background: 'var(--paper-2)' }}>
                    {['Ref', 'Item', 'Department', 'Owner', 'Status', 'Value'].map(h => <span key={h} className="nrv-mono" style={{ fontSize: 9.5, color: 'var(--mut-l)' }}>{h}</span>)}
                  </div>
                  {SHEET.map((r, i) => (
                    <div key={i} className="nrv-sheet-row" style={{ display: 'grid', gridTemplateColumns: '0.9fr 1.6fr 1fr 1fr 1fr 0.8fr', alignItems: 'center', padding: '12px 18px', borderBottom: i < SHEET.length - 1 ? '1px solid var(--line-l)' : 'none', transitionDelay: `${0.1 + i * 0.09}s` }}>
                      <span className="nrv-mono" style={{ fontSize: 11, color: 'var(--mut-l)' }}>{r[0]}</span>
                      <span className="nrv-display" style={{ fontSize: 13.5, fontWeight: 500 }}>{r[1]}</span>
                      <span className="nrv-cell-val" style={{ fontSize: 13, color: 'var(--mut-l)', transitionDelay: `${0.26 + i * 0.09}s` }}>{r[2]}</span>
                      <span className="nrv-cell-val" style={{ fontSize: 13, color: 'var(--mut-l)', transitionDelay: `${0.32 + i * 0.09}s` }}>{r[3]}</span>
                      <span className="nrv-cell-val" style={{ transitionDelay: `${0.38 + i * 0.09}s` }}><span className={`nrv-pill nrv-pill-${r[5]}`}>{r[4]}</span></span>
                      <span className="nrv-cell-val nrv-mono" style={{ fontSize: 12, color: 'var(--fg-l)', transitionDelay: `${0.44 + i * 0.09}s` }}>{r[6]}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 18px', borderTop: '1px solid var(--line-l2)' }}>
                <span className="nrv-mono" style={{ fontSize: 10, color: 'var(--mut-l)' }}>+ Add record</span>
                <span className="nrv-mono" style={{ fontSize: 10, color: 'var(--mut-l)' }}>Live across every team</span>
              </div>
            </div>
          </div>
        </section>

        {/* Editorial band (light) */}
        <section className="nrv-light-2" style={{ paddingBlock: 'clamp(70px,12vh,150px)' }}>
          <div className="nrv-wrap">
            <div data-reveal className="nrv-eyebrow" style={{ marginBottom: 26 }}>The problem</div>
            <h2 data-reveal data-delay="1" className="nrv-display" style={{ fontSize: 'clamp(26px,4.2vw,56px)', fontWeight: 500, maxWidth: 1000 }}>Campus operations are scattered across tools, chats and spreadsheets. So we built one nervous system for all of them.</h2>
          </div>
        </section>

        {/* Differentiators (light, hairline rows) */}
        <section id="platform" className="nrv-light" style={{ paddingBlock: 'clamp(60px,9vh,110px)' }}>
          <div className="nrv-wrap">
            <div data-reveal className="nrv-eyebrow" style={{ marginBottom: 10 }}>Why Nerve</div>
            <div className="nrv-diff" style={{ borderTop: '1px solid var(--line-l2)' }}>
              {DIFF.map(([h, lead, body], i) => (
                <div key={i} data-reveal className="nrv-diff-row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'clamp(24px,5vw,80px)', padding: 'clamp(28px,4vh,48px) 0', borderBottom: '1px solid var(--line-l2)' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16 }}>
                    <span className="nrv-mono" style={{ fontSize: 11, color: 'var(--accent)', marginTop: 8 }}>{String(i + 1).padStart(2, '0')}</span>
                    <h3 className="nrv-display" style={{ fontSize: 'clamp(22px,2.4vw,32px)', fontWeight: 600 }}>{h}</h3>
                  </div>
                  <div>
                    <p className="nrv-display" style={{ fontSize: 17, fontWeight: 600, marginBottom: 12 }}>{lead}</p>
                    <p style={{ color: 'var(--mut-l)', fontSize: 15, lineHeight: 1.65 }}>{body}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Trusted-by + KPI (light) */}
        <section className="nrv-light-2" style={{ paddingBlock: 'clamp(56px,9vh,110px)' }}>
          <div className="nrv-wrap">
            <h2 data-reveal className="nrv-display" style={{ fontSize: 'clamp(26px,3.6vw,46px)', fontWeight: 500, textAlign: 'center', maxWidth: 560, marginInline: 'auto' }}>Built for every team behind Parul University</h2>
            <p data-reveal data-delay="1" style={{ textAlign: 'center', color: 'var(--mut-l)', fontSize: 15, lineHeight: 1.6, maxWidth: 420, marginInline: 'auto', marginTop: 18 }}>One workspace carries the creative and marketing operations of the whole university — on one login, scoped to every role.</p>
            <div data-reveal data-delay="1" className="nrv-marquee" style={{ marginBlock: 'clamp(40px,7vh,72px)' }}>
              <div className="nrv-marquee-track">
                {[...'Branding Design Outreach Media SMC Content'.split(' '), ...'Branding Design Outreach Media SMC Content'.split(' ')].map((d, i) => <span key={i} className="nrv-display" style={{ fontSize: 'clamp(20px,2.4vw,30px)', fontWeight: 600, color: 'var(--mut-l)', opacity: 0.5 }}>{d}</span>)}
              </div>
            </div>
            {/* internal value card (no fabricated customer) */}
            <div data-reveal className="nrv-testi" style={{ display: 'grid', gridTemplateColumns: '0.9fr 1.1fr', gap: 0, border: '1px solid var(--line-l2)', marginBottom: 'clamp(40px,6vh,64px)' }}>
              <div style={{ background: 'var(--ink)', color: 'var(--fg-d)', padding: 'clamp(28px,4vw,44px)', display: 'flex', alignItems: 'flex-end' }}>
                <div style={{ aspectRatio: '1/1', width: '100%', maxWidth: 220 }}><WireGlobe /></div>
              </div>
              <div style={{ padding: 'clamp(28px,4vw,44px)', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                <p className="nrv-display" style={{ fontSize: 'clamp(18px,1.9vw,24px)', fontWeight: 500, lineHeight: 1.4 }}>“The point of Nerve is that a report, an approval and the number you act on all come from the same place — so the work moves, and nothing gets lost between tools.”</p>
                <div className="nrv-mono" style={{ fontSize: 11, color: 'var(--mut-l)', marginTop: 20 }}>How the platform is meant to be used · Parul University</div>
              </div>
            </div>
            <div className="nrv-kpi nrv-stat-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 24 }}>
              {STATS.map((s, i) => <div key={i} data-reveal data-delay={String(i)} style={{ borderTop: '1px solid var(--line-l2)', paddingTop: 22 }}><Stat to={s.to} suffix={s.suffix} label={s.label} /></div>)}
            </div>
          </div>
        </section>

        {/* Streamline + numbered cubes (dark) */}
        <section className="nrv-dark-2 nrv-grid-bg-d" style={{ paddingBlock: 'clamp(70px,11vh,140px)' }}>
          <div className="nrv-wrap">
            <h2 data-reveal className="nrv-display" style={{ fontSize: 'clamp(26px,3.4vw,46px)', fontWeight: 500, textAlign: 'center', maxWidth: 520, marginInline: 'auto', marginBottom: 'clamp(30px,5vh,52px)' }}>Streamline every department</h2>
            <div data-reveal data-delay="1" style={{ maxWidth: 500, marginInline: 'auto', aspectRatio: '460/300' }}><StreamlineIso /></div>
            <div className="nrv-pillar-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'clamp(24px,5vw,72px)', marginTop: 'clamp(36px,6vh,64px)', maxWidth: 820, marginInline: 'auto' }}>
              <div data-reveal>
                <h3 className="nrv-display" style={{ fontSize: 'clamp(18px,1.8vw,24px)', fontWeight: 600, marginBottom: 12 }}>File the work, unify the data, govern it all</h3>
                <p style={{ color: 'var(--mut-d)', fontSize: 15, lineHeight: 1.6 }}>Daily work is captured where it happens, every department’s records roll up into one adaptive model, and roles and approvals apply on every action.</p>
              </div>
              <div data-reveal data-delay="1">
                <h3 className="nrv-display" style={{ fontSize: 'clamp(18px,1.8vw,24px)', fontWeight: 600, marginBottom: 12 }}>Composable by design</h3>
                <p style={{ color: 'var(--mut-d)', fontSize: 15, lineHeight: 1.6 }}>No rigid template to force-fit a team into. Nerve is built from modular tabs and capabilities a Super Admin assembles per department — change what a team sees without rebuilding the workspace.</p>
              </div>
            </div>
          </div>
        </section>

        {/* Module rail (dark, sticky) */}
        <section className="nrv-dark nrv-grid-bg-d" style={{ paddingBlock: 'clamp(70px,11vh,140px)' }}>
          <div className="nrv-wrap">
            <div data-reveal className="nrv-eyebrow" style={{ marginBottom: 18 }}>The platform</div>
            <h2 data-reveal data-delay="1" className="nrv-display" style={{ fontSize: 'clamp(26px,3.6vw,48px)', fontWeight: 500, maxWidth: 760, marginBottom: 'clamp(36px,6vh,64px)' }}>Four layers, one adaptive workspace.</h2>
            <div className="nrv-walk" style={{ display: 'grid', gridTemplateColumns: '220px 1fr 380px', gap: 'clamp(20px,3.5vw,56px)', alignItems: 'start' }}>
              <nav className="nrv-walk-nav" style={{ position: 'sticky', top: 120, display: 'flex', flexDirection: 'column' }}>
                {WALK.map((w, i) => (
                  <button key={w.code} onClick={() => document.getElementById(`step-${i}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                    style={{ textAlign: 'left', background: activeStep === i ? 'rgba(244,241,235,.05)' : 'none', border: 0, borderLeft: `2px solid ${activeStep === i ? 'var(--accent)' : 'var(--line-d)'}`, color: activeStep === i ? 'var(--fg-d)' : 'var(--mut-d)', padding: '18px 0 18px 18px', cursor: 'pointer', transition: 'all .25s' }}>
                    <span className="nrv-display" style={{ fontSize: 17, fontWeight: 500 }}>{w.name}</span>
                  </button>
                ))}
              </nav>
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {WALK.map((w, i) => (
                  <div key={w.code} id={`step-${i}`} data-step={String(i)} style={{ minHeight: 'clamp(320px,56vh,460px)', display: 'flex', flexDirection: 'column', justifyContent: 'center', borderTop: i === 0 ? 'none' : '1px solid var(--line-d)', paddingBlock: 36 }}>
                    <div data-reveal>
                      <div className="nrv-mono" style={{ fontSize: 11, color: 'var(--accent)', marginBottom: 20 }}>{String(i + 1).padStart(2, '0')} — {w.name}</div>
                      <h3 className="nrv-display" style={{ fontSize: 'clamp(24px,3vw,38px)', fontWeight: 500, maxWidth: 560, marginBottom: 18 }}>{w.head}</h3>
                      <p style={{ color: 'var(--mut-d)', fontSize: 'clamp(15px,1.3vw,17px)', lineHeight: 1.65, maxWidth: 540 }}>{w.body}</p>
                      <Link to="/contact" className="nrv-mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 11, color: 'var(--fg-d)', marginTop: 26, textDecoration: 'none', borderBottom: '1px solid var(--line-d2)', paddingBottom: 6 }}>{w.link} <ArrowRight size={13} /></Link>
                    </div>
                  </div>
                ))}
              </div>
              <div className="nrv-walk-visual nrv-visual-sticky"><ModuleOrbit code={WALK[activeStep].code} nodes={WALK[activeStep].nodes} /></div>
            </div>
          </div>
        </section>

        {/* Upgrade CTA (dark) */}
        <section className="nrv-dark-2 nrv-grid-bg-d" style={{ paddingBlock: 'clamp(80px,13vh,170px)', textAlign: 'center', overflow: 'hidden' }}>
          <Settings2 size={20} aria-hidden="true" style={{ position: 'absolute', top: '22%', left: '12%', color: 'var(--line-d2)' }} />
          <Boxes size={22} aria-hidden="true" style={{ position: 'absolute', bottom: '20%', right: '12%', color: 'var(--line-d2)' }} />
          <div className="nrv-wrap" data-reveal style={{ position: 'relative' }}>
            <h2 className="nrv-display" style={{ fontSize: 'clamp(30px,5vw,64px)', fontWeight: 500 }}>Upgrade your operations.</h2>
            <p style={{ color: 'var(--mut-d)', fontSize: 'clamp(14px,1.2vw,16px)', marginTop: 16, lineHeight: 1.6 }}>Fast to set up. Easy to change. Built to scale.</p>
            <div style={{ marginTop: 32, display: 'inline-flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
              <Link to="/contact" className="nrv-btn nrv-btn-primary">Request access <ArrowRight size={14} /></Link>
              <Link to="/login" className="nrv-btn nrv-btn-ghost-d">Sign in</Link>
            </div>
          </div>
        </section>

        {/* Modules matrix (light) */}
        <section id="modules" className="nrv-light" style={{ paddingBlock: 'clamp(70px,11vh,140px)' }}>
          <div className="nrv-wrap">
            <div data-reveal className="nrv-eyebrow" style={{ marginBottom: 18 }}>Modules</div>
            <h2 data-reveal data-delay="1" className="nrv-display" style={{ fontSize: 'clamp(26px,3.6vw,48px)', fontWeight: 500, maxWidth: 560, marginBottom: 'clamp(36px,6vh,60px)' }}>Modules for every business function</h2>
            <div className="nrv-mod-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', borderTop: '1px solid var(--line-l2)', borderLeft: '1px solid var(--line-l2)' }}>
              {MODULES.map(([label, Icon], i) => (
                <div key={i} data-reveal data-delay={String((i % 5) + 1)} className="nrv-mod-cell" style={{ borderRight: '1px solid var(--line-l2)', borderBottom: '1px solid var(--line-l2)', padding: 'clamp(18px,2vw,26px)', minHeight: 132, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                  <Icon size={22} strokeWidth={1.4} style={{ color: 'var(--fg-l)' }} />
                  <div className="nrv-display" style={{ fontSize: 15, fontWeight: 600 }}>{label}</div>
                </div>
              ))}
              <div data-reveal className="nrv-mod-cell" style={{ borderRight: '1px solid var(--line-l2)', borderBottom: '1px solid var(--line-l2)', padding: 'clamp(18px,2vw,26px)', minHeight: 132, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', background: 'var(--paper-2)' }}>
                <ArrowUpRight size={22} strokeWidth={1.4} style={{ color: 'var(--accent)' }} />
                <div>
                  <Link to="/contact" className="nrv-display" style={{ fontSize: 15, fontWeight: 600, color: 'var(--fg-l)', textDecoration: 'none' }}>Looking for something else?</Link>
                  <div className="nrv-mono" style={{ fontSize: 9, color: 'var(--mut-l)', marginTop: 6 }}>Tell us and we’ll build it in.</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Department selector (light) */}
        <section id="departments" className="nrv-light-2" style={{ paddingBlock: 'clamp(70px,11vh,140px)' }} onMouseEnter={() => { deptHover.current = true }} onMouseLeave={() => { deptHover.current = false }}>
          <div className="nrv-wrap">
            <h2 data-reveal className="nrv-display" style={{ fontSize: 'clamp(26px,3.6vw,48px)', fontWeight: 500, textAlign: 'center', maxWidth: 620, marginInline: 'auto' }}>Department-focused, without limits</h2>
            <p data-reveal data-delay="1" style={{ textAlign: 'center', color: 'var(--mut-l)', fontSize: 15, lineHeight: 1.6, maxWidth: 440, marginInline: 'auto', marginTop: 18 }}>Composable by design, Nerve adapts to how each team at Parul works — the same workspace, re-assembled per department.</p>
            <div data-reveal data-delay="1" className="nrv-tabs" style={{ marginTop: 'clamp(30px,5vh,54px)', marginBottom: 'clamp(24px,4vh,44px)' }}>
              {DEPARTMENTS.map((d, i) => <button key={d.k} className={`nrv-tab ${dept === i ? 'active' : ''}`} onClick={() => setDept(i)}>{d.k}</button>)}
            </div>
            <div className="nrv-dept-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1.1fr', gap: 40, alignItems: 'center' }}>
              <div data-reveal>
                <div className="nrv-display" style={{ fontSize: 'clamp(24px,2.8vw,36px)', fontWeight: 500, marginBottom: 16 }}>{DEPARTMENTS[dept].k}</div>
                <p style={{ color: 'var(--mut-l)', fontSize: 'clamp(15px,1.3vw,17px)', lineHeight: 1.65, maxWidth: 420 }}>{DEPARTMENTS[dept].line}</p>
                <Link to="/contact" className="nrv-btn nrv-btn-ghost-l" style={{ marginTop: 26 }}>Request access <ArrowRight size={14} /></Link>
              </div>
              <div style={{ aspectRatio: '520/360', width: '100%', maxWidth: 520, marginInline: 'auto' }}><DeptIso blocks={DEPARTMENTS[dept].blocks} tags={DEPARTMENTS[dept].tags} /></div>
            </div>
          </div>
        </section>

        {/* Security + CTA (light) */}
        <section id="security" className="nrv-light" style={{ paddingBlock: 'clamp(70px,11vh,140px)' }}>
          <div className="nrv-wrap">
            <div className="nrv-cta" style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 48, alignItems: 'center' }}>
              <div>
                <div data-reveal className="nrv-eyebrow" style={{ marginBottom: 20 }}>Access & security</div>
                <h2 data-reveal data-delay="1" className="nrv-display" style={{ fontSize: 'clamp(26px,3.6vw,48px)', fontWeight: 500, maxWidth: 620 }}>Everyone sees exactly what their role allows.</h2>
                <p data-reveal data-delay="2" style={{ marginTop: 20, color: 'var(--mut-l)', fontSize: 'clamp(15px,1.3vw,17px)', lineHeight: 1.65, maxWidth: 520 }}>Access is granted by your Super Admin and enforced on every tab and action — per department, per team and, for outreach, per state. Nothing is public, and nothing is shared further than it should be.</p>
                <div data-reveal data-delay="3" style={{ marginTop: 32, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  <Link to="/contact" className="nrv-btn nrv-btn-primary">Request access <ArrowRight size={14} /></Link>
                  <Link to="/login" className="nrv-btn nrv-btn-ghost-l">Sign in</Link>
                </div>
              </div>
              <div data-reveal data-delay="2">
                {[['Role-based access', 'Super, admin, sub-admin and member roles, with per-tab capabilities.'], ['State-scoped outreach', 'Campaign scope and page access honour each user’s assigned states.'], ['Audit-ready', 'Daily reports, approvals and activity are tracked across the workspace.']].map(([h, b], i) => (
                  <div key={i} style={{ padding: '20px 0', borderTop: '1px dashed var(--line-l2)' }}>
                    <div className="nrv-display" style={{ fontSize: 17, fontWeight: 600, marginBottom: 6 }}>{h}</div>
                    <p style={{ color: 'var(--mut-l)', fontSize: 14, lineHeight: 1.55 }}>{b}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Brand outro (dark) */}
        <section className="nrv-outro" style={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
          <div aria-hidden="true" style={{ position: 'absolute', inset: 0, opacity: 0.6 }}>
            <div className="nrv-outro-band" style={{ bottom: '14%' }} />
            <div className="nrv-outro-band" style={{ bottom: '28%', opacity: 0.6 }} />
          </div>
          <div className="nrv-wrap" data-reveal style={{ position: 'relative' }}>
            <svg width="68" height="68" viewBox="0 0 20 20" aria-hidden="true" style={{ margin: '0 auto 20px' }}>
              <path d="M3 13 L10 3 L13 3 L6 13 Z" fill="var(--accent)" />
              <path d="M8 17 L15 7 L18 7 L11 17 Z" fill="rgba(244,241,235,.9)" />
            </svg>
            <div className="nrv-display" style={{ fontSize: 'clamp(44px,9vw,110px)', fontWeight: 700, letterSpacing: '-0.03em', lineHeight: 1 }}>NERVE</div>
            <div className="nrv-mono" style={{ fontSize: 13, color: 'var(--mut-d)', marginTop: 16 }}>Adaptive operations</div>
          </div>
        </section>

        {/* Footer (dark) */}
        <footer className="nrv-dark" style={{ borderTop: '1px solid var(--line-d)', paddingBlock: 'clamp(50px,8vh,84px)' }}>
          <div className="nrv-wrap">
            <div className="nrv-foot-grid" style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr 1fr', gap: 40, marginBottom: 'clamp(40px,6vh,60px)' }}>
              <div>
                <Wordmark />
                <p style={{ marginTop: 18, color: 'var(--mut-d)', fontSize: 14, lineHeight: 1.6, maxWidth: 280 }}>Parul University’s unified operations platform — one workspace for every creative team.</p>
              </div>
              {[['Platform', [['The platform', '#platform'], ['Modules', '#modules'], ['Departments', '#departments'], ['Security', '#security']]], ['Access', [['Sign in', '/login'], ['Request access', '/contact'], ['Contact', '/contact']]], ['Legal', [['Privacy', '/privacy'], ['Terms', '/terms']]]].map(([title, links], i) => (
                <div key={i}>
                  <div className="nrv-mono" style={{ fontSize: 11, color: 'var(--mut-d)', marginBottom: 18 }}>{title as string}</div>
                  <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {(links as string[][]).map(([l, href]) => <li key={l}>{href.startsWith('#') ? <a href={href} style={{ color: 'var(--fg-d)', textDecoration: 'none', fontSize: 14 }}>{l}</a> : <Link to={href} style={{ color: 'var(--fg-d)', textDecoration: 'none', fontSize: 14 }}>{l}</Link>}</li>)}
                  </ul>
                </div>
              ))}
            </div>
            <div style={{ borderTop: '1px solid var(--line-d)', paddingTop: 24, display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
              <span className="nrv-mono" style={{ fontSize: 10, color: 'var(--mut-d)' }}>© {new Date().getFullYear()} Parul University — Access is granted by your Super Admin.</span>
              <span className="nrv-mono" style={{ fontSize: 10, color: 'var(--mut-d)' }}>Nerve · Adaptive operations</span>
            </div>
          </div>
        </footer>
      </div>
    </div>
  )
}
