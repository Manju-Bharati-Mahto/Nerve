/**
 * Nerve — public landing page.
 *
 * A self-contained marketing page in its own visual language (see landing.css),
 * modelled on the DOSS Operations Cloud site: a dual-theme scroll story that
 * alternates near-black "tech" sections with warm stone "editorial" sections,
 * laid out on strict hairline grids, labelled in uppercase monospace, and
 * decorated with white isometric wireframes. Everything is scoped to `.nrv`, so
 * it never touches the app's Nerve-Light design system. Content is curated to
 * Nerve — Parul University's unified operations platform.
 *
 * Shown at `/` to logged-out visitors (see App RootRoute); logged-in users are
 * still sent straight to their dashboard.
 */
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ClipboardList, Award, Boxes, FileCheck2, ReceiptText, Images, KanbanSquare,
  Megaphone, Clapperboard, Send, BarChart3, Sparkles, CalendarDays, Newspaper,
  Download, ArrowRight, ArrowUpRight, Menu, X,
} from 'lucide-react'
import './landing.css'

/* ── Scroll-reveal: one observer adds `.in` to every [data-reveal] ───────── */
function useReveal() {
  useEffect(() => {
    const els = Array.from(document.querySelectorAll('.nrv [data-reveal]'))
    if (!('IntersectionObserver' in window) || els.length === 0) {
      els.forEach(e => e.classList.add('in'))
      return
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach(e => {
        if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) }
      })
    }, { threshold: 0.18, rootMargin: '0px 0px -8% 0px' })
    els.forEach(e => io.observe(e))
    return () => io.disconnect()
  }, [])
}

/* ── Count-up number, triggered when it scrolls into view ────────────────── */
function Stat({ to, suffix = '', label }: { to: number; suffix?: string; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return
      io.disconnect()
      const dur = 1100, t0 = performance.now()
      const tick = (t: number) => {
        const p = Math.min(1, (t - t0) / dur)
        const eased = 1 - Math.pow(1 - p, 3)
        setN(Math.round(eased * to))
        if (p < 1) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    }, { threshold: 0.5 })
    io.observe(el)
    return () => io.disconnect()
  }, [to])
  return (
    <div ref={ref}>
      <div className="nrv-display" style={{ fontSize: 'clamp(40px,6vw,68px)', fontWeight: 600 }}>
        {n}{suffix}
      </div>
      <div className="nrv-mono" style={{ fontSize: 11, color: 'var(--mut-l)', marginTop: 8 }}>{label}</div>
    </div>
  )
}

/* ── Isometric wireframe motif (hero) ────────────────────────────────────── */
function WireGlobe() {
  return (
    <svg viewBox="0 0 420 420" width="100%" height="100%" aria-hidden="true" style={{ overflow: 'visible' }}>
      <g className="nrv-spin-slow" style={{ transformOrigin: '210px 210px' }}>
        <circle cx="210" cy="210" r="150" className="nrv-wire" strokeWidth="1" opacity="0.5" />
        <ellipse cx="210" cy="210" rx="150" ry="56" className="nrv-wire" strokeWidth="1" opacity="0.45" />
        <ellipse cx="210" cy="210" rx="150" ry="104" className="nrv-wire" strokeWidth="1" opacity="0.35" />
        <ellipse cx="210" cy="210" rx="56" ry="150" className="nrv-wire" strokeWidth="1" opacity="0.45" />
        <ellipse cx="210" cy="210" rx="104" ry="150" className="nrv-wire" strokeWidth="1" opacity="0.35" />
        <line x1="60" y1="210" x2="360" y2="210" className="nrv-wire" strokeWidth="1" opacity="0.5" />
        <line x1="210" y1="60" x2="210" y2="360" className="nrv-wire" strokeWidth="1" opacity="0.5" />
      </g>
      {/* isometric cube, floating */}
      <g className="nrv-float">
        <g transform="translate(300,96)">
          <path d="M0,18 L34,0 L68,18 L34,36 Z" className="nrv-wire-accent" strokeWidth="1.5" />
          <path d="M0,18 L0,54 L34,72 L34,36 Z" className="nrv-wire-accent" strokeWidth="1.5" opacity="0.8" />
          <path d="M68,18 L68,54 L34,72 L34,36 Z" className="nrv-wire-accent" strokeWidth="1.5" opacity="0.6" />
        </g>
      </g>
      <circle cx="210" cy="210" r="4" className="nrv-glow-dot" />
      <circle cx="334" cy="150" r="3" className="nrv-glow-dot" style={{ animationDelay: '1s' }} />
      <circle cx="96" cy="262" r="3" className="nrv-glow-dot" style={{ animationDelay: '1.8s' }} />
    </svg>
  )
}

/* ── Isometric node cluster (departments diagram) ────────────────────────── */
function WireCluster({ nodes }: { nodes: string[] }) {
  const pts = [[210, 70], [96, 150], [324, 150], [150, 270], [270, 270], [210, 180]]
  return (
    <svg viewBox="0 0 420 340" width="100%" height="100%" aria-hidden="true">
      <g opacity="0.9">
        {pts.map((p, i) => (
          <line key={i} x1="210" y1="180" x2={p[0]} y2={p[1]} className="nrv-wire nrv-dashflow" strokeWidth="1" opacity="0.4" />
        ))}
      </g>
      {pts.map((p, i) => (
        <g key={i} transform={`translate(${p[0] - 26},${p[1] - 15})`}>
          <path d="M0,15 L26,0 L52,15 L26,30 Z" className={i === 5 ? 'nrv-wire-accent' : 'nrv-wire'} strokeWidth="1.4" />
          <path d="M0,15 L0,34 L26,49 L26,30 Z" className={i === 5 ? 'nrv-wire-accent' : 'nrv-wire'} strokeWidth="1.4" opacity="0.75" />
          <path d="M52,15 L52,34 L26,49 L26,30 Z" className={i === 5 ? 'nrv-wire-accent' : 'nrv-wire'} strokeWidth="1.4" opacity="0.55" />
          <text x="26" y="20" textAnchor="middle" className="nrv-mono"
            style={{ fontSize: 7, fill: i === 5 ? 'var(--accent)' : 'var(--mut-d)', letterSpacing: '0.06em' }}>
            {nodes[i] ?? ''}
          </text>
        </g>
      ))}
    </svg>
  )
}

function Wordmark({ onDark = true }: { onDark?: boolean }) {
  return (
    <span className="nrv-display" style={{ display: 'inline-flex', alignItems: 'center', gap: 10, fontWeight: 700, fontSize: 19, letterSpacing: '-0.01em', color: onDark ? 'var(--fg-d)' : 'var(--fg-l)' }}>
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M3 13 L10 3 L13 3 L6 13 Z" fill="var(--accent)" />
        <path d="M8 17 L15 7 L18 7 L11 17 Z" fill={onDark ? 'rgba(244,241,235,.85)' : 'var(--fg-l)'} />
      </svg>
      NERVE
    </span>
  )
}

const NAV = [
  { label: 'Platform', href: '#platform' },
  { label: 'Departments', href: '#departments' },
  { label: 'Modules', href: '#modules' },
  { label: 'Security', href: '#security' },
]

const CAPABILITIES = [
  ['Report', 'your day'],
  ['Approve', 'what ships'],
  ['Track', 'every asset'],
  ['Publish', 'at scale'],
  ['Measure', 'what matters'],
  ['Ask', 'your knowledge base'],
]

const DIFFERENTIATORS = [
  ['Department-shaped, not one-size-fits-all', 'Every team gets its own tabs, roles and workflow — Branding, Design, Outreach, Media and more — without ever leaving the same workspace.'],
  ['Set up centrally in minutes', 'Access, roles and per-tab capabilities are granted by your Super Admin. People see exactly what they should, and nothing they should not.'],
  ['More signal, less busywork', 'Daily reports, KRAs, approvals, inventory and analytics live in one place, so the work moves instead of the spreadsheets.'],
]

const WALK = [
  { k: 'reports', name: 'Reports & KRA', head: 'File your day, score what matters.', body: 'A two-minute daily report with a built-in timer, team dashboards, and KRA scoring across self, peer and admin — ending in a single published result.', icon: ClipboardList, nodes: ['DAILY REPORT', 'HOURS', 'KRA SCORE', 'TEAM'] },
  { k: 'branding', name: 'Branding & BrandOps', head: 'One ledger for every asset and ask.', body: 'Frame inventory, allocation and returns, branding requests and quotations — the whole BrandOps pipeline tracked end to end with a clean audit trail.', icon: Boxes, nodes: ['INVENTORY', 'REQUESTS', 'QUOTATIONS', 'RETURNS'] },
  { k: 'design', name: 'Design Studio', head: 'A shared gallery and a board that moves.', body: 'Browse the design gallery, run work across a Kanban, and hand projects to designers so they land straight in the right daily report.', icon: Images, nodes: ['GALLERY', 'KANBAN', 'BRIEFS', 'REVIEW'] },
  { k: 'outreach', name: 'Outreach', head: 'From creator campaigns to governed publishing.', body: 'Plan influencer campaigns, run the video workflow, review submissions against their publishing page, and release through a controlled queue — scoped to each state.', icon: Megaphone, nodes: ['CAMPAIGNS', 'PAGES', 'QUEUE', 'STATES'] },
  { k: 'ai', name: 'Ask AI', head: 'A knowledge hub that answers from your own documents.', body: 'Ask questions and get answers grounded in your uploaded files, with the exact source cited — plus one-click newsletters built from the knowledge base.', icon: Sparkles, nodes: ['DOCUMENTS', 'ANSWERS', 'SOURCES', 'NEWSLETTERS'] },
]

const PILLARS = [
  ['File the work', 'Daily reports, KRAs and tasks captured where the work happens — with a timer, not a spreadsheet.'],
  ['Unify the data', 'Every department’s records — assets, campaigns, designs, documents — in one adaptive workspace.'],
  ['Govern & approve', 'Roles, per-tab capabilities, approvals and an audit trail, enforced on every action.'],
]

const SHEET = [
  ['NRV-1042', 'Brochure — Conference', 'Design', 'Design team', 'In review', 'amber', '—'],
  ['NRV-1043', 'Frame · F-220', 'Branding', 'Inventory', 'Allocated', 'blue', '1'],
  ['NRV-1044', 'Reel · ICCSUMIT', 'Outreach', 'Editor', 'Pending', 'grey', '—'],
  ['NRV-1045', 'Quotation · Q-88', 'BrandOps', 'Manager', 'Approved', 'green', '₹42,000'],
  ['NRV-1046', 'Daily report', 'Content', 'J.P.', 'Filed', 'green', '2.5 h'],
  ['NRV-1047', 'Campaign · CRITICONN', 'Outreach', 'Publisher', 'Queued', 'blue', '12'],
  ['NRV-1048', 'Newsletter · July', 'Media', 'Media team', 'Draft', 'grey', '—'],
] as const

/* Isometric orbit visual for the sticky walkthrough — swaps per active module. */
function OrbitVisual({ step }: { step: number }) {
  const w = WALK[step]
  const ring = [[210, 86], [334, 210], [210, 334], [86, 210]]
  return (
    <svg key={step} viewBox="0 0 420 420" width="100%" height="100%" aria-hidden="true" className="nrv-fade" style={{ overflow: 'visible' }}>
      <circle cx="210" cy="210" r="150" className="nrv-wire nrv-spin-slow" strokeWidth="1" opacity="0.35" style={{ transformOrigin: '210px 210px' }} strokeDasharray="4 10" />
      <ellipse cx="210" cy="210" rx="150" ry="58" className="nrv-wire" strokeWidth="1" opacity="0.3" />
      {ring.map((p, i) => (
        <line key={i} x1="210" y1="210" x2={p[0]} y2={p[1]} className="nrv-wire nrv-dashflow" strokeWidth="1" opacity="0.4" />
      ))}
      {ring.map((p, i) => (
        <g key={`n${i}`} transform={`translate(${p[0] - 24},${p[1] - 14})`}>
          <path d="M0,14 L24,0 L48,14 L24,28 Z" className="nrv-wire" strokeWidth="1.2" />
          <path d="M0,14 L0,31 L24,45 L24,28 Z" className="nrv-wire" strokeWidth="1.2" opacity="0.7" />
          <path d="M48,14 L48,31 L24,45 L24,28 Z" className="nrv-wire" strokeWidth="1.2" opacity="0.5" />
          <text x="24" y="19" textAnchor="middle" className="nrv-mono" style={{ fontSize: 6.5, fill: 'var(--mut-d)', letterSpacing: '0.04em' }}>{w.nodes[i]}</text>
        </g>
      ))}
      {/* centre glowing cube */}
      <g className="nrv-float" transform="translate(172,170)">
        <path d="M0,22 L38,0 L76,22 L38,44 Z" className="nrv-wire-accent" strokeWidth="1.6" />
        <path d="M0,22 L0,62 L38,84 L38,44 Z" className="nrv-wire-accent" strokeWidth="1.6" opacity="0.8" />
        <path d="M76,22 L76,62 L38,84 L38,44 Z" className="nrv-wire-accent" strokeWidth="1.6" opacity="0.6" />
      </g>
      <text x="210" y="408" textAnchor="middle" className="nrv-mono" style={{ fontSize: 11, fill: 'var(--accent)', letterSpacing: '0.14em' }}>{String(step + 1).padStart(2, '0')} · {w.name}</text>
    </svg>
  )
}

const MODULES = [
  ['Daily Reports', ClipboardList], ['KRA Management', Award], ['Frame Inventory', Boxes],
  ['Branding Requests', FileCheck2], ['Quotations', ReceiptText], ['Design Gallery', Images],
  ['Kanban Board', KanbanSquare], ['Outreach Campaigns', Megaphone], ['Video Workflow', Clapperboard],
  ['Publishing Queue', Send], ['Analytics', BarChart3], ['Ask AI', Sparkles],
  ['Newsletters', Newspaper], ['Leave & Calendar', CalendarDays], ['Data Exports', Download],
] as const

const DEPARTMENTS = [
  { k: 'Branding', line: 'Inventory, requests, quotations and daily reporting for the branding team and BrandOps.', nodes: ['INV', 'REQ', 'QUOTE', 'KRA', 'REPORT', 'BRAND'] },
  { k: 'Design', line: 'A gallery, a Kanban and project hand-offs that feed straight into designers’ reports.', nodes: ['GALLERY', 'KANBAN', 'BRIEF', 'TASK', 'REVIEW', 'DESIGN'] },
  { k: 'Outreach', line: 'Creator campaigns, the video workflow and a state-scoped publishing queue.', nodes: ['CAMP', 'VIDEO', 'PAGES', 'QUEUE', 'STATES', 'REACH'] },
  { k: 'Media', line: 'Media operations and deliverables, organised by project and tracked to delivery.', nodes: ['PROJ', 'DELIV', 'ASSET', 'TRACK', 'TEAM', 'MEDIA'] },
  { k: 'SMC', line: 'Social media performance and tracking brought into the same workspace.', nodes: ['POSTS', 'REACH', 'TRACK', 'META', 'TEAM', 'SMC'] },
  { k: 'Content', line: 'Content operations with the dashboards and approvals every team shares.', nodes: ['DRAFT', 'APPROVE', 'KRA', 'REPORT', 'TEAM', 'CONTENT'] },
]

export default function Landing() {
  useReveal()
  const [scrolled, setScrolled] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [activeStep, setActiveStep] = useState(0)
  const [dept, setDept] = useState(0)
  const deptHover = useRef(false)

  // Solidify the nav bar once the hero is scrolled past.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // Sticky walkthrough: light up the module whose step is centred.
  useEffect(() => {
    const steps = Array.from(document.querySelectorAll<HTMLElement>('[data-step]'))
    if (steps.length === 0) return
    const io = new IntersectionObserver((entries) => {
      entries.forEach(e => {
        if (e.isIntersecting) setActiveStep(Number((e.target as HTMLElement).dataset.step))
      })
    }, { threshold: 0.6 })
    steps.forEach(s => io.observe(s))
    return () => io.disconnect()
  }, [])

  // Auto-cycle the department selector (pauses on hover).
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!deptHover.current) setDept(d => (d + 1) % DEPARTMENTS.length)
    }, 3200)
    return () => window.clearInterval(id)
  }, [])

  return (
    <div className="nrv">
      {/* ── Top navigation ──────────────────────────────────────────────── */}
      <header style={{
        position: 'fixed', top: 0, left: 0, right: 0, zIndex: 50,
        transition: 'background .3s ease, border-color .3s ease, backdrop-filter .3s',
        background: scrolled ? 'rgba(11,8,7,.82)' : 'transparent',
        backdropFilter: scrolled ? 'blur(10px)' : 'none',
        borderBottom: `1px solid ${scrolled ? 'var(--line-d)' : 'transparent'}`,
      }}>
        <div className="nrv-wrap" style={{ height: 66, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 28 }}>
            <Wordmark />
          </div>
          <nav style={{ display: 'flex', alignItems: 'center', gap: 26 }} className="nrv-navlinks">
            {NAV.map(n => (
              <a key={n.href} href={n.href} className="nrv-mono" style={{ fontSize: 11, color: 'var(--mut-d)' }}
                onMouseEnter={e => (e.currentTarget.style.color = 'var(--fg-d)')}
                onMouseLeave={e => (e.currentTarget.style.color = 'var(--mut-d)')}>
                {n.label}
              </a>
            ))}
          </nav>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <Link to="/login" className="nrv-mono nrv-signin" style={{ fontSize: 11, color: 'var(--fg-d)', textDecoration: 'none' }}>Sign in</Link>
            <Link to="/contact" className="nrv-btn nrv-btn-primary">Request access</Link>
            <button className="nrv-menu-btn" aria-label="Menu" onClick={() => setMenuOpen(o => !o)}
              style={{ display: 'none', background: 'none', border: 0, color: 'var(--fg-d)', cursor: 'pointer' }}>
              {menuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
        {menuOpen && (
          <div className="nrv-mobile-menu nrv-dark" style={{ borderTop: '1px solid var(--line-d)', padding: '14px 0 20px' }}>
            <div className="nrv-wrap" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {NAV.map(n => (
                <a key={n.href} href={n.href} onClick={() => setMenuOpen(false)} className="nrv-mono" style={{ fontSize: 13, color: 'var(--fg-d)' }}>{n.label}</a>
              ))}
              <Link to="/login" onClick={() => setMenuOpen(false)} className="nrv-mono" style={{ fontSize: 13, color: 'var(--fg-d)', borderTop: '1px solid var(--line-d)', paddingTop: 14 }}>Sign in</Link>
            </div>
          </div>
        )}
      </header>

      {/* ── Hero (dark) ─────────────────────────────────────────────────── */}
      <section className="nrv-dark nrv-grid-bg-d" style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', paddingTop: 66, overflow: 'hidden' }}>
        {/* technical corner framing */}
        <div className="nrv-wrap nrv-hero-frame" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
          <span className="nrv-mono" style={{ position: 'absolute', top: 84, right: 'clamp(20px,5vw,56px)', fontSize: 10, color: 'var(--mut-d)' }}>Parul University · Est. 2026</span>
          <span className="nrv-mono" style={{ position: 'absolute', bottom: 150, left: 'clamp(20px,5vw,56px)', fontSize: 10, color: 'var(--mut-d)' }}>One workspace</span>
          <span className="nrv-mono" style={{ position: 'absolute', bottom: 150, right: 'clamp(20px,5vw,56px)', fontSize: 10, color: 'var(--mut-d)' }}>01 / 07</span>
        </div>

        <div className="nrv-wrap nrv-hero" style={{ flex: 1, display: 'grid', gridTemplateColumns: '1.1fr 0.9fr', alignItems: 'center', gap: 40, paddingBlock: 'clamp(40px,8vh,96px)' }}>
          <div>
            <div data-reveal className="nrv-eyebrow" style={{ marginBottom: 22 }}>Unified operations platform</div>
            <h1 data-reveal data-delay="1" className="nrv-display" style={{ fontSize: 'clamp(38px,5.6vw,76px)', fontWeight: 500, maxWidth: 680 }}>
              Nerve is where Parul’s creative work actually runs.
            </h1>
            <p data-reveal data-delay="2" style={{ marginTop: 26, maxWidth: 480, color: 'var(--mut-d)', fontSize: 'clamp(15px,1.3vw,17px)', lineHeight: 1.6 }}>
              One platform for branding, design, outreach and media — daily reports, approvals,
              inventory and an AI knowledge hub, unified across every team and scoped to every role.
            </p>
            <div data-reveal data-delay="3" style={{ marginTop: 34, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <Link to="/contact" className="nrv-btn nrv-btn-primary">Request access <ArrowRight size={14} /></Link>
              <a href="#platform" className="nrv-btn nrv-btn-ghost-d">See the platform</a>
            </div>
          </div>
          <div data-reveal data-delay="2" className="nrv-hero-art" style={{ aspectRatio: '1 / 1', maxWidth: 460, marginInline: 'auto', width: '100%' }}>
            <WireGlobe />
          </div>
        </div>

        {/* capability strip */}
        <div className="nrv-wrap" data-reveal data-delay="3">
          <div className="nrv-cap-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(6,1fr)', borderTop: '1px solid var(--line-d2)', paddingTop: 18, paddingBottom: 28, gap: 14 }}>
            {CAPABILITIES.map(([a, b], i) => (
              <div key={i} style={{ paddingRight: 10 }}>
                <div className="nrv-display" style={{ fontSize: 15, fontWeight: 600 }}>{a}</div>
                <div className="nrv-mono" style={{ fontSize: 9.5, color: 'var(--mut-d)', marginTop: 4 }}>{b}</div>
                <div style={{ height: 2, width: 26, background: 'var(--accent)', marginTop: 10 }} />
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Pinned capability bar + data sheet that fills in (light) ────── */}
      <section className="nrv-light">
        <div className="nrv-pinbar">
          <div className="nrv-wrap" style={{ paddingInline: 0 }}>
            <div className="nrv-pinbar-track nrv-cap-grid">
              {CAPABILITIES.map(([a, b], i) => (
                <div key={i}>
                  <div className="nrv-display" style={{ fontSize: 12, fontWeight: 600 }}>{a}</div>
                  <div className="nrv-mono" style={{ fontSize: 8.5, color: 'var(--mut-l)', marginTop: 2 }}>{b}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="nrv-wrap" style={{ paddingBlock: 'clamp(56px,9vh,110px)' }}>
          <div data-reveal className="nrv-eyebrow" style={{ marginBottom: 16 }}>One workspace, every record</div>
          <h2 data-reveal data-delay="1" className="nrv-display" style={{ fontSize: 'clamp(24px,3.4vw,44px)', fontWeight: 500, maxWidth: 720, marginBottom: 'clamp(28px,4vh,48px)' }}>
            Watch your operations assemble in one place.
          </h2>

          <div data-reveal className="nrv-sheet nrv-sheet-wrap" style={{ border: '1px solid var(--line-l2)', background: 'var(--paper)', overflow: 'hidden' }}>
            {/* toolbar */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 18px', borderBottom: '1px solid var(--line-l2)' }}>
              <span className="nrv-mono" style={{ fontSize: 11, color: 'var(--fg-l)' }}>All records</span>
              <span style={{ flex: 1 }} />
              {['Search', 'Filter', 'View'].map(t => (
                <span key={t} className="nrv-mono" style={{ fontSize: 10, color: 'var(--mut-l)', border: '1px solid var(--line-l2)', padding: '5px 10px', borderRadius: 2 }}>{t}</span>
              ))}
            </div>
            {/* header row */}
            <div className="nrv-sheet-head" style={{ display: 'grid', gridTemplateColumns: '0.9fr 1.6fr 1fr 1fr 1fr 0.8fr', padding: '10px 18px', borderBottom: '1px solid var(--line-l2)', background: 'var(--paper-2)' }}>
              {['Ref', 'Item', 'Department', 'Owner', 'Status', 'Value'].map(h => (
                <span key={h} className="nrv-mono" style={{ fontSize: 9.5, color: 'var(--mut-l)' }}>{h}</span>
              ))}
            </div>
            {/* rows (progressive fill) */}
            {SHEET.map((r, i) => (
              <div key={i} className="nrv-sheet-row" style={{ display: 'grid', gridTemplateColumns: '0.9fr 1.6fr 1fr 1fr 1fr 0.8fr', alignItems: 'center', padding: '13px 18px', borderBottom: i < SHEET.length - 1 ? '1px solid var(--line-l)' : 'none', transitionDelay: `${0.12 + i * 0.1}s` }}>
                <span className="nrv-mono" style={{ fontSize: 11, color: 'var(--mut-l)' }}>{r[0]}</span>
                <span className="nrv-display" style={{ fontSize: 13.5, fontWeight: 500 }}>{r[1]}</span>
                <span className="nrv-cell-val" style={{ fontSize: 13, color: 'var(--mut-l)', transitionDelay: `${0.3 + i * 0.1}s` }}>{r[2]}</span>
                <span className="nrv-cell-val" style={{ fontSize: 13, color: 'var(--mut-l)', transitionDelay: `${0.36 + i * 0.1}s` }}>{r[3]}</span>
                <span className="nrv-cell-val" style={{ transitionDelay: `${0.42 + i * 0.1}s` }}><span className={`nrv-pill nrv-pill-${r[5]}`}>{r[4]}</span></span>
                <span className="nrv-cell-val nrv-mono" style={{ fontSize: 12, color: 'var(--fg-l)', transitionDelay: `${0.48 + i * 0.1}s` }}>{r[6]}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Editorial band (light) ──────────────────────────────────────── */}
      <section className="nrv-light" style={{ paddingBlock: 'clamp(70px,12vh,150px)' }}>
        <div className="nrv-wrap">
          <div data-reveal className="nrv-eyebrow" style={{ marginBottom: 26 }}>The problem</div>
          <h2 data-reveal data-delay="1" className="nrv-display" style={{ fontSize: 'clamp(28px,4.4vw,58px)', fontWeight: 500, maxWidth: 1000 }}>
            Campus operations are scattered across tools, chats and spreadsheets.
            So we built one nervous system for all of them.
          </h2>
        </div>
      </section>

      {/* ── Differentiators (light grid) ────────────────────────────────── */}
      <section id="platform" className="nrv-light-2" style={{ paddingBlock: 'clamp(60px,10vh,120px)' }}>
        <div className="nrv-wrap">
          <div data-reveal className="nrv-eyebrow" style={{ marginBottom: 44 }}>Why Nerve</div>
          <div className="nrv-diff-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 0 }}>
            {DIFFERENTIATORS.map(([h, b], i) => (
              <div key={i} data-reveal data-delay={String(i + 1)}
                style={{ padding: 'clamp(20px,3vw,36px)', paddingLeft: i === 0 ? 0 : 'clamp(20px,3vw,36px)', borderLeft: i === 0 ? 'none' : '1px dashed var(--line-l2)' }}>
                <div className="nrv-mono" style={{ fontSize: 11, color: 'var(--accent)', marginBottom: 18 }}>{String(i + 1).padStart(2, '0')}</div>
                <h3 className="nrv-display" style={{ fontSize: 'clamp(20px,1.8vw,25px)', fontWeight: 600, marginBottom: 14 }}>{h}</h3>
                <p style={{ color: 'var(--mut-l)', fontSize: 15, lineHeight: 1.6 }}>{b}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Social proof + stats (light) ────────────────────────────────── */}
      <section className="nrv-light" style={{ paddingBlock: 'clamp(50px,8vh,96px)', borderTop: '1px solid var(--line-l)' }}>
        <div className="nrv-wrap">
          <div data-reveal className="nrv-mono" style={{ fontSize: 11, color: 'var(--mut-l)', textAlign: 'center', marginBottom: 26 }}>Built for the teams behind Parul University</div>
          <div data-reveal data-delay="1" className="nrv-marquee" style={{ marginBottom: 'clamp(50px,8vh,90px)' }}>
            <div className="nrv-marquee-track">
              {[...'Branding Design Outreach Media SMC Content'.split(' '), ...'Branding Design Outreach Media SMC Content'.split(' ')].map((d, i) => (
                <span key={i} className="nrv-display" style={{ fontSize: 'clamp(20px,2.4vw,30px)', fontWeight: 600, color: 'var(--mut-l)', opacity: 0.55 }}>{d}</span>
              ))}
            </div>
          </div>
          <div className="nrv-stat-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 24 }}>
            <div data-reveal style={{ borderTop: '1px solid var(--line-l2)', paddingTop: 22 }}><Stat to={6} suffix="+" label="Departments, one login" /></div>
            <div data-reveal data-delay="1" style={{ borderTop: '1px solid var(--line-l2)', paddingTop: 22 }}><Stat to={15} suffix="+" label="Modules in the workspace" /></div>
            <div data-reveal data-delay="2" style={{ borderTop: '1px solid var(--line-l2)', paddingTop: 22 }}><Stat to={100} suffix="%" label="Role-scoped access" /></div>
          </div>
        </div>
      </section>

      {/* ── Platform architecture + sticky walkthrough (dark) ───────────── */}
      <section className="nrv-dark-2 nrv-grid-bg-d" style={{ paddingBlock: 'clamp(70px,11vh,140px)' }}>
        <div className="nrv-wrap">
          <div data-reveal className="nrv-eyebrow" style={{ marginBottom: 20 }}>The platform</div>
          <h2 data-reveal data-delay="1" className="nrv-display" style={{ fontSize: 'clamp(28px,4vw,52px)', fontWeight: 500, maxWidth: 820, marginBottom: 'clamp(30px,5vh,52px)' }}>
            Streamline every department from one workspace.
          </h2>

          {/* three numbered isometric pillars */}
          <div className="nrv-pillar-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 'clamp(20px,3vw,44px)', marginBottom: 'clamp(50px,8vh,96px)' }}>
            {PILLARS.map(([h, b], i) => (
              <div key={i} data-reveal data-delay={String(i + 1)} className="nrv-pillar">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
                  <span className="nrv-mono" style={{ fontSize: 11, color: 'var(--accent)' }}>{String(i + 1).padStart(2, '0')}</span>
                  <svg width="48" height="40" viewBox="0 0 76 64" aria-hidden="true">
                    <path d="M0,22 L38,0 L76,22 L38,44 Z" className={i === 1 ? 'nrv-wire-accent' : 'nrv-wire'} strokeWidth="1.4" />
                    <path d="M0,22 L0,42 L38,64 L38,44 Z" className={i === 1 ? 'nrv-wire-accent' : 'nrv-wire'} strokeWidth="1.4" opacity="0.75" />
                    <path d="M76,22 L76,42 L38,64 L38,44 Z" className={i === 1 ? 'nrv-wire-accent' : 'nrv-wire'} strokeWidth="1.4" opacity="0.55" />
                  </svg>
                </div>
                <h3 className="nrv-display" style={{ fontSize: 'clamp(18px,1.7vw,23px)', fontWeight: 600, marginBottom: 12 }}>{h}</h3>
                <p style={{ color: 'var(--mut-d)', fontSize: 14.5, lineHeight: 1.6 }}>{b}</p>
              </div>
            ))}
          </div>

          <div className="nrv-walk" style={{ display: 'grid', gridTemplateColumns: '240px 1fr 360px', gap: 'clamp(20px,3.5vw,56px)', alignItems: 'start' }}>
            {/* sticky index */}
            <nav className="nrv-walk-nav" style={{ position: 'sticky', top: 128, display: 'flex', flexDirection: 'column', gap: 4 }}>
              {WALK.map((w, i) => (
                <a key={w.k} href={`#step-${i}`} className={`nrv-step-link ${activeStep === i ? 'active' : ''}`}
                  style={{ padding: '12px 0 12px 16px', display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none' }}>
                  <w.icon size={16} style={{ opacity: activeStep === i ? 1 : 0.5 }} />
                  <span className="nrv-mono" style={{ fontSize: 11 }}>{w.name}</span>
                </a>
              ))}
            </nav>
            {/* steps */}
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {WALK.map((w, i) => (
                <div key={w.k} id={`step-${i}`} data-step={String(i)}
                  style={{ minHeight: 'clamp(300px,52vh,420px)', display: 'flex', flexDirection: 'column', justifyContent: 'center', borderTop: i === 0 ? 'none' : '1px solid var(--line-d)', paddingBlock: 36 }}>
                  <div data-reveal>
                    <div className="nrv-mono" style={{ fontSize: 11, color: 'var(--accent)', marginBottom: 20 }}>{String(i + 1).padStart(2, '0')} — {w.name}</div>
                    <h3 className="nrv-display" style={{ fontSize: 'clamp(24px,3vw,40px)', fontWeight: 500, maxWidth: 620, marginBottom: 18 }}>{w.head}</h3>
                    <p style={{ color: 'var(--mut-d)', fontSize: 'clamp(15px,1.3vw,17px)', lineHeight: 1.65, maxWidth: 560 }}>{w.body}</p>
                  </div>
                </div>
              ))}
            </div>
            {/* sticky per-module isometric visual */}
            <div className="nrv-walk-visual nrv-visual-sticky" style={{ aspectRatio: '1 / 1' }}>
              <OrbitVisual step={activeStep} />
            </div>
          </div>
        </div>
      </section>

      {/* ── Modules matrix (light) ──────────────────────────────────────── */}
      <section id="modules" className="nrv-light" style={{ paddingBlock: 'clamp(70px,11vh,140px)' }}>
        <div className="nrv-wrap">
          <div data-reveal className="nrv-eyebrow" style={{ marginBottom: 18 }}>Modules</div>
          <h2 data-reveal data-delay="1" className="nrv-display" style={{ fontSize: 'clamp(28px,4vw,52px)', fontWeight: 500, maxWidth: 760, marginBottom: 'clamp(36px,6vh,64px)' }}>
            A tool for every business function.
          </h2>
          <div className="nrv-mod-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', borderTop: '1px solid var(--line-l2)', borderLeft: '1px solid var(--line-l2)' }}>
            {MODULES.map(([label, Icon], i) => (
              <div key={i} data-reveal data-delay={String((i % 5) + 1)} className="nrv-mod-cell"
                style={{ borderRight: '1px solid var(--line-l2)', borderBottom: '1px solid var(--line-l2)', padding: 'clamp(18px,2vw,26px)', minHeight: 132, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', transition: 'background .2s' }}>
                <Icon size={22} strokeWidth={1.4} style={{ color: 'var(--fg-l)' }} />
                <div className="nrv-display" style={{ fontSize: 15, fontWeight: 600 }}>{label}</div>
              </div>
            ))}
            <div data-reveal className="nrv-mod-cell" style={{ borderRight: '1px solid var(--line-l2)', borderBottom: '1px solid var(--line-l2)', padding: 'clamp(18px,2vw,26px)', minHeight: 132, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', background: 'var(--paper-2)' }}>
              <ArrowUpRight size={22} strokeWidth={1.4} style={{ color: 'var(--accent)' }} />
              <Link to="/contact" className="nrv-display" style={{ fontSize: 15, fontWeight: 600, color: 'var(--fg-l)', textDecoration: 'none' }}>Need something else?</Link>
            </div>
          </div>
        </div>
      </section>

      {/* ── Department selector (dark) ──────────────────────────────────── */}
      <section id="departments" className="nrv-dark nrv-grid-bg-d" style={{ paddingBlock: 'clamp(70px,11vh,140px)' }}
        onMouseEnter={() => { deptHover.current = true }} onMouseLeave={() => { deptHover.current = false }}>
        <div className="nrv-wrap">
          <div data-reveal className="nrv-eyebrow" style={{ marginBottom: 18 }}>Departments</div>
          <h2 data-reveal data-delay="1" className="nrv-display" style={{ fontSize: 'clamp(28px,4vw,52px)', fontWeight: 500, maxWidth: 820, marginBottom: 34 }}>
            Department-focused, without limits.
          </h2>
          <div data-reveal data-delay="2" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 'clamp(30px,5vh,56px)' }}>
            {DEPARTMENTS.map((d, i) => (
              <button key={d.k} onClick={() => setDept(i)} className="nrv-mono"
                style={{
                  fontSize: 11, padding: '9px 16px', borderRadius: 2, cursor: 'pointer',
                  border: `1px solid ${dept === i ? 'var(--accent)' : 'var(--line-d2)'}`,
                  background: dept === i ? 'rgba(75,116,255,.12)' : 'transparent',
                  color: dept === i ? 'var(--fg-d)' : 'var(--mut-d)', transition: 'all .2s',
                }}>
                {d.k}
              </button>
            ))}
          </div>
          <div className="nrv-dept-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 40, alignItems: 'center', borderTop: '1px solid var(--line-d)', paddingTop: 'clamp(30px,5vh,56px)' }}>
            <div data-reveal>
              <div className="nrv-display" style={{ fontSize: 'clamp(26px,3vw,40px)', fontWeight: 500, marginBottom: 18 }}>{DEPARTMENTS[dept].k}</div>
              <p style={{ color: 'var(--mut-d)', fontSize: 'clamp(15px,1.3vw,17px)', lineHeight: 1.65, maxWidth: 440 }}>{DEPARTMENTS[dept].line}</p>
              <Link to="/contact" className="nrv-btn nrv-btn-ghost-d" style={{ marginTop: 28 }}>Request access <ArrowRight size={14} /></Link>
            </div>
            <div className="nrv-dept-art" style={{ aspectRatio: '420 / 340', width: '100%', maxWidth: 480, marginInline: 'auto' }}>
              <WireCluster nodes={DEPARTMENTS[dept].nodes} />
            </div>
          </div>
        </div>
      </section>

      {/* ── Security + CTA (light) ──────────────────────────────────────── */}
      <section id="security" className="nrv-light-2" style={{ paddingBlock: 'clamp(70px,11vh,140px)' }}>
        <div className="nrv-wrap">
          <div className="nrv-cta" style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 48, alignItems: 'center' }}>
            <div>
              <div data-reveal className="nrv-eyebrow" style={{ marginBottom: 20 }}>Access & security</div>
              <h2 data-reveal data-delay="1" className="nrv-display" style={{ fontSize: 'clamp(28px,4vw,52px)', fontWeight: 500, maxWidth: 620 }}>
                Everyone sees exactly what their role allows.
              </h2>
              <p data-reveal data-delay="2" style={{ marginTop: 22, color: 'var(--mut-l)', fontSize: 'clamp(15px,1.3vw,17px)', lineHeight: 1.65, maxWidth: 520 }}>
                Access is granted by your Super Admin and enforced on every tab and action —
                per department, per team and, for outreach, per state. Nothing is public, and
                nothing is shared further than it should be.
              </p>
              <div data-reveal data-delay="3" style={{ marginTop: 34, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                <Link to="/contact" className="nrv-btn nrv-btn-primary">Request access <ArrowRight size={14} /></Link>
                <Link to="/login" className="nrv-btn nrv-btn-ghost-l">Sign in</Link>
              </div>
            </div>
            <div data-reveal data-delay="2" style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
              {[['Role-based access', 'Super, admin, sub-admin and member roles, with per-tab capabilities.'],
                ['State-scoped outreach', 'Campaign scope and page access honour each user’s assigned states.'],
                ['Audit-ready', 'Daily reports, approvals and activity are tracked across the workspace.']].map(([h, b], i) => (
                <div key={i} style={{ padding: '20px 0', borderTop: '1px dashed var(--line-l2)' }}>
                  <div className="nrv-display" style={{ fontSize: 17, fontWeight: 600, marginBottom: 6 }}>{h}</div>
                  <p style={{ color: 'var(--mut-l)', fontSize: 14, lineHeight: 1.55 }}>{b}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ── Brand outro (dark, textured) ────────────────────────────────── */}
      <section className="nrv-outro" style={{ minHeight: '68vh', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
        <div className="nrv-outro-bands">
          <div className="nrv-outro-band" style={{ bottom: '12%' }} />
          <div className="nrv-outro-band" style={{ bottom: '26%', opacity: 0.6 }} />
        </div>
        <div className="nrv-wrap" data-reveal style={{ position: 'relative' }}>
          <svg width="72" height="72" viewBox="0 0 20 20" aria-hidden="true" style={{ margin: '0 auto 22px' }}>
            <path d="M3 13 L10 3 L13 3 L6 13 Z" fill="var(--accent)" />
            <path d="M8 17 L15 7 L18 7 L11 17 Z" fill="rgba(244,241,235,.9)" />
          </svg>
          <div className="nrv-display" style={{ fontSize: 'clamp(48px,10vw,120px)', fontWeight: 700, letterSpacing: '-0.03em', lineHeight: 1 }}>NERVE</div>
          <div className="nrv-mono" style={{ fontSize: 13, color: 'var(--mut-d)', marginTop: 18 }}>Adaptive operations</div>
          <div style={{ marginTop: 34 }}>
            <Link to="/contact" className="nrv-btn nrv-btn-primary">Request access <ArrowRight size={14} /></Link>
          </div>
        </div>
      </section>

      {/* ── Footer (dark) ───────────────────────────────────────────────── */}
      <footer className="nrv-dark" style={{ borderTop: '1px solid var(--line-d)', paddingBlock: 'clamp(50px,8vh,88px)' }}>
        <div className="nrv-wrap">
          <div className="nrv-foot-grid" style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr 1fr', gap: 40, marginBottom: 'clamp(40px,6vh,64px)' }}>
            <div>
              <Wordmark />
              <p style={{ marginTop: 18, color: 'var(--mut-d)', fontSize: 14, lineHeight: 1.6, maxWidth: 280 }}>
                Parul University’s unified operations platform — one workspace for every creative team.
              </p>
            </div>
            {[
              ['Platform', [['Reports & KRA', '#platform'], ['Modules', '#modules'], ['Departments', '#departments'], ['Security', '#security']]],
              ['Access', [['Sign in', '/login'], ['Request access', '/contact'], ['Contact', '/contact']]],
              ['Legal', [['Privacy', '/privacy'], ['Terms', '/terms']]],
            ].map(([title, links], i) => (
              <div key={i}>
                <div className="nrv-mono" style={{ fontSize: 11, color: 'var(--mut-d)', marginBottom: 18 }}>{title as string}</div>
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {(links as string[][]).map(([l, href]) => (
                    <li key={l}>
                      {href.startsWith('#')
                        ? <a href={href} style={{ color: 'var(--fg-d)', textDecoration: 'none', fontSize: 14 }}>{l}</a>
                        : <Link to={href} style={{ color: 'var(--fg-d)', textDecoration: 'none', fontSize: 14 }}>{l}</Link>}
                    </li>
                  ))}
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
  )
}
