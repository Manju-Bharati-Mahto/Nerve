import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Award, BarChart3, Boxes, CalendarDays, Check, ChevronLeft, ChevronRight,
  ClipboardList, Clapperboard, Download, FileCheck2, Images, KanbanSquare,
  Layers3, Menu, Megaphone, Newspaper, Pause, Play, Plus, ReceiptText,
  Send, ShieldCheck, Sparkles, Workflow, X,
} from 'lucide-react'
import BrandLogo from '@/components/BrandLogo'
import './operations-landing.css'

const OperationsScene = lazy(() => import('./OperationsScene'))
const clamp = (value: number) => Math.max(0, Math.min(1, value))
const departments = [
  { name: 'Branding', image: 'team', title: 'Every detail. Every request. Connected.', copy: 'Bring frame inventory, allocations, vendor work and branding requests into your team’s workspace.', blocks: ['Inventory', 'Requests', 'Quotations'] },
  { name: 'Design', image: 'design', title: 'A clear path from brief to final design.', copy: 'Keep project briefs, Kanban boards, reviews and the design gallery close to the people creating the work.', blocks: ['Briefs', 'Kanban', 'Gallery'] },
  { name: 'Outreach', image: 'collaborate', title: 'Move the next story forward.', copy: 'Coordinate campaigns, creators, video approvals and your publishing queue, with the context in one place.', blocks: ['Campaigns', 'Reviews', 'Publishing'] },
  { name: 'Media', image: 'media', title: 'From the first shoot to the final cut.', copy: 'Connect projects, shoot calendars, equipment and deliverable links throughout the production workflow.', blocks: ['Projects', 'Shoots', 'Deliverables'] },
  { name: 'SMC', image: 'production', title: 'Keep campus coverage connected.', copy: 'Organise institute coverage, assign work and bring submissions into a shared review process.', blocks: ['Institutes', 'Assignments', 'Submissions'] },
  { name: 'Content', image: 'crew', title: 'Keep the knowledge with the work.', copy: 'Bring content, knowledge entries and daily reporting into a workspace your team can return to.', blocks: ['Content', 'Knowledge', 'Reports'] },
]
const modules = [
  { name: 'Daily Reports', icon: ClipboardList, copy: 'Record your work and keep daily activity with your team.' },
  { name: 'KRA Management', icon: Award, copy: 'Keep responsibilities, scoring and reviews in the same workspace.' },
  { name: 'Frame Inventory', icon: Boxes, copy: 'Track frames, allocations and returns for branding operations.' },
  { name: 'Branding Requests', icon: FileCheck2, copy: 'Keep branding work organised from request through review.' },
  { name: 'Quotations', icon: ReceiptText, copy: 'Manage quotations within the branding request workflow.' },
  { name: 'Design Gallery', icon: Images, copy: 'Give the team a shared place to find and review design work.' },
  { name: 'Kanban Board', icon: KanbanSquare, copy: 'Follow design tasks through the stages of the project.' },
  { name: 'Outreach Campaigns', icon: Megaphone, copy: 'Coordinate campaigns, creators and publishing activity.' },
  { name: 'Video Workflow', icon: Clapperboard, copy: 'Keep video submissions and approval steps connected.' },
  { name: 'Publishing Queue', icon: Send, copy: 'Organise approved content and upcoming publishing work.' },
  { name: 'Analytics', icon: BarChart3, copy: 'Review the operational and campaign information available to your role.' },
  { name: 'Ask AI', icon: Sparkles, copy: 'Ask questions using your team’s knowledge base.' },
  { name: 'Newsletters', icon: Newspaper, copy: 'Create updates from the knowledge your team has collected.' },
  { name: 'Leave & Calendar', icon: CalendarDays, copy: 'Keep leave and calendar planning close to everyday work.' },
  { name: 'Data Exports', icon: Download, copy: 'Export supported workspace records when you need them elsewhere.' },
]
const workflows = [
  { name: 'Workspace', code: 'WRK', mode: 'workspace' as const, title: 'Manage the work that moves your day.', copy: 'Daily reports, KRAs, projects and approvals. Keep the next step with the work, so every handoff has its context.', tags: ['Daily reports', 'Projects', 'Approvals'] },
  { name: 'Knowledge', code: 'KNW', mode: 'knowledge' as const, title: 'Bring the information together.', copy: 'From frame inventory and branding requests to uploaded documents, keep the records your team needs inside the same workspace.', tags: ['Documents', 'Inventory', 'Requests'] },
  { name: 'Insights', code: 'INS', mode: 'insights' as const, title: 'See the picture behind the work.', copy: 'Explore dashboards, campaign activity and exports built around the information your team records and the access your role allows.', tags: ['Dashboards', 'Analytics', 'Exports'] },
  { name: 'Ask AI', code: 'ASK', mode: 'automation' as const, title: 'Put your team’s knowledge to work.', copy: 'Ask questions from the knowledge base and use your shared information to support the next decision.', tags: ['Questions', 'Knowledge base', 'Answers'] },
]
const records = [
  ['NRV–01', 'Campus branding request', 'Branding', 'Request review', 'In review'],
  ['NRV–02', 'Event design brief', 'Design', 'Project board', 'In progress'],
  ['NRV–03', 'Campaign video', 'Outreach', 'Video workflow', 'In review'],
  ['NRV–04', 'Shoot planning', 'Media', 'Production', 'Planned'],
  ['NRV–05', 'Institute coverage', 'SMC', 'Assignment', 'Assigned'],
  ['NRV–06', 'Knowledge entry', 'Content', 'Knowledge base', 'Draft'],
  ['NRV–07', 'Frame allocation', 'Branding', 'Inventory', 'Allocated'],
  ['NRV–08', 'Artwork review', 'Design', 'Design gallery', 'In review'],
  ['NRV–09', 'Publishing plan', 'Outreach', 'Publishing queue', 'Queued'],
  ['NRV–10', 'Deliverable links', 'Media', 'Project delivery', 'In progress'],
]
const navigation = [{ name: 'Platform', href: '#platform' }, { name: 'Modules', href: '#modules' }, { name: 'Departments', href: '#departments' }]

function useReducedMotion() {
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduced(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return reduced
}

function Scene({ mode = 'hero', paused, reduced, variant, labels }: { mode?: 'hero' | 'workspace' | 'knowledge' | 'insights' | 'automation' | 'department'; paused: boolean; reduced: boolean; variant?: number; labels?: readonly string[] }) {
  const host = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setReady(true); observer.disconnect() }
    }, { rootMargin: '300px' })
    if (host.current) observer.observe(host.current)
    return () => observer.disconnect()
  }, [])
  const placeholder = <div className="nvop-scene-placeholder" aria-hidden="true"><Layers3 size={72} strokeWidth={.7} /></div>
  return <div ref={host} className="nvop-scene-slot">{ready ? <Suspense fallback={placeholder}><OperationsScene mode={mode} paused={paused} reduced={reduced} variant={variant} labels={labels} /></Suspense> : placeholder}</div>
}

export default function Landing() {
  const reduced = useReducedMotion()
  const [paused, setPaused] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [activeStep, setActiveStep] = useState(0)
  const [department, setDepartment] = useState(0)
  const [spotlight, setSpotlight] = useState(0)
  const [storyVisible, setStoryVisible] = useState(false)
  const [storyHover, setStoryHover] = useState(false)
  const [storyFocus, setStoryFocus] = useState(false)
  const [storyManual, setStoryManual] = useState(false)
  const [departmentVisible, setDepartmentVisible] = useState(false)
  const [departmentHover, setDepartmentHover] = useState(false)
  const [departmentFocus, setDepartmentFocus] = useState(false)
  const [departmentManual, setDepartmentManual] = useState(false)
  const page = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLElement>(null)
  const outro = useRef<HTMLElement>(null)
  const story = useRef<HTMLElement>(null)
  const departmentSection = useRef<HTMLElement>(null)
  const selectedDepartment = departments[department]
  const selectedStory = departments[spotlight]
  const motionStopped = reduced || paused

  useEffect(() => {
    const previous = document.title
    document.title = 'Nerve — Your work, connected. | Parul University'
    return () => { document.title = previous }
  }, [])

  useEffect(() => {
    if (!menuOpen) return
    const root = page.current
    root?.querySelector<HTMLAnchorElement>('#nvop-mobile-navigation a')?.focus()
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setMenuOpen(false)
      root?.querySelector<HTMLButtonElement>('.nvop-menu-button')?.focus()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [menuOpen])

  useEffect(() => {
    const root = page.current
    if (!root) return
    let frame = 0
    const steps = Array.from(root.querySelectorAll<HTMLElement>('[data-workflow]'))
    const update = () => {
      frame = 0
      if (sheet.current) {
        const rect = sheet.current.getBoundingClientRect()
        const progress = clamp((window.innerHeight * .25 - rect.top) / Math.max(1, rect.height - window.innerHeight * .7))
        sheet.current.style.setProperty('--sheet-progress', String(motionStopped ? 1 : progress))
      }
      if (outro.current) {
        const rect = outro.current.getBoundingClientRect()
        const progress = motionStopped ? 1 : clamp(-rect.top / Math.max(1, rect.height - window.innerHeight))
        const reveal = clamp((progress - .06) / .4)
        outro.current.style.setProperty('--outro-progress', String(progress))
        outro.current.style.setProperty('--outro-ribbons', String(clamp(progress * 2.2)))
        outro.current.style.setProperty('--outro-reveal', String(reveal * reveal * (3 - 2 * reveal)))
      }
      let current = 0
      const followsArticleStart = reduced || window.innerWidth <= 760
      const activationLine = followsArticleStart && steps[0] ? parseFloat(getComputedStyle(steps[0]).scrollMarginTop) + 2 : window.innerHeight * .48
      steps.forEach((step, index) => { if (step.getBoundingClientRect().top <= activationLine) current = index })
      setActiveStep(current)
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }
    const reveals = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting) { entry.target.classList.add('is-visible'); reveals.unobserve(entry.target) }
    }), { threshold: .08 })
    root.querySelectorAll('[data-reveal]').forEach(element => reveals.observe(element))
    const visibility = new IntersectionObserver(([entry]) => setStoryVisible(entry.isIntersecting), { threshold: .2 })
    if (story.current) visibility.observe(story.current)
    const departmentVisibility = new IntersectionObserver(([entry]) => setDepartmentVisible(entry.isIntersecting), { threshold: .3 })
    if (departmentSection.current) departmentVisibility.observe(departmentSection.current)
    update()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => { cancelAnimationFrame(frame); reveals.disconnect(); visibility.disconnect(); departmentVisibility.disconnect(); window.removeEventListener('scroll', schedule); window.removeEventListener('resize', schedule) }
  }, [motionStopped, reduced])

  useEffect(() => {
    if (motionStopped || !storyVisible || storyHover || storyFocus || storyManual) return
    const timer = window.setInterval(() => setSpotlight(index => (index + 1) % departments.length), 5000)
    return () => window.clearInterval(timer)
  }, [motionStopped, storyVisible, storyHover, storyFocus, storyManual])

  useEffect(() => {
    if (motionStopped || !departmentVisible || departmentHover || departmentFocus || departmentManual) return
    const timer = window.setInterval(() => {
      if (!document.hidden) setDepartment(index => (index + 1) % departments.length)
    }, 6000)
    return () => window.clearInterval(timer)
  }, [motionStopped, departmentVisible, departmentHover, departmentFocus, departmentManual])

  const changeStory = (direction: number) => {
    setStoryManual(true)
    setSpotlight(index => (index + direction + departments.length) % departments.length)
  }
  const selectDepartment = (index: number) => {
    setDepartmentManual(true)
    setDepartment((index + departments.length) % departments.length)
  }

  return <div ref={page} className={`nvop ${motionStopped ? 'nvop-still' : ''} ${reduced ? 'nvop-reduced' : ''}`}>
    <a href="#main-content" className="nvop-skip">Skip to content</a>
    <div className="nvop-studio-label" aria-hidden="true">NERVE / YOUR WORK, CONNECTED.</div>
    <div className="nvop-stage">
      <header className="nvop-header">
        <div className="nvop-wrap nvop-header-inner">
          <a href="#top" className="nvop-logo" aria-label="Nerve home"><BrandLogo /></a>
          <nav id="nvop-mobile-navigation" aria-label="Main navigation" className={menuOpen ? 'is-open' : ''}>{navigation.map(item => <a key={item.href} href={item.href} onClick={() => setMenuOpen(false)}>{item.name}</a>)}<Link to="/contact" onClick={() => setMenuOpen(false)}>Request access</Link></nav>
          <div className="nvop-header-actions"><button className="nvop-motion-control" onClick={() => setPaused(value => !value)} disabled={reduced} aria-pressed={motionStopped} aria-label={reduced ? 'Animations disabled by reduced motion preference' : paused ? 'Play animations' : 'Pause animations'}>{motionStopped ? <Play size={15} /> : <Pause size={15} />}<span>{motionStopped ? 'Motion off' : 'Motion on'}</span></button><Link to="/login" className="nvop-button nvop-button-light">Sign in</Link><button className="nvop-menu-button" aria-expanded={menuOpen} aria-controls="nvop-mobile-navigation" aria-label={menuOpen ? 'Close menu' : 'Open menu'} onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? <X /> : <Menu />}</button></div>
        </div>
      </header>
      <main id="main-content">
        <section id="top" className="nvop-hero nvop-dark" aria-labelledby="nvop-hero-title">
          <div className="nvop-wrap nvop-hero-grid"><div className="nvop-hero-copy"><span className="nvop-eyebrow">Parul University / Connected operations</span><h1 id="nvop-hero-title">Your teams.<br />Your work.<br /><span>One Nerve.</span></h1><p>One workspace for the people behind the work. Bring projects, approvals, reporting and shared knowledge together, with tools shaped around your department.</p><div className="nvop-actions"><Link to="/login" className="nvop-button nvop-button-light">Open workspace</Link><a href="#platform" className="nvop-text-link">Explore the platform</a></div></div><div className="nvop-hero-art" role="img" aria-label="A wire globe unfolds into orbiting blue blocks and assembles into a layered workspace"><Scene paused={motionStopped} reduced={reduced} /></div></div>
          <div className="nvop-capabilities nvop-wrap">{[['Plan', 'the next step'], ['Create', 'with your team'], ['Review', 'with context'], ['Track', 'everyday work'], ['Explore', 'your information'], ['Ask', 'your knowledge base']].map(([verb, detail]) => <div key={verb}><strong>{verb}</strong><span>{detail}</span></div>)}</div>
        </section>
        <section ref={sheet} className="nvop-sheet-scroll nvop-dark" aria-labelledby="nvop-sheet-title">
          <div className="nvop-sheet-pin"><div className="nvop-wrap"><div className="nvop-sheet-heading"><h2 id="nvop-sheet-title">The work comes into focus.</h2><span className="nvop-eyebrow">An illustrative workspace preview</span></div><div className="nvop-sheet-perspective"><div className="nvop-sheet">
            <div className="nvop-sheet-toolbar"><span><Layers3 size={18} /> Nerve / Work overview</span><span>Illustrative example · No live data</span></div><div className="nvop-sheet-tabs"><strong>All departments</strong><span>Projects</span><span>Requests</span><span>Reports</span><span className="nvop-sheet-view">Table view</span></div>
            <div className="nvop-table-scroll" tabIndex={0} role="region" aria-label="Illustrative Nerve records"><table><caption className="nvop-sr-only">Illustrative Nerve workflow records, not live operational data.</caption><thead><tr>{['Reference', 'Work item', 'Department', 'Workflow', 'Status'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{records.map((row, i) => <tr key={row[0]}>{row.map((value, column) => <td key={column} className={column > 1 ? 'nvop-sheet-detail' : ''}>{column === 4 ? <span className={`nvop-status nvop-status-${i % 3}`}>{value}</span> : value}</td>)}</tr>)}</tbody></table></div><div className="nvop-sheet-bottom"><span>{records.length} illustrative records</span><span>Different workflows. A connected view.</span></div>
          </div></div></div></div>
        </section>
        <section id="platform" className="nvop-editorial nvop-light" aria-labelledby="nvop-platform-title"><div className="nvop-wrap"><span className="nvop-eyebrow" data-reveal>Built around the work</span><h2 id="nvop-platform-title" className="nvop-editorial-title" data-reveal>Different tools. Scattered context.<br />There’s a more connected way.</h2><div className="nvop-principles">{[
          { icon: Workflow, title: 'Your department.\nYour way of working.', lead: 'The right tools for the work at hand.', copy: 'Branding requests are different from a design brief. Media production is different from a content update. Nerve gives each department its own workflows inside one connected platform.' },
          { icon: ShieldCheck, title: 'The right access.\nThe right context.', lead: 'Access follows your role.', copy: 'Your administrator grants department access, roles and capabilities. Nerve uses those permissions to determine the tools and records available to each person.' },
          { icon: Layers3, title: 'Less switching.\nMore continuity.', lead: 'Keep the information with the work.', copy: 'Daily reporting, projects, approvals and shared knowledge belong close together. Bring them into your department’s workspace, so the next person can pick up the thread.' },
        ].map(item => <article key={item.lead} data-reveal><div><item.icon size={24} strokeWidth={1.3} /><h3>{item.title}</h3></div><div><h4>{item.lead}</h4><p>{item.copy}</p></div></article>)}</div></div></section>
        <section ref={story} className="nvop-stories nvop-light" aria-labelledby="nvop-stories-title" onMouseEnter={() => setStoryHover(true)} onMouseLeave={() => setStoryHover(false)} onFocusCapture={() => setStoryFocus(true)} onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setStoryFocus(false) }}>
          <div className="nvop-wrap"><div className="nvop-centered"><span className="nvop-eyebrow">Built for the teams behind Parul</span><h2 id="nvop-stories-title">One workspace.<br /><span className="nvop-changing-word" key={selectedStory.name}>{selectedStory.name}</span>, connected.</h2><p>Different responsibilities. A shared place to move them forward.</p></div><div className="nvop-department-strip" aria-label="Nerve departments">{departments.map((item, i) => <button key={item.name} aria-pressed={spotlight === i} onClick={() => { setStoryManual(true); setSpotlight(i) }}>{item.name}</button>)}</div><div className="nvop-story" key={spotlight}><div className="nvop-story-image"><img src={`/landing/${selectedStory.image}.jpg`} alt="" loading="lazy" /><span>Illustrative creative-team imagery</span></div><div className="nvop-story-copy"><span className="nvop-eyebrow">Workflow spotlight / {selectedStory.name}</span><h3>{selectedStory.title}</h3><p>{selectedStory.copy}</p><div className="nvop-story-tags">{selectedStory.blocks.map(block => <span key={block}>{block}</span>)}</div><a className="nvop-text-link" href="#departments" onClick={() => selectDepartment(spotlight)}>Explore your department</a></div></div><div className="nvop-story-controls"><button aria-label="Previous department preview" onClick={() => changeStory(-1)}><ChevronLeft size={20} /></button><span aria-live={storyManual ? 'polite' : 'off'}>{selectedStory.name} / {spotlight + 1} of {departments.length}</span><button aria-label="Next department preview" onClick={() => changeStory(1)}><ChevronRight size={20} /></button></div><div className="nvop-product-counts"><div><strong>{departments.length}</strong><span>departments, connected</span></div><div><strong>{modules.length}</strong><span>workspace capabilities</span></div><div><strong>1</strong><span>place to bring it together</span></div></div></div>
        </section>
        <section id="workflows" className="nvop-workflows nvop-dark" aria-labelledby="nvop-workflows-title">
          <div className="nvop-wrap">
            <div className="nvop-centered" data-reveal><span className="nvop-eyebrow">The work. The context. The next step.</span><h2 id="nvop-workflows-title">Keep your<br />operations connected.</h2></div>
            <div className="nvop-walk-grid">
              <nav className="nvop-workflow-rail" aria-label="Platform walkthrough">{workflows.map((item, i) => <a key={item.code} href={`#workflow-${i}`} aria-current={activeStep === i ? 'step' : undefined} onClick={() => setActiveStep(i)}><span>{item.code}</span>{item.name}</a>)}</nav>
              <div className="nvop-workflow-steps">{workflows.map((item, i) => <article id={`workflow-${i}`} data-workflow={i} key={item.code} className={activeStep === i ? 'is-active' : ''}>
                <div className="nvop-workflow-copy"><span className="nvop-eyebrow">{item.code} / {item.name}</span><h3>{item.title}</h3><p>{item.copy}</p><div className="nvop-workflow-tags">{item.tags.map(tag => <span key={tag}>{tag}</span>)}</div></div>
                <div className="nvop-workflow-visual" role="img" aria-label={`${item.name}: ${item.tags.join(', ')}`}><Scene mode={item.mode} paused={motionStopped} reduced={reduced} labels={item.tags} /></div>
                <a className="nvop-text-link" href="#modules">Explore the capabilities</a>
              </article>)}</div>
            </div>
            <div className="nvop-workflow-close"><h3>One place.<br />A clearer way forward.</h3><Link to="/login" className="nvop-button nvop-button-light">Open workspace</Link></div>
          </div>
        </section>
        <section id="modules" className="nvop-modules nvop-light" aria-labelledby="nvop-modules-title"><div className="nvop-wrap"><span className="nvop-eyebrow" data-reveal>Tools for the everyday</span><div className="nvop-section-split"><h2 id="nvop-modules-title" data-reveal>The capabilities<br />behind the work.</h2><p data-reveal>Explore the tools available across Nerve.<br />Your role determines what appears in your workspace.</p></div><div className="nvop-module-grid">{modules.map(item => <details key={item.name} className="nvop-module"><summary><item.icon size={30} strokeWidth={1.15} /><span>{item.name}</span><Plus className="nvop-module-plus" size={16} /></summary><p>{item.copy}</p></details>)}</div></div></section>
        <section ref={departmentSection} id="departments" className="nvop-departments nvop-light" aria-labelledby="nvop-departments-title" onMouseEnter={() => setDepartmentHover(true)} onMouseLeave={() => setDepartmentHover(false)} onFocusCapture={() => setDepartmentFocus(true)} onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDepartmentFocus(false) }}><div className="nvop-wrap"><div className="nvop-centered" data-reveal><span className="nvop-eyebrow">Six departments. One connected platform.</span><h2 id="nvop-departments-title">Built for your team.<br />Shaped around your work.</h2><p>Keep the workflows that make your department yours.<br />Bring the context together in Nerve.</p></div><div role="tablist" aria-label="Choose your department" className="nvop-department-tabs" onKeyDown={event => {
          const target = event.target as HTMLElement
          const current = Number(target.dataset.department)
          if (!Number.isInteger(current)) return
          const next = event.key === 'ArrowRight' ? current + 1 : event.key === 'ArrowLeft' ? current - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? departments.length - 1 : null
          if (next === null) return
          event.preventDefault()
          const normalized = (next + departments.length) % departments.length
          selectDepartment(normalized)
          document.getElementById(`nvop-department-${normalized}`)?.focus()
        }}>{departments.map((item, i) => <button key={item.name} id={`nvop-department-${i}`} data-department={i} role="tab" aria-selected={department === i} aria-controls="nvop-department-panel" tabIndex={department === i ? 0 : -1} onClick={() => selectDepartment(i)}>{item.name}</button>)}</div><div id="nvop-department-panel" role="tabpanel" aria-labelledby={`nvop-department-${department}`} tabIndex={0} className="nvop-department-panel"><div className="nvop-department-info"><span className="nvop-eyebrow">Nerve / {selectedDepartment.name}</span><h3>{selectedDepartment.title}</h3><p>{selectedDepartment.copy}</p><ul>{selectedDepartment.blocks.map(block => <li key={block}><Check size={15} />{block}</li>)}</ul><Link to="/login" className="nvop-button nvop-button-dark">Open workspace</Link></div><div className="nvop-department-art" role="img" aria-label={`${selectedDepartment.name} workflow: ${selectedDepartment.blocks.join(', ')}`}><Scene mode="department" paused={motionStopped} reduced={reduced} variant={department} labels={selectedDepartment.blocks} /></div></div></div></section>
        <section className="nvop-access nvop-light" aria-labelledby="nvop-access-title"><div className="nvop-access-wire nvop-access-wire-left" aria-hidden="true"><Boxes strokeWidth={.4} /></div><div className="nvop-access-wire nvop-access-wire-right" aria-hidden="true"><Layers3 strokeWidth={.4} /></div><div className="nvop-centered" data-reveal><span className="nvop-eyebrow">Your next step, connected</span><h2 id="nvop-access-title">Bring your work<br />to Nerve.</h2><p>Already part of the team? Your workspace is ready.<br />Need access? Start with your department administrator.</p><div className="nvop-actions"><Link className="nvop-button nvop-button-dark" to="/login">Sign in to Nerve</Link><Link to="/contact" className="nvop-text-link">Request access</Link></div></div></section>
      </main>
      <footer className="nvop-footer nvop-dark"><div className="nvop-wrap nvop-footer-grid"><div><a href="#top" className="nvop-logo" aria-label="Nerve home"><BrandLogo /></a><p>Your people. Your processes.<br />Your work, connected.</p></div><div><span className="nvop-eyebrow">Platform</span>{navigation.map(item => <a key={item.href} href={item.href}>{item.name}</a>)}<a href="#workflows">How it connects</a></div><div><span className="nvop-eyebrow">Departments</span>{departments.map((item, i) => <a key={item.name} href="#departments" onClick={() => selectDepartment(i)}>{item.name}</a>)}</div><div><span className="nvop-eyebrow">Your workspace</span><Link to="/login">Sign in</Link><Link to="/contact">Request access</Link><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link></div></div><div className="nvop-wrap nvop-footer-bottom"><span>© {new Date().getFullYear()} Parul University · Nerve</span><a href="#top">Back to top</a></div></footer>
    </div>
    <section ref={outro} className="nvop-outro nvop-dark" aria-label="Nerve: your work, connected">
      <div className="nvop-outro-pin">
        <div className="nvop-outro-meta"><span>NERVE</span><span>YOUR WORK, CONNECTED.<br />PARUL UNIVERSITY</span><a href="#top">Back to top</a></div>
        <div className="nvop-outro-bars" aria-hidden="true"><i /><i /><i /></div>
        <div className="nvop-outro-mark"><BrandLogo /></div>
        <span className="nvop-outro-caption">THE WORK CONNECTS HERE.</span>
      </div>
    </section>
  </div>
}
