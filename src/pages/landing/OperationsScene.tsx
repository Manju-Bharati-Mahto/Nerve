import { useEffect, useId, useRef, useState } from 'react';

type SceneMode = 'hero' | 'workspace' | 'knowledge' | 'insights' | 'automation' | 'department' | 'overview' | 'upgrade';

interface OperationsSceneProps {
  mode?: SceneMode;
  reduced?: boolean;
  paused?: boolean;
  variant?: number;
  labels?: readonly string[];
  sequenceProgress?: number;
  assemblyProgress?: number;
  frameProgress?: number;
  sequenceTimeline?: number;
}

type Point = [number, number];
const BLUE = 'var(--nvop-cube-blue, #2447f5)';
const accent = (fallback: string) => `var(--nerve-selected-light, ${fallback})`;
const INK = '#85909d';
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
function NodeCard({ x, y, title, detail, active = false }: DiagramNode & { x: number; y: number; active?: boolean }) {
  return <g className="nvop-diagram-node" data-diagram-label={title} transform={`translate(${x} ${y})`}>
    <rect width="146" height="54" rx="5" fill={active ? 'var(--nerve-selected-panel, #192340)' : '#111820'} stroke={active ? accent('#7185ff') : '#475466'} strokeWidth="1" />
    <rect x="0" y="13" width="2" height="28" rx="1" fill={active ? accent('#8798ff') : '#53647d'} />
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
    <circle cx={dot[0]} cy={dot[1]} r="7" fill={accent('#5977ff')} opacity=".13" /><circle cx={dot[0]} cy={dot[1]} r="2.8" fill={accent('#8ca0ff')} />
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
  const t = still ? 6.65 : time * 1.25;
  const expand = ease((t - .85) / 1.65);
  const blue = ease((t - 2.1) / 1);
  const gather = ease((t - 4.25) / 1.2);
  const layers = ease((t - 5.2) / .8);
  const dispersed = [[249, 155, 66], [353, 130, 60], [270, 264, 57], [364, 274, 38]];
  return <>
    <Hub nodes={TEAM_NODES} time={time} still={still} />
    <g transform="translate(256 38)"><rect width="88" height="28" rx="4" fill="var(--nerve-selected-panel, #202a51)" stroke={accent('#627aff')} strokeWidth=".8" /><text x="44" y="19" textAnchor="middle" fill="#dfe5ff" fontSize="13" fontWeight="600" letterSpacing="1.5">NERVE</text></g>
    <g fill="none" stroke="#7788a2" strokeWidth=".8" opacity={.3 + expand * .3}>
      <ellipse cx="300" cy="222" rx="92" ry="128" transform="rotate(20 300 222)" />
      <ellipse cx="300" cy="222" rx="57" ry="128" transform="rotate(-24 300 222)" />
      <path d="M300 77V345" strokeDasharray="3 6" />
    </g>
    {dispersed.map(([x, y, size], index) => {
      const open = expand * (1 - gather);
      const opacity = expand * (1 - layers);
      const props = { id, x: mix(300, x, open), y: mix(200 + index * 18, y, open), width: mix(44, size, open), depth: mix(22, size * .5, open), height: mix(24, size * .67, open) };
      return <g key={index}><Block {...props} wire opacity={opacity * (1 - blue)} /><Block {...props} opacity={opacity * blue} /></g>;
    })}
    <g opacity={layers}>
      {Array.from({ length: 6 }, (_, index) => <Block key={index} id={id} x={300} y={289 - index * 17} width={mix(62, 146, ease((t - 5.45) / .95))} depth={mix(31, 73, ease((t - 5.45) / .95))} height={7} />)}
      <path d="M300 146V168" stroke={INK} strokeWidth=".9" />
    </g>
    <Globe x={300} y={mix(217, 130, layers)} radius={mix(42, 19, layers)} opacity={Math.min(1, 1 - ease((t - .8) / 1.2) + layers)} rotation={still ? 15 : time * 4} />
    <ViewCaption title={layers > .5 ? 'One shared workspace' : blue > .5 ? 'Coordinate the work' : 'Connect your teams'} detail="Reports · Projects · Approvals · Knowledge" />
  </>;
}

interface MotionProps { time: number; id: string; still: boolean }
const referenceProgress = (time: number, still: boolean) => still ? 1 : ease((time - .8) / 2.4);

function ReferenceCube({ id, x = 300, y = 202, width = 150, height = 88, fill = 1, label = 'NERVE' }: {
  id: string; x?: number; y?: number; width?: number; height?: number; fill?: number; label?: string;
}) {
  const depth = width * .58;
  return <g data-reference-cube="" strokeLinejoin="round">
    <Block id={id} x={x} y={y} width={width} depth={depth} height={height} wire opacity={1 - fill} />
    <Block id={id} x={x} y={y} width={width} depth={depth} height={height} color="var(--nvop-cube, #221dff)" opacity={fill} />
    {label && <g transform={`translate(${x - width * .25} ${y + width * .15}) rotate(-30) skewX(30)`} fill="var(--nerve-selected-on-primary, #f3f4ff)" opacity={.65 + fill * .35}>
      <path d="M1-8h8L3-1h-8Zm3-4h8L6-5h-8Z" fill="none" stroke="currentColor" strokeWidth=".8" />
      <text x="13" y="0" fontSize={Math.min(12, width * .1)} fontWeight="600" letterSpacing=".8">{label}</text>
    </g>}
  </g>;
}

function IsoGrid({ y = 245, opacity = .24 }: { y?: number; opacity?: number }) {
  return <g data-reference-grid="" transform={`translate(300 ${y})`} fill="none" stroke="#59616a" strokeWidth=".65" opacity={opacity}>
    {[-3, -2, -1, 0, 1, 2, 3].map(index => <g key={index}><path d={`M${-270 + index * 45} ${-135 - index * 22.5}l540 270`} /><path d={`M${-270 + index * 45} ${135 + index * 22.5}l540-270`} /></g>)}
  </g>;
}

function Capsule({ x, y, text, light = false, opacity = 1, icon = true }: { x: number; y: number; text: string; light?: boolean; opacity?: number; icon?: boolean }) {
  const width = text.length * 6.7 + (icon ? 34 : 22);
  return <g data-diagram-label={text} transform={`translate(${x - width / 2} ${y - 13})`} opacity={opacity}>
    <rect width={width} height="26" rx="13" fill={light ? '#efefeb' : '#15171b'} stroke={light ? '#efefeb' : '#6a707d'} strokeWidth=".75" />
    {icon && <g transform="translate(14 13)" fill={light ? 'none' : 'var(--nvop-cube, #221dff)'} stroke={light ? '#50555f' : '#c9d1ff'} strokeWidth=".65"><circle r="6" /><ellipse rx="2.5" ry="6" /><path d="M-6 0H6" /></g>}
    <text x={icon ? 26 : 11} y="17" fill={light ? '#24262c' : '#e8e9ef'} fontSize="11.5">{text}</text>
  </g>;
}

function Workspace({ time, id, still }: MotionProps) {
  const progress = referenceProgress(time, still);
  const shrink = ease((progress - .2) / .65);
  const orbit = ease((progress - .35) / .65);
  const labels = ['Daily reports', 'Projects', 'Approvals', 'KRAs', 'Team roles', 'Calendar'];
  const rotate = (x: number, y: number, degrees: number): Point => {
    const angle = degrees * Math.PI / 180;
    return [300 + x * Math.cos(angle) - y * Math.sin(angle), 230 + x * Math.sin(angle) + y * Math.cos(angle)];
  };
  return <g data-reference-view="orbit">
    <g opacity={.15 * (1 - shrink)}><IsoGrid /></g>
    <g fill="none" stroke="#a0a3ad" strokeWidth=".85" opacity={orbit}>
      {[-60, 0, 60].map(angle => <ellipse key={angle} data-orbit-path="" cx="300" cy="230" rx="190" ry="64" transform={`rotate(${angle} 300 230)`} />)}
      <ReferenceCube id={id} x={300} y={181} width={176} height={101} fill={0} label="" />
    </g>
    <ReferenceCube id={id} y={mix(200, 214, shrink)} width={mix(150, 62, shrink)} height={mix(88, 36, shrink)} fill={ease(progress * 4)} label="WRK" />
    <g opacity={orbit}>
      {labels.map((label, index) => {
        const angle = [-60, 0, 60][index % 3];
        const phase = (index < 3 ? -.55 : Math.PI - .55) + (still ? 0 : time * .09);
        const [x, y] = rotate(Math.cos(phase) * 190, Math.sin(phase) * 64, angle);
        return <g key={label}><circle cx={x} cy={y} r="8" fill="#0c0d0e" stroke="#c0c3cb" strokeWidth=".7" /><Capsule x={x} y={y} text={label} light={index === 0 || index === 3} /></g>;
      })}
    </g>
  </g>;
}

function Knowledge({ time, id, still }: MotionProps) {
  const progress = referenceProgress(time, still);
  const flatten = ease((progress - .25) / .75);
  return <g data-reference-view="planes">
    <IsoGrid opacity={.32} />
    <g data-data-planes="" fill="none" stroke="#9a9fa8" strokeWidth=".7" opacity={flatten * .7}>
      {[0, 1, 2].map(index => <g key={index} transform={`translate(300 ${230 + (index - 1) * 28 * flatten})`}>
        <path d={`M0 ${-86 + index * 9} ${172 - index * 18} 0 0 ${86 - index * 9} ${-172 + index * 18} 0Z`} />
        <path d={`M${-86 + index * 9} ${-43 + index * 4.5}l${172 - index * 18} ${86 - index * 9}m${-172 + index * 18} 0 ${172 - index * 18} ${-86 + index * 9}`} strokeOpacity=".3" />
      </g>)}
    </g>
    <ReferenceCube id={id} y={mix(201, 220, flatten)} width={mix(150, 91, flatten)} height={mix(88, 8, flatten)} fill={ease(progress * 4)} label="KNW" />
    <g data-illustrative-fields="" opacity={flatten} transform="translate(46 320)" fontSize="10" fontFamily="monospace" fill="#7c8593">
      <text fill={accent('#a89aff')}>KNOWLEDGE / RECORDS</text>
      {['Document title', 'Frame allocation', 'Request status', 'Shared context'].map((line, index) => <text key={line} y={20 + index * 16}>{line}</text>)}
    </g>
    <g opacity={flatten}>{[[212, 206], [404, 240], [340, 286], [156, 263]].map(([x, y], index) => <rect key={index} x={x} y={y + (still ? 0 : Math.sin(time + index) * 3)} width="5" height="3" fill={index % 2 ? accent('#9d8aff') : accent('#b2b9e8')} transform={`rotate(30 ${x} ${y})`} />)}</g>
    <Capsule x={420} y={106} text="Shared knowledge" opacity={flatten} />
  </g>;
}

function Insights({ time, id, still }: MotionProps) {
  const fill = still ? 1 : ease((time - .35) / .7);
  const shrink = still ? 1 : ease((time - .95) / .75);
  const climb = still ? 1 : ease((time - 1.55) / 2.05);
  const trail = still ? 1 : ease((time - 2.65) / 1.75);
  const x = mix(300, 170, climb);
  const y = mix(202, 112, climb);
  const width = mix(150, 88, shrink);
  const height = mix(mix(88, 51, shrink), 220, trail);
  return <g data-reference-view="extrusion" data-insight-phase={trail === 1 ? 'complete' : climb > 0 ? 'climbing' : fill > 0 ? 'filling' : 'wireframe'}>
    <g data-wire-columns="" opacity={still ? .5 : ease((time - .8) / .8) * .5}>
      {Array.from({ length: 7 }, (_, index) => <ReferenceCube key={index} id={id} x={170 + index * 44} y={112 + index * 28} width={88} height={220 - index * 15} fill={0} label="" />)}
    </g>
    <g data-insight-column="">
      <ReferenceCube id={id} x={x} y={y} width={width} height={height} fill={fill} label="INS" />
    </g>
    <Capsule x={x + 130} y={y - 40} text={trail === 1 ? 'View ready' : 'Preparing view'} light opacity={shrink} />
  </g>;
}

function Automation({ time, id, still }: MotionProps) {
  const progress = referenceProgress(time, still);
  const build = ease((progress - .2) / .8);
  return <g data-reference-view="stack">
    <IsoGrid y={265} opacity={.28} />
    <g data-knowledge-foundation="" opacity={build}>
      {[0, 1, 2].map(index => <g key={index}>
        <Block id={id} x={300} y={309 - index * 21 * build} width={246} depth={143} height={19} wire opacity={.5} />
        <text x="183" y={320 - index * 21 * build} fill="#b5b8c1" fontSize="10" transform={`rotate(30 183 ${320 - index * 21 * build})`}>{['Knowledge', 'Workspace', 'Insights'][index]}</text>
      </g>)}
      <Block id={id} x={300} y={257 - build * 12} width={123} depth={71} height={32} color="var(--nvop-cube, #221dff)" />
      <Block id={id} x={300} y={233 - build * 12} width={86} depth={50} height={8} color="var(--nvop-cube, #221dff)" />
    </g>
    <ReferenceCube id={id} x={300} y={mix(202, 172, build)} width={mix(150, 66, build)} height={mix(88, 43, build)} fill={ease(progress * 4)} label="" />
    <g transform={`translate(281 ${mix(219, 192, build)})`} opacity={build} fill="var(--nerve-selected-on-primary, #f0f2ff)"><path d="m0 0 6 3v8l-6-3Zm10 5 6 3v8l-6-3Z" /></g>
    <text x="277" y="275" fill="var(--nerve-selected-on-primary, #eef0ff)" fontSize="10" transform="rotate(30 277 275)" opacity={build}>ASK AI</text>
    <Capsule x={429} y={143} text="Knowledge-backed answers" opacity={build} />
  </g>;
}

function Overview({ id, progress }: { id: string; progress: number }) {
  const origins: readonly Point[] = [[418, 145], [150, 232], [300, 365]];
  return <g data-reference-view="overview" data-assembly-progress={progress}>
    <path d="M300 12V445" fill="none" stroke="#828b98" strokeWidth=".7" opacity={.35 + progress * .65} />
    <Block id={id} x={300} y={24} width={20} depth={12} height={13} wire />
    {['Team workflows', 'Shared knowledge', 'Role-based access'].map((label, index) => {
      const gather = ease((progress - index * .035) / (1 - index * .035));
      const x = mix(origins[index][0], 300, gather);
      const y = mix(origins[index][1], 111 + index * 112, gather);
      return <g key={label}>
        <path d={`M300 ${y + 60}L${x} ${y + 60}`} fill="none" stroke="#828b98" strokeWidth=".6" opacity={1 - gather} />
        <g data-overview-cube={index} transform={`translate(${x} ${y})`}>
          <Block id={id} x={0} y={0} width={88} depth={51} height={60} wire />
          <g transform="translate(50 25)" fill="#f1f1ed"><rect y="-11" width="21" height="14" /><rect y="5" width={label.length * 6.2 + 8} height="17" /><text x="3" y="0" fontSize="10" fill="#17181a">0{index + 1}</text><text x="3" y="17" fontSize="10.5" fill="#17181a">{label}</text></g>
        </g>
      </g>;
    })}
  </g>;
}

function Upgrade({ time, id, still }: MotionProps) {
  const reveal = still ? 1 : ease(time / 1.8);
  return <g data-reference-view="upgrade" fill="none" stroke="#979eab" strokeWidth=".85" opacity={reveal}>
    <path data-upgrade-connector="" d="M-80 230 0 277Q18 287 36 277l34-20v-57M680 290 600 336q-18 11-36 0l-34-20v-37" pathLength="1" strokeDasharray="1" strokeDashoffset={1 - reveal} />
    <g transform="translate(70 190)"><circle r="9" /><circle r="3" />{[0, 60, 120].map(angle => <path key={angle} d="M-12 0H-7M7 0H12" transform={`rotate(${angle})`} />)}</g>
    <Block id={id} x={530} y={259} width={22} depth={13} height={15} wire />
    {!still && <circle cx={-30 + Math.sin(time * .45) * 36} cy={259 + Math.sin(time * .45) * 21} r="2" fill={accent('#b5aaff')} stroke="none" />}
  </g>;
}

function Department({ id, variant, labels, progress }: { id: string; variant: number; labels: readonly string[]; progress: number }) {
  const palette = PALETTES[((Math.trunc(variant) % PALETTES.length) + PALETTES.length) % PALETTES.length];
  const cubes = [0, 1, 2].map(index => {
    const entered = ease((progress - .18 - index * .09) / .42);
    const x = 227 + index * 77;
    const baseY = 226 + index * 23;
    const name = labels[index] || DEFAULT_LABELS[index];
    return <g key={index} data-block-label={name} data-block-set="current" opacity={entered} transform={`translate(0 ${-(1 - entered) * 68})`}>
      <Block id={id} x={x} y={baseY} width={69} depth={31} height={54} color={palette[index]} />
      <path d={`M${x} ${baseY - 16}V${baseY - 39}`} fill="none" stroke="#74797b" strokeWidth=".65" />
      <rect x={x - 42} y={baseY - 60} width="84" height="23" rx="1.5" fill="#41474b" />
      <text x={x} y={baseY - 46} textAnchor="middle" fill="#f1f2ed" fontSize="8" textLength={name.length > 15 ? 74 : undefined} lengthAdjust="spacingAndGlyphs">{name}</text>
      <text x={x - 23} y={baseY + 27} fill="#343e45" fillOpacity=".65" fontSize="7">0{index + 1}</text>
      <path d={`M${x - 24} ${baseY + 38}h22m-22 4h15`} stroke="#3b4349" strokeWidth=".7" opacity=".5" />
    </g>;
  });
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
    {cubes}
  </>;
}

/** Scroll frames drive every scene except the department cube drop. */
export default function OperationsScene({ mode = 'hero', reduced = false, paused = false, variant = 0, labels = DEFAULT_LABELS, sequenceProgress, assemblyProgress = 0, frameProgress = 0, sequenceTimeline }: OperationsSceneProps) {
  const id = `nvop-${useId().replace(/:/g, '')}`;
  const still = reduced;
  const host = useRef<HTMLDivElement>(null);
  const elapsed = useRef(0);
  const [dropProgress, setDropProgress] = useState(0);
  useEffect(() => {
    if (mode !== 'department' || reduced || paused || elapsed.current >= 1) return;
    let frame = 0;
    let started: number | undefined;
    const initial = elapsed.current;
    const animate = (now: number) => {
      started ??= now;
      const next = clamp(initial + (now - started) / 1500);
      elapsed.current = next;
      setDropProgress(next);
      if (next < 1) frame = requestAnimationFrame(animate);
    };
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      frame = requestAnimationFrame(animate);
    }, { threshold: .15 });
    if (host.current) observer.observe(host.current);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [mode, reduced, paused]);
  const finiteFrame = (value: number) => clamp(Number.isFinite(value) ? value : 0);
  const frame = still || (mode === 'department' && paused && dropProgress === 0) ? 1 : mode === 'department' ? dropProgress : finiteFrame(frameProgress);
  const sequencePosition = sequenceProgress === undefined ? undefined : Math.max(0, Math.min(WORKFLOW_SCENES.length - 1, Number.isFinite(sequenceProgress) ? sequenceProgress : 0));
  const selectedMode = sequencePosition === undefined ? mode : WORKFLOW_SCENES[Math.round(sequencePosition)].mode;
  const workflowFrame = (index: number) => still ? 1 : sequenceTimeline === undefined ? frame : finiteFrame((sequenceTimeline - index) / .72);
  const sceneTime = (index: number) => workflowFrame(index) * (index === 2 ? 4.4 : 3.2);
  const selectedFrame = sequencePosition === undefined ? frame : workflowFrame(Math.round(sequencePosition));
  const assembly = still ? 1 : finiteFrame(assemblyProgress);
  const heroTime = frame * 6.65;
  const phase = mode === 'hero'
    ? ['globe', 'wireframes', 'orbit', 'gather', 'layers'][heroTime < .85 ? 0 : heroTime < 2.7 ? 1 : heroTime < 4.25 ? 2 : heroTime < 5.45 ? 3 : 4]
    : mode === 'department' ? frame < .18 ? 'platform' : frame < .78 ? 'incoming' : 'assembled'
      : mode === 'overview' ? assembly > .999 ? 'aligned' : assembly < .001 ? 'dispersed' : 'gathering'
        : selectedFrame >= 1 ? 'assembled' : selectedFrame === 0 ? 'wireframe' : 'transforming';
  return <div ref={host} className={`nvop-scene nvop-scene--${selectedMode}`} aria-hidden="true" style={{ width: '100%', height: '100%', position: 'relative', pointerEvents: 'none' }}>
    <svg className="nvop-scene-svg" data-scene-mode={selectedMode} data-scene-position={sequencePosition} data-frame-progress={selectedFrame} data-motion-phase={phase} viewBox="0 0 600 460" width="100%" height="100%" aria-hidden="true" focusable="false" style={{ display: 'block', overflow: 'hidden' }}>
      <defs>
        <linearGradient id={`${id}-face`} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#ffffff" stopOpacity=".12" /><stop offset="1" stopColor="#ffffff" stopOpacity="0" /></linearGradient>
        <clipPath id={`${id}-lane`}><rect width="600" height="460" /></clipPath>
      </defs>
      {sequencePosition !== undefined ? WORKFLOW_SCENES.map(({ mode: sceneMode, Scene }, index) => {
        if (Math.abs(sequencePosition - index) >= 1) return null;
        return <g key={sceneMode} data-sequence-mode={sceneMode} transform={`translate(0 ${(index - sequencePosition) * 460})`}><g clipPath={`url(#${id}-lane)`}><Scene id={id} time={sceneTime(index)} still={still} /></g></g>;
      }) : <>
        {mode === 'overview' && <Overview id={id} progress={assembly} />}
        {mode === 'upgrade' && <Upgrade id={id} time={frame * 1.8} still={still} />}
        {mode === 'hero' && <Hero id={id} time={heroTime / 1.25} still={still} />}
        {mode === 'workspace' && <Workspace id={id} time={frame * 3.2} still={still} />}
        {mode === 'knowledge' && <Knowledge id={id} time={frame * 3.2} still={still} />}
        {mode === 'insights' && <Insights id={id} time={frame * 4.4} still={still} />}
        {mode === 'automation' && <Automation id={id} time={frame * 3.2} still={still} />}
        {mode === 'department' && <Department id={id} variant={variant} labels={labels} progress={frame} />}
      </>}
    </svg>
  </div>;
}
