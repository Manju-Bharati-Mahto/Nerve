import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Layers3 } from 'lucide-react';

const OperationsScene = lazy(() => import('./OperationsScene'));
const STORY_VIEWPORT = '(min-width: 761px) and (min-height: 680px)';
const clamp = (value: number, max = 1) => Math.max(0, Math.min(max, value));

export interface WorkflowItem {
  name: string;
  code: string;
  mode: 'workspace' | 'knowledge' | 'insights' | 'automation';
  title: string;
  copy: string;
  tags: readonly string[];
}

const VIEW_TITLES = {
  workspace: 'Work management',
  knowledge: 'Shared information',
  insights: 'Dashboards & reporting',
  automation: 'Questions & knowledge',
} as const;

interface ConnectedOperationsProps {
  items: readonly WorkflowItem[];
  paused: boolean;
  reduced: boolean;
}

/** One persistent stage: native document scroll advances its shared diagram. */
export default function ConnectedOperations({ items, paused, reduced }: ConnectedOperationsProps) {
  const section = useRef<HTMLElement>(null);
  const pin = useRef<HTMLDivElement>(null);
  const visual = useRef<HTMLDivElement>(null);
  const initializedHash = useRef(false);
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(STORY_VIEWPORT).matches);
  const [position, setPosition] = useState(0);
  const [ready, setReady] = useState(false);
  const isScrollStory = wide && !reduced;
  const last = Math.max(0, items.length - 1);
  const currentPosition = clamp(position, last);
  const active = Math.round(currentPosition);
  const current = items[active];
  const motionStopped = paused || reduced;

  useEffect(() => {
    const media = window.matchMedia(STORY_VIEWPORT);
    const update = () => setWide(media.matches);
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') { setReady(true); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setReady(true); observer.disconnect(); }
    }, { rootMargin: '300px' });
    if (visual.current) observer.observe(visual.current);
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
      if (isScrollStory) {
        const range = Math.max(0, rect.height - pinHeight);
        setPosition(range > 0 ? clamp((headerHeight - rect.top) / range) * last : 0);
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
      setPosition(index);
      const { headerHeight, rect, pinHeight } = measure();
      const range = Math.max(0, rect.height - pinHeight);
      const top = window.scrollY + rect.top - headerHeight + (isScrollStory && last ? range * index / last : 0);
      window.scrollTo({ top, behavior: 'instant' });
      schedule();
    };
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
    observer?.observe(host);
    observer?.observe(stage);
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
  }, [isScrollStory, last]);

  const selectStep = (index: number) => {
    window.history.replaceState(window.history.state, '', `#workflow-${index}`);
    if (!isScrollStory) { setPosition(index); return; }
    const host = section.current;
    const stage = pin.current;
    if (!host || !stage) return;
    const headerHeight = document.querySelector('.nvop-header')?.getBoundingClientRect().height ?? 0;
    const rect = host.getBoundingClientRect();
    const range = Math.max(0, rect.height - stage.getBoundingClientRect().height);
    window.scrollTo({
      top: window.scrollY + rect.top - headerHeight + (last ? range * index / last : 0),
      behavior: motionStopped ? 'instant' : 'smooth',
    });
  };

  const placeholder = <div className="nvop-scene-placeholder" aria-hidden="true"><Layers3 size={72} strokeWidth={.7} /></div>;
  return <section ref={section} id="workflows" className={`nvop-workflows nvop-dark${isScrollStory ? ' is-scroll-story' : ''}`} aria-labelledby="nvop-workflows-title" data-story-position={currentPosition}>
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
          <div ref={visual} className="nvop-workflow-visual nvop-diagram-frame" role="img" aria-label={current ? `${current.name}: ${current.tags.join(', ')}` : 'Connected operations'}>
            <div className="nvop-diagram-heading"><span>{current ? VIEW_TITLES[current.mode] : 'Connected operations'}</span><span className="nvop-diagram-meta">{current?.name}</span></div>
            <div className="nvop-scene-slot">{ready && current ? <Suspense fallback={placeholder}><OperationsScene mode={current.mode} sequenceProgress={motionStopped ? active : currentPosition} paused={motionStopped} reduced={reduced} labels={current.tags} /></Suspense> : placeholder}</div>
            <div className="nvop-diagram-footer"><span>Connected operations</span><span>Illustrative workflow</span></div>
          </div>
        </div>
      </div>
    </div>
  </section>;
}
