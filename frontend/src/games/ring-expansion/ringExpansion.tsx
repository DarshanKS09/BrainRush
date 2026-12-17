
/** Ring Expansion - gradually growing bouncing ball creates concentric rings. */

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

// Thin, consistent borders for every ring.
const RING_THICKNESS = 0.055;
const BALL_START_RADIUS = 0.075;

// Small growth per collision: many bounces before completion.
const GROWTH_PER_BOUNCE = 0.018;

const BALL_SPEED = 2.5;
const MAX_DELTA = 0.025;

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

const getColor = (index: number) =>
  COLORS[index % COLORS.length];

export function RingExpansionScreen({
  onExit,
}: {
  onExit: () => void;
}) {
  useAudioScope();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationRef = useRef<number | null>(null);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const outerRingRef = useRef<THREE.Mesh | null>(null);
  const ballRef = useRef<THREE.Mesh | null>(null);

  const innerRingsRef = useRef<THREE.Mesh[]>([]);

  const phaseRef = useRef<Phase>('idle');

  const activeRadiusRef = useRef(OUTER_RADIUS);
  const ballRadiusRef = useRef(BALL_START_RADIUS);

  const ballPositionRef = useRef(new THREE.Vector2(0, 0));
  const velocityRef = useRef(new THREE.Vector2(1.7, 1.2));

  const ringCountRef = useRef(0);
  const lastFrameRef = useRef(0);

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
  // THREE.JS SCENE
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

    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
    scene.add(camera);

    scene.add(
      new THREE.HemisphereLight(0xffffff, 0x201238, 1.5),
    );

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.8);
    keyLight.position.set(-3, 5, 8);
    scene.add(keyLight);

    const purpleLight = new THREE.PointLight(0x8b5cf6, 20, 12);
    purpleLight.position.set(0, 0, 2);
    scene.add(purpleLight);

    // Subtle purple background glow.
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
    // STATIONARY OUTER RING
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
    outerRingRef.current = outerRing;

    // --------------------------------------------------
    // GROWING BALL
    // --------------------------------------------------

    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(1, 40, 32),
      new THREE.MeshPhysicalMaterial({
        color: getColor(0),
        emissive: getColor(0),
        emissiveIntensity: 0.35,
        roughness: 0.25,
        metalness: 0.15,
        clearcoat: 1,
      }),
    );

    ball.visible = false;
    ball.position.set(0, 0, 0.2);
    ball.scale.setScalar(BALL_START_RADIUS);

    scene.add(ball);
    ballRef.current = ball;

    // --------------------------------------------------
    // RESPONSIVE CAMERA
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
    // CREATE ONE COMPLETED CONCENTRIC RING
    // --------------------------------------------------

    const finishCurrentRing = () => {
      const parentRadius = activeRadiusRef.current;

      // The new ring's outside edge touches the inside
      // edge of the previous ring.
      const newRingRadius =
        parentRadius - RING_THICKNESS;

      if (newRingRadius <= RING_THICKNESS) {
        const ball = ballRef.current;
        if (ball) ball.visible = false;

        setCurrentPhase('complete');
        return;
      }

      const color = getColor(ringCountRef.current);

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

      ringCountRef.current += 1;
      setRingCount(ringCountRef.current);

      // The next ball is restricted to the new ring's interior.
      activeRadiusRef.current = newRingRadius;

      // Prepare the next ball, but only after the current
      // ring has completely attached.
      const ball = ballRef.current;
      if (!ball) return;

      ballRadiusRef.current = BALL_START_RADIUS;
      ballPositionRef.current.set(0, 0);

      const angle = ringCountRef.current * 2.3999632297;

      velocityRef.current.set(
        Math.cos(angle) * BALL_SPEED,
        Math.sin(angle) * BALL_SPEED,
      );

      const nextColor = getColor(ringCountRef.current);
      const material = ball.material as THREE.MeshPhysicalMaterial;

      material.color.setHex(nextColor);
      material.emissive.setHex(nextColor);

      ball.scale.setScalar(BALL_START_RADIUS);
      ball.position.set(0, 0, 0.2);

      playSound('attach' as SoundName);

      // No more room for another ring.
      if (
        activeRadiusRef.current <=
        RING_THICKNESS * 2 + BALL_START_RADIUS
      ) {
        ball.visible = false;
        setCurrentPhase('complete');
        return;
      }

      // New ball starts only now.
      ball.visible = true;
      setCurrentPhase('bouncing');
    };

    // --------------------------------------------------
    // BOUNCING AND GRADUAL GROWTH
    // --------------------------------------------------

    const updateBall = (delta: number) => {
      const ball = ballRef.current;
      if (!ball) return;

      const position = ballPositionRef.current;
      const velocity = velocityRef.current;

      let radius = ballRadiusRef.current;
      const parentRadius = activeRadiusRef.current;

      // Available space between ball and the parent ring.
      const allowedDistance =
        parentRadius - RING_THICKNESS - radius;

      // Move the ball.
      position.x += velocity.x * delta;
      position.y += velocity.y * delta;

      const distance = position.length();

      // Collision: bounce, but do NOT create a ring.
      if (
        allowedDistance > 0 &&
        distance >= allowedDistance
      ) {
        const normal = position.clone().normalize();

        const dot = velocity.dot(normal);

        velocity.sub(
          normal.multiplyScalar(2 * dot),
        );

        // Keep the ball inside its circular boundary.
        position.setLength(allowedDistance);

        // Grow gradually after every collision.
        radius += GROWTH_PER_BOUNCE;
        ballRadiusRef.current = radius;

        ball.scale.setScalar(radius);

        setBounceCount((count) => count + 1);

        playSound('contact' as SoundName);
      }

      // Only complete the ring when the ball itself has
      // grown enough to fill the remaining interior.
      const remainingSpace =
        parentRadius - RING_THICKNESS - radius;

      if (remainingSpace <= RING_THICKNESS) {
        ball.visible = false;
        finishCurrentRing();
        return;
      }

      ball.position.set(position.x, position.y, 0.2);
      ball.scale.setScalar(radius);

      // Small visual rotation.
      ball.rotation.z += delta * 1.2;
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
        updateBall(delta);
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
      outerRingRef.current = null;
      ballRef.current = null;
      innerRingsRef.current = [];
      animationRef.current = null;
    };
  }, [setCurrentPhase]);

  // --------------------------------------------------
  // START SIMULATION
  // --------------------------------------------------

  const startSimulation = useCallback(() => {
    const ball = ballRef.current;
    if (!ball) return;

    // Remove all previously created rings.
    innerRingsRef.current.forEach((ring) => {
      sceneRef.current?.remove(ring);
      ring.geometry.dispose();

      const material = ring.material;

      if (Array.isArray(material)) {
        material.forEach((item) => item.dispose());
      } else {
        material.dispose();
      }
    });

    innerRingsRef.current = [];

    ringCountRef.current = 0;
    activeRadiusRef.current = OUTER_RADIUS;
    ballRadiusRef.current = BALL_START_RADIUS;

    ballPositionRef.current.set(0, 0);
    velocityRef.current.set(1.7, 1.2);

    setRingCount(0);
    setBounceCount(0);
    setShowStart(false);

    const material = ball.material as THREE.MeshPhysicalMaterial;

    material.color.setHex(getColor(0));
    material.emissive.setHex(getColor(0));

    ball.visible = true;
    ball.position.set(0, 0, 0.2);
    ball.scale.setScalar(BALL_START_RADIUS);

    unlockAudio();
    setCurrentPhase('bouncing');
  }, [setCurrentPhase]);

  // --------------------------------------------------
  // RESET
  // --------------------------------------------------

  const resetSimulation = useCallback(() => {
    innerRingsRef.current.forEach((ring) => {
      sceneRef.current?.remove(ring);
      ring.geometry.dispose();

      const material = ring.material;

      if (Array.isArray(material)) {
        material.forEach((item) => item.dispose());
      } else {
        material.dispose();
      }
    });

    innerRingsRef.current = [];

    ringCountRef.current = 0;
    activeRadiusRef.current = OUTER_RADIUS;
    ballRadiusRef.current = BALL_START_RADIUS;

    ballPositionRef.current.set(0, 0);
    velocityRef.current.set(1.7, 1.2);

    setRingCount(0);
    setBounceCount(0);

    const ball = ballRef.current;

    if (ball) {
      ball.visible = false;
      ball.position.set(0, 0, 0.2);
      ball.scale.setScalar(BALL_START_RADIUS);

      const material = ball.material as THREE.MeshPhysicalMaterial;

      material.color.setHex(getColor(0));
      material.emissive.setHex(getColor(0));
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
          <div className="pointer-events-none absolute left-1/2 top-4 z-10 -translate-x-1/2 rounded-full border border-purple-400/20 bg-black/60 px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-purple-200">
            {phase === 'complete' ? 'Simulation Complete' : 'Growing Ring'}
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
