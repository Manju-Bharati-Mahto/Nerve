import { useEffect, type ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Check } from 'lucide-react'
import BrandLogo from '@/components/BrandLogo'
import './legal.css'

interface PageSection { id: string; title: string; content: ReactNode }
interface InformationPage {
  category: string
  title: string
  intro: string
  summaryTitle: string
  summary: readonly string[]
  sections: readonly PageSection[]
}
const pages = [
  { path: '/privacy', label: 'Privacy' },
  { path: '/terms', label: 'Terms' },
  { path: '/contact', label: 'Request access' },
]
const departments = ['Branding', 'Design', 'Outreach', 'Media', 'SMC', 'Content']

function Shell({ category, title, intro, summaryTitle, summary, sections }: InformationPage) {
  const { hash } = useLocation()
  useEffect(() => {
    const previous = document.title
    document.title = `${title} | Nerve`
    const section = hash ? document.getElementById(hash.slice(1)) : null
    if (section) section.scrollIntoView()
    else window.scrollTo(0, 0)
    return () => { document.title = previous }
  }, [title, hash])

  return (
    <div className="nerve-public">
      <a href="#public-content" className="public-skip">Skip to content</a>
      <header className="public-header">
        <div className="public-wrap public-header-inner">
          <Link to="/" className="public-logo" aria-label="Nerve home"><BrandLogo /></Link>
          <nav className="public-nav" aria-label="Public navigation">
            <Link to="/#platform">Platform</Link>
            {pages.map(page => <NavLink key={page.path} to={page.path}>{page.label}</NavLink>)}
          </nav>
          <Link to="/signin" className="public-button public-signin">Sign in <ArrowRight size={15} aria-hidden="true" /></Link>
        </div>
      </header>

      <main id="public-content" className="public-wrap public-main" tabIndex={-1}>
        <div className="public-hero">
          <div className="public-intro">
            <p className="public-eyebrow">Nerve / {category}</p>
            <h1>{title}</h1>
            <p className="public-lead">{intro}</p>
          </div>
          <aside className="public-summary" aria-label="At a glance">
            <span className="public-label">At a glance</span>
            <h2>{summaryTitle}</h2>
            <ul>{summary.map(item => <li key={item}><Check size={16} aria-hidden="true" /><span>{item}</span></li>)}</ul>
          </aside>
        </div>

        <div className="public-layout">
          <aside className="public-sidebar">
            <nav aria-label="On this page">
              <p className="public-label">On this page</p>
              <ol>{sections.map((section, index) => <li key={section.id}><a href={`#${section.id}`}><span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>{section.title}</a></li>)}</ol>
            </nav>
            <div className="public-help">
              <h2>Questions about your workspace?</h2>
              <p>Your department administrator can help with access, permissions and work records.</p>
              <Link to="/contact">Access & support <ArrowRight size={14} aria-hidden="true" /></Link>
            </div>
          </aside>
          <div className="public-sections">
            {sections.map((section, index) => <section id={section.id} className="public-section" key={section.id} aria-labelledby={`${section.id}-title`}>
              <div className="public-section-heading"><span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span><h2 id={`${section.id}-title`}>{section.title}</h2></div>
              <div className="public-prose">{section.content}</div>
            </section>)}
          </div>
        </div>
      </main>

      <footer className="public-footer">
        <div className="public-wrap public-footer-inner">
          <div><p>© {new Date().getFullYear()} Parul University · Nerve</p><span>Operations management for connected teams.</span></div>
          <nav aria-label="Footer navigation">{pages.map(page => <Link key={page.path} to={page.path}>{page.label}</Link>)}</nav>
          <Link to="/" className="public-home"><ArrowLeft size={14} aria-hidden="true" /> Back to platform</Link>
        </div>
      </footer>
    </div>
  )
}

export function Privacy() {
  return <Shell category="Workspace governance" title="Privacy & data" intro="How information supports day-to-day work in Nerve, Parul University's operations management platform. This page summarises workspace practices; it is not a legal contract."
    summaryTitle="Information in your workspace" summary={['Account and team information', 'Work records and shared files', 'Access managed by your administrator']}
    sections={[
      { id: 'workspace-information', title: 'What Nerve holds', content: <p>Nerve holds the information your team adds to manage its work: projects, daily reports, KRAs, inventory and requests, campaign and publishing records, and shared knowledge files. It also holds the account details needed to sign you in and apply your assigned role.</p> },
      { id: 'access-visibility', title: 'Access and visibility', content: <><p>Roles, department membership and granted capabilities determine which areas and records you can access. Your administrator manages these permissions.</p><p>Handle workspace information as organisational information. Use sharing, publishing and export tools only for their approved purpose and intended audience.</p></> },
      { id: 'information-use', title: 'How information is used', content: <><p>Workspace information supports project coordination, reviews and approvals, reporting, and questions answered from your team's documents.</p><p>It is used to run the workspace. It is not sold or shared outside the organisation for advertising.</p></> },
      { id: 'retention-questions', title: 'Retention and data questions', content: <p>Records are kept while they remain operationally useful and may be exported or removed by an administrator. Contact your department's Super Admin with questions about your information, record access or retention.</p> },
    ]} />
}

export function Terms() {
  return <Shell category="Workspace governance" title="Terms of use" intro="Guidelines for authorised work in Nerve. By signing in, you agree to use the platform responsibly and within the access granted to your account."
    summaryTitle="Responsible workspace use" summary={['Use your assigned account', 'Keep work records accurate', 'Respect roles and sharing permissions']}
    sections={[
      { id: 'authorised-use', title: 'Authorised workspace use', content: <p>Nerve is for authorised Parul University teams and users who have been granted access by a Super Admin. Work within your assigned departments, tabs, roles and capabilities. Do not attempt to access records or functions outside those permissions.</p> },
      { id: 'account-responsibility', title: 'Your account and activity', content: <p>Keep your credentials private and use your own account for workspace activity. Keep reports, updates and approvals accurate: actions are attributed to your account and form part of the operational record.</p> },
      { id: 'shared-materials', title: 'Records and shared materials', content: <p>Use Nerve for genuine operational work. Upload only material you are entitled to share, and follow your department's guidance when using the knowledge base, publishing tools and exports.</p> },
      { id: 'platform-administration', title: 'Availability and administration', content: <p>Nerve is maintained and may change as features evolve. An administrator may adjust or revoke access. Contact your Super Admin with questions about these terms or your workspace responsibilities.</p> },
    ]} />
}

export function Contact() {
  return <Shell category="Workspace access" title="Request workspace access" intro="Access to Nerve is managed internally. Your department administrator sets up your account, role and workspace permissions so you can use the tools relevant to your responsibilities."
    summaryTitle="Administrator-managed access" summary={['Six connected departments', 'Permissions matched to your responsibilities', 'Sign in once your account is ready']}
    sections={[
      { id: 'contact-department', title: 'Contact your department', content: <><p>Start with your department's Super Admin or team lead. Share your name, work email and the responsibilities you need to manage in Nerve.</p><ul className="public-departments" aria-label="Nerve departments">{departments.map(department => <li key={department}>{department}</li>)}</ul></> },
      { id: 'account-setup', title: 'Confirm your role and permissions', content: <p>Your Super Admin creates your account and assigns your role and capabilities. Available tabs and actions depend on your department and responsibilities. Ask your administrator to confirm which workspace areas you need before you begin.</p> },
      { id: 'sign-in', title: 'Sign in to your workspace', content: <><p>Already have an account? Use your assigned email and password to sign in. Password assistance is available from the sign-in page.</p><Link to="/signin" className="public-button public-access-cta">Sign in to Nerve <ArrowRight size={15} aria-hidden="true" /></Link></> },
      { id: 'workspace-support', title: 'Get workspace support', content: <><p>If a tab or action is missing, contact your department administrator so they can check your role and capabilities.</p><p>For a technical issue, use your university's existing IT support channel. Your department administrator remains the contact for account setup.</p></> },
    ]} />
}
