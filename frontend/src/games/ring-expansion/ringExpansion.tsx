/** Ring Expansion - automated ring expansion simulation matching BrainRush visual style. */
import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { playSound, useAudioScope, isMuted as isMutedRef, setMuted as setMutedRef, unlockAudio, type SoundName } from '../../audio';
import type { WebAppContext } from '../../telegram';

type RingExpansionPhase = 'idle' | 'emerging' | 'travelling' | 'expanding' | 'attached' | 'complete';

export function RingExpansionScreen({
  ctx: _ctx,
  onExit,
}: {
  ctx: WebAppContext;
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
  const [showStart, setShowStart] = useState(true);

  const OUTER_RADIUS = 2.5;
  const MAX_RINGS = 12;
  const ANGLE_STEP = (Math.PI * 2) / MAX_RINGS;

  // Three.js objects stored as refs so they're accessible outside useEffect
  const outerRingRef = useRef<THREE.Mesh | null>(null);
  const smallRingRef = useRef<THREE.Mesh | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const soundStateRef = useRef({
    lastEmerge: 0,
    lastTravel: 0,
    lastContact: 0,
    lastExpand: 0,
    lastAttach: 0,
  });

  // Audio state
  const soundState = soundStateRef.current;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // Renderer
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    rendererRef.current = renderer;

    // Scene
    const scene = new THREE.Scene();
    sceneRef.current = scene;
    // Dark matching Escape the Ring / Scissor Split
    scene.background = new THREE.Color(0x0a0e1a);

    // Camera
    const camera = new THREE.PerspectiveCamera(50, canvas.clientWidth / canvas.clientHeight, 0.1, 100);
    camera.position.set(0, 3, 8);
    camera.lookAt(0, 0.5, 0);
    cameraRef.current = camera;
    scene.add(camera);

    // Lights - matching the reference games' mood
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

    // --- Radial gradient glow (matching reference games) ---
    const glowHelper = new THREE.Group();
    scene.add(glowHelper);

    const glowGeo = new THREE.SphereGeometry(0.5, 16, 16);
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0x8b5cf6,
      transparent: true,
      opacity: 0.04,
    });
    const glowMesh = new THREE.Mesh(glowGeo, glowMat);
    glowHelper.add(glowMesh);
    // -----------------------------------------------------

    // Outer ring (stationary, vertical, facing camera)
    // rotation.x = 0 makes it stand vertically showing circular face
    // rotation.z = 0 faces it directly at camera
    const outerRing = new THREE.Mesh(
      new THREE.TorusGeometry(OUTER_RADIUS, 0.15, 16, 64),
      new THREE.MeshPhysicalMaterial({ color: 0xf0f0f0, roughness: 0.3, metalness: 0.2 })
    );
    outerRing.position.y = 0.5;
    outerRing.rotation.x = 0;  // vertical - facing camera with circular face
    outerRing.rotation.z = 0;   // face camera directly
    outerRing.receiveShadow = true;
    outerRing.castShadow = true;
    scene.add(outerRing);
    outerRingRef.current = outerRing;

    // Small ring at centre - same orientation as outer ring, facing camera
    const smallRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.2, 0.08, 8, 32),
      new THREE.MeshPhysicalMaterial({ color: 0xff6b6b, roughness: 0.5, metalness: 0.3 })
    );
    smallRing.position.set(0, 0.5, 0);
    smallRing.visible = false;
    smallRing.rotation.x = 0;
    smallRing.rotation.z = 0;
    scene.add(smallRing);
    smallRingRef.current = smallRing;

    // Animation loop
    const loop = () => {
      if (animationRef.current !== null) {
        animationRef.current = requestAnimationFrame(loop);
      }
      const now = performance.now();
      const elapsed = now - startTimeRef.current!;

      if (!startTimeRef.current) startTimeRef.current = now;

      // Camera - subtle gentle orbit matching reference game feel
      const camera = cameraRef.current;
      if (camera) {
        camera.position.x += (0 - camera.position.x) * 0.03;
        camera.position.y += (0.5 - camera.position.y) * 0.03;
        camera.position.z += (6 - camera.position.z) * 0.03;
        camera.lookAt(0, 0.5, 0);
        renderer?.render(scene, camera);
      }

      // Phase logic
      const p = phaseRef.current;
      if (p === 'idle') return;

      if (p === 'emerging') {
        const prog = Math.min(1, elapsed / 1200);
        // Small ring rises from centre
        const sr = smallRingRef.current;
        if (sr) {
          sr.position.set(0, 0.5 + prog * 0.5, 0);
          sr.rotation.z = prog * Math.PI / 2;
        }

        if (now - soundState.lastEmerge > 200) {
          playSound('emerge' as SoundName);
          soundState.lastEmerge = now;
        }

        if (prog >= 1) {
          phaseRef.current = 'travelling';
          if (now - soundState.lastContact > 200) {
            playSound('contact' as SoundName);
            soundState.lastContact = now;
          }
        }
      } else if (p === 'travelling') {
        const travelProg = Math.min(1, elapsed / 1500);
        const ring = smallRingRef.current;
        if (ring) {
          const targetX = Math.cos(currentAngleRef.current) * (OUTER_RADIUS - 0.3);
          const targetZ = Math.sin(currentAngleRef.current) * (OUTER_RADIUS - 0.3);
          ring.position.x += (targetX - ring.position.x) * 0.08 * travelProg;
          ring.position.z += (targetZ - ring.position.z) * 0.08 * travelProg;
          ring.position.y = 0.5;
        }

        if (now - soundState.lastTravel > 100) {
          playSound('travel' as SoundName);
          soundState.lastTravel = now;
        }

        const sx = smallRingRef.current?.position.x ?? 0;
        const sz = smallRingRef.current?.position.z ?? 0;
        const dist = Math.sqrt(sx ** 2 + sz ** 2);
        if (dist >= OUTER_RADIUS - 0.3) {
          phaseRef.current = 'expanding';
        }
      } else if (p === 'expanding') {
        const ring = smallRingRef.current;
        if (ring) {
          const growth = Math.min(1, elapsed / 1500) * 0.3;
          ring.scale.set(1 + growth, 1 + growth, 1 + growth);

          if (now - soundState.lastExpand > 150) {
            playSound('expand' as SoundName);
            soundState.lastExpand = now;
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

            if (now - soundState.lastAttach > 200) {
              playSound('attach' as SoundName);
              soundState.lastAttach = now;
            }

            // Hide small ring and reset
            const sr = smallRingRef.current;
            if (sr) {
              sr.visible = false;
              sr.position.set(0, 0.5, 0);
              sr.scale.set(1, 1, 1);
              sr.rotation.set(0, 0, 0);
            }

            if (attachedCountRef.current >= MAX_RINGS) {
              phaseRef.current = 'complete';
            } else {
              currentAngleRef.current += ANGLE_STEP;
              phaseRef.current = 'emerging';
              startTimeRef.current = now;
            }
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
        // Rotate outer ring for final reveal - subtle match to reference games
        const outerRing = outerRingRef.current;
        if (outerRing) {
          outerRing.rotation.y += 0.003;
        }
      }
    };

    animationRef.current = requestAnimationFrame(loop);

    return () => {
      const id = animationRef.current;
      if (id !== null) {
        cancelAnimationFrame(id);
      }
      rendererRef.current?.dispose();
      sceneRef.current?.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const m = obj.material;
          if (Array.isArray(m)) m.forEach((x) => x.dispose());
          else m.dispose();
        }
      });
    };
  }, []);  // Empty deps - all state is initialized inside useEffect

  const startSimulation = useCallback(() => {
    setPhase('emerging');
    phaseRef.current = 'emerging';
    startTimeRef.current = performance.now();
    setShowStart(false);
    unlockAudio();
  }, []);

  const resetSimulation = useCallback(() => {
    setPhase('idle');
    phaseRef.current = 'idle';
    attachedCountRef.current = 0;
    currentAngleRef.current = 0;
    if (animationRef.current !== null) {
      cancelAnimationFrame(animationRef.current);
      animationRef.current = null;
    }
    const sr = smallRingRef.current;
    if (sr) {
      sr.visible = false;
      sr.position.set(0, 0.5, 0);
      sr.scale.set(1, 1, 1);
      sr.rotation.set(0, 0, 0);
    }
    setShowStart(true);
  }, []);

  const toggleMute = useCallback(() => {
    const next = !isMutedRef();
    setMutedRef(next);
    setIsMutedState(next);
  }, [isMutedRef()]);

  useEffect(() => {
    // startSimulation is now triggered by user clicking Start
  }, []);

  return (
    <div
      className="flex min-w-0 flex-col overflow-hidden"
      style={{ height: 'calc(100dvh - 112px)', minHeight: 560, background: '#0a0e1a' }}
    >
      <div
        className="flex shrink-0 items-center justify-between px-3 py-2"
        style={{ background: 'rgba(10,14,26,0.85)' }}
      >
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

      {/* Start Simulation button - separate from the ring, always visible */}
      {showStart && (
        <div
          className="relative min-h-[400px] w-full flex-1 overflow-hidden flex items-center justify-center"
          onClick={startSimulation}
        >
          <div
            className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-black/60 px-4 py-1.5 text-xs font-semibold text-slate-200"
          >
            Click ▶️ Start Simulation
          </div>
        </div>
      )}

      <div
        className="relative min-h-[400px] w-full flex-1 overflow-hidden"
        style={{ marginTop: showStart ? 0 : 8 }}
      >
        <canvas
          ref={canvasRef}
          className="absolute inset-0 block h-full w-full"
          style={{ touchAction: 'none' }}
          aria-label="Ring expansion simulation"
        />

        {phase !== 'idle' && (
          <div
            className="pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2 rounded-full bg-black/60 px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-amber-200"
          >
            {phase}
          </div>
        )}

        {phase !== 'idle' && (
          <div
            className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 rounded-full bg-black/60 px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-amber-200"
          >
            Ring {attachedCountRef.current}/{MAX_RINGS}
          </div>
        )}

        {phase === 'idle' && (
          <div
            className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-black/60 px-4 py-1.5 text-xs font-semibold text-slate-200"
          >
            Click ▶️ Start Simulation
          </div>
        )}
      </div>
    </div>
  );
}