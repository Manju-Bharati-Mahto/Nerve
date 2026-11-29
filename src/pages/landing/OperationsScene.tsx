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

function Hero({ time, id, still }: { time: number; id: string; still: boolean }) {
  const t = still ? 6.65 : (time * 1.25) % 9.6;
  const expand = ease((t - .85) / 1.65);
  const blue = ease((t - 2.1) / 1.0);
  const gather = ease((t - 4.25) / 1.2);
  const layers = ease((t - 5.2) / .8) * (1 - ease((t - 8) / 1.05));
  const unwind = ease((t - 8.1) / 1.3);
  const dispersed = [[212, 192, 75], [350, 130, 65], [323, 270, 57], [411, 297, 29]];
  const globeOpacity = 1 - ease((t - .8) / 1.2) + layers;
  return <>
    <g fill="none" stroke={INK} strokeWidth=".65" opacity={expand * .55 * (1 - unwind)}>
      <ellipse cx="305" cy="228" rx="110" ry="151" transform="rotate(26 305 228)" />
      <ellipse cx="305" cy="228" rx="68" ry="151" transform="rotate(-24 305 228)" />
      <path d="M300 76V382M204 173V310M352 108V293M410 276V348" />
      <path d="m183 286 118 62 133-67M219 122l82-42 98 49" strokeDasharray="2 5" />
    </g>
    <Tag x={323} y={77} />
    {dispersed.map(([x, y, size], i) => {
      const open = expand * (1 - gather) * (1 - unwind);
      const cx = mix(300, x, open);
      const cy = mix(212 + i * 17, y, open);
      const opacity = expand * (1 - layers) * (1 - unwind);
      return <g key={i}>
        <Block id={id} x={cx} y={cy} width={mix(46, size, open)} depth={mix(23, size * .5, open)} height={mix(24, size * .67, open)} wire opacity={opacity * (1 - blue)} />
        <Block id={id} x={cx} y={cy} width={mix(46, size, open)} depth={mix(23, size * .5, open)} height={mix(24, size * .67, open)} opacity={opacity * blue} />
      </g>;
    })}
    <g opacity={layers}>
      {Array.from({ length: 6 }, (_, i) => <Block key={i} id={id} x={300} y={291 - i * 17} width={mix(62, 139, ease((t - 5.45) / .95))} depth={mix(31, 69, ease((t - 5.45) / .95))} height={7} />)}
      <path d="M300 147V169" stroke={INK} strokeWidth=".7" />
    </g>
    <Globe x={300} y={mix(220, 139, layers)} radius={mix(31, 18, layers)} opacity={Math.min(1, globeOpacity + unwind)} rotation={still ? 15 : time * 4} />
    <g fill={INK} fontSize="7" letterSpacing="1" opacity={expand * (1 - unwind) * .7}>
      <text x="405" y="357">01 / CONNECTED</text><text x="130" y="367">OPERATIONS SYSTEM</text>
    </g>
  </>;
}

function Pill({ x, y, text, opacity = 1 }: { x: number; y: number; text: string; opacity?: number }) {
  const width = Math.min(142, text.length * 5.2 + 20);
  return <g transform={`translate(${Math.max(72 + width / 2, Math.min(528 - width / 2, x))} ${Math.max(76, Math.min(389, y))})`} opacity={opacity}>
    <rect x={-width / 2} y="-10" width={width} height="20" rx="10" fill="#e8e9e6" />
    <text textAnchor="middle" y="3" fill="#2d343c" fontSize="8.5">{text}</text>
  </g>;
}

function Workspace({ time, id, still }: { time: number; id: string; still: boolean }) {
  const names = ['Daily reports', 'Projects', 'Approvals', 'KRAs', 'Team roles', 'Calendar'];
  return <>
    <g fill="none" stroke={INK} strokeWidth=".7" opacity=".65">
      {[0, 60, -60].map(angle => <ellipse key={angle} cx="300" cy="236" rx="181" ry="59" transform={`rotate(${angle} 300 236)`} />)}
    </g>
    {names.map((name, i) => {
      const a = Math.floor(i / 3) * Math.PI + time * .15 + (i % 3) * .12;
      const rotation = [0, Math.PI / 3, -Math.PI / 3][i % 3];
      const ox = Math.cos(a) * 181;
      const oy = Math.sin(a) * 59;
      const x = 300 + ox * Math.cos(rotation) - oy * Math.sin(rotation);
      const y = 236 + ox * Math.sin(rotation) + oy * Math.cos(rotation);
      const reveal = still ? 1 : .45 + .55 * ease((Math.sin(time * .6 + i) + .5) / 1.5);
      return <g key={name}>
        <Block id={id} x={x} y={y} width={13} depth={7} height={9} wire={i % 2 === 0} />
        <path d={`M${x} ${y + 9}v13`} stroke={INK} strokeWidth=".6" />
        <Pill x={x + (x < 300 ? -18 : 18)} y={y + (i % 2 ? 32 : -20)} text={name} opacity={reveal} />
      </g>;
    })}
    <Block id={id} x={300} y={211} width={76} depth={38} height={52} />
    <Tag x={284} y={203} />
  </>;
}

function Knowledge({ time, id, still }: { time: number; id: string; still: boolean }) {
  const build = still ? 1 : ease((Math.sin(time * .55 - .8) + 1) / 2);
  return <>
    <g fill="none" stroke={INK} strokeWidth=".7">
      {[0, 1, 2, 3].map(i => {
        const w = mix(85, 196 + i * 36, build);
        const d = w * .48;
        const y = 239 + i * 16 * build;
        return <g key={i} opacity={.3 + i * .13}>
          <path d={`M300 ${y - d / 2}l${w / 2} ${d / 2}-${w / 2} ${d / 2}-${w / 2}-${d / 2}Z`} />
          <path d={`M${300 - w / 2} ${y}v12l${w / 2} ${d / 2} ${w / 2}-${d / 2}v-12`} strokeDasharray="2 4" />
        </g>;
      })}
    </g>
    <Block id={id} x={300} y={mix(203, 224, build)} width={mix(76, 91, build)} depth={mix(38, 45, build)} height={mix(51, 7, build)} />
    <Tag x={283} y={mix(196, 217, build)} />
    <g opacity={build} fill={INK} fontSize="8" letterSpacing=".5" stroke={INK} strokeWidth=".6">
      {['Documents', 'Decisions', 'Team context'].map((label, i) => <g key={label} transform={`translate(139 ${326 + i * 21})`}>
        <circle cy="-2" r="2" fill={i === 1 ? BLUE : 'none'} /><path d="M8-2H43" /><text x="51" stroke="none">{label}</text><path d="M150-2h34" opacity=".4" />
      </g>)}
    </g>
  </>;
}

function Insights({ time, id, still }: { time: number; id: string; still: boolean }) {
  const build = still ? 1 : ease((Math.sin(time * .5 - 1) + 1) / 2);
  const height = mix(50, 112, build);
  return <>
    <g fill="none" stroke={INK} strokeWidth=".65" opacity=".65">
      <path d="m128 312 171 82 174-84M300 394V99M180 287v55M420 286v51" />
      <path d="M264 200V376M336 200V376M300 179V358" strokeDasharray="2 5" />
      {[0, 1, 2, 3].map(i => <path key={i} d={`m${183 + i * 32} ${339 + i * 15} 6-3m${149 + i * 32} ${322 + i * 15} 6-3`} />)}
    </g>
    <Block id={id} x={300} y={284 - height} width={88} depth={44} height={height} wire opacity={1 - build} />
    <Block id={id} x={300} y={284 - height} width={88} depth={44} height={height} opacity={build} />
    <Tag x={284} y={275 - height} />
    <g fill="none" stroke={INK} strokeWidth=".7" opacity={build}>
      <path d={`M346 ${219 - height / 2}h41v-22h24M254 250h-45v25h-21`} />
    </g>
    <Pill x={438} y={193 - height / 2} text="Team insights" opacity={build} />
    <text x="132" y="293" fill={INK} fontSize="8" opacity={build}>Team performance</text>
    <text x="375" y="365" fill={INK} fontSize="8">WORK / TIME</text>
  </>;
}

function Automation({ time, id, still }: { time: number; id: string; still: boolean }) {
  const build = still ? 1 : ease((Math.sin(time * .5 - .8) + 1) / 2);
  return <>
    <g fill="none" stroke={INK} strokeWidth=".65" opacity=".6">
      <path d="m124 266 70 35v37l106 51 162-81v-42M124 266v-42l62-31M462 266v-42l-62-31" />
      <path d="m124 224 46 23m292-23-46 23" strokeDasharray="3 5" />
      {[0, 1, 2].map(i => <path key={i} d={`m${137 + i * 11} ${292 + i * 5} 14 7v8l-14-7Z`} />)}
    </g>
    {[0, 1, 2].map(i => <Block key={i} id={id} x={300} y={296 - i * 21} width={181 - i * 42} depth={90 - i * 21} height={12} wire={build < .35} opacity={.35 + build * .65} />)}
    <Block id={id} x={300} y={mix(181, 220, build)} width={mix(82, 54, build)} depth={mix(41, 27, build)} height={mix(56, 37, build)} />
    <Tag x={284} y={mix(173, 212, build)} />
    <g opacity={build}>
      <Pill x={171} y={193} text="Questions" /><Pill x={429} y={193} text="Answers" />
      <circle cx="186" cy="193" r="2" fill={BLUE} /><circle cx="415" cy="193" r="2" fill={BLUE} />
      <text x="132" y="370" fill={INK} fontSize="8" letterSpacing="1">ASK NERVE AI</text>
    </g>
  </>;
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
        return weight > 0 ? <g key={sceneMode} data-sequence-mode={sceneMode} opacity={weight} transform={`translate(0 ${(index - sequencePosition) * 18})`}><Scene id={id} time={time} still={still} /></g> : null;
      }) : <>
        {mode === 'hero' && <Hero id={id} time={time} still={still} />}
        {mode === 'workspace' && <Workspace id={id} time={time} still={still} />}
        {mode === 'knowledge' && <Knowledge id={id} time={time} still={still} />}
        {mode === 'insights' && <Insights id={id} time={time} still={still} />}
        {mode === 'automation' && <Automation id={id} time={time} still={still} />}
        {mode === 'department' && <Department id={id} time={time} current={{ variant, labels }} outgoing={transition?.outgoing ?? null} progress={progress} still={still} />}
      </>}
    </svg>
  </div>;
}
