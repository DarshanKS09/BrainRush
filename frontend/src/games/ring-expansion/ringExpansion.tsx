
/** Ring Expansion - hollow ring grows by a decreasing percentage per bounce.
 * Ring thickness remains constant throughout the simulation.
 */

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

type Phase = 'idle' | 'bouncing' | 'complete';

const OUTER_RADIUS = 2.5;

// Fixed tube thickness for every ring.
const RING_THICKNESS = 0.055;

// Outer radius of the moving ring.
const MOVING_RING_START_RADIUS = 0.24;

// Growth percentage for each successive bounce.
// After 5%, the rate continues decreasing smoothly.
const GROWTH_RATES = [
  0.45,
  0.40,
  0.30,
  0.25,
  0.20,
  0.17,
  0.14,
  0.12,
  0.10,
  0.08,
  0.06,
  0.05,
];

const getGrowthRate = (bounceIndex: number) => {
  if (bounceIndex < GROWTH_RATES.length) {
    return GROWTH_RATES[bounceIndex];
  }

  const lastRate = GROWTH_RATES[GROWTH_RATES.length - 1];
  const extraBounces = bounceIndex - GROWTH_RATES.length + 1;

  return Math.max(
    0.001,
    lastRate * Math.pow(0.82, extraBounces),
  );
};

const BALL_SPEED = 2.5;
const MAX_DELTA = 0.016;
const BOUNDARY_EPSILON = 0.025;

const COLORS = [
  0x8b5cf6,
  0x22a6ff,
  0x22d3ee,
  0xec4899,
  0xf97316,
  0xfacc15,
  0x34d399,
  0xa78bfa,
  0xfb7185,
  0x60a5fa,
  0xc084fc,
];

const getColor = (index: number) => COLORS[index % COLORS.length];

// The supplied radius is the OUTER edge of the moving ring.
// Tube thickness always remains RING_THICKNESS.
function createMovingRingGeometry(outerRadius: number) {
  return new THREE.TorusGeometry(
    outerRadius - RING_THICKNESS,
    RING_THICKNESS,
    16,
    96,
  );
}

// Replace geometry instead of scaling the mesh.
// This grows the ring without growing its tube thickness.
function replaceMovingRingGeometry(
  mesh: THREE.Mesh,
  outerRadius: number,
) {
  const oldGeometry = mesh.geometry;

  mesh.geometry = createMovingRingGeometry(outerRadius);

  oldGeometry.dispose();

  mesh.scale.setScalar(1);
}

function disposeMesh(mesh: THREE.Mesh) {
  mesh.geometry.dispose();

  const material = mesh.material;

  if (Array.isArray(material)) {
    material.forEach((item) => item.dispose());
  } else {
    material.dispose();
  }
}

export function RingExpansionScreen({
  onExit,
}: {
  onExit: () => void;
}) {
  useAudioScope();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationRef = useRef<number | null>(null);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const movingRingRef = useRef<THREE.Mesh | null>(null);

  const innerRingsRef = useRef<THREE.Mesh[]>([]);

  const phaseRef = useRef<Phase>('idle');

  // Major radius of the current surrounding ring.
  const activeRadiusRef = useRef(OUTER_RADIUS);

  // Outer radius of the moving ring.
  const movingRadiusRef = useRef(MOVING_RING_START_RADIUS);

  const movingPositionRef = useRef(new THREE.Vector2(0, 0));
  const velocityRef = useRef(new THREE.Vector2(1.7, 1.2));

  const ringCountRef = useRef(0);
  const lastFrameRef = useRef(0);

  // Growth stage resets whenever a new moving ring starts.
  const growthStageRef = useRef(0);

  const [phase, setPhase] = useState<Phase>('idle');
  const [ringCount, setRingCount] = useState(0);
  const [bounceCount, setBounceCount] = useState(0);

  const [showSettings, setShowSettings] = useState(false);
  const [isMuted, setIsMutedState] = useState(() => isMutedRef());
  const [showStart, setShowStart] = useState(true);

  const setCurrentPhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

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
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0a0e1a');

    sceneRef.current = scene;

    // Camera faces the rings directly.
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);

    scene.add(camera);

    // Lighting.
    scene.add(
      new THREE.HemisphereLight(
        0xffffff,
        0x201238,
        1.5,
      ),
    );

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.8);
    keyLight.position.set(-3, 5, 8);
    scene.add(keyLight);

    const purpleLight = new THREE.PointLight(0x8b5cf6, 20, 12);
    purpleLight.position.set(0, 0, 2);
    scene.add(purpleLight);

    // Background glow.
    const backgroundGlow = new THREE.Mesh(
      new THREE.CircleGeometry(3.8, 96),
      new THREE.MeshBasicMaterial({
        color: 0x7138d8,
        transparent: true,
        opacity: 0.065,
        depthWrite: false,
      }),
    );

    backgroundGlow.position.z = -2;
    scene.add(backgroundGlow);

    // --------------------------------------------------
    // OUTER RING
    // --------------------------------------------------

    const outerRing = new THREE.Mesh(
      new THREE.TorusGeometry(
        OUTER_RADIUS,
        RING_THICKNESS,
        20,
        160,
      ),
      new THREE.MeshPhysicalMaterial({
        color: 0x8b5cf6,
        emissive: 0x5420a5,
        emissiveIntensity: 0.45,
        roughness: 0.3,
        metalness: 0.25,
        clearcoat: 0.8,
      }),
    );

    outerRing.position.set(0, 0, 0);
    scene.add(outerRing);

    // --------------------------------------------------
    // MOVING HOLLOW RING
    // --------------------------------------------------

    const movingRing = new THREE.Mesh(
      createMovingRingGeometry(MOVING_RING_START_RADIUS),
      new THREE.MeshPhysicalMaterial({
        color: getColor(1),
        emissive: getColor(1),
        emissiveIntensity: 0.45,
        roughness: 0.25,
        metalness: 0.2,
        clearcoat: 1,
      }),
    );

    movingRing.visible = false;
    movingRing.position.set(0, 0, 0.2);

    scene.add(movingRing);
    movingRingRef.current = movingRing;

    // --------------------------------------------------
    // RESPONSIVE SIZE
    // --------------------------------------------------

    const resize = () => {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;

      if (!width || !height) return;

      renderer.setSize(width, height, false);

      camera.aspect = width / height;

      camera.position.z = Math.max(
        8.5,
        6.5 / Math.min(camera.aspect, 1),
      );

      camera.updateProjectionMatrix();
      camera.lookAt(0, 0, 0);
    };

    resize();

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    // --------------------------------------------------
    // COMPLETE ONE CONCENTRIC RING
    // --------------------------------------------------

    const finishCurrentRing = () => {
      const parentRadius = activeRadiusRef.current;

      // New ring's outer edge touches the inner edge
      // of its surrounding ring.
      const newRingRadius =
        parentRadius - 2 * RING_THICKNESS;

      if (newRingRadius <= 2 * RING_THICKNESS) {
        if (movingRingRef.current) {
          movingRingRef.current.visible = false;
        }

        setCurrentPhase('complete');
        return;
      }

      const color = getColor(ringCountRef.current + 1);

      const newRing = new THREE.Mesh(
        new THREE.TorusGeometry(
          newRingRadius,
          RING_THICKNESS,
          20,
          160,
        ),
        new THREE.MeshPhysicalMaterial({
          color,
          emissive: color,
          emissiveIntensity: 0.4,
          roughness: 0.28,
          metalness: 0.25,
          clearcoat: 0.8,
        }),
      );

      newRing.position.set(0, 0, 0.1);

      scene.add(newRing);
      innerRingsRef.current.push(newRing);

      // Play attachment sound when the completed ring appears.
      playSound('attach' as SoundName);

      ringCountRef.current += 1;
      setRingCount(ringCountRef.current);

      // The newly attached ring becomes the next boundary.
      activeRadiusRef.current = newRingRadius;

      const nextRing = movingRingRef.current;
      if (!nextRing) return;

      // Start the next moving ring from the centre.
      movingRadiusRef.current = MOVING_RING_START_RADIUS;
      movingPositionRef.current.set(0, 0);

      // Reset growth progression for this new ring.
      growthStageRef.current = 0;

      replaceMovingRingGeometry(
        nextRing,
        MOVING_RING_START_RADIUS,
      );

      // Give each new ring a different starting direction.
      const angle = ringCountRef.current * 2.3999632297;

      velocityRef.current.set(
        Math.cos(angle) * BALL_SPEED,
        Math.sin(angle) * BALL_SPEED,
      );

      const nextColor = getColor(ringCountRef.current + 1);

      const material = nextRing.material as THREE.MeshPhysicalMaterial;

      material.color.setHex(nextColor);
      material.emissive.setHex(nextColor);

      nextRing.position.set(0, 0, 0.2);
      nextRing.rotation.set(0, 0, 0);
      nextRing.visible = true;

      // Stop when there is not enough space for another
      // moving ring to bounce.
      const availableDistance =
        activeRadiusRef.current -
        RING_THICKNESS -
        MOVING_RING_START_RADIUS;

      if (availableDistance <= BOUNDARY_EPSILON) {
        nextRing.visible = false;
        setCurrentPhase('complete');
        return;
      }

      setCurrentPhase('bouncing');
    };

    // --------------------------------------------------
    // BOUNCING AND RADIUS EXPANSION
    // --------------------------------------------------

    const updateMovingRing = (delta: number) => {
      const movingRing = movingRingRef.current;
      if (!movingRing) return;

      const position = movingPositionRef.current;
      const velocity = velocityRef.current;

      let radius = movingRadiusRef.current;

      const parentRadius = activeRadiusRef.current;

      // Moving ring's outer edge must remain inside
      // the surrounding ring's inner boundary.
      const allowedDistance =
        parentRadius -
        RING_THICKNESS -
        radius;

      if (allowedDistance <= BOUNDARY_EPSILON) {
        movingRing.visible = false;
        finishCurrentRing();
        return;
      }

      // Move freely between collisions.
      position.x += velocity.x * delta;
      position.y += velocity.y * delta;

      const distance = position.length();

      // Detect outward collision with the circular boundary.
      if (
        distance >= allowedDistance &&
        distance > 0 &&
        velocity.dot(position) > 0
      ) {
        const normal = position.clone().normalize();

        // Place the centre exactly on the old boundary.
        position.copy(normal).multiplyScalar(allowedDistance);

        // Reflect velocity.
        const dot = velocity.dot(normal);

        velocity.sub(
          normal.multiplyScalar(2 * dot),
        );

        // Small direction variation creates natural wandering.
        const variation = (Math.random() - 0.5) * 0.5;

        velocity.rotateAround(
          new THREE.Vector2(0, 0),
          variation,
        );

        velocity.setLength(BALL_SPEED);

        // ----------------------------------------------
        // PROGRESSIVE RADIUS GROWTH
        // ----------------------------------------------

        const growthRate = getGrowthRate(
          growthStageRef.current,
        );

        growthStageRef.current += 1;

        const proposedRadius =
          radius * (1 + growthRate);

        // Maximum outer radius that fits inside the parent.
        const maximumRadius =
          parentRadius -
          RING_THICKNESS -
          BOUNDARY_EPSILON;

        radius = Math.min(
          proposedRadius,
          maximumRadius,
        );

        movingRadiusRef.current = radius;

        // Rebuild geometry without changing tube thickness.
        replaceMovingRingGeometry(
          movingRing,
          radius,
        );

        setBounceCount((count) => count + 1);

        // Bounce sound.
        playSound('contact' as SoundName);

        // Recalculate available space after growth.
        const newAllowedDistance =
          parentRadius -
          RING_THICKNESS -
          radius;

        // Ring is now large enough to attach.
        if (newAllowedDistance <= BOUNDARY_EPSILON + 0.000001) {
          movingRing.visible = false;
          finishCurrentRing();
          return;
        }

        // Keep the centre inside the new boundary.
        const currentDistance = position.length();

        if (currentDistance > newAllowedDistance) {
          position.setLength(newAllowedDistance);
        }
      }

      movingRing.position.set(
        position.x,
        position.y,
        0.2,
      );

      // Never scale the mesh.
      // Geometry changes, but tube thickness stays fixed.
      movingRing.scale.setScalar(1);

      // Gentle rotation.
      movingRing.rotation.z += delta * 1.1;

      movingRing.rotation.x =
        Math.sin(performance.now() * 0.0007) * 0.12;
    };

    // --------------------------------------------------
    // ANIMATION LOOP
    // --------------------------------------------------

    let disposed = false;

    const animate = (now: number) => {
      if (disposed) return;

      animationRef.current = requestAnimationFrame(animate);

      if (!lastFrameRef.current) {
        lastFrameRef.current = now;
      }

      const delta = Math.min(
        (now - lastFrameRef.current) / 1000,
        MAX_DELTA,
      );

      lastFrameRef.current = now;

      if (phaseRef.current === 'bouncing') {
        updateMovingRing(delta);
      }

      renderer.render(scene, camera);
    };

    animationRef.current = requestAnimationFrame(animate);

    return () => {
      disposed = true;

      if (animationRef.current !== null) {
        cancelAnimationFrame(animationRef.current);
      }

      observer.disconnect();

      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          disposeMesh(object);
        }
      });

      renderer.dispose();

      sceneRef.current = null;
      movingRingRef.current = null;
      innerRingsRef.current = [];
      animationRef.current = null;
    };
  }, [setCurrentPhase]);

  // --------------------------------------------------
  // START SIMULATION
  // --------------------------------------------------

  const startSimulation = useCallback(() => {
    const movingRing = movingRingRef.current;
    if (!movingRing) return;

    // Remove all previous completed rings.
    innerRingsRef.current.forEach((ring) => {
      sceneRef.current?.remove(ring);
      disposeMesh(ring);
    });

    innerRingsRef.current = [];

    ringCountRef.current = 0;
    activeRadiusRef.current = OUTER_RADIUS;

    movingRadiusRef.current = MOVING_RING_START_RADIUS;
    movingPositionRef.current.set(0, 0);

    velocityRef.current
      .set(1.7, 1.2)
      .setLength(BALL_SPEED);

    // Reset growth progression.
    growthStageRef.current = 0;

    setRingCount(0);
    setBounceCount(0);
    setShowStart(false);

    replaceMovingRingGeometry(
      movingRing,
      MOVING_RING_START_RADIUS,
    );

    const material = movingRing.material as THREE.MeshPhysicalMaterial;

    material.color.setHex(getColor(1));
    material.emissive.setHex(getColor(1));

    movingRing.visible = true;
    movingRing.position.set(0, 0, 0.2);
    movingRing.rotation.set(0, 0, 0);

    lastFrameRef.current = 0;

    // Unlock browser audio on user interaction.
    unlockAudio();

    setCurrentPhase('bouncing');
  }, [setCurrentPhase]);

  // --------------------------------------------------
  // RESET
  // --------------------------------------------------

  const resetSimulation = useCallback(() => {
    innerRingsRef.current.forEach((ring) => {
      sceneRef.current?.remove(ring);
      disposeMesh(ring);
    });

    innerRingsRef.current = [];

    ringCountRef.current = 0;
    activeRadiusRef.current = OUTER_RADIUS;

    movingRadiusRef.current = MOVING_RING_START_RADIUS;
    movingPositionRef.current.set(0, 0);

    velocityRef.current
      .set(1.7, 1.2)
      .setLength(BALL_SPEED);

    growthStageRef.current = 0;

    setRingCount(0);
    setBounceCount(0);

    const movingRing = movingRingRef.current;

    if (movingRing) {
      movingRing.visible = false;
      movingRing.position.set(0, 0, 0.2);
      movingRing.rotation.set(0, 0, 0);

      replaceMovingRingGeometry(
        movingRing,
        MOVING_RING_START_RADIUS,
      );

      const material = movingRing.material as THREE.MeshPhysicalMaterial;

      material.color.setHex(getColor(1));
      material.emissive.setHex(getColor(1));
    }

    setCurrentPhase('idle');
    setShowStart(true);
  }, [setCurrentPhase]);

  // --------------------------------------------------
  // SOUND SETTINGS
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
      <div
        className="z-20 flex shrink-0 items-center justify-between px-3 py-2"
        style={{
          background: 'rgba(10,14,26,0.92)',
          borderBottom: '1px solid rgba(139,92,246,0.16)',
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

      <div className="relative min-h-0 flex-1 overflow-hidden">
        <canvas
          ref={canvasRef}
          className="absolute inset-0 block h-full w-full"
          style={{ touchAction: 'none' }}
          aria-label="Concentric ring expansion simulation"
        />

        {phase !== 'idle' && (
          <div className="pointer-events-none absolute left-1/2 top-4 z-10 -translate-x-1/2 -translate-x-1/2 rounded-full border border-purple-400/20 bg-black/60 px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-purple-200">
            {phase === 'complete'
              ? 'Simulation Complete'
              : 'Bouncing and Growing'}
          </div>
        )}

        {phase !== 'idle' && (
          <div className="pointer-events-none absolute left-1/2 top-14 z-10 -translate-x-1/2 rounded-full bg-black/50 px-4 py-1.5 text-xs font-semibold text-slate-200">
            Rings: {ringCount} · Bounces: {bounceCount}
          </div>
        )}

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
