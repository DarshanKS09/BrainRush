
/** Ring Expansion - automated front-facing ring expansion simulation. */

import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  playSound,
  useAudioScope,
  isMuted as isMutedRef,
  setMuted as setMutedRef,
  unlockAudio,
  type SoundName,
} from '../../audio';

type RingExpansionPhase =
  | 'idle'
  | 'emerging'
  | 'travelling'
  | 'expanding'
  | 'attached'
  | 'complete';

const OUTER_RADIUS = 2.5;
const OUTER_TUBE = 0.15;
const SMALL_RADIUS = 0.2;
const SMALL_TUBE = 0.08;
const MAX_RINGS = 12;

const EMERGE_DURATION = 1000;
const TRAVEL_DURATION = 1500;
const EXPAND_DURATION = 1000;
const ATTACH_DELAY = 250;

export function RingExpansionScreen({
  onExit,
}: {
  onExit: () => void;
}) {
  useAudioScope();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationRef = useRef<number | null>(null);

  const phaseRef = useRef<RingExpansionPhase>('idle');
  const phaseStartRef = useRef(0);

  const attachedCountRef = useRef(0);
  const currentAngleRef = useRef(0);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);

  const outerRingRef = useRef<THREE.Mesh | null>(null);
  const smallRingRef = useRef<THREE.Mesh | null>(null);

  const attachedRingsRef = useRef<THREE.Mesh[]>([]);

  const [phase, setPhase] = useState<RingExpansionPhase>('idle');
  const [attachedCount, setAttachedCount] = useState(0);
  const [isMuted, setIsMutedState] = useState(() => isMutedRef());
  const [showSettings, setShowSettings] = useState(false);
  const [showStart, setShowStart] = useState(true);

  const soundTimersRef = useRef({
    emerge: 0,
    travel: 0,
    expand: 0,
  });

  const setSimulationPhase = useCallback(
    (next: RingExpansionPhase) => {
      phaseRef.current = next;
      setPhase(next);
      phaseStartRef.current = performance.now();
    },
    [],
  );

  // --------------------------------------------------
  // THREE.JS INITIALIZATION
  // --------------------------------------------------

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
    });

    renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, 2),
    );

    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0a0e1a');
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      45,
      1,
      0.1,
      100,
    );

    camera.position.set(0, 0, 9);
    camera.lookAt(0, 0, 0);
    cameraRef.current = camera;

    scene.add(camera);

    // Lighting
    scene.add(
      new THREE.HemisphereLight(
        0xffffff,
        0x302050,
        1.5,
      ),
    );

    const keyLight = new THREE.DirectionalLight(
      0xffffff,
      2,
    );

    keyLight.position.set(-3, 5, 7);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    scene.add(keyLight);

    const rimLight = new THREE.PointLight(
      0x8b5cf6,
      18,
      12,
    );

    rimLight.position.set(0, 0, -2);
    scene.add(rimLight);

    // Background glow
    const glow = new THREE.Mesh(
      new THREE.CircleGeometry(3.7, 64),
      new THREE.MeshBasicMaterial({
        color: 0x8b5cf6,
        transparent: true,
        opacity: 0.055,
        depthWrite: false,
      }),
    );

    glow.position.z = -1.5;
    scene.add(glow);

    // Outer ring
    const outerRing = new THREE.Mesh(
      new THREE.TorusGeometry(
        OUTER_RADIUS,
        OUTER_TUBE,
        24,
        128,
      ),
      new THREE.MeshPhysicalMaterial({
        color: 0xe9e9f2,
        roughness: 0.28,
        metalness: 0.35,
        clearcoat: 0.8,
      }),
    );

    outerRing.position.set(0, 0, 0);
    outerRing.castShadow = true;
    outerRing.receiveShadow = true;

    scene.add(outerRing);
    outerRingRef.current = outerRing;

    // Small ring
    const smallRing = new THREE.Mesh(
      new THREE.TorusGeometry(
        SMALL_RADIUS,
        SMALL_TUBE,
        16,
        48,
      ),
      new THREE.MeshPhysicalMaterial({
        color: 0xff6b6b,
        roughness: 0.35,
        metalness: 0.25,
        clearcoat: 0.8,
      }),
    );

    smallRing.position.set(0, 0, 0.1);
    smallRing.visible = false;
    scene.add(smallRing);
    smallRingRef.current = smallRing;

    // Responsive renderer
    const resize = () => {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;

      if (!width || !height) return;

      renderer.setSize(width, height, false);

      camera.aspect = width / height;
      camera.updateProjectionMatrix();

      // Keep the entire ring visible on narrow screens.
      const verticalFov = THREE.MathUtils.degToRad(
        camera.fov,
      );

      const visibleHeight =
        2 * Math.tan(verticalFov / 2) * camera.position.z;

      const visibleWidth = visibleHeight * camera.aspect;

      const requiredHeight = OUTER_RADIUS * 2.5;
      const requiredWidth = OUTER_RADIUS * 2.5;

      const requiredScale = Math.max(
        requiredHeight / visibleHeight,
        requiredWidth / visibleWidth,
        1,
      );

      camera.position.z = 9 * requiredScale;
      camera.lookAt(0, 0, 0);
    };

    resize();

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);

    // --------------------------------------------------
    // ANIMATION LOOP
    // --------------------------------------------------

    let disposed = false;

    const animate = (now: number) => {
      if (disposed) return;

      animationRef.current = requestAnimationFrame(animate);

      const currentPhase = phaseRef.current;
      const elapsed = now - phaseStartRef.current;

      const small = smallRingRef.current;

      if (currentPhase === 'emerging' && small) {
        const progress = Math.min(
          elapsed / EMERGE_DURATION,
          1,
        );

        small.visible = true;

        const eased = THREE.MathUtils.smoothstep(
          progress,
          0,
          1,
        );

        small.position.set(
          0,
          0,
          0.1,
        );

        small.scale.setScalar(0.2 + eased * 0.8);

        if (now - soundTimersRef.current.emerge > 250) {
          playSound('emerge' as SoundName);
          soundTimersRef.current.emerge = now;
        }

        if (progress >= 1) {
          small.scale.setScalar(1);
          setSimulationPhase('travelling');
        }
      }

      else if (currentPhase === 'travelling' && small) {
        const progress = Math.min(
          elapsed / TRAVEL_DURATION,
          1,
        );

        const eased = THREE.MathUtils.smoothstep(
          progress,
          0,
          1,
        );

        const targetRadius =
          OUTER_RADIUS - OUTER_TUBE - SMALL_RADIUS;

        const targetX =
          Math.cos(currentAngleRef.current) * targetRadius;

        const targetY =
          Math.sin(currentAngleRef.current) * targetRadius;

        small.position.set(
          targetX * eased,
          targetY * eased,
          0.1,
        );

        if (now - soundTimersRef.current.travel > 350) {
          playSound('travel' as SoundName);
          soundTimersRef.current.travel = now;
        }

        if (progress >= 1) {
          setSimulationPhase('expanding');
        }
      }

      else if (currentPhase === 'expanding' && small) {
        const progress = Math.min(
          elapsed / EXPAND_DURATION,
          1,
        );

        const eased = THREE.MathUtils.smoothstep(
          progress,
          0,
          1,
        );

        // Grow progressively into the attachment size.
        small.scale.setScalar(1 + eased * 0.25);

        if (now - soundTimersRef.current.expand > 300) {
          playSound('expand' as SoundName);
          soundTimersRef.current.expand = now;
        }

        if (progress >= 1) {
          // Keep the attached ring as a separate mesh.
          const attached = small.clone();

          attached.position.copy(small.position);
          attached.scale.setScalar(1.25);
          attached.rotation.copy(small.rotation);

          scene.add(attached);
          attachedRingsRef.current.push(attached);

          attachedCountRef.current += 1;
          setAttachedCount(attachedCountRef.current);

          playSound('attach' as SoundName);

          small.visible = false;
          small.position.set(0, 0, 0.1);
          small.scale.setScalar(1);

          setSimulationPhase('attached');
        }
      }

      else if (currentPhase === 'attached') {
        if (elapsed >= ATTACH_DELAY) {
          if (attachedCountRef.current >= MAX_RINGS) {
            setSimulationPhase('complete');
          } else {
            currentAngleRef.current +=
              (Math.PI * 2) / MAX_RINGS;

            if (small) {
              small.visible = true;
              small.position.set(0, 0, 0.1);
              small.scale.setScalar(0.2);
            }

            setSimulationPhase('emerging');
          }
        }
      }

      else if (currentPhase === 'complete') {
        // Rotate around the viewing axis to preserve the front view.
        const outer = outerRingRef.current;

        if (outer) {
          outer.rotation.z += 0.0015;
        }

        attachedRingsRef.current.forEach((ring) => {
          ring.rotation.z += 0.0015;
        });
      }

      // Always render, including while idle.
      renderer.render(scene, camera);
    };

    animationRef.current = requestAnimationFrame(animate);

    return () => {
      disposed = true;

      if (animationRef.current !== null) {
        cancelAnimationFrame(animationRef.current);
      }

      resizeObserver.disconnect();

      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();

          const material = object.material;

          if (Array.isArray(material)) {
            material.forEach((item) => item.dispose());
          } else {
            material.dispose();
          }
        }
      });

      renderer.dispose();

      sceneRef.current = null;
      cameraRef.current = null;
      rendererRef.current = null;
      outerRingRef.current = null;
      smallRingRef.current = null;
      attachedRingsRef.current = [];
      animationRef.current = null;
    };
  }, [setSimulationPhase]);

  // --------------------------------------------------
  // START / RESET
  // --------------------------------------------------

  const startSimulation = useCallback(() => {
    const small = smallRingRef.current;

    if (!small) return;

    attachedRingsRef.current.forEach((ring) => {
      sceneRef.current?.remove(ring);
      ring.geometry.dispose();

      const material = ring.material;

      if (Array.isArray(material)) {
        material.forEach((item) => item.dispose());
      } else {
        material.dispose();
      }
    });

    attachedRingsRef.current = [];

    attachedCountRef.current = 0;
    currentAngleRef.current = 0;

    setAttachedCount(0);

    const outer = outerRingRef.current;

    if (outer) {
      outer.rotation.set(0, 0, 0);
    }

    small.visible = true;
    small.position.set(0, 0, 0.1);
    small.scale.setScalar(0.2);

    setShowStart(false);

    unlockAudio();

    setSimulationPhase('emerging');
  }, [setSimulationPhase]);

  const resetSimulation = useCallback(() => {
    attachedRingsRef.current.forEach((ring) => {
      sceneRef.current?.remove(ring);
      ring.geometry.dispose();

      const material = ring.material;

      if (Array.isArray(material)) {
        material.forEach((item) => item.dispose());
      } else {
        material.dispose();
      }
    });

    attachedRingsRef.current = [];

    attachedCountRef.current = 0;
    currentAngleRef.current = 0;

    setAttachedCount(0);

    const small = smallRingRef.current;

    if (small) {
      small.visible = false;
      small.position.set(0, 0, 0.1);
      small.scale.setScalar(1);
    }

    const outer = outerRingRef.current;

    if (outer) {
      outer.rotation.set(0, 0, 0);
    }

    setSimulationPhase('idle');
    setShowStart(true);
  }, [setSimulationPhase]);

  // --------------------------------------------------
  // AUDIO
  // --------------------------------------------------

  const toggleMute = useCallback(() => {
    const next = !isMutedRef();

    setMutedRef(next);
    setIsMutedState(next);
  }, []);

  // --------------------------------------------------
  // UI
  // --------------------------------------------------

  return (
    <div
      className="relative flex min-w-0 flex-col overflow-hidden"
      style={{
        height: 'calc(100dvh - 112px)',
        minHeight: 560,
        background: '#0a0e1a',
      }}
    >
      {/* Header */}
      <div
        className="z-20 flex shrink-0 items-center justify-between px-3 py-2"
        style={{
          background: 'rgba(10,14,26,0.9)',
          borderBottom: '1px solid rgba(139,92,246,0.15)',
        }}
      >
        <button
          onClick={() => {
            resetSimulation();
            onExit();
          }}
          className="rounded-xl bg-panel px-3 py-1.5 text-sm font-semibold text-slate-200 active:scale-95"
        >
          ← Games
        </button>

        <h1 className="text-lg font-black tracking-wide text-white">
          RING EXPANSION
        </h1>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowSettings((value) => !value)}
            className="rounded-xl bg-panel px-3 py-1.5 text-sm text-slate-200 active:scale-95"
            aria-label="Settings"
          >
            ⚙
          </button>

          <button
            onClick={toggleMute}
            className="rounded-xl bg-panel px-3 py-1.5 text-sm font-bold text-white active:scale-95"
            aria-label="Toggle sound"
          >
            {isMuted ? '🔇 Off' : '🔊 On'}
          </button>
        </div>
      </div>

      {/* Settings */}
      {showSettings && (
        <div className="z-20 shrink-0 border-b border-slate-700 bg-slate-950/95 px-4 py-3 text-sm text-slate-300">
          <p className="font-bold text-white">Sound settings</p>

          <label className="mt-2 flex items-center gap-2">
            <input
              type="checkbox"
              checked={!isMuted}
              onChange={toggleMute}
            />
            Sound on
          </label>
        </div>
      )}

      {/* Simulation area */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <canvas
          ref={canvasRef}
          className="absolute inset-0 block h-full w-full"
          style={{ touchAction: 'none' }}
          aria-label="Ring expansion simulation"
        />

        {/* Phase indicator */}
        {phase !== 'idle' && (
          <div className="pointer-events-none absolute left-1/2 top-4 z-10 -translate-x-1/2 rounded-full border border-purple-400/20 bg-black/60 px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-purple-200">
            {phase === 'complete' ? 'Completed' : phase}
          </div>
        )}

        {/* Ring counter */}
        {phase !== 'idle' && (
          <div className="pointer-events-none absolute left-1/2 top-14 z-10 -translate-x-1/2 rounded-full bg-black/50 px-4 py-1.5 text-xs font-semibold text-slate-200">
            Ring {attachedCount}/{MAX_RINGS}
          </div>
        )}

        {/* Start / Restart controls */}
        {showStart && (
          <div className="absolute inset-0 z-20 flex items-end justify-center pb-8">
            <button
              onClick={startSimulation}
              className="rounded-xl border border-purple-300/30 bg-purple-600 px-8 py-3 font-bold text-white shadow-lg shadow-purple-900/30 transition active:scale-95"
            >
              ▶ Start Simulation
            </button>
          </div>
        )}

        {phase === 'complete' && (
          <div className="absolute bottom-7 left-1/2 z-20 -translate-x-1/2">
            <button
              onClick={resetSimulation}
              className="rounded-xl border border-purple-300/30 bg-purple-600 px-7 py-3 font-bold text-white shadow-lg active:scale-95"
            >
              ↻ Restart Simulation
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
