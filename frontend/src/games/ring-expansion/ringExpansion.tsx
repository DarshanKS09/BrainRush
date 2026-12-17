/** Ring Expansion - progressive football-image texture distributed across hollow rings. */

import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

type Phase = 'idle' | 'starting' | 'bouncing' | 'complete';

const OUTER_RADIUS = 2.5;
const RING_THICKNESS = 0.055;
const MOVING_RING_START_RADIUS = 0.24;

const BALL_SPEED = 2.5;
const MAX_DELTA = 0.016;
const BOUNDARY_EPSILON = 0.025;
const START_DELAY_MS = 2000;

const LARGE_RING_GROWTH = [
  0.45, 0.40, 0.30, 0.25,
  0.20, 0.17, 0.14, 0.12,
  0.10, 0.08, 0.06, 0.05,
];

const SMALL_RING_GROWTH = [
  0.20, 0.17, 0.14, 0.12,
  0.10, 0.08, 0.06, 0.05,
];

const MINIMUM_GROWTH_RATE = 0.025;
const GROWTH_DECAY = 0.90;

// --------------------------------------------------
// RING CAPACITY
// --------------------------------------------------

function calculateRingCapacity() {
  let parentRadius = OUTER_RADIUS;
  let completedInnerRings = 0;

  while (true) {
    const nextRadius = parentRadius - 2 * RING_THICKNESS;

    if (nextRadius <= 2 * RING_THICKNESS) break;

    const availableDistance =
      nextRadius -
      RING_THICKNESS -
      MOVING_RING_START_RADIUS;

    if (availableDistance <= BOUNDARY_EPSILON) break;

    completedInnerRings += 1;
    parentRadius = nextRadius;
  }

  return {
    completedInnerRings,
    totalVisibleRings: completedInnerRings + 1,
    finalParentRadius: parentRadius,
  };
}

const RING_CAPACITY = calculateRingCapacity();

// --------------------------------------------------
// FOOTBALL IMAGE GENERATION
// --------------------------------------------------

function tracePolygon(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  sides: number,
  rotation = -Math.PI / 2,
) {
  context.beginPath();

  for (let i = 0; i < sides; i += 1) {
    const angle = rotation + (i / sides) * Math.PI * 2;

    const px = x + Math.cos(angle) * radius;
    const py = y + Math.sin(angle) * radius;

    if (i === 0) {
      context.moveTo(px, py);
    } else {
      context.lineTo(px, py);
    }
  }

  context.closePath();
}

function drawFootballPatch(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  rotation = -Math.PI / 2,
) {
  tracePolygon(context, x, y, radius, 5, rotation);

  context.save();

  context.shadowColor = 'rgba(10, 15, 24, 0.55)';
  context.shadowBlur = 12;
  context.shadowOffsetX = 3;
  context.shadowOffsetY = 5;

  const gradient = context.createLinearGradient(
    x - radius,
    y - radius,
    x + radius,
    y + radius,
  );

  gradient.addColorStop(0, '#343b45');
  gradient.addColorStop(0.35, '#111720');
  gradient.addColorStop(1, '#05080d');

  context.fillStyle = gradient;
  context.fill();

  context.restore();

  tracePolygon(context, x, y, radius, 5, rotation);

  context.strokeStyle = 'rgba(20, 27, 36, 0.95)';
  context.lineWidth = 9;
  context.stroke();

  tracePolygon(context, x, y, radius * 0.88, 5, rotation);

  context.strokeStyle = 'rgba(220, 227, 233, 0.22)';
  context.lineWidth = 3;
  context.stroke();
}

function createFootballTexture() {
  const canvas = document.createElement('canvas');

  canvas.width = 1024;
  canvas.height = 1024;

  const context = canvas.getContext('2d');

  if (!context) {
    throw new Error('Could not create football texture canvas.');
  }

  const size = canvas.width;
  const centerX = size / 2;
  const centerY = size / 2;
  const ballRadius = 475;

  context.clearRect(0, 0, size, size);

  // Everything outside this circle remains transparent.
  context.save();

  context.beginPath();
  context.arc(centerX, centerY, ballRadius, 0, Math.PI * 2);
  context.clip();

  // White football surface and lighting.
  const baseGradient = context.createRadialGradient(
    centerX - 155,
    centerY - 195,
    40,
    centerX,
    centerY,
    ballRadius * 1.12,
  );

  baseGradient.addColorStop(0, '#ffffff');
  baseGradient.addColorStop(0.35, '#f0f2f5');
  baseGradient.addColorStop(0.72, '#cbd1d8');
  baseGradient.addColorStop(1, '#737d89');

  context.fillStyle = baseGradient;
  context.fillRect(0, 0, size, size);

  // Football panel seams.
  for (let row = -4; row <= 4; row += 1) {
    for (let column = -4; column <= 4; column += 1) {
      const x =
        centerX +
        column * 166 +
        (Math.abs(row % 2) === 1 ? 83 : 0);

      const y = centerY + row * 144;

      const distance = Math.hypot(
        x - centerX,
        y - centerY,
      );

      if (distance > ballRadius + 100) continue;

      tracePolygon(
        context,
        x,
        y,
        94,
        6,
        Math.PI / 6,
      );

      context.strokeStyle = 'rgba(75, 86, 100, 0.45)';
      context.lineWidth = 13;
      context.stroke();

      tracePolygon(
        context,
        x,
        y,
        87,
        6,
        Math.PI / 6,
      );

      context.strokeStyle = 'rgba(255, 255, 255, 0.66)';
      context.lineWidth = 3;
      context.stroke();
    }
  }

  // Central black pentagon.
  drawFootballPatch(
    context,
    centerX,
    centerY,
    76,
    -Math.PI / 2,
  );

  // Surrounding pentagons.
  for (let i = 0; i < 5; i += 1) {
    const angle = -Math.PI / 2 + (i / 5) * Math.PI * 2;

    const x = centerX + Math.cos(angle) * 205;
    const y = centerY + Math.sin(angle) * 205;

    drawFootballPatch(
      context,
      x,
      y,
      63,
      angle + 0.3,
    );
  }

  // Smaller outer pentagons.
  for (let i = 0; i < 10; i += 1) {
    const angle = -Math.PI / 2 + (i / 10) * Math.PI * 2;

    const x = centerX + Math.cos(angle) * 365;
    const y = centerY + Math.sin(angle) * 365;

    drawFootballPatch(
      context,
      x,
      y,
      51,
      angle,
    );
  }

  // Soft football surface shading.
  const edgeShade = context.createRadialGradient(
    centerX - 130,
    centerY - 170,
    100,
    centerX,
    centerY,
    ballRadius,
  );

  edgeShade.addColorStop(0, 'rgba(255,255,255,0)');
  edgeShade.addColorStop(0.65, 'rgba(35,45,58,0.02)');
  edgeShade.addColorStop(0.88, 'rgba(20,30,42,0.12)');
  edgeShade.addColorStop(1, 'rgba(8,14,24,0.42)');

  context.fillStyle = edgeShade;
  context.fillRect(0, 0, size, size);

  // Subtle highlight.
  const highlight = context.createRadialGradient(
    centerX - 185,
    centerY - 220,
    10,
    centerX - 185,
    centerY - 220,
    360,
  );

  highlight.addColorStop(0, 'rgba(255,255,255,0.34)');
  highlight.addColorStop(1, 'rgba(255,255,255,0)');

  context.fillStyle = highlight;
  context.fillRect(0, 0, size, size);

  // Football outer edge.
  context.beginPath();
  context.arc(centerX, centerY, ballRadius - 3, 0, Math.PI * 2);

  context.strokeStyle = 'rgba(255,255,255,0.85)';
  context.lineWidth = 12;
  context.stroke();

  context.restore();

  // Convert the canvas into a reusable Three.js texture.
  const texture = new THREE.CanvasTexture(canvas);

  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;

  return texture;
}

// --------------------------------------------------
// FOOTBALL RING MATERIAL
// --------------------------------------------------

function createFootballMaterial(
  texture: THREE.CanvasTexture,
) {
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    color: 0xffffff,
    transparent: true,
    opacity: 1,
    alphaTest: 0.015,
    side: THREE.DoubleSide,
    depthWrite: false,
    toneMapped: false,
  });

  /*
   * IMPORTANT:
   *
   * All rings use the SAME overall football image.
   *
   * The texture coordinates are calculated from each
   * vertex's WORLD POSITION, not the individual ring UVs.
   *
   * This means:
   * - The outer ring displays its matching outer fragment.
   * - Each inner ring displays its matching inner fragment.
   * - Moving rings sample the image at their actual position.
   * - Empty spaces have no geometry, so no image appears there.
   */

  material.onBeforeCompile = (shader) => {
    const imageDiameter = (OUTER_RADIUS * 2).toFixed(2);

    shader.vertexShader = shader.vertexShader.replace(
      '#include <uv_vertex>',
      `
        #include <uv_vertex>

        #ifdef USE_MAP
          vec4 footballWorldPosition =
            modelMatrix * vec4(position, 1.0);

          vMapUv =
            footballWorldPosition.xy / ${imageDiameter} + 0.5;
        #endif
      `,
    );
  };

  material.customProgramCacheKey = () =>
    'football-world-position-texture-v1';

  return material;
}

// --------------------------------------------------
// GROWTH
// --------------------------------------------------

function getGrowthRate(
  isSmallPhase: boolean,
  growthStage: number,
) {
  const rates = isSmallPhase
    ? SMALL_RING_GROWTH
    : LARGE_RING_GROWTH;

  if (growthStage < rates.length) {
    return rates[growthStage];
  }

  const lastRate = rates[rates.length - 1];
  const extraBounces = growthStage - rates.length + 1;

  return Math.max(
    MINIMUM_GROWTH_RATE,
    lastRate * Math.pow(GROWTH_DECAY, extraBounces),
  );
}

// --------------------------------------------------
// GEOMETRY
// --------------------------------------------------

function createMovingRingGeometry(outerRadius: number) {
  return new THREE.TorusGeometry(
    outerRadius - RING_THICKNESS,
    RING_THICKNESS,
    16,
    96,
  );
}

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

// --------------------------------------------------
// AUDIO
// --------------------------------------------------

function playTone(
  context: AudioContext,
  frequency: number,
  duration: number,
  volume: number,
  waveform: OscillatorType,
  endFrequency?: number,
  delay = 0,
) {
  const oscillator = context.createOscillator();
  const gain = context.createGain();

  const startTime = context.currentTime + delay;
  const endTime = startTime + duration;

  oscillator.type = waveform;
  oscillator.frequency.setValueAtTime(frequency, startTime);

  if (endFrequency && endFrequency > 0) {
    oscillator.frequency.exponentialRampToValueAtTime(
      endFrequency,
      endTime,
    );
  }

  gain.gain.setValueAtTime(0.0001, startTime);

  gain.gain.exponentialRampToValueAtTime(
    Math.max(volume, 0.0002),
    startTime + 0.012,
  );

  gain.gain.exponentialRampToValueAtTime(0.0001, endTime);

  oscillator.connect(gain);
  gain.connect(context.destination);

  oscillator.start(startTime);
  oscillator.stop(endTime + 0.025);

  oscillator.onended = () => {
    oscillator.disconnect();
    gain.disconnect();
  };
}

function playBounceSound(context: AudioContext) {
  playTone(context, 190, 0.10, 0.12, 'sine', 95);
  playTone(context, 620, 0.065, 0.045, 'triangle', 360, 0.015);
}

function playAttachmentSound(context: AudioContext) {
  playTone(context, 523.25, 0.25, 0.13, 'sine', 659.25);
  playTone(context, 659.25, 0.30, 0.13, 'sine', 783.99, 0.15);
  playTone(context, 783.99, 0.48, 0.15, 'sine', 1046.5, 0.32);
  playTone(context, 261.63, 0.55, 0.055, 'triangle', 392, 0.12);
}

// --------------------------------------------------
// COMPONENT
// --------------------------------------------------

export function RingExpansionScreen({
  onExit,
}: {
  onExit: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationRef = useRef<number | null>(null);
  const startTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const movingRingRef = useRef<THREE.Mesh | null>(null);
  const outerRingRef = useRef<THREE.Mesh | null>(null);
  const innerRingsRef = useRef<THREE.Mesh[]>([]);

  const audioContextRef = useRef<AudioContext | null>(null);
  const soundEnabledRef = useRef(true);

  const phaseRef = useRef<Phase>('idle');

  const activeRadiusRef = useRef(OUTER_RADIUS);
  const movingRadiusRef = useRef(MOVING_RING_START_RADIUS);

  const movingPositionRef = useRef(new THREE.Vector2(0, 0));
  const velocityRef = useRef(new THREE.Vector2(1.7, 1.2));

  const ringCountRef = useRef(0);
  const growthStageRef = useRef(0);
  const smallGrowthPhaseRef = useRef(false);
  const finishingRef = useRef(false);
  const lastFrameRef = useRef(0);

  const [phase, setPhase] = useState<Phase>('idle');

  const [showSettings, setShowSettings] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [showStart, setShowStart] = useState(true);

  const setCurrentPhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  // --------------------------------------------------
  // AUDIO INITIALIZATION
  // --------------------------------------------------

  const unlockAudio = useCallback(() => {
    try {
      let context = audioContextRef.current;

      if (!context || context.state === 'closed') {
        context = new window.AudioContext();
        audioContextRef.current = context;
      }

      if (context.state === 'suspended') {
        void context.resume();
      }

      return context;
    } catch (error) {
      console.error('Could not initialize simulation audio:', error);
      return null;
    }
  }, []);

  const triggerBounceSound = useCallback(() => {
    if (!soundEnabledRef.current) return;

    const context = audioContextRef.current;

    if (!context || context.state !== 'running') return;

    playBounceSound(context);
  }, []);

  const triggerAttachmentSound = useCallback(() => {
    if (!soundEnabledRef.current) return;

    const context = audioContextRef.current;

    if (!context || context.state !== 'running') return;

    playAttachmentSound(context);
  }, []);

  const playTestSound = useCallback(() => {
    const context = unlockAudio();

    if (!context) return;

    if (context.state === 'running') {
      playAttachmentSound(context);
    } else {
      void context.resume().then(() => {
        if (context.state === 'running') {
          playAttachmentSound(context);
        }
      });
    }
  }, [unlockAudio]);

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

    // One shared football image for every ring.
    const footballTexture = createFootballTexture();

    footballTexture.anisotropy =
      renderer.capabilities.getMaxAnisotropy();

    const scene = new THREE.Scene();

    scene.background = new THREE.Color('#0a0e1a');
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);

    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);

    scene.add(camera);

    scene.add(new THREE.HemisphereLight(0xffffff, 0x201238, 1.5));

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.8);

    keyLight.position.set(-3, 5, 8);

    scene.add(keyLight);

    const purpleLight = new THREE.PointLight(0x8b5cf6, 20, 12);

    purpleLight.position.set(0, 0, 2);

    scene.add(purpleLight);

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
      createFootballMaterial(footballTexture),
    );

    scene.add(outerRing);

    outerRingRef.current = outerRing;

    // --------------------------------------------------
    // MOVING HOLLOW RING
    // --------------------------------------------------

    const movingRing = new THREE.Mesh(
      createMovingRingGeometry(MOVING_RING_START_RADIUS),
      createFootballMaterial(footballTexture),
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
    // ATTACH CURRENT RING
    // --------------------------------------------------

    const finishCurrentRing = () => {
      if (finishingRef.current) return;

      finishingRef.current = true;

      const parentRadius = activeRadiusRef.current;

      const newRingRadius =
        parentRadius - 2 * RING_THICKNESS;

      const movingRing = movingRingRef.current;

      if (movingRing) {
        movingRing.visible = false;
      }

      if (newRingRadius <= 2 * RING_THICKNESS) {
        setCurrentPhase('complete');
        return;
      }

      // Create a new ring using the SAME football texture.
      const newRing = new THREE.Mesh(
        new THREE.TorusGeometry(
          newRingRadius,
          RING_THICKNESS,
          20,
          160,
        ),
        createFootballMaterial(footballTexture),
      );

      newRing.position.set(0, 0, 0.1);

      scene.add(newRing);

      innerRingsRef.current.push(newRing);

      ringCountRef.current += 1;

      triggerAttachmentSound();

      activeRadiusRef.current = newRingRadius;

      if (!movingRing) {
        setCurrentPhase('complete');
        return;
      }

      movingRadiusRef.current = MOVING_RING_START_RADIUS;

      movingPositionRef.current.set(0, 0);

      growthStageRef.current = 0;

      if (activeRadiusRef.current <=
        (OUTER_RADIUS + RING_CAPACITY.finalParentRadius) / 2
      ) {
        smallGrowthPhaseRef.current = true;
      }

      replaceMovingRingGeometry(
        movingRing,
        MOVING_RING_START_RADIUS,
      );

      const angle = ringCountRef.current * 2.3999632297;

      velocityRef.current.set(
        Math.cos(angle) * BALL_SPEED,
        Math.sin(angle) * BALL_SPEED,
      );

      movingRing.position.set(0, 0, 0.2);
      movingRing.rotation.set(0, 0, 0);

      const availableDistance =
        activeRadiusRef.current -
        RING_THICKNESS -
        MOVING_RING_START_RADIUS;

      if (availableDistance <= BOUNDARY_EPSILON) {
        movingRing.visible = false;
        setCurrentPhase('complete');
        return;
      }

      finishingRef.current = false;

      movingRing.visible = true;

      setCurrentPhase('bouncing');
    };

    // --------------------------------------------------
    // BOUNCING AND EXPANSION
    // --------------------------------------------------

    const updateMovingRing = (delta: number) => {
      const movingRing = movingRingRef.current;

      if (!movingRing || finishingRef.current) return;

      const position = movingPositionRef.current;
      const velocity = velocityRef.current;

      const radius = movingRadiusRef.current;
      const parentRadius = activeRadiusRef.current;

      const allowedDistance =
        parentRadius -
        RING_THICKNESS -
        radius;

      if (allowedDistance <= BOUNDARY_EPSILON) {
        finishCurrentRing();
        return;
      }

      position.x += velocity.x * delta;
      position.y += velocity.y * delta;

      const distance = position.length();

      if (
        distance >= allowedDistance &&
        distance > 0 &&
        velocity.dot(position) > 0
      ) {
        const normal = position.clone().normalize();

        position.copy(normal).multiplyScalar(allowedDistance);

        const dot = velocity.dot(normal);

        velocity.sub(
          normal.clone().multiplyScalar(2 * dot),
        );

        const variation = (Math.random() - 0.5) * 0.5;

        velocity.rotateAround(new THREE.Vector2(0, 0), variation);

        velocity.setLength(BALL_SPEED);

        const growthRate = getGrowthRate(
          smallGrowthPhaseRef.current,
          growthStageRef.current,
        );

        growthStageRef.current += 1;

        const proposedRadius = radius * (1 + growthRate);

        const maximumRadius =
          parentRadius -
          RING_THICKNESS -
          BOUNDARY_EPSILON;

        const nextRadius = Math.min(
          proposedRadius,
          maximumRadius,
        );

        movingRadiusRef.current = nextRadius;

        replaceMovingRingGeometry(
          movingRing,
          nextRadius,
        );

        triggerBounceSound();

        const newAllowedDistance =
          parentRadius -
          RING_THICKNESS -
          nextRadius;

        if (
          newAllowedDistance <=
          BOUNDARY_EPSILON + 0.000001
        ) {
          finishCurrentRing();
          return;
        }

        if (position.length() > newAllowedDistance) {
          position.setLength(newAllowedDistance);
        }
      }

      movingRing.position.set(
        position.x,
        position.y,
        0.2,
      );

      movingRing.scale.setScalar(1);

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

      if (startTimeoutRef.current !== null) {
        clearTimeout(startTimeoutRef.current);
      }

      observer.disconnect();

      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          disposeMesh(object);
        }
      });

      footballTexture.dispose();

      renderer.dispose();

      sceneRef.current = null;
      movingRingRef.current = null;
      outerRingRef.current = null;
      innerRingsRef.current = [];
      animationRef.current = null;
    };
  }, [
    setCurrentPhase,
    triggerAttachmentSound,
    triggerBounceSound,
  ]);

  // --------------------------------------------------
  // START SIMULATION
  // --------------------------------------------------

  const startSimulation = useCallback(() => {
    if (
      phaseRef.current === 'starting' ||
      phaseRef.current === 'bouncing'
    ) {
      return;
    }

    const movingRing = movingRingRef.current;

    if (!movingRing) return;

    unlockAudio();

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
    smallGrowthPhaseRef.current = false;
    finishingRef.current = false;

    setShowStart(false);

    const outerRing = outerRingRef.current;

    // Restore the outer ring's visibility.
    if (outerRing) {
      outerRing.visible = true;
    }

    replaceMovingRingGeometry(
      movingRing,
      MOVING_RING_START_RADIUS,
    );

    movingRing.visible = false;

    movingRing.position.set(0, 0, 0.2);
    movingRing.rotation.set(0, 0, 0);

    lastFrameRef.current = 0;

    setCurrentPhase('starting');

    if (startTimeoutRef.current !== null) {
      clearTimeout(startTimeoutRef.current);
    }

    startTimeoutRef.current = setTimeout(() => {
      startTimeoutRef.current = null;

      if (phaseRef.current !== 'starting') return;

      movingRing.visible = true;

      setCurrentPhase('bouncing');
    }, START_DELAY_MS);
  }, [setCurrentPhase, unlockAudio]);

  // --------------------------------------------------
  // RESET
  // --------------------------------------------------

  const resetSimulation = useCallback(() => {
    if (startTimeoutRef.current !== null) {
      clearTimeout(startTimeoutRef.current);
      startTimeoutRef.current = null;
    }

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
    smallGrowthPhaseRef.current = false;
    finishingRef.current = false;

    const movingRing = movingRingRef.current;

    if (movingRing) {
      movingRing.visible = false;

      movingRing.position.set(0, 0, 0.2);
      movingRing.rotation.set(0, 0, 0);

      replaceMovingRingGeometry(
        movingRing,
        MOVING_RING_START_RADIUS,
      );
    }

    const outerRing = outerRingRef.current;

    if (outerRing) {
      outerRing.visible = true;
    }

    lastFrameRef.current = 0;

    setCurrentPhase('idle');

    setShowStart(true);
  }, [setCurrentPhase]);

  // --------------------------------------------------
  // MUTE
  // --------------------------------------------------

  const toggleMute = useCallback(() => {
    const next = !soundEnabledRef.current;

    soundEnabledRef.current = next;

    setIsMuted(!next);
  }, []);

  // --------------------------------------------------
  // AUDIO CLEANUP
  // --------------------------------------------------

  useEffect(() => {
    return () => {
      if (startTimeoutRef.current !== null) {
        clearTimeout(startTimeoutRef.current);
      }

      const context = audioContextRef.current;

      if (context && context.state !== 'closed') {
        void context.close();
      }

      audioContextRef.current = null;
    };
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
      {/* TOP BAR */}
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

      {/* SETTINGS */}
      {showSettings && (
        <div className="z-20 shrink-0 border-b border-purple-400/20 bg-slate-950/95 px-4 py-4 text-sm text-slate-300">
          <p className="mb-3 font-bold text-white">
            Simulation Settings
          </p>

          <div className="flex items-center gap-3 rounded-xl border border-purple-400/20 bg-slate-900/70 p-3">
            <span className="text-3xl">⚽</span>

            <div>
              <p className="font-bold text-white">
                Football Image Texture
              </p>

              <p className="mt-1 text-xs text-slate-400">
                The image is mapped across the ring surfaces.
              </p>
            </div>
          </div>

          <p className="mt-3 text-xs leading-relaxed text-slate-400">
            Each ring displays its own fragment of the same
            football image. Empty spaces between rings remain
            transparent.
          </p>

          <div className="mt-4 border-t border-slate-700 pt-3">
            <p className="mb-2 font-bold text-white">
              Sound settings
            </p>

            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={!isMuted}
                onChange={toggleMute}
                className="accent-purple-500"
              />

              Enable sound effects
            </label>

            <button
              onClick={playTestSound}
              disabled={isMuted}
              className="mt-3 rounded-lg border border-purple-400/30 bg-purple-600/20 px-3 py-2 text-xs font-semibold text-purple-200 disabled:opacity-40"
            >
              ▶ Test Attachment Sound
            </button>

            <p className="mt-2 text-xs text-slate-500">
              Bounce: impact sound · Attachment: special musical chime
            </p>
          </div>

          {phase !== 'idle' && (
            <p className="mt-3 text-xs text-amber-300">
              Reset the simulation to start again.
            </p>
          )}
        </div>
      )}

      {/* SIMULATION CANVAS */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <canvas
          ref={canvasRef}
          className="absolute inset-0 block h-full w-full"
          style={{ touchAction: 'none' }}
          aria-label="Football image formed from expanding hollow rings"
        />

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
          <div className="absolute bottom-5 left-1/2 z-20 -translate-x-1/2">
            <button
              onClick={resetSimulation}
              className="rounded-xl border border-purple-300/30 bg-purple-600 px-7 py-3 font-bold text-white shadow-lg active:scale-95"
            >
              ↻ Restart Simulation
            </button>
          </div>
        )}
      </div>

      {/* FOOTBALL TEXTURE FOOTER */}
      {phase !== 'idle' && (
        <div
          className="z-10 flex shrink-0 items-center justify-center gap-3 border-t border-white/5 bg-slate-950/90 px-3 py-3"
          style={{ minHeight: 76 }}
        >
          <span className="text-3xl leading-none">
            ⚽
          </span>

          <span className="text-xs font-bold tracking-wider text-white">
            FOOTBALL IMAGE TEXTURE
          </span>
        </div>
      )}
    </div>
  );
}