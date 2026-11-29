import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import useEmblaCarousel from 'embla-carousel-react'
import { Check, ChevronLeft, ChevronRight, CirclePause, CirclePlay, Layers3, Menu, Plus, Workflow, X } from 'lucide-react'
import BrandLogo from '@/components/BrandLogo'
import './hope-landing.css'

const departments = [
  { name: 'Branding', image: 'team', title: 'Make every detail count.', description: 'Keep frame inventory, allocations, vendor work and branding requests connected.', steps: ['Frame inventory', 'Requests & quotations', 'Allocations & returns'] },
  { name: 'Design', image: 'design', title: 'Give good ideas a clear path.', description: 'Bring briefs, projects, reviews and the design gallery into one creative workflow.', steps: ['Project briefs', 'Kanban board', 'Design gallery'] },
  { name: 'Outreach', image: 'collaborate', title: 'Take your next story further.', description: 'Coordinate campaigns, creators, video approvals and the publishing queue.', steps: ['Campaign planning', 'Video approvals', 'Publishing queue'] },
  { name: 'Media', image: 'media', title: 'From the first brief to the final cut.', description: 'Connect projects, shoots, equipment and deliverables without losing the context.', steps: ['Shoot calendar', 'Equipment tracking', 'Deliverable links'] },
  { name: 'SMC', image: 'production', title: 'Keep campus stories connected.', description: 'Organise institute coverage, assigned work and submissions in a shared team workflow.', steps: ['Institute coverage', 'Work assignments', 'Submission reviews'] },
  { name: 'Content', image: 'crew', title: 'Turn shared knowledge into better work.', description: 'Keep content, knowledge entries and daily reporting within reach of your team.', steps: ['Content workspace', 'Knowledge entries', 'Daily reporting'] },
]
const capabilities = ['Daily Reports', 'KRA Management', 'Frame Inventory', 'Branding Requests', 'Quotations', 'Design Gallery', 'Kanban Board', 'Outreach Campaigns', 'Video Workflow', 'Publishing Queue', 'Analytics', 'Ask AI', 'Newsletters', 'Leave & Calendar', 'Data Exports']
const guides = [
  { category: 'Plan your day', title: 'A clearer picture of the work ahead.', copy: 'Daily reports, KRAs and calendars keep priorities close.', image: 'team', tags: ['Daily Reports', 'KRA Management', 'Leave & Calendar'] },
  { category: 'Move work forward', title: 'Every request has a next step.', copy: 'Keep requests, quotations and inventory in their team workspace.', image: 'design', tags: ['Branding Requests', 'Quotations', 'Frame Inventory'] },
  { category: 'Create together', title: 'More room for your next good idea.', copy: 'Connect briefs, design reviews and production workflows.', image: 'production', tags: ['Design Gallery', 'Kanban Board', 'Video Workflow'] },
  { category: 'Stay connected', title: 'Keep the knowledge with the team.', copy: 'Find information, follow campaigns and share updates.', image: 'collaborate', tags: ['Ask AI', 'Outreach Campaigns', 'Newsletters'] },
]
const clamp = (n: number) => Math.max(0, Math.min(1, n))

function useReducedMotion() {
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduced(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return reduced
}

function MotionVideo({ label, reduced, className = '' }: { label: string; reduced: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [enabled, setEnabled] = useState(!reduced)
  const [playing, setPlaying] = useState(false)
  useEffect(() => setEnabled(!reduced), [reduced])
  useEffect(() => {
    const video = ref.current
    if (!video) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && enabled) void video.play().catch(() => setPlaying(false))
      else video.pause()
    }, { threshold: 0.05 })
    observer.observe(video)
    return () => { observer.disconnect(); video.pause() }
  }, [enabled])
  return <div className={`nr-video ${className}`}>
    <video ref={ref} muted loop playsInline preload="metadata" poster="/landing/teamwork-poster.jpg" aria-label={label} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}>
      <source src="/landing/teamwork.mp4" type="video/mp4" />
    </video>
    <button type="button" className="nr-video-control" onClick={() => {
      setEnabled(!playing)
      if (playing) ref.current?.pause()
      else void ref.current?.play().catch(() => { setEnabled(false); setPlaying(false) })
    }} aria-label={`${playing ? 'Pause' : 'Play'} ${label}`}>
      {playing ? <CirclePause size={22} /> : <CirclePlay size={22} />}
    </button>
  </div>
}

function Count({ value, reduced }: { value: number; reduced: boolean }) {
  const [count, setCount] = useState(reduced ? value : 0)
  useEffect(() => {
    if (reduced) { setCount(value); return }
    const start = performance.now()
    let frame: number
    const tick = (now: number) => {
      const progress = clamp((now - start) / 850)
      setCount(Math.round(value * (1 - (1 - progress) ** 3)))
      if (progress < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [value, reduced])
  return <span aria-hidden="true">{String(count).padStart(2, '0')}</span>
}

function Impact({ reduced }: { reduced: boolean }) {
  const section = useRef<HTMLElement>(null)
  const [active, setActive] = useState(0)
  const stats = [{ value: departments.length, label: 'departments. A shared direction.', copy: 'Different teams. Connected work.' }, { value: capabilities.length, label: 'capabilities for the everyday.', copy: 'From planning and approvals to knowledge and reporting.' }, { value: 1, label: 'place to bring it all together.', copy: 'Your people, your processes, your Nerve.' }]
  useEffect(() => {
    if (reduced) return
    let frame = 0
    const update = () => {
      frame = 0
      const element = section.current
      if (!element) return
      const rect = element.getBoundingClientRect()
      const progress = clamp(-rect.top / (rect.height - window.innerHeight))
      element.style.setProperty('--rise', `${70 - progress * 105}%`)
      setActive(Math.min(2, Math.floor(progress * 3)))
    }
    const scroll = () => { if (!frame) frame = requestAnimationFrame(update) }
    update()
    window.addEventListener('scroll', scroll, { passive: true })
    window.addEventListener('resize', scroll)
    return () => { cancelAnimationFrame(frame); window.removeEventListener('scroll', scroll); window.removeEventListener('resize', scroll) }
  }, [reduced])
  return <section ref={section} className={`nr-impact ${reduced ? 'is-reduced' : ''}`} aria-labelledby="impact-title">
    <div className="nr-impact-pin">
      <div className="nr-wave" aria-hidden="true" />
      <div className="nr-impact-content">
        <span className="nr-eyebrow">A little more connected. A lot more possible.</span>
        <h2 id="impact-title">Great work happens<br />when we work together.</h2>
        {reduced ? <div className="nr-reduced-stats">{stats.map(stat => <div key={stat.value}><strong>{stat.value}</strong><p>{stat.label}</p></div>)}</div> : <div className="nr-stat" aria-hidden="true">
          <div className="nr-stat-number" key={active}><Count value={stats[active].value} reduced={reduced} /></div>
          <h3>{stats[active].label}</h3><p>{stats[active].copy}</p>
          <div className="nr-progress">{stats.map((_, i) => <span key={i} className={i === active ? 'is-active' : ''} />)}</div>
        </div>}
        <p className="nr-sr-only">Six departments, fifteen capabilities, one connected workspace.</p>
      </div>
    </div>
  </section>
}

function DepartmentCarousel({ reduced }: { reduced: boolean }) {
  const [viewport, api] = useEmblaCarousel({ loop: true, align: 'center', duration: reduced ? 0 : 25 })
  const [selected, setSelected] = useState(1)
  const onSelect = useCallback(() => { if (api) setSelected(api.selectedScrollSnap()) }, [api])
  useEffect(() => {
    if (!api) return
    api.scrollTo(1, true)
    onSelect()
    api.on('select', onSelect)
    return () => { api.off('select', onSelect) }
  }, [api, onSelect])
  return <section id="departments" className="nr-departments" aria-labelledby="departments-title">
    <div className="nr-section-heading"><span className="nr-eyebrow">People at the heart of every process</span><h2 id="departments-title">Different strengths.<br />One shared workspace.</h2><p>Built around the way your department works.</p></div>
    <div className="nr-dept-viewport" ref={viewport} role="region" aria-roledescription="carousel" aria-label="Nerve departments" onKeyDown={event => { if (event.key === 'ArrowLeft') { event.preventDefault(); api?.scrollPrev() } if (event.key === 'ArrowRight') { event.preventDefault(); api?.scrollNext() } }} tabIndex={0}>
      <div className="nr-dept-track">{departments.map((dept, i) => <article className={`nr-dept-card ${i === selected ? 'is-selected' : ''}`} key={dept.name} aria-label={`${i + 1} of ${departments.length}: ${dept.name}`}>
        <img src={`/landing/${dept.image}.jpg`} alt="" loading="lazy" />
        <div className="nr-dept-caption"><span>{dept.name}</span><h3>{dept.title}</h3><p>{dept.description}</p></div>
      </article>)}</div>
    </div>
    <div className="nr-carousel-controls"><button onClick={() => api?.scrollPrev()} aria-label="Previous department"><ChevronLeft /></button><p aria-live="polite">{departments[selected].name} <span> / {String(selected + 1).padStart(2, '0')}</span></p><button onClick={() => api?.scrollNext()} aria-label="Next department"><ChevronRight /></button></div>
  </section>
}

function Guides({ reduced }: { reduced: boolean }) {
  const [viewport, api] = useEmblaCarousel({ align: 'start', containScroll: 'trimSnaps', duration: reduced ? 0 : 25 })
  const [canPrev, setCanPrev] = useState(false)
  const [canNext, setCanNext] = useState(true)
  useEffect(() => {
    if (!api) return
    const update = () => { setCanPrev(api.canScrollPrev()); setCanNext(api.canScrollNext()) }
    update()
    api.on('select', update).on('reInit', update)
    return () => { api.off('select', update).off('reInit', update) }
  }, [api])
  return <section id="possibilities" className="nr-guides nr-wrap" aria-labelledby="guides-title">
    <div className="nr-guides-heading"><div><span className="nr-eyebrow">Less chasing. More creating.</span><h2 id="guides-title">Make space for<br />what comes next.</h2></div><div className="nr-carousel-controls"><button disabled={!canPrev} onClick={() => api?.scrollPrev()} aria-label="Previous capabilities"><ChevronLeft /></button><button disabled={!canNext} onClick={() => api?.scrollNext()} aria-label="Next capabilities"><ChevronRight /></button></div></div>
    <div className="nr-guide-viewport" ref={viewport}><div className="nr-guide-track">{guides.map((guide, i) => <article className="nr-guide" key={guide.category}>
      <div className={`nr-guide-image nr-guide-image-${i}`}><img src={`/landing/${guide.image}.jpg`} alt="" loading="lazy" /><span className="nr-guide-index">0{i + 1}</span></div>
      <span className="nr-eyebrow">{guide.category}</span><h3>{guide.title}</h3><p>{guide.copy}</p><div className="nr-tags">{guide.tags.map(tag => <span key={tag}>{tag}</span>)}</div>
    </article>)}</div></div>
    <details className="nr-capabilities"><summary>Explore all {capabilities.length} capabilities <Plus size={18} /></summary><div>{capabilities.map(item => <span key={item}><Check size={16} />{item}</span>)}</div></details>
  </section>
}

export default function Landing() {
  const reduced = useReducedMotion()
  const [menuOpen, setMenuOpen] = useState(false)
  const [department, setDepartment] = useState(0)
  const closing = useRef<HTMLElement>(null)
  const chosen = departments[department]
  useEffect(() => {
    const previous = document.title
    document.title = 'Nerve — Great work, together. | Parul University'
    return () => { document.title = previous }
  }, [])
  useEffect(() => {
    if (reduced) return
    let frame = 0
    const observer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting) { entry.target.classList.add('nr-visible'); observer.unobserve(entry.target) }
    }), { threshold: 0.12 })
    document.querySelectorAll('.nr-page [data-reveal]').forEach(element => observer.observe(element))
    const update = () => {
      frame = 0
      const element = closing.current
      if (element) element.style.setProperty('--float', `${(clamp((window.innerHeight - element.getBoundingClientRect().top) / (window.innerHeight + element.offsetHeight)) - .5) * 95}px`)
    }
    const scroll = () => { if (!frame) frame = requestAnimationFrame(update) }
    update()
    window.addEventListener('scroll', scroll, { passive: true })
    return () => { observer.disconnect(); cancelAnimationFrame(frame); window.removeEventListener('scroll', scroll) }
  }, [reduced])
  return <div className={`nr-page ${reduced ? 'nr-reduced' : ''}`}>
    <a href="#main" className="nr-skip">Skip to content</a>
    <div className="nr-stage">
      <header className="nr-header nr-wrap">
        <a href="#top" aria-label="Nerve home" className="nr-logo"><BrandLogo /></a>
        <nav className={menuOpen ? 'is-open' : ''} aria-label="Main navigation"><a href="#why-nerve" onClick={() => setMenuOpen(false)}>Why Nerve</a><a href="#departments" onClick={() => setMenuOpen(false)}>Our departments</a><a href="#possibilities" onClick={() => setMenuOpen(false)}>The possibilities</a></nav>
        <Link className="nr-button nr-button-small nr-header-cta" to="/login">Open workspace</Link>
        <button className="nr-menu" aria-label={menuOpen ? 'Close menu' : 'Open menu'} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? <X /> : <Menu />}</button>
      </header>
      <main id="main">
        <section id="top" className="nr-hero nr-wrap" aria-labelledby="hero-title">
          <div className="nr-hero-topline"><span className="nr-eyebrow">Parul University's connected workspace</span><span className="nr-live"><i /> Made for our teams</span></div>
          <h1 id="hero-title"><span className="nr-hero-line">Great <span className="nr-hero-film"><MotionVideo label="hero team footage" reduced={reduced} /></span></span><span className="nr-hero-line">work, together<span className="nr-period">.</span></span></h1>
          <div className="nr-hero-bottom"><p>Ideas, people and everyday work.<br />A little closer. A lot more connected.</p><div className="nr-actions"><Link to="/login" className="nr-button">Find your workspace</Link><a className="nr-text-link" href="#why-nerve">Discover Nerve <span aria-hidden="true">↓</span></a></div></div>
          <div className="nr-hero-strip"><span>One Nerve. Every team.</span><div>{departments.map(dept => <a href="#departments" key={dept.name}>{dept.name}</a>)}</div><span className="nr-scroll-cue">Scroll to explore <span aria-hidden="true">↓</span></span></div>
        </section>
        <section id="why-nerve" className="nr-intro nr-wrap" aria-labelledby="intro-title">
          <div className="nr-section-heading" data-reveal><span className="nr-eyebrow">A better rhythm for everyday work</span><h2 id="intro-title">Big ideas need<br />a little less busywork.</h2><p>Nerve brings your department's work into one place,<br className="nr-desktop-break" /> so the next step is easier to see.</p></div>
          <div className="nr-intro-cards">{[
            { icon: Layers3, title: 'Bring work together.', copy: 'Keep projects, requests and team knowledge close, with the tools your department needs.', link: '#departments', label: 'Explore departments' },
            { icon: Workflow, title: 'Keep things moving.', copy: 'Follow briefs, reviews and approvals through the workflows already built for your team.', link: '#in-motion', label: 'See the workflow' },
            { icon: Check, title: 'See the bigger picture.', copy: 'Turn daily reports, KRAs and team activity into a clearer view of what comes next.', link: '#possibilities', label: 'Explore capabilities' },
          ].map(card => <a className="nr-intro-card" href={card.link} key={card.title} data-reveal><card.icon size={28} strokeWidth={1.4} /><h3>{card.title}</h3><p>{card.copy}</p><span className="nr-card-bottom">{card.label}<span className="nr-circle"><Plus size={20} /></span></span></a>)}</div>
        </section>
        <Impact reduced={reduced} />
        <section id="workspace" className="nr-choose" aria-labelledby="choose-title">
          <div className="nr-pebble nr-pebble-one" aria-hidden="true" /><div className="nr-pebble nr-pebble-two" aria-hidden="true" />
          <div className="nr-section-heading" data-reveal><span className="nr-eyebrow">Your team. Your way of working.</span><h2 id="choose-title">There's a place<br />for your next idea.</h2></div>
          <div className="nr-choose-card" data-reveal><span className="nr-eyebrow">Find your department</span><div className="nr-department-options" role="group" aria-label="Choose a department">{departments.map((dept, i) => <button key={dept.name} aria-pressed={i === department} onClick={() => setDepartment(i)}>{dept.name}</button>)}</div><div className="nr-chosen" aria-live="polite"><h3>{chosen.name}, connected.</h3><p>{chosen.description}</p><ul>{chosen.steps.map(step => <li key={step}><Check size={16} />{step}</li>)}</ul></div><Link to="/login" className="nr-button">Open workspace</Link><p className="nr-access-note">New to Nerve? <Link to="/contact">Request access from your administrator.</Link></p></div>
        </section>
        <DepartmentCarousel reduced={reduced} />
        <section id="in-motion" className="nr-cinema" aria-labelledby="cinema-title">
          <MotionVideo label="workspace team footage" reduced={reduced} className="nr-cinema-film" />
          <div className="nr-cinema-shade" aria-hidden="true" /><div className="nr-cinema-content nr-wrap"><span className="nr-eyebrow">Good work is a team effort</span><h2 id="cinema-title">From “what if”<br />to what's next.</h2><p>Plan it. Create it. Review it.<br />Keep the context with the work, every step of the way.</p><a href="#possibilities" className="nr-button">Explore the possibilities</a><div className="nr-workflow"><span><i /> A connected creative workflow</span><div><b>Brief</b><span>·</span><b>Create</b><span>·</span><b>Review</b><span>·</span><b>Deliver</b></div><p>Projects, design reviews and media deliverables in Nerve.</p></div></div><span className="nr-footage-note">Illustrative creative-team footage</span>
        </section>
        <Guides reduced={reduced} />
        <section ref={closing} className="nr-closing" aria-labelledby="closing-title">
          {['design', 'media', 'team', 'production', 'crew', 'collaborate'].map((image, i) => <img key={image} className={`nr-floating nr-floating-${i}`} src={`/landing/${image}.jpg`} alt="" loading="lazy" />)}
          <div className="nr-closing-copy" data-reveal><span className="nr-eyebrow">Your next chapter starts together</span><h2 id="closing-title">More connected.<br />More possible.</h2><p>Bring your work to Nerve.<br />Let's make something move.</p><Link className="nr-button" to="/login">Open your workspace</Link><Link className="nr-text-link" to="/contact">Need access? Start here.</Link></div>
        </section>
      </main>
      <footer className="nr-footer nr-wrap"><div className="nr-footer-top"><a className="nr-logo" href="#top" aria-label="Nerve home"><BrandLogo /></a><p>A shared space for<br />the work we do together.</p><div><a href="#why-nerve">Why Nerve</a><a href="#departments">Departments</a><Link to="/contact">Request access</Link></div><Link className="nr-button" to="/login">Let's get to work</Link></div><div className="nr-footer-bottom"><span>© {new Date().getFullYear()} Parul University · Nerve</span><div><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link><a href="#top">Back to top ↑</a></div></div></footer>
    </div>
  </div>
}
