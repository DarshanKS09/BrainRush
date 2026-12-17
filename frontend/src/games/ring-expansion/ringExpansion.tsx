
/** Ring Expansion - progressive hollow-ring simulation with automatic country colour distribution. */

import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

type Phase = 'idle' | 'starting' | 'bouncing' | 'complete';

type CountryPattern = {
  id: string;
  name: string;
  flag: string;
  colors: number[];
};

const INDIA_BLUE = 0x000080;
const INDIA_BLUE_RING_COUNT = 2;

const COUNTRY_PATTERNS: CountryPattern[] = [
  {
    id: 'india',
    name: 'India',
    flag: '🇮🇳',
    colors: [0xff9933, 0xffffff, 0x138808],
  },
  {
    id: 'usa',
    name: 'United States',
    flag: '🇺🇸',
    colors: [0xb22234, 0xffffff, 0x3c3b6e],
  },
  {
    id: 'uk',
    name: 'United Kingdom',
    flag: '🇬🇧',
    colors: [0x012169, 0xffffff, 0xc8102e],
  },
  {
    id: 'canada',
    name: 'Canada',
    flag: '🇨🇦',
    colors: [0xff0000, 0xffffff],
  },
  {
    id: 'australia',
    name: 'Australia',
    flag: '🇦🇺',
    colors: [0x00008b, 0xffffff, 0xff0000],
  },
  {
    id: 'japan',
    name: 'Japan',
    flag: '🇯🇵',
    colors: [0xffffff, 0xbc002d],
  },
];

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
// RING CAPACITY AND COLOUR DISTRIBUTION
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

const HALF_WAY_RADIUS =
  (OUTER_RADIUS + RING_CAPACITY.finalParentRadius) / 2;

// Evenly distribute rings between colour groups.
function getColorIndexForRing(
  ringIndex: number,
  totalRings: number,
  colorCount: number,
) {
  if (colorCount <= 1 || totalRings <= 0) return 0;

  const baseGroupSize = Math.floor(totalRings / colorCount);
  const extraRings = totalRings % colorCount;

  let remainingIndex = ringIndex;

  for (let colorIndex = 0; colorIndex < colorCount; colorIndex += 1) {
    const groupSize =
      baseGroupSize + (colorIndex < extraRings ? 1 : 0);

    if (remainingIndex < groupSize) {
      return colorIndex;
    }

    remainingIndex -= groupSize;
  }

  return colorCount - 1;
}

function getColorGroupSizes(colorCount: number) {
  const total = RING_CAPACITY.totalVisibleRings;
  const base = Math.floor(total / colorCount);
  const remainder = total % colorCount;

  return Array.from(
    { length: colorCount },
    (_, index) => base + (index < remainder ? 1 : 0),
  );
}

// India: saffron -> white -> 2 navy-blue rings -> white -> green.
// Blue rings are inserted into the white group, not appended after green.
function getPatternColor(
  pattern: CountryPattern,
  ringIndex: number,
) {
  const totalRings = RING_CAPACITY.totalVisibleRings;

  if (pattern.id === 'india') {
    const groupSizes = getColorGroupSizes(3);

    const saffronCount = groupSizes[0];
    const whiteCount = groupSizes[1];

    const blueCount =
      whiteCount >= INDIA_BLUE_RING_COUNT + 2
        ? INDIA_BLUE_RING_COUNT
        : 0;

    const whiteBeforeBlue = Math.floor(
      (whiteCount - blueCount) / 2,
    );

    const whiteStart = saffronCount;
    const greenStart = saffronCount + whiteCount;

    if (ringIndex < saffronCount) {
      return pattern.colors[0];
    }

    if (ringIndex < greenStart) {
      const whiteOffset = ringIndex - whiteStart;

      if (
        blueCount > 0 &&
        whiteOffset >= whiteBeforeBlue &&
        whiteOffset < whiteBeforeBlue + blueCount
      ) {
        return INDIA_BLUE;
      }

      return pattern.colors[1];
    }

    return pattern.colors[2];
  }

  const colorIndex = getColorIndexForRing(
    ringIndex,
    totalRings,
    pattern.colors.length,
  );

  return pattern.colors[colorIndex];
}

function getPatternPalette(pattern: CountryPattern) {
  if (pattern.id === 'india') {
    return [
      pattern.colors[0],
      pattern.colors[1],
      INDIA_BLUE,
      pattern.colors[2],
    ];
  }

  return pattern.colors;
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

  const selectedPatternRef = useRef<CountryPattern>(COUNTRY_PATTERNS[0]);

  const [phase, setPhase] = useState<Phase>('idle');

  const [showSettings, setShowSettings] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [showStart, setShowStart] = useState(true);
  const [selectedPatternId, setSelectedPatternId] = useState('india');

  const selectedPattern =
    COUNTRY_PATTERNS.find((pattern) => pattern.id === selectedPatternId) ??
    COUNTRY_PATTERNS[0];

  const colorGroupSizes =
    selectedPattern.id === 'india'
      ? getColorGroupSizes(3)
      : getColorGroupSizes(selectedPattern.colors.length);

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

    // OUTER RING

    const initialColor = getPatternColor(
      selectedPatternRef.current,
      0,
    );

    const outerRing = new THREE.Mesh(
      new THREE.TorusGeometry(
        OUTER_RADIUS,
        RING_THICKNESS,
        20,
        160,
      ),
      new THREE.MeshPhysicalMaterial({
        color: initialColor,
        emissive: initialColor,
        emissiveIntensity: 0.38,
        roughness: 0.3,
        metalness: 0.2,
        clearcoat: 0.8,
      }),
    );

    scene.add(outerRing);
    outerRingRef.current = outerRing;

    // MOVING HOLLOW RING

    const movingColor = getPatternColor(
      selectedPatternRef.current,
      1,
    );

    const movingRing = new THREE.Mesh(
      createMovingRingGeometry(MOVING_RING_START_RADIUS),
      new THREE.MeshPhysicalMaterial({
        color: movingColor,
        emissive: movingColor,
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

    // RESPONSIVE SIZE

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

    const applyRingColor = (mesh: THREE.Mesh, color: number) => {
      const material = mesh.material as THREE.MeshPhysicalMaterial;
      material.color.setHex(color);
      material.emissive.setHex(color);
    };

    const getCurrentPatternColor = (ringIndex: number) =>
      getPatternColor(selectedPatternRef.current, ringIndex);

    // --------------------------------------------------
    // ATTACH CURRENT RING
    // --------------------------------------------------

    const finishCurrentRing = () => {
      if (finishingRef.current) return;

      finishingRef.current = true;

      const parentRadius = activeRadiusRef.current;
      const newRingRadius = parentRadius - 2 * RING_THICKNESS;

      const movingRing = movingRingRef.current;

      if (movingRing) {
        movingRing.visible = false;
      }

      if (newRingRadius <= 2 * RING_THICKNESS) {
        setCurrentPhase('complete');
        return;
      }

      const newRingIndex = ringCountRef.current + 1;
      const ringColor = getCurrentPatternColor(newRingIndex);

      const newRing = new THREE.Mesh(
        new THREE.TorusGeometry(
          newRingRadius,
          RING_THICKNESS,
          20,
          160,
        ),
        new THREE.MeshPhysicalMaterial({
          color: ringColor,
          emissive: ringColor,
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

      triggerAttachmentSound();

      activeRadiusRef.current = newRingRadius;

      if (!movingRing) {
        setCurrentPhase('complete');
        return;
      }

      movingRadiusRef.current = MOVING_RING_START_RADIUS;
      movingPositionRef.current.set(0, 0);

      growthStageRef.current = 0;

      if (activeRadiusRef.current <= HALF_WAY_RADIUS) {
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

      applyRingColor(
        movingRing,
        getCurrentPatternColor(ringCountRef.current + 1),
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

        replaceMovingRingGeometry(movingRing, nextRadius);

        triggerBounceSound();

        const newAllowedDistance =
          parentRadius -
          RING_THICKNESS -
          nextRadius;

        if (newAllowedDistance <= BOUNDARY_EPSILON + 0.000001) {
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

      renderer.dispose();

      sceneRef.current = null;
      movingRingRef.current = null;
      outerRingRef.current = null;
      innerRingsRef.current = [];
      animationRef.current = null;
    };
  }, [setCurrentPhase, triggerAttachmentSound, triggerBounceSound]);

  // --------------------------------------------------
  // CHANGE COUNTRY
  // --------------------------------------------------

  const changePattern = useCallback((patternId: string) => {
    const pattern =
      COUNTRY_PATTERNS.find((item) => item.id === patternId) ??
      COUNTRY_PATTERNS[0];

    selectedPatternRef.current = pattern;
    setSelectedPatternId(pattern.id);

    if (phaseRef.current !== 'idle') return;

    const outerRing = outerRingRef.current;
    const movingRing = movingRingRef.current;

    if (outerRing) {
      const color = getPatternColor(pattern, 0);
      const material = outerRing.material as THREE.MeshPhysicalMaterial;

      material.color.setHex(color);
      material.emissive.setHex(color);
    }

    if (movingRing) {
      const color = getPatternColor(pattern, 1);
      const material = movingRing.material as THREE.MeshPhysicalMaterial;

      material.color.setHex(color);
      material.emissive.setHex(color);
    }
  }, []);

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

    const pattern = selectedPatternRef.current;

    const outerRing = outerRingRef.current;

    if (outerRing) {
      const color = getPatternColor(pattern, 0);
      const material = outerRing.material as THREE.MeshPhysicalMaterial;

      material.color.setHex(color);
      material.emissive.setHex(color);
    }

    const movingColor = getPatternColor(pattern, 1);
    const movingMaterial =
      movingRing.material as THREE.MeshPhysicalMaterial;

    movingMaterial.color.setHex(movingColor);
    movingMaterial.emissive.setHex(movingColor);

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

      const color = getPatternColor(
        selectedPatternRef.current,
        1,
      );

      const material = movingRing.material as THREE.MeshPhysicalMaterial;

      material.color.setHex(color);
      material.emissive.setHex(color);
    }

    const outerRing = outerRingRef.current;

    if (outerRing) {
      const color = getPatternColor(
        selectedPatternRef.current,
        0,
      );

      const material = outerRing.material as THREE.MeshPhysicalMaterial;

      material.color.setHex(color);
      material.emissive.setHex(color);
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

          <label className="mb-2 block font-semibold text-slate-300">
            Ring colour pattern
          </label>

          <select
            value={selectedPatternId}
            onChange={(event) => changePattern(event.target.value)}
            disabled={phase !== 'idle'}
            className="w-full rounded-xl border border-purple-400/25 bg-slate-900 px-3 py-2.5 text-white outline-none focus:border-purple-400 disabled:opacity-50"
          >
            {COUNTRY_PATTERNS.map((pattern) => (
              <option key={pattern.id} value={pattern.id}>
                {pattern.flag} {pattern.name}
              </option>
            ))}
          </select>

          <div className="mt-3 flex flex-wrap items-center gap-3">
            <span className="text-slate-400">Colour groups:</span>

            <div className="flex items-center gap-2">
              {getPatternPalette(selectedPattern).map((color, index) => {
                const isIndiaBlue =
                  selectedPattern.id === 'india' &&
                  color === INDIA_BLUE;

                const count = isIndiaBlue
                  ? INDIA_BLUE_RING_COUNT
                  : selectedPattern.id === 'india'
                    ? colorGroupSizes[
                    color === selectedPattern.colors[0]
                      ? 0
                      : color === selectedPattern.colors[1]
                        ? 1
                        : 2
                    ]
                    : colorGroupSizes[index];

                return (
                  <div
                    key={`${selectedPattern.id}-${index}`}
                    className="flex flex-col items-center gap-1"
                    title={`${count} rings`}
                  >
                    <span
                      className="h-5 w-5 rounded-full border border-white/20"
                      style={{
                        backgroundColor: `#${color
                          .toString(16)
                          .padStart(6, '0')}`,
                      }}
                    />
                    <span className="text-[10px] text-slate-500">
                      {count}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <p className="mt-2 text-xs text-slate-500">
            {RING_CAPACITY.totalVisibleRings} total rings, including the outer ring.
            Colours are divided automatically and evenly.
          </p>

          <div className="mt-4 border-t border-slate-700 pt-3">
            <p className="mb-2 font-bold text-white">Sound settings</p>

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
              Reset the simulation to change the colour pattern.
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
          aria-label="Concentric ring expansion simulation"
        />

        {phase !== 'idle' && (
          <div className="pointer-events-none absolute left-1/2 top-4 z-10 -translate-x-1/2 rounded-full border border-purple-400/20 bg-black/60 px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-purple-200">
            {phase === 'complete'
              ? 'Simulation Complete'
              : phase === 'starting'
                ? 'Preparing Simulation'
                : 'Bouncing and Growing'}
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

      {/* SEPARATE COUNTRY FOOTER */}
      {phase !== 'idle' && (
        <div
          className="z-10 flex shrink-0 items-center justify-center gap-3 border-t border-white/5 bg-slate-950/90 px-3 py-3"
          style={{ minHeight: 76 }}
        >
          <span className="text-3xl leading-none">
            {selectedPattern.flag}
          </span>

          <span className="text-xs font-bold tracking-wider text-white">
            {selectedPattern.name}
          </span>

          <div className="flex items-center gap-1.5">
            {getPatternPalette(selectedPattern).map((color, index) => (
              <span
                key={`${selectedPattern.id}-footer-${index}`}
                className="h-3.5 w-3.5 rounded-full border border-white/25 shadow-sm"
                style={{
                  backgroundColor: `#${color
                    .toString(16)
                    .padStart(6, '0')}`,
                }}
                title="Ring colour"
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
