import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Layers3 } from 'lucide-react';
import { Link } from 'react-router-dom';

const OperationsScene = lazy(() => import('./OperationsScene'));
const STORY_VIEWPORT = '(min-width: 761px) and (min-height: 680px)';
const clamp = (value: number, max = 1) => Math.max(0, Math.min(max, value));
const entryFrame = (element: Element) => (window.innerHeight * .8 - element.getBoundingClientRect().top) / (window.innerHeight * .6);
const storyPosition = (timeline: number, last: number) => {
  const segment = Math.min(last, Math.floor(timeline));
  const blend = clamp((timeline - segment - .78) / .22);
  return segment + (segment < last ? blend * blend * (3 - 2 * blend) : 0);
};

export interface WorkflowItem {
  name: string;
  code: string;
  mode: 'workspace' | 'knowledge' | 'insights' | 'automation';
  title: string;
  copy: string;
  tags: readonly string[];
}

interface ConnectedOperationsProps {
  items: readonly WorkflowItem[];
  paused: boolean;
  reduced: boolean;
  signInHref?: string;
}

/** One persistent stage: native document scroll advances its shared diagram. */
export default function ConnectedOperations({ items, paused, reduced, signInHref = '/signin' }: ConnectedOperationsProps) {
  const opening = useRef<HTMLElement>(null);
  const section = useRef<HTMLElement>(null);
  const pin = useRef<HTMLDivElement>(null);
  const visual = useRef<HTMLDivElement>(null);
  const closing = useRef<HTMLElement>(null);
  const initializedHash = useRef(false);
  const manualAnchor = useRef<number | null>(null);
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(STORY_VIEWPORT).matches);
  const [timeline, setTimeline] = useState(0);
  const [manualIndex, setManualIndex] = useState(0);
  const [manualFrame, setManualFrame] = useState(0);
  const [closingProgress, setClosingProgress] = useState(0);
  const [assemblyProgress, setAssemblyProgress] = useState(0);
  const [ready, setReady] = useState(false);
  const isScrollStory = wide && !reduced;
  const last = Math.max(0, items.length - 1);
  const count = items.length;
  const currentPosition = isScrollStory ? storyPosition(timeline, last) : manualIndex;
  const active = Math.round(currentPosition);
  const current = items[active];
  const motionStopped = paused || reduced;

  useEffect(() => {
    const media = window.matchMedia(STORY_VIEWPORT);
    const update = () => { manualAnchor.current = null; setWide(media.matches); };
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') { setReady(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setReady(true); observer.disconnect(); }
    }, { rootMargin: '300px' });
    if (opening.current) observer.observe(opening.current);
    if (visual.current) observer.observe(visual.current);
    if (closing.current) observer.observe(closing.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const host = section.current;
    const stage = pin.current;
    if (!host || !stage) return;
    const header = document.querySelector<HTMLElement>('.nvop-header');
    let frame = 0;
    const measure = () => {
      const headerHeight = header?.getBoundingClientRect().height ?? 0;
      host.style.setProperty('--nvop-operations-header-height', `${headerHeight}px`);
      return { headerHeight, rect: host.getBoundingClientRect(), pinHeight: stage.getBoundingClientRect().height };
    };
    const update = () => {
      frame = 0;
      const { headerHeight, rect, pinHeight } = measure();
      if (!motionStopped && opening.current) {
        const top = opening.current.getBoundingClientRect().top;
        setAssemblyProgress(clamp((window.innerHeight * .25 - top) / (window.innerHeight * .4)));
      }
      if (!motionStopped) {
        if (closing.current) setClosingProgress(clamp((window.innerHeight * .8 - closing.current.getBoundingClientRect().top) / (window.innerHeight * .6)));
        if (isScrollStory) {
          const range = Math.max(0, rect.height - pinHeight);
          const next = range > 0 ? clamp((headerHeight - rect.top) / range) * count : 0;
          setTimeline(next);
          setManualIndex(Math.round(storyPosition(next, last)));
        } else if (visual.current) {
          setManualFrame(clamp(manualAnchor.current === null ? entryFrame(visual.current) : 1 + (window.scrollY - manualAnchor.current) / (window.innerHeight * .6)));
        }
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const hashStep = () => {
      const match = /^#workflow-(\d+)$/.exec(window.location.hash);
      if (!match) return;
      const index = Number(match[1]);
      if (index > last) return;
      setTimeline(index + .75);
      setManualIndex(index);
      setManualFrame(1);
      const { headerHeight, rect, pinHeight } = measure();
      const range = Math.max(0, rect.height - pinHeight);
      const top = window.scrollY + rect.top - headerHeight + (isScrollStory && count ? range * (index + .75) / count : 0);
      window.scrollTo({ top, behavior: 'instant' });
      if (!isScrollStory) manualAnchor.current = window.scrollY;
      schedule();
    };
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
    observer?.observe(host);
    observer?.observe(stage);
    const page = host.closest('.nvop');
    if (page) observer?.observe(page);
    if (header) observer?.observe(header);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    window.addEventListener('hashchange', hashStep);
    if (!initializedHash.current) {
      initializedHash.current = true;
      hashStep();
    }
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('hashchange', hashStep);
    };
  }, [isScrollStory, last, count, motionStopped]);

  const selectStep = (index: number) => {
    window.history.replaceState(window.history.state, '', `#workflow-${index}`);
    setManualIndex(index);
    setManualFrame(1);
    if (!isScrollStory) {
      manualAnchor.current = window.scrollY;
      return;
    }
    if (motionStopped) setTimeline(index + .75);
    const host = section.current;
    const stage = pin.current;
    if (!host || !stage) return;
    const headerHeight = document.querySelector('.nvop-header')?.getBoundingClientRect().height ?? 0;
    const rect = host.getBoundingClientRect();
    const range = Math.max(0, rect.height - stage.getBoundingClientRect().height);
    window.scrollTo({
      top: window.scrollY + rect.top - headerHeight + (count ? range * (index + .75) / count : 0),
      behavior: motionStopped ? 'instant' : 'smooth',
    });
  };

  const placeholder = <div className="nvop-scene-placeholder" aria-hidden="true"><Layers3 size={72} strokeWidth={.7} /></div>;
  return <>
    <section ref={opening} className="nvop-operations-intro nvop-dark" aria-labelledby="nvop-operations-intro-title">
      <div className="nvop-wrap">
        <h2 id="nvop-operations-intro-title">Streamline your operations.</h2>
        <div className="nvop-operations-overview" role="img" aria-label="Nerve connects team workflows, shared knowledge and role-based access.">
          {ready ? <Suspense fallback={placeholder}><OperationsScene mode="overview" assemblyProgress={assemblyProgress} reduced={reduced} /></Suspense> : placeholder}
        </div>
        <div className="nvop-operations-intro-copy"><h3>Plan, coordinate and review<br />in one workspace.</h3><div><h4>Keep the context with the work.</h4><p>Bring projects, approvals, reports and shared knowledge together, with tools shaped around your department.</p></div></div>
      </div>
    </section>
    <section ref={section} id="workflows" className={`nvop-workflows nvop-dark${isScrollStory ? ' is-scroll-story' : ''}`} aria-labelledby="nvop-workflows-title" data-story-position={currentPosition} data-story-timeline={timeline}>
    <div ref={pin} className="nvop-operations-pin">
      <div className="nvop-wrap">
        <div className="nvop-operations-heading nvop-centered">
          <span className="nvop-eyebrow">The work. The context. The next step.</span>
          <h2 id="nvop-workflows-title">Keep your<br />operations connected.</h2>
        </div>
        <div className="nvop-operations-panel">
          <nav className="nvop-workflow-rail" aria-label="Platform walkthrough">
            {items.map((item, index) => <a key={item.code} href={`#workflow-${index}`} aria-current={active === index ? 'step' : undefined} onClick={event => { event.preventDefault(); selectStep(index); }}><span>{item.code}</span>{item.name}</a>)}
          </nav>
          <div className="nvop-workflow-copy-stage">
            <div className="nvop-workflow-copy-panels" aria-live={isScrollStory ? 'off' : 'polite'}>
              {items.map((item, index) => <article key={item.code} id={`workflow-${index}`} data-workflow={index} className={`nvop-workflow-copy${active === index ? ' is-active' : ''}`} aria-hidden={active !== index}>
                <span className="nvop-eyebrow">{item.code} / {item.name}</span>
                <h3>{item.title}</h3><p>{item.copy}</p>
                <div className="nvop-workflow-tags">{item.tags.map(tag => <span key={tag}>{tag}</span>)}</div>
              </article>)}
            </div>
            <a className="nvop-text-link" href="#modules">Explore the capabilities</a>
          </div>
          <div ref={visual} className="nvop-workflow-visual" role="img" aria-label={current ? `${current.name}: ${current.tags.join(', ')}` : 'Connected operations'}>
            <div className="nvop-scene-slot">{ready && current ? <Suspense fallback={placeholder}><OperationsScene mode={current.mode} sequenceProgress={currentPosition} sequenceTimeline={isScrollStory ? timeline : undefined} frameProgress={manualFrame} reduced={reduced} labels={current.tags} /></Suspense> : placeholder}</div>
          </div>
        </div>
      </div>
    </div>
    </section>
    <section ref={closing} className="nvop-operations-upgrade nvop-dark" aria-labelledby="nvop-operations-upgrade-title">
      <div className="nvop-upgrade-lines" aria-hidden="true">{ready && <Suspense fallback={null}><OperationsScene mode="upgrade" frameProgress={closingProgress} reduced={reduced} /></Suspense>}</div>
      <div className="nvop-upgrade-copy"><h2 id="nvop-operations-upgrade-title">Upgrade your operations.</h2><p>Your teams. Your knowledge.<br />One connected workspace.</p><Link className="nvop-button nvop-button-light" to={signInHref}>Open workspace</Link></div>
    </section>
  </>;
}
