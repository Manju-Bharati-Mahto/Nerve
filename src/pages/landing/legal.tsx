/**
 * Public Privacy / Terms / Contact pages for the Nerve landing site.
 *
 * Same scoped `.nrv` visual language as the landing page (see landing.css),
 * kept deliberately plain and readable. Nerve is an internal platform — access
 * is granted by a Super Admin — so there is no public sign-up; Contact explains
 * how to request access rather than collecting data.
 */
import { Link } from 'react-router-dom'
import { useEffect } from 'react'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import './landing.css'

function Wordmark() {
  return (
    <span className="nrv-display" style={{ display: 'inline-flex', alignItems: 'center', gap: 10, fontWeight: 700, fontSize: 18, color: 'var(--fg-d)' }}>
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M3 13 L10 3 L13 3 L6 13 Z" fill="var(--accent)" />
        <path d="M8 17 L15 7 L18 7 L11 17 Z" fill="rgba(244,241,235,.85)" />
      </svg>
      NERVE
    </span>
  )
}

function Shell({ eyebrow, title, intro, children }: {
  eyebrow: string; title: string; intro: string; children: React.ReactNode
}) {
  useEffect(() => { window.scrollTo(0, 0) }, [])
  return (
    <div className="nrv nrv-dark" style={{ minHeight: '100vh' }}>
      <header style={{ borderBottom: '1px solid var(--line-d)' }}>
        <div className="nrv-wrap" style={{ height: 66, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Link to="/" style={{ textDecoration: 'none' }}><Wordmark /></Link>
          <Link to="/" className="nrv-mono" style={{ fontSize: 11, color: 'var(--mut-d)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <ArrowLeft size={14} /> Back to home
          </Link>
        </div>
      </header>

      <main className="nrv-wrap" style={{ paddingBlock: 'clamp(50px,9vh,110px)', maxWidth: 820 }}>
        <div className="nrv-eyebrow" style={{ marginBottom: 22 }}>{eyebrow}</div>
        <h1 className="nrv-display" style={{ fontSize: 'clamp(32px,5vw,60px)', fontWeight: 500, marginBottom: 24 }}>{title}</h1>
        <p style={{ color: 'var(--mut-d)', fontSize: 17, lineHeight: 1.65, maxWidth: 640 }}>{intro}</p>
        <div style={{ marginTop: 'clamp(36px,6vh,64px)', display: 'flex', flexDirection: 'column', gap: 40 }}>{children}</div>
      </main>

      <footer className="nrv-wrap" style={{ borderTop: '1px solid var(--line-d)', paddingBlock: 28 }}>
        <span className="nrv-mono" style={{ fontSize: 10, color: 'var(--mut-d)' }}>© {new Date().getFullYear()} Parul University — Nerve</span>
      </footer>
    </div>
  )
}

function Block({ h, children }: { h: string; children: React.ReactNode }) {
  return (
    <section style={{ borderTop: '1px dashed var(--line-d2)', paddingTop: 26 }}>
      <h2 className="nrv-display" style={{ fontSize: 22, fontWeight: 600, marginBottom: 14 }}>{h}</h2>
      <div style={{ color: 'var(--mut-d)', fontSize: 15.5, lineHeight: 1.7 }}>{children}</div>
    </section>
  )
}

export function Privacy() {
  return (
    <Shell eyebrow="Legal" title="Privacy" intro="Nerve is an internal operations platform for Parul University. This page explains, in plain terms, what the platform holds and how it is handled. It is a summary of practice, not a legal contract.">
      <Block h="What Nerve holds">Nerve stores the operational data your team enters — daily reports, KRAs, inventory and requests, campaigns and publishing records, uploads to the knowledge base, and the account details needed to sign you in and apply your role.</Block>
      <Block h="Who can see it">Access is role-scoped. People see only the departments, tabs and records their role and capabilities allow, as granted by a Super Admin. Content is private to the organisation and is never published publicly from within the platform.</Block>
      <Block h="How it is used">Your data is used to run the workspace — to show dashboards, route approvals, track work and answer questions from your own documents. It is not sold, and it is not shared outside the organisation for advertising.</Block>
      <Block h="Retention & questions">Records are kept while they remain operationally useful and may be exported or removed by an administrator. For any question about your data, contact your department’s Super Admin.</Block>
    </Shell>
  )
}

export function Terms() {
  return (
    <Shell eyebrow="Legal" title="Terms of use" intro="These terms describe how authorised users may use Nerve. By signing in, you agree to use the platform responsibly and within the access you have been granted.">
      <Block h="Authorised use only">Nerve is for members of Parul University’s teams who have been granted access by a Super Admin. Do not attempt to access departments, tabs or records outside your assigned role and capabilities.</Block>
      <Block h="Your account">Keep your credentials private and your activity accurate. Daily reports, approvals and other actions are attributed to your account and are part of the workspace’s record.</Block>
      <Block h="Acceptable conduct">Use the platform for genuine operational work. Do not upload content you are not entitled to share, and do not misuse the knowledge base, publishing tools or exports.</Block>
      <Block h="Availability & changes">The platform is maintained and may change as features evolve. Access may be adjusted or revoked by an administrator. For questions about these terms, contact your Super Admin.</Block>
    </Shell>
  )
}

export function Contact() {
  return (
    <Shell eyebrow="Get started" title="Request access" intro="Nerve access is granted internally — there is no public sign-up. Here is how to get onto the platform or get help.">
      <Block h="Already have an account?">
        If your Super Admin has set you up, you can sign in now.
        <div style={{ marginTop: 18 }}>
          <Link to="/signin" className="nrv-btn nrv-btn-primary">Sign in <ArrowRight size={14} /></Link>
        </div>
      </Block>
      <Block h="Need access?">Access, roles and per-tab capabilities are granted by your department’s Super Admin. Reach out to the Super Admin or team lead for your department — Branding, Design, Outreach, Media, SMC or Content — and ask them to create your account and assign your role.</Block>
      <Block h="Need help?">If you already have access and something is not working, contact your department administrator so they can check your role and capabilities, or reach your university IT support channel.</Block>
    </Shell>
  )
}
