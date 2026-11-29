import { useEffect, useId, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

type SceneMode = 'hero' | 'workspace' | 'knowledge' | 'insights' | 'automation' | 'department';

interface OperationsSceneProps {
  mode?: SceneMode;
  paused?: boolean;
  reduced?: boolean;
}

type Point = [number, number, number];

const SPREAD: Point[] = [
  [-1.65, 0.35, -0.9], [0, 0.8, -1.15], [1.65, 0.4, -0.75],
  [-1.65, -0.1, 1], [0, 0.2, 1.1], [1.65, -0.05, 1],
];
const STACK: Point[] = [
  [0, -0.8, 0], [0, -0.47, 0], [0, -0.14, 0],
  [0, 0.19, 0], [0, 0.52, 0], [0, 0.85, 0],
];

function positionsFor(mode: SceneMode): Point[] {
  switch (mode) {
    case 'workspace': return [[-1.03, 0, 0], [0, 0, 0], [1.03, 0, 0], [-0.51, 1.03, 0], [0.52, 1.03, 0], [0, -0.05, 1.03]];
    case 'knowledge': return [[-1.03, -0.55, -0.52], [0, -0.55, -0.52], [1.03, -0.55, -0.52], [-0.52, 0.48, -0.52], [0.51, 0.48, -0.52], [0, 1.51, -0.52]];
    case 'insights': return [[-1.3, -0.65, 0], [0, -0.65, 0], [1.3, -0.65, 0], [0, 0.38, 0], [1.3, 0.38, 0], [1.3, 1.41, 0]];
    case 'automation': return [[-1.65, -0.3, 0.3], [-0.55, -0.3, 0.3], [0.55, -0.3, 0.3], [1.65, -0.3, 0.3], [-0.55, 0.8, -0.3], [0.55, 0.8, -0.3]];
    case 'department': return [[-1.15, 0, 0], [0, 0.38, -0.55], [1.15, 0, 0]];
    default: return SPREAD;
  }
}

function SceneFallback({ mode }: { mode: SceneMode }) {
  const id = useId().replace(/:/g, '');
  const department = mode === 'department';
  const cubes = positionsFor(mode).map(([x, y, z], i) => ({
    x: 300 + (x - z) * 55,
    y: 191 + (x + z) * 22 - y * 54,
    depth: x + z - y * 0.1,
    color: department ? ['#d7a947', '#365ef2', '#df856f'][i] : '#315cf4',
  })).sort((a, b) => a.depth - b.depth);
  return (
    <svg className="nvop-scene-fallback" viewBox="0 0 600 400" width="100%" height="100%" aria-hidden="true" style={{ position: 'absolute', inset: 0 }}>
      <defs>
        <linearGradient id={`${id}-top`} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fff" stopOpacity=".32" /><stop offset="1" stopColor="#fff" stopOpacity=".02" /></linearGradient>
        <linearGradient id={`${id}-side`} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#080d39" stopOpacity=".03" /><stop offset="1" stopColor="#080d39" stopOpacity=".68" /></linearGradient>
        <radialGradient id={`${id}-shadow`}><stop stopColor={department ? '#63513c' : '#224bf4'} stopOpacity=".18" /><stop offset="1" stopColor={department ? '#63513c' : '#224bf4'} stopOpacity="0" /></radialGradient>
      </defs>
      <ellipse cx="300" cy="294" rx="210" ry="64" fill={`url(#${id}-shadow)`} />
      {department ? <path d="M112 255 300 177 488 255 300 339Z" fill="#e4dfd4" stroke="#d5cfc3" /> : <g fill="none" stroke="#a4a6b2" strokeOpacity=".23" strokeWidth=".65"><ellipse cx="300" cy="238" rx="228" ry="90" /><ellipse cx="300" cy="238" rx="189" ry="73" /><path d="m75 238 225-91 225 91-225 91Z M300 147V94 M75 238v-54 M525 238v-54" /></g>}
      {cubes.map((cube, i) => <g key={i} transform={`translate(${cube.x} ${cube.y})`} strokeLinejoin="round" strokeWidth=".65">
        <path d="M0-37 39-20 39 25 0 43-39 25-39-20Z" fill={cube.color} stroke={cube.color} />
        <path d="M0-37 39-20 0-2-39-20Z" fill={`url(#${id}-top)`} stroke="#b7c6ff" strokeOpacity=".5" />
        <path d="M0-2 39-20 39 25 0 43Z" fill={`url(#${id}-side)`} />
        <path d="M-39-20 0-2 0 43" fill="none" stroke="#aec0ff" strokeOpacity=".22" />
      </g>)}
    </svg>
  );
}

/** A decorative, transparent scene. Its parent owns the dimensions and background. */
export default function OperationsScene({ mode = 'hero', paused = false, reduced = false }: OperationsSceneProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<(() => void) | null>(null);
  const settingsRef = useRef({ paused, reduced });
  const [fallback, setFallback] = useState(true);

  useEffect(() => {
    settingsRef.current = { paused, reduced };
    controlsRef.current?.();
  }, [paused, reduced]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer | undefined;
    let pmrem: THREE.PMREMGenerator | undefined;
    let environment: THREE.WebGLRenderTarget | undefined;
    let room: RoomEnvironment | undefined;
    let frame = 0;
    let elapsed = 0;
    let lastTime: number | null = null;
    let visible = true;
    let disposed = false;
    let contextLost = false;
    let width = 0;
    let height = 0;
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    let resizeObserver: ResizeObserver | undefined;
    let intersectionObserver: IntersectionObserver | undefined;
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-4, 4, 3, -3, 0.1, 80);
    camera.position.set(8, 6.3, 9);
    camera.lookAt(0, 0.2, 0);
    const stage = new THREE.Group();
    scene.add(stage);
    const trackGeometry = <T extends THREE.BufferGeometry,>(geometry: T): T => { geometries.add(geometry); return geometry; };
    const trackMaterial = <T extends THREE.Material,>(material: T): T => { materials.add(material); return material; };
    const department = mode === 'department';
    const initial = positionsFor(mode);
    const cubes: THREE.Group[] = [];

    const stop = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      lastTime = null;
    };
    const fail = () => {
      contextLost = true;
      stop();
      if (!disposed) setFallback(true);
    };
    const onContextLost = (event: Event) => { event.preventDefault(); fail(); };
    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      stop();
      controlsRef.current = null;
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('resize', resize);
      renderer?.domElement.removeEventListener('webglcontextlost', onContextLost);
      geometries.forEach((geometry) => geometry.dispose());
      materials.forEach((material) => material.dispose());
      environment?.dispose();
      room?.dispose();
      pmrem?.dispose();
      renderer?.dispose();
      renderer?.forceContextLoss();
      renderer?.domElement.remove();
    };

    function pose(time: number) {
      const cycle = time % 12;
      const smooth = (n: number) => { const t = THREE.MathUtils.clamp(n, 0, 1); return t * t * (3 - 2 * t); };
      const assembly = cycle < 5.6 ? smooth((cycle - 1.5) / 2.7) : 1 - smooth((cycle - 7.1) / 3.2);
      cubes.forEach((cube, index) => {
        const start = initial[index];
        const end = mode === 'hero' ? STACK[index] : start;
        const blend = mode === 'hero' ? assembly : 0;
        cube.scale.set(
          THREE.MathUtils.lerp(1, 2.15, blend),
          THREE.MathUtils.lerp(1, 0.32, blend),
          THREE.MathUtils.lerp(1, 2.15, blend),
        );
        const float = department || settingsRef.current.reduced ? 0 : Math.sin(time * 0.55 + index * 0.8) * 0.045 * (1 - blend);
        cube.position.set(
          THREE.MathUtils.lerp(start[0], end[0], blend),
          THREE.MathUtils.lerp(start[1], end[1], blend) + float,
          THREE.MathUtils.lerp(start[2], end[2], blend),
        );
      });
    }
    function render() {
      if (!renderer || disposed || contextLost || !width || !height) return;
      try { renderer.render(scene, camera); } catch { fail(); }
    }
    function tick(now: number) {
      frame = 0;
      if (disposed || contextLost) return;
      if (lastTime !== null) elapsed += Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;
      pose(elapsed);
      render();
      if (!contextLost) frame = requestAnimationFrame(tick);
    }
    function sync() {
      stop();
      if (disposed || contextLost) return;
      pose(elapsed);
      if (visible && !document.hidden) {
        render();
        if (!settingsRef.current.paused && !settingsRef.current.reduced && mode !== 'department') frame = requestAnimationFrame(tick);
      }
    }
    function resize() {
      if (!renderer || disposed || contextLost) return;
      const bounds = host!.getBoundingClientRect();
      width = Math.round(bounds.width);
      height = Math.round(bounds.height);
      if (!width || !height) { stop(); return; }
      const aspect = width / height;
      const halfHeight = department ? 2.45 : 3.25;
      const fitHeight = Math.max(halfHeight, 3.65 / aspect);
      camera.left = -fitHeight * aspect;
      camera.right = fitHeight * aspect;
      camera.top = fitHeight;
      camera.bottom = -fitHeight;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      renderer.setSize(width, height, false);
      sync();
    }

    setFallback(true);
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.85;
      renderer.domElement.className = 'nvop-scene-canvas';
      renderer.domElement.setAttribute('aria-hidden', 'true');
      Object.assign(renderer.domElement.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' });
      renderer.domElement.addEventListener('webglcontextlost', onContextLost);
      host.appendChild(renderer.domElement);

      pmrem = new THREE.PMREMGenerator(renderer);
      room = new RoomEnvironment();
      environment = pmrem.fromScene(room, 0.04);
      scene.environment = environment.texture;
      scene.environmentIntensity = 0.45;
      scene.add(new THREE.AmbientLight(0x7293ff, 0.45));
      const key = new THREE.DirectionalLight(0xc1d2ff, 2.4);
      key.position.set(-3, 7, 6);
      scene.add(key);
      const rim = new THREE.DirectionalLight(0x375aff, 1.8);
      rim.position.set(4, 3, -4);
      scene.add(rim);
      const fill = new THREE.DirectionalLight(0xa9bfff, 0.65);
      fill.position.set(1, -1, 4);
      scene.add(fill);

      const cubeGeometry = trackGeometry(new RoundedBoxGeometry(0.92, 0.92, 0.92, 3, 0.045));
      const cubeOutline = trackGeometry(new THREE.EdgesGeometry(trackGeometry(new THREE.BoxGeometry(0.921, 0.921, 0.921))));
      const edgeMaterial = trackMaterial(new THREE.LineBasicMaterial({ color: department ? 0xffffff : 0x9aafff, transparent: true, opacity: 0.13 }));
      const blue = trackMaterial(new THREE.MeshPhysicalMaterial({ color: 0x0734df, metalness: 0.48, roughness: 0.23, clearcoat: 0.52, clearcoatRoughness: 0.18, envMapIntensity: 0.85 }));
      const palette = department ? [
        trackMaterial(new THREE.MeshPhysicalMaterial({ color: 0xc99d3b, metalness: 0.46, roughness: 0.29, clearcoat: 0.6 })),
        blue,
        trackMaterial(new THREE.MeshPhysicalMaterial({ color: 0xd07c6e, metalness: 0.2, roughness: 0.25, clearcoat: 0.7 })),
      ] : [blue];
      initial.forEach((_, index) => {
        const cube = new THREE.Group();
        cube.add(new THREE.Mesh(cubeGeometry, palette[department ? index : 0]));
        cube.add(new THREE.LineSegments(cubeOutline, edgeMaterial));
        cubes.push(cube);
        stage.add(cube);
      });

      const lineMaterial = trackMaterial(new THREE.LineBasicMaterial({ color: department ? 0x988f80 : 0xa4a6b0, transparent: true, opacity: department ? 0.18 : 0.22, depthWrite: false }));
      function addLine(points: THREE.Vector3[], closed = false) {
        const geometry = trackGeometry(new THREE.BufferGeometry().setFromPoints(points));
        stage.add(closed ? new THREE.LineLoop(geometry, lineMaterial) : new THREE.Line(geometry, lineMaterial));
      }
      if (department) {
        const platform = new THREE.Mesh(trackGeometry(new RoundedBoxGeometry(4.4, 0.13, 2.8, 3, 0.05)), trackMaterial(new THREE.MeshStandardMaterial({ color: 0xe7e1d5, roughness: 0.8, metalness: 0.04 })));
        platform.position.y = -0.57;
        stage.add(platform);
      } else {
        [2.7, 3.2].forEach((radius) => {
          addLine(Array.from({ length: 129 }, (_, i) => {
            const angle = i / 128 * Math.PI * 2;
            return new THREE.Vector3(Math.cos(angle) * radius, -1.23, Math.sin(angle) * radius * 0.8);
          }));
        });
        addLine([new THREE.Vector3(-2.8, -1.23, -1.85), new THREE.Vector3(2.8, -1.23, -1.85), new THREE.Vector3(2.8, -1.23, 1.85), new THREE.Vector3(-2.8, -1.23, 1.85)], true);
        [[-2.8, -1.85], [2.8, -1.85], [2.8, 1.85]].forEach(([x, z]) => addLine([new THREE.Vector3(x, -1.23, z), new THREE.Vector3(x, 1.8, z)]));
        const ghostGeometry = trackGeometry(new THREE.EdgesGeometry(trackGeometry(new THREE.BoxGeometry(0.93, 0.93, 0.93))));
        const ghostMaterial = trackMaterial(new THREE.LineBasicMaterial({ color: 0x8d96b4, transparent: true, opacity: 0.18 }));
        [[-2.1, 0.65, -0.4], [2.1, 1.25, -0.6]].forEach(([x, y, z]) => {
          const ghost = new THREE.LineSegments(ghostGeometry, ghostMaterial);
          ghost.position.set(x, y, z);
          stage.add(ghost);
        });
      }
      pose(0);
      controlsRef.current = sync;
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(resize);
        resizeObserver.observe(host);
      } else window.addEventListener('resize', resize);
      if (typeof IntersectionObserver !== 'undefined') {
        intersectionObserver = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); }, { rootMargin: '0px' });
        intersectionObserver.observe(host);
      }
      document.addEventListener('visibilitychange', sync);
      resize();
      if (!contextLost) setFallback(false);
    } catch {
      cleanup();
      setFallback(true);
    }
    return cleanup;
  }, [mode]);

  return (
    <div className={`nvop-scene nvop-scene--${mode}`} aria-hidden="true" style={{ width: '100%', height: '100%', position: 'relative', pointerEvents: 'none' }}>
      <div ref={hostRef} className="nvop-scene-host" style={{ position: 'absolute', inset: 0, visibility: fallback ? 'hidden' : 'visible' }} />
      {fallback && <SceneFallback mode={mode} />}
    </div>
  );
}
