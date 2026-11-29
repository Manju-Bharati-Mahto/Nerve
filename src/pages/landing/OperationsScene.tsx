import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

type SceneMode = 'hero' | 'workspace' | 'knowledge' | 'insights' | 'automation' | 'department';

interface OperationsSceneProps {
  mode?: SceneMode;
  paused?: boolean;
  reduced?: boolean;
  variant?: number;
  labels?: readonly string[];
  sequenceProgress?: number;
}

type Point = [number, number];
const BLUE = '#2447f5';
const INK = '#85909d';
const SWAP_DURATION = 2.1;
const DEFAULT_LABELS = ['People', 'Projects', 'Knowledge'];
const WORKFLOW_SCENES = [
  { mode: 'workspace', Scene: Workspace },
  { mode: 'knowledge', Scene: Knowledge },
  { mode: 'insights', Scene: Insights },
  { mode: 'automation', Scene: Automation },
] as const;
const PALETTES = [
  ['#edbd3d', '#5475ee', '#ed6e79'],
  ['#add267', '#6680e3', '#d477b9'],
  ['#73beb5', '#e8b34d', '#738ee9'],
  ['#b59bd5', '#71b8ce', '#e59973'],
];
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const ease = (n: number) => { const p = clamp(n); return p * p * (3 - 2 * p); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const points = (p: Point[]) => p.map(([x, y]) => `${x},${y}`).join(' ');

/** Only visible, unpaused diagrams own a frame loop. The clock survives every pause. */
function useSceneClock(paused: boolean, reduced: boolean) {
  const host = useRef<HTMLDivElement>(null);
  const elapsed = useRef(0);
  const [time, setTime] = useState(0);
  useEffect(() => {
    if (typeof requestAnimationFrame !== 'function') return;
    let frame = 0;
    let previous: number | null = null;
    let painted = 0;
    let visible = true;
    const stop = () => { cancelAnimationFrame(frame); frame = 0; previous = null; };
    const tick = (now: number) => {
      if (previous !== null) elapsed.current += Math.min((now - previous) / 1000, 0.1);
      previous = now;
      if (now - painted >= 32) { setTime(elapsed.current); painted = now; }
      frame = requestAnimationFrame(tick);
    };
    const sync = () => {
      stop();
      if (!paused && !reduced && visible && !document.hidden) frame = requestAnimationFrame(tick);
    };
    let observer: IntersectionObserver | undefined;
    if (typeof IntersectionObserver !== 'undefined' && host.current) {
      observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
      observer.observe(host.current);
    }
    document.addEventListener('visibilitychange', sync);
    sync();
    return () => { stop(); observer?.disconnect(); document.removeEventListener('visibilitychange', sync); };
  }, [paused, reduced]);
  return { host, time, elapsed };
}

interface BlockProps {
  x: number;
  y: number;
  width?: number;
  depth?: number;
  height?: number;
  color?: string;
  wire?: boolean;
  opacity?: number;
  id: string;
}

/** The shared projection keeps every scene crisp at small sizes, without a renderer. */
function Block({ x, y, width = 64, depth = 32, height = 46, color = BLUE, wire = false, opacity = 1, id }: BlockProps) {
  const top: Point[] = [[0, -depth / 2], [width / 2, 0], [0, depth / 2], [-width / 2, 0]];
  const left: Point[] = [[-width / 2, 0], [0, depth / 2], [0, depth / 2 + height], [-width / 2, height]];
  const right: Point[] = [[0, depth / 2], [width / 2, 0], [width / 2, height], [0, depth / 2 + height]];
  return <g transform={`translate(${x} ${y})`} opacity={opacity} strokeLinejoin="round" strokeWidth=".75">
    {wire ? <>
      <path d={`M0 ${-depth / 2}V${height - depth / 2}L${-width / 2} ${height}M0 ${height - depth / 2}L${width / 2} ${height}`} fill="none" stroke={INK} strokeOpacity=".25" />
      <polygon points={points(top)} fill="none" stroke={INK} />
      <polygon points={points(left)} fill="none" stroke={INK} />
      <polygon points={points(right)} fill="none" stroke={INK} />
    </> : <>
      <polygon points={points(left)} fill={color} stroke={color} />
      <polygon points={points(right)} fill={color} stroke={color} />
      <polygon points={points(right)} fill="#061853" fillOpacity=".18" />
      <polygon points={points(top)} fill={color} stroke={color} />
      <polygon points={points(top)} fill={`url(#${id}-face)`} stroke="#d2ddff" strokeOpacity=".34" />
      <path d={`M${-width / 2} 0L0 ${depth / 2}L${width / 2} 0M0 ${depth / 2}V${depth / 2 + height}`} fill="none" stroke="#d7e0ff" strokeOpacity=".4" />
    </>}
  </g>;
}

function Globe({ x, y, radius = 28, opacity = 1, rotation = 0 }: { x: number; y: number; radius?: number; opacity?: number; rotation?: number }) {
  return <g transform={`translate(${x} ${y}) rotate(${rotation})`} fill="none" stroke={INK} strokeWidth=".65" opacity={opacity}>
    <circle r={radius} /><ellipse rx={radius * .4} ry={radius} /><ellipse rx={radius * .78} ry={radius} />
    <ellipse rx={radius} ry={radius * .35} /><ellipse rx={radius} ry={radius * .72} />
    <path d={`M0 ${-radius}V${radius}M${-radius} 0H${radius}`} />
  </g>;
}

function Tag({ x, y, text = 'NERVE', light = false }: { x: number; y: number; text?: string; light?: boolean }) {
  return <g transform={`translate(${x} ${y})`}>
    <path d="M0 0 31 15" stroke={light ? '#8e9497' : INK} strokeWidth=".7" />
    <text x="3" y="-3" fill={light ? '#454a4d' : '#c0c5cc'} fontSize="8" letterSpacing="1.4" transform="rotate(26)">{text}</text>
  </g>;
}

interface DiagramNode { title: string; detail: string }
const TEAM_NODES: readonly DiagramNode[] = [
  { title: 'Branding', detail: 'Inventory · Requests' },
  { title: 'Design', detail: 'Briefs · Reviews' },
  { title: 'Outreach', detail: 'Campaigns · Publishing' },
  { title: 'Media', detail: 'Shoots · Deliverables' },
  { title: 'SMC', detail: 'Coverage · Submissions' },
  { title: 'Content', detail: 'Knowledge · Reports' },
];
const WORK_NODES: readonly DiagramNode[] = [
  { title: 'Daily reports', detail: 'Record team activity' },
  { title: 'Projects', detail: 'Plan and track work' },
  { title: 'Approvals', detail: 'Review with context' },
  { title: 'KRAs', detail: 'Track responsibilities' },
  { title: 'Team roles', detail: 'Assigned access' },
  { title: 'Calendar', detail: 'Coordinate the team' },
];

const KNOWLEDGE_NODES: readonly DiagramNode[] = [{ title: 'Documents', detail: 'Uploaded information' }, { title: 'Frame inventory', detail: 'Assets and allocations' }, { title: 'Branding requests', detail: 'Requests and quotations' }, { title: 'Knowledge base', detail: 'Shared team context' }];
const INSIGHT_NODES: readonly DiagramNode[] = [{ title: 'Daily reports', detail: 'Team activity' }, { title: 'Campaigns', detail: 'Outreach activity' }, { title: 'Dashboards', detail: 'Operational overview' }, { title: 'Data exports', detail: 'Workspace records' }];
const AI_NODES: readonly DiagramNode[] = [{ title: 'Questions', detail: 'Ask your knowledge base' }, { title: 'Knowledge base', detail: 'Your team’s documents' }, { title: 'Answers', detail: 'Knowledge-backed context' }, { title: 'Team access', detail: 'Scoped to your role' }];

function NodeCard({ x, y, title, detail, active = false }: DiagramNode & { x: number; y: number; active?: boolean }) {
  return <g className="nvop-diagram-node" data-diagram-label={title} transform={`translate(${x} ${y})`}>
    <rect width="146" height="54" rx="5" fill={active ? '#192340' : '#111820'} stroke={active ? '#7185ff' : '#475466'} strokeWidth="1" />
    <rect x="0" y="13" width="2" height="28" rx="1" fill={active ? '#8798ff' : '#53647d'} />
    <text className="nvop-node-title" x="12" y="22" fill="#eef2fa" fontSize="14" fontWeight="500" textLength={title.length > 13 ? 120 : undefined} lengthAdjust="spacingAndGlyphs">{title}</text>
    <text className="nvop-node-detail" x="12" y="41" fill="#a7b4c6" fontSize="10.5" textLength={detail.length > 21 ? 122 : undefined} lengthAdjust="spacingAndGlyphs">{detail}</text>
  </g>;
}

function Flow({ route, time, offset = 0 }: { route: readonly Point[]; time: number; offset?: number }) {
  const lengths = route.slice(1).map((point, index) => Math.hypot(point[0] - route[index][0], point[1] - route[index][1]));
  let remaining = ((time * .22 + offset) % 1) * lengths.reduce((sum, length) => sum + length, 0);
  let dot: Point = route[0];
  for (let index = 0; index < lengths.length; index++) {
    if (remaining <= lengths[index]) {
      const fraction = lengths[index] ? remaining / lengths[index] : 0;
      dot = [mix(route[index][0], route[index + 1][0], fraction), mix(route[index][1], route[index + 1][1], fraction)];
      break;
    }
    remaining -= lengths[index];
  }
  return <g fill="none">
    <path d={route.map(([x, y], index) => `${index ? 'L' : 'M'}${x} ${y}`).join(' ')} stroke="#56657c" strokeWidth="1.1" />
    <circle cx={dot[0]} cy={dot[1]} r="7" fill="#5977ff" opacity=".13" /><circle cx={dot[0]} cy={dot[1]} r="2.8" fill="#8ca0ff" />
  </g>;
}

function Hub({ nodes, time, still }: { nodes: readonly DiagramNode[]; time: number; still: boolean }) {
  const active = still ? -1 : Math.floor(time * .7) % nodes.length;
  return <>
    {nodes.map((node, index) => {
      const left = index < 3;
      const row = index % 3;
      const x = left ? 20 : 434;
      const y = 92 + row * 88;
      const route: Point[] = left ? [[166, y + 27], [184, y + 27], [184, 225], [226, 225]] : [[374, 225], [416, 225], [416, y + 27], [434, y + 27]];
      return <g key={node.title}><Flow route={route} time={time} offset={index / nodes.length} /><NodeCard {...node} x={x} y={y} active={active === index} /></g>;
    })}
  </>;
}

function ViewCaption({ title, detail }: { title: string; detail: string }) {
  return <g className="nvop-diagram-caption" textAnchor="middle"><text x="300" y="379" fill="#dbe3f0" fontSize="14" fontWeight="500">{title}</text><text x="300" y="405" fill="#98a8bd" fontSize="11.5">{detail}</text></g>;
}

function Hero({ time, id, still }: { time: number; id: string; still: boolean }) {
  const t = still ? 6.65 : (time * 1.25) % 9.6;
  const expand = ease((t - .85) / 1.65);
  const blue = ease((t - 2.1) / 1);
  const gather = ease((t - 4.25) / 1.2);
  const layers = ease((t - 5.2) / .8) * (1 - ease((t - 8) / 1.05));
  const unwind = ease((t - 8.1) / 1.3);
  const dispersed = [[249, 155, 66], [353, 130, 60], [270, 264, 57], [364, 274, 38]];
  return <>
    <Hub nodes={TEAM_NODES} time={time} still={still} />
    <g transform="translate(256 38)"><rect width="88" height="28" rx="4" fill="#202a51" stroke="#627aff" strokeWidth=".8" /><text x="44" y="19" textAnchor="middle" fill="#dfe5ff" fontSize="13" fontWeight="600" letterSpacing="1.5">NERVE</text></g>
    <g fill="none" stroke="#7788a2" strokeWidth=".8" opacity={.3 + expand * .3}>
      <ellipse cx="300" cy="222" rx="92" ry="128" transform="rotate(20 300 222)" />
      <ellipse cx="300" cy="222" rx="57" ry="128" transform="rotate(-24 300 222)" />
      <path d="M300 77V345" strokeDasharray="3 6" />
    </g>
    {dispersed.map(([x, y, size], index) => {
      const open = expand * (1 - gather) * (1 - unwind);
      const opacity = expand * (1 - layers) * (1 - unwind);
      const props = { id, x: mix(300, x, open), y: mix(200 + index * 18, y, open), width: mix(44, size, open), depth: mix(22, size * .5, open), height: mix(24, size * .67, open) };
      return <g key={index}><Block {...props} wire opacity={opacity * (1 - blue)} /><Block {...props} opacity={opacity * blue} /></g>;
    })}
    <g opacity={layers}>
      {Array.from({ length: 6 }, (_, index) => <Block key={index} id={id} x={300} y={289 - index * 17} width={mix(62, 146, ease((t - 5.45) / .95))} depth={mix(31, 73, ease((t - 5.45) / .95))} height={7} />)}
      <path d="M300 146V168" stroke={INK} strokeWidth=".9" />
    </g>
    <Globe x={300} y={mix(217, 130, layers)} radius={mix(42, 19, layers)} opacity={Math.min(1, 1 - ease((t - .8) / 1.2) + layers + unwind)} rotation={still ? 15 : time * 4} />
    <ViewCaption title={layers > .5 ? 'One shared workspace' : blue > .5 ? 'Coordinate the work' : 'Connect your teams'} detail="Reports · Projects · Approvals · Knowledge" />
  </>;
}

function Workspace({ time, id, still }: { time: number; id: string; still: boolean }) {
  return <>
    <Hub nodes={WORK_NODES} time={time} still={still} />
    <g fill="none" stroke="#63738e" strokeWidth=".8" opacity=".6"><path d="m215 283 85-41 85 41-85 42Z" /><path d="m215 283 85 42 85-42v12l-85 42-85-42Z" /></g>
    <Block id={id} x={300} y={185 + (still ? 0 : Math.sin(time * .7) * 3)} width={108} depth={54} height={74} />
    <Tag x={282} y={178} />
    <ViewCaption title="Work management" detail="Plan work. Share context. Review the next step." />
  </>;
}

function Knowledge({ time, id, still }: { time: number; id: string; still: boolean }) {
  const build = still ? 1 : .65 + Math.sin(time * .6) * .25;
  const nodes = KNOWLEDGE_NODES;
  return <>
    {nodes.map((node, index) => {
      const left = index < 2;
      const y = 120 + (index % 2) * 132;
      return <g key={node.title}><Flow route={left ? [[166, y + 27], [188, y + 27], [188, 225], [233, 225]] : [[367, 225], [412, 225], [412, y + 27], [434, y + 27]]} time={time} offset={index / 4} /><NodeCard {...node} x={left ? 20 : 434} y={y} active={!still && Math.floor(time * .65) % 4 === index} /></g>;
    })}
    {[0, 1, 2].map(index => <Block key={index} id={id} x={300} y={278 - index * (32 + build * 9)} width={154 + index * 11} depth={77 + index * 5.5} height={9} wire={index === 0} opacity={.55 + index * .2} />)}
    <Globe x={300} y={129} radius={19} opacity={.7} rotation={still ? 0 : time * 3} />
    <ViewCaption title="Connected information" detail="Documents · Inventory · Requests" />
  </>;
}

function Insights({ time, id, still }: { time: number; id: string; still: boolean }) {
  const nodes = INSIGHT_NODES;
  return <>
    {nodes.map((node, index) => {
      const left = index < 2;
      const y = 120 + (index % 2) * 132;
      return <g key={node.title}><Flow route={left ? [[166, y + 27], [192, y + 27], [192, 235], [222, 235]] : [[378, 235], [408, 235], [408, y + 27], [434, y + 27]]} time={time} offset={index / 4} /><NodeCard {...node} x={left ? 20 : 434} y={y} active={!still && Math.floor(time * .65) % 4 === index} /></g>;
    })}
    <g fill="none" stroke="#6a7b96" strokeWidth=".8"><path d="m212 300 88 44 88-44M224 283h152M224 251h152M224 219h152" opacity=".55" /></g>
    {[0, 1, 2].map(index => {
      const height = 45 + index * 29 + (still ? 0 : Math.sin(time * .65 + index) * 7);
      return <Block key={index} id={id} x={247 + index * 53} y={300 - height} width={39} depth={19.5} height={height} />;
    })}
    <ViewCaption title="Insights and reporting" detail="Illustrative view · No live performance figures" />
  </>;
}

function Automation({ time, id, still }: { time: number; id: string; still: boolean }) {
  const nodes = AI_NODES;
  return <>
    {nodes.map((node, index) => {
      const left = index < 2;
      const y = 120 + (index % 2) * 132;
      return <g key={node.title}><Flow route={left ? [[166, y + 27], [190, y + 27], [190, 224], [238, 224]] : [[362, 224], [410, 224], [410, y + 27], [434, y + 27]]} time={time} offset={index / 4} /><NodeCard {...node} x={left ? 20 : 434} y={y} active={!still && Math.floor(time * .65) % 4 === index} /></g>;
    })}
    {[0, 1, 2].map(index => <Block key={index} id={id} x={300} y={290 - index * 19} width={166 - index * 35} depth={83 - index * 17.5} height={10} opacity={.65 + index * .15} />)}
    <Block id={id} x={300} y={193 + (still ? 0 : Math.sin(time * .7) * 3)} width={78} depth={39} height={54} />
    <Tag x={282} y={186} text="ASK AI" />
    <ViewCaption title="Ask Nerve AI" detail="Questions + Knowledge base → Answers" />
  </>;
}

function SceneAnnotations({ mode, time, still }: { mode: 'workspace' | 'knowledge' | 'insights' | 'automation'; time: number; still: boolean }) {
  const views = {
    workspace: { nodes: WORK_NODES, title: 'Work management', detail: 'Plan work. Share context. Review the next step.' },
    knowledge: { nodes: KNOWLEDGE_NODES, title: 'Connected information', detail: 'Documents · Inventory · Requests' },
    insights: { nodes: INSIGHT_NODES, title: 'Insights and reporting', detail: 'Illustrative view · No live performance figures' },
    automation: { nodes: AI_NODES, title: 'Ask Nerve AI', detail: 'Questions + Knowledge base → Answers' },
  };
  const view = views[mode];
  const rows = view.nodes.length / 2;
  return <g className="nvop-diagram-annotations">
    {view.nodes.map((node, index) => <NodeCard key={node.title} {...node} x={index < rows ? 20 : 434} y={rows === 3 ? 92 + index % rows * 88 : 120 + index % rows * 132} active={!still && Math.floor(time * .7) % view.nodes.length === index} />)}
    <ViewCaption title={view.title} detail={view.detail} />
  </g>;
}

interface DepartmentSet { variant: number; labels: readonly string[] }
function Department({ time, id, current, outgoing, progress, still }: {
  time: number;
  id: string;
  current: DepartmentSet;
  outgoing: DepartmentSet | null;
  progress: number;
  still: boolean;
}) {
  const renderCubes = (set: DepartmentSet, old: boolean) => {
    const palette = PALETTES[((Math.trunc(set.variant) % PALETTES.length) + PALETTES.length) % PALETTES.length];
    return [0, 1, 2].map(i => {
      const entered = !outgoing || still ? 1 : ease((progress - .58 - i * .11) / .2);
      const exit = old ? ease(progress / .28) : 0;
      const opacity = old ? 1 - exit : entered;
      const x = 227 + i * 77;
      const baseY = 226 + i * 23;
      const lift = old ? -exit * 58 : -(1 - entered) * 68;
      const breathe = still ? 0 : Math.sin(time * .65 + i * .8) * 1.5;
      const name = set.labels[i] || DEFAULT_LABELS[i];
      return <g key={`${old ? 'out' : 'in'}-${i}`} data-block-label={name} data-block-set={old ? 'outgoing' : 'current'} opacity={opacity} transform={`translate(0 ${lift + breathe})`}>
        <Block id={id} x={x} y={baseY} width={69} depth={31} height={54} color={palette[i]} />
        <path d={`M${x} ${baseY - 16}V${baseY - 39}`} fill="none" stroke="#74797b" strokeWidth=".65" />
        <rect x={x - 42} y={baseY - 60} width="84" height="23" rx="1.5" fill="#41474b" />
        <text x={x} y={baseY - 46} textAnchor="middle" fill="#f1f2ed" fontSize="8" textLength={name.length > 15 ? 74 : undefined} lengthAdjust="spacingAndGlyphs">{name}</text>
        <text x={x - 23} y={baseY + 27} fill="#343e45" fillOpacity=".65" fontSize="7">0{i + 1}</text>
        <path d={`M${x - 24} ${baseY + 38}h22m-22 4h15`} stroke="#3b4349" strokeWidth=".7" opacity=".5" />
      </g>;
    });
  };
  return <>
    <g stroke="#9b9d96" strokeWidth=".8" fill="#f5f4ed" strokeLinejoin="round">
      <path d="m140 273 77-38 257 77-77 39Z" />
      <path d="m140 273 257 78v29l-257-78Z" fill="#eeeee7" />
      <path d="m397 351 77-39v29l-77 39Z" fill="#e8e9e1" />
      <path d="m150 299 10 3v9l-10-3Zm3 2v4l4 1v-4" fill="none" stroke="#51564e" />
      <text x="168" y="312" fontSize="9" letterSpacing="1" fill="#51564e" stroke="none" transform="rotate(17 168 312)">NERVE</text>
    </g>
    <g fill="none" stroke="#a1a49d" strokeWidth=".65" opacity=".8">
      <path d="M156 259h-27v-64h-24M437 288h34v-76h22M471 251h22" />
      <circle cx="156" cy="259" r="2" /><circle cx="437" cy="288" r="2" />
    </g>
    {[{ x: 77, y: 167, text: 'Team input' }, { x: 467, y: 185, text: 'Shared context' }, { x: 467, y: 235, text: 'Connected work' }].map(card => <g key={card.text} transform={`translate(${card.x} ${card.y})`}>
      <rect width="66" height="31" rx="1" fill="#f3f3ec" stroke="#bdc0b7" strokeWidth=".65" />
      <path d="m8 9 4-2 4 2-4 2Zm0 0v5l4 2 4-2V9m-4 2v5" fill="none" stroke="#7e877b" strokeWidth=".6" />
      <text x="7" y="25" fill="#62695f" fontSize="6.5">{card.text}</text>
    </g>)}
    {outgoing && progress < .28 && !still && renderCubes(outgoing, true)}
    {renderCubes(current, false)}
  </>;
}

/** Decorative diagram. Its parent supplies a concrete height and background. */
export default function OperationsScene({ mode = 'hero', paused = false, reduced = false, variant = 0, labels = DEFAULT_LABELS, sequenceProgress }: OperationsSceneProps) {
  const id = `nvop-${useId().replace(/:/g, '')}`;
  const { host, time, elapsed } = useSceneClock(paused, reduced);
  const current = useRef<DepartmentSet>({ variant, labels });
  const [transition, setTransition] = useState<{ outgoing: DepartmentSet; started: number } | null>(null);
  // Label edits update immediately; a selected department drives one finite swap.
  useLayoutEffect(() => {
    if (current.current.variant !== variant) {
      const changing = transition && elapsed.current - transition.started < SWAP_DURATION;
      setTransition(paused || reduced || changing ? null : { outgoing: current.current, started: elapsed.current });
    }
    current.current = { variant, labels };
  }, [variant, labels, elapsed, paused, reduced, transition]);
  const still = reduced || typeof requestAnimationFrame !== 'function';
  const sequencePosition = sequenceProgress === undefined ? undefined : Math.max(0, Math.min(WORKFLOW_SCENES.length - 1, Number.isFinite(sequenceProgress) ? sequenceProgress : 0));
  const selectedMode = sequencePosition === undefined ? mode : WORKFLOW_SCENES[Math.round(sequencePosition)].mode;
  const progress = transition ? clamp((time - transition.started) / SWAP_DURATION) : 1;
  const heroTime = (time * 1.25) % 9.6;
  const phase = mode === 'hero'
    ? still ? 'layers' : ['globe', 'wireframes', 'orbit', 'gather', 'layers', 'unwind'][heroTime < .85 ? 0 : heroTime < 2.7 ? 1 : heroTime < 4.25 ? 2 : heroTime < 5.45 ? 3 : heroTime < 8.1 ? 4 : 5]
    : mode === 'department' ? (progress < .28 && !still ? 'outgoing' : progress < .58 && !still ? 'platform' : progress < 1 && !still ? 'incoming' : 'assembled') : 'connected';
  return <div ref={host} className={`nvop-scene nvop-scene--${selectedMode}`} aria-hidden="true" style={{ width: '100%', height: '100%', position: 'relative', pointerEvents: 'none' }}>
    <svg className="nvop-scene-svg" data-scene-mode={selectedMode} data-scene-position={sequencePosition} data-motion-phase={sequencePosition === undefined ? phase : 'connected'} viewBox="0 0 600 460" width="100%" height="100%" aria-hidden="true" focusable="false" style={{ display: 'block', overflow: 'hidden' }}>
      <defs><linearGradient id={`${id}-face`} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#ffffff" stopOpacity=".12" /><stop offset="1" stopColor="#ffffff" stopOpacity="0" /></linearGradient></defs>
      {sequencePosition !== undefined ? WORKFLOW_SCENES.map(({ mode: sceneMode, Scene }, index) => {
        const weight = Math.max(0, 1 - Math.abs(sequencePosition - index));
        return weight > 0 ? <g key={sceneMode} className="nvop-sequence-geometry" data-sequence-mode={sceneMode} opacity={weight} transform={`translate(0 ${(index - sequencePosition) * 18})`}><Scene id={id} time={time} still={still} /></g> : null;
      }) : <>
        {mode === 'hero' && <Hero id={id} time={time} still={still} />}
        {mode === 'workspace' && <Workspace id={id} time={time} still={still} />}
        {mode === 'knowledge' && <Knowledge id={id} time={time} still={still} />}
        {mode === 'insights' && <Insights id={id} time={time} still={still} />}
        {mode === 'automation' && <Automation id={id} time={time} still={still} />}
        {mode === 'department' && <Department id={id} time={time} current={{ variant, labels }} outgoing={transition?.outgoing ?? null} progress={progress} still={still} />}
      </>}
      {sequencePosition !== undefined && <SceneAnnotations mode={WORKFLOW_SCENES[Math.round(sequencePosition)].mode} time={time} still={still} />}
    </svg>
  </div>;
}
