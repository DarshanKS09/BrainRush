/** Ring Expansion - automated 3D ring expansion simulation. */
import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { playSound, useAudioScope, isMuted as isMutedRef, setMuted as setMutedRef, unlockAudio, type SoundName } from '../../audio';
import type { WebAppContext } from '../../telegram';

type RingExpansionPhase = 'idle' | 'emerging' | 'travelling' | 'expanding' | 'attached' | 'complete';

export function RingExpansionScreen({
  ctx: _ctx,
  sessionId: _sessionId,
  onExit,
}: {
  ctx: WebAppContext;
  sessionId: string;
  onExit: () => void;
}) {
  useAudioScope();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const phaseRef = useRef<RingExpansionPhase>('idle');
  const attachedCountRef = useRef(0);
  const currentAngleRef = useRef(0);

  const [phase, setPhase] = useState<RingExpansionPhase>('idle');
  const [isMuted, setIsMutedState] = useState(() => isMutedRef());
  const [showSettings, setShowSettings] = useState(false);

  const OUTER_RADIUS = 2.5;
  const MAX_RINGS = 12;
  const ANGLE_STEP = (Math.PI * 2) / MAX_RINGS;

  // Audio state with correct SoundName types
  const soundState = useRef({
    lastEmerge: 0,
    lastTravel: 0,
    lastContact: 0,
    lastExpand: 0,
    lastAttach: 0,
  } as { lastEmerge: number; lastTravel: number; lastContact: number; lastExpand: number; lastAttach: number });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xfafafa);

    const camera = new THREE.PerspectiveCamera(50, canvas.clientWidth / canvas.clientHeight, 0.1, 100);
    camera.position.set(0, 3, 8);
    camera.lookAt(0, 0.5, 0);
    scene.add(camera);

    // Lights
    scene.add(new THREE.HemisphereLight(0xffffff, 0xf0f0f0, 1.2));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.5);
    keyLight.position.set(-3, 6, 4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.0002;
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0xffffff, 0.5);
    rimLight.position.set(3, 5, -2);
    scene.add(rimLight);

    // Floor
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(20, 20),
      new THREE.MeshStandardMaterial({ color: 0xf5f5f5, roughness: 0.9, metalness: 0.05 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.5;
    floor.receiveShadow = true;
    scene.add(floor);

    // Outer ring (stationary)
    const outerRing = new THREE.Mesh(
      new THREE.TorusGeometry(OUTER_RADIUS, 0.1, 16, 64),
      new THREE.MeshPhysicalMaterial({ color: 0xf0f0f0, roughness: 0.3, metalness: 0.2 })
    );
    outerRing.position.y = 0.5;
    outerRing.rotation.x = Math.PI / 2;
    outerRing.receiveShadow = true;
    outerRing.castShadow = true;
    scene.add(outerRing);

    // Small ring at centre
    const smallRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.2, 0.08, 8, 32),
      new THREE.MeshPhysicalMaterial({ color: 0xff6b6b, roughness: 0.5, metalness: 0.3 })
    );
    smallRing.position.set(0, 0.5, 0);
    smallRing.visible = false;
    scene.add(smallRing);

    // Animation loop
    const loop = () => {
      if (animationRef.current !== null) {
        animationRef.current = requestAnimationFrame(loop);
      }
      const now = performance.now();
      const elapsed = now - startTimeRef.current!;

      if (!startTimeRef.current) startTimeRef.current = now;

      // Camera
      camera.position.x += (0 - camera.position.x) * 0.05;
      camera.position.y += (0.5 - camera.position.y) * 0.05;
      camera.position.z += (6 - camera.position.z) * 0.05;
      camera.lookAt(0, 0.5, 0);

      // Render
      renderer.render(scene, camera);

      // Phase logic
      const p = phaseRef.current;
      if (p === 'idle') return;

      if (p === 'emerging') {
        const prog = Math.min(1, elapsed / 1200);
        // Small ring rises from centre
        smallRing.position.set(0, 0.5 + prog * 0.5, 0);
        smallRing.rotation.z = prog * Math.PI / 2;
        smallRing.visible = true;

        if (now - soundState.current.lastEmerge > 200) {
          playSound('emerge' as SoundName);
          soundState.current.lastEmerge = now;
        }

        if (prog >= 1) {
          phaseRef.current = 'travelling';
          if (now - soundState.current.lastContact > 200) {
            playSound('contact' as SoundName);
            soundState.current.lastContact = now;
          }
        }
      } else if (p === 'travelling') {
        const travelProg = Math.min(1, elapsed / 1500);
        const ring = smallRing;
        const targetX = Math.cos(currentAngleRef.current) * (OUTER_RADIUS - 0.3);
        const targetZ = Math.sin(currentAngleRef.current) * (OUTER_RADIUS - 0.3);
        ring.position.x += (targetX - ring.position.x) * 0.08 * travelProg;
        ring.position.z += (targetZ - ring.position.z) * 0.08 * travelProg;
        ring.position.y = 0.5;

        if (now - soundState.current.lastTravel > 100) {
          playSound('travel' as SoundName);
          soundState.current.lastTravel = now;
        }

        const dist = Math.sqrt(ring.position.x ** 2 + ring.position.z ** 2);
        if (dist >= OUTER_RADIUS - 0.3) {
          phaseRef.current = 'expanding';
        }
      } else if (p === 'expanding') {
        const ring = smallRing;
        const growth = Math.min(1, elapsed / 1500) * 0.3;
        ring.scale.set(1 + growth, 1 + growth, 1 + growth);

        if (now - soundState.current.lastExpand > 150) {
          playSound('expand' as SoundName);
          soundState.current.lastExpand = now;
        }

        if (elapsed / 1500 >= 1) {
          const clone = ring.clone();
          clone.position.copy(ring.position);
          clone.scale.copy(ring.scale);
          clone.rotation.copy(ring.rotation);
          clone.visible = true;
          scene.add(clone);
          attachedCountRef.current++;
          setPhase('attached');

          if (now - soundState.current.lastAttach > 200) {
            playSound('attach' as SoundName);
            soundState.current.lastAttach = now;
          }

          smallRing.visible = false;
          smallRing.position.set(0, 0.5, 0);
          smallRing.scale.set(1, 1, 1);
          smallRing.rotation.set(0, 0, 0);

          if (attachedCountRef.current >= MAX_RINGS) {
            phaseRef.current = 'complete';
          } else {
            currentAngleRef.current += ANGLE_STEP;
            phaseRef.current = 'emerging';
            startTimeRef.current = now;
          }
        }
      } else if (p === 'attached') {
        if (now - startTimeRef.current! > 300) {
          if (attachedCountRef.current >= MAX_RINGS) {
            phaseRef.current = 'complete';
          } else {
            currentAngleRef.current += ANGLE_STEP;
            phaseRef.current = 'emerging';
            startTimeRef.current = now;
          }
        }
      } else if (p === 'complete') {
        // Rotate outer ring for final reveal
        outerRing.rotation.y += 0.003;
      }
    };

    animationRef.current = requestAnimationFrame(loop);

    return () => {
      const id = animationRef.current;
      if (id !== null) {
        ;(cancelAnimationFrame as (id: number) => void)(id);
      }
      renderer.dispose();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const m = obj.material;
          if (Array.isArray(m)) m.forEach((x) => x.dispose());
          else m.dispose();
        }
      });
    };
  }, []);

  const startSimulation = useCallback(() => {
    setPhase('emerging');
    phaseRef.current = 'emerging';
    startTimeRef.current = performance.now();
    unlockAudio();
  }, []);

  const resetSimulation = useCallback(() => {
    setPhase('idle');
    if (animationRef.current !== null) {
      cancelAnimationFrame(animationRef.current);
      animationRef.current = null;
    }
  }, []);

  const toggleMute = useCallback(() => {
    const next = !isMutedRef();
    setMutedRef(next);
    setIsMutedState(next);
  }, [isMutedRef()]);

  useEffect(() => {
    startSimulation();
  }, [startSimulation]);

  return (
    <div className="flex min-w-0 flex-col overflow-hidden" style={{ height: 'calc(100dvh - 112px)', minHeight: 560, background: '#0a0e1a' }}>
      <div className="flex shrink-0 items-center justify-between px-3 py-2" style={{ background: 'rgba(10,14,26,0.85)' }}>
        <button
          onClick={() => { resetSimulation(); onExit(); }}
          className="rounded-xl bg-panel px-3 py-1.5 text-sm font-semibold text-slate-200 active:scale-95"
          aria-label="Back to games"
        >
          ← Games
        </button>
        <h1 className="text-lg font-black tracking-wide text-white">RING EXPANSION</h1>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowSettings((v) => !v)}
            className="rounded-xl bg-panel px-3 py-1.5 text-sm font-semibold text-slate-200 active:scale-95"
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

      {showSettings && (
        <div className="shrink-0 border-b border-slate-700 bg-slate-950/95 px-4 py-3 text-sm text-slate-300">
          <p className="font-bold text-white">Sound</p>
          <p className="mt-1">Sounds follow BrainRush volume and mute settings.</p>
          <label className="mt-2 flex items-center gap-2">
            <input
              type="checkbox"
              checked={!isMuted}
              onChange={toggleMute}
            /> Sound on
          </label>
        </div>
      )}

      <div className="relative min-h-[400px] w-full flex-1 overflow-hidden">
        <canvas
          ref={canvasRef}
          className="absolute inset-0 block h-full w-full"
          style={{ touchAction: 'none' }}
          aria-label="Ring expansion simulation"
        />

        {phase !== 'idle' && (
          <div className="pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2 rounded-full bg-black/60 px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-amber-200">
            {phase}
          </div>
        )}

        {phase !== 'idle' && (
          <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 rounded-full bg-black/60 px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-amber-200">
            Ring {attachedCountRef.current}/{MAX_RINGS}
          </div>
        )}

        {phase === 'idle' && (
          <div className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-black/60 px-4 py-1.5 text-xs font-semibold text-slate-200">
            Tap ▶ to start
          </div>
        )}
      </div>
    </div>
  );
}