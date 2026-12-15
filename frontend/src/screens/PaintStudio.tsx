/** Paint Studio - automated spray-painting simulation.
 * User picks a shape + a paint pattern, then taps the simulation screen once.
 * The machine runs automatically: loading -> positioning -> spraying -> drying -> showcase.
 * One Three.js renderer/animation loop, fully disposed. No scores, no manual controls.
 *
 * Visual redesign: bright white studio environment, slim nozzles, fixed camera,
 * object is the hero, no obstructive machinery.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { playSound, useAudioScope, isMuted, setMuted, unlockAudio } from '../audio';
import { PatternPainter, PATTERN_DEFS, PATTERN_ORDER, getPattern } from '../games/paint-studio/paintPatterns';
import { OBJECT_DEFS, OBJECT_ORDER, type ObjectType } from '../games/paint-studio/objectGeometries';

type Phase = 'menu' | 'loading' | 'positioning' | 'spraying' | 'drying' | 'showcase';

interface StageState {
  phase: Phase;
  label: string;
  layerIndex: number;
  layerLabel: string;
  nozzleHex: string;
  progress: number;
}

const PHASE_LABELS: Record<Phase, string> = {
  menu: 'Choose',
  loading: 'Loading object',
  positioning: 'Positioning & securing',
  spraying: 'Spraying',
  drying: 'Drying',
  showcase: 'Showcase',
};

interface StudioScene {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  root: THREE.Group;
  objectGroup: THREE.Group;
  holderDisc: THREE.Mesh;
  objectMesh: THREE.Mesh | null;
  objectMat: THREE.MeshPhysicalMaterial | null;
  objectTexture: THREE.CanvasTexture | null;
  patternPainter: PatternPainter | null;
  leftNozzle: THREE.Group;
  rightNozzle: THREE.Group;
  topNozzle: THREE.Group;
  particleSystem: THREE.Points | null;
  mist: THREE.Sprite | null;
  mistMat: THREE.SpriteMaterial | null;
  showcaseGroup: THREE.Group;
  showcasePodium: THREE.Mesh;
  keys: Record<string, unknown>;
};

// --- Minimal studio environment ---
// Bright white studio with soft ambient lighting. No conveyors, rails, cages or gantries.

function createStudioFloor(): THREE.Mesh {
  const floorMat = new THREE.MeshStandardMaterial({ color: 0xf5f5f5, roughness: 0.9, metalness: 0.05 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.02;
  floor.receiveShadow = true;
  return floor;
}

function createSoftHemisphere(): THREE.HemisphereLight {
  return new THREE.HemisphereLight(0xffffff, 0xf0f0f0, 0.9);
}

function createKeyLight(): THREE.DirectionalLight {
  const light = new THREE.DirectionalLight(0xffffff, 1.2);
  light.position.set(-2, 4, 3);
  light.castShadow = true;
  light.shadow.mapSize.set(1024, 1024);
  light.shadow.bias = -0.0002;
  return light;
}

function createRimLight(): THREE.DirectionalLight {
  const light = new THREE.DirectionalLight(0xffffff, 0.45);
  light.position.set(2, 3, -2);
  light.castShadow = false;
  return light;
}

// A slim line nozzle with a small mount and a forward‑firing tip.
function createNozzleAssembly(): THREE.Group {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x333333, metalness: 0.85, roughness: 0.3 });
  const tipMat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.95, roughness: 0.2 });
  // Mount base plate
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.02, 0.12), bodyMat);
  plate.position.y = -0.12;
  group.add(plate);
  // Body tube
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.45, 16), bodyMat);
  body.position.y = 0.1;
  body.castShadow = true;
  group.add(body);
  // Nozzle tip
  const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.04, 0.2, 12), tipMat);
  tip.position.y = -0.12;
  group.add(tip);
  // Small hose stub
  const hose = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.2, 8), bodyMat);
  hose.position.set(0, 0.48, 0);
  hose.rotation.z = 0.3;
  group.add(hose);
  return group;
}

function createParticles(max = 700): THREE.Points {
  const positions = new Float32Array(max * 3);
  const colors = new Float32Array(max * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.PointsMaterial({
    size: 0.08,
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return points;
}

function createMist(): { sprite: THREE.Sprite; mat: THREE.SpriteMaterial } {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const g = canvas.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255,255,255,0.7)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.2)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({
    map: tex, transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.5, 1.5, 1);
  return { sprite, mat };
}

// --- Scene builder ---

function buildScene(canvas: HTMLCanvasElement): StudioScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xfafafa);
  scene.fog = new THREE.Fog(0xfafafa, 20, 50);

  const camera = new THREE.PerspectiveCamera(42, 1.6, 0.1, 100);
  camera.position.set(0, 1.55, 5.4);
  camera.lookAt(0, 0.8, 0);

  // Lights: soft studio fill
  const hemi = createSoftHemisphere();
  scene.add(hemi);
  const key = createKeyLight();
  scene.add(key);
  const rim = createRimLight();
  scene.add(rim);

  const root = new THREE.Group();
  scene.add(root);

  // Seamless white studio floor
  const floor = createStudioFloor();
  root.add(floor);

  // Object group centred, on the floor
  const objectGroup = new THREE.Group();
  objectGroup.position.set(0, 0.06, 0);
  root.add(objectGroup);

  // Small, discreet holder disc under the object (top surface at y ≈ 0)
  const holderDisc = new THREE.Mesh(
    new THREE.CylinderGeometry(0.38, 0.44, 0.06, 24),
    new THREE.MeshStandardMaterial({ color: 0x333333, metalness: 0.9, roughness: 0.4 }),
  );
  holderDisc.position.y = -0.03;
  holderDisc.castShadow = true;
  holderDisc.receiveShadow = true;
  objectGroup.add(holderDisc);

  // Nozzles: 2 at sides, 1 centred above, all with compact mounts
  const leftNozzle = createNozzleAssembly();
  leftNozzle.position.set(-1.15, 1.05, 0.45);
  leftNozzle.rotation.z = 0.3;
  root.add(leftNozzle);

  const rightNozzle = createNozzleAssembly();
  rightNozzle.position.set(1.15, 1.05, 0.45);
  rightNozzle.rotation.z = -0.3;
  root.add(rightNozzle);

  const topNozzle = createNozzleAssembly();
  topNozzle.position.set(0, 1.95, 0.35);
  topNozzle.rotation.z = 0.1;
  root.add(topNozzle);

  // Paint particles + mist
  const particleSystem = createParticles();
  root.add(particleSystem);
  const { sprite: mist, mat: mistMat } = createMist();
  mist.position.set(0, 0.7, 0);
  root.add(mist);

  // Showcase podium on the right, subtle
  const showcaseGroup = new THREE.Group();
  const podiumMat = new THREE.MeshStandardMaterial({ color: 0xeeeeee, roughness: 0.8, metalness: 0.1 });
  const podium = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.8, 0.2, 24), podiumMat);
  podium.position.y = -0.1;
  podium.castShadow = true;
  podium.receiveShadow = true;
  showcaseGroup.add(podium);
  const podiumTop = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.04, 24), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.2 }));
  podiumTop.position.y = -0.05;
  showcaseGroup.add(podiumTop);
  showcaseGroup.position.set(0, 0.06, 0);
  showcaseGroup.visible = false;
  root.add(showcaseGroup);

  return {
    renderer,
    scene,
    camera,
    root,
    objectGroup,
    holderDisc,
    objectMesh: null,
    objectMat: null,
    objectTexture: null,
    patternPainter: null,
    leftNozzle,
    rightNozzle,
    topNozzle,
    particleSystem,
    mist,
    mistMat,
    showcaseGroup,
    showcasePodium: podium,
    keys: {},
  };
}

function disposeScene(studio: StudioScene): void {
  studio.scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Sprite) {
      const geo = (obj as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
      geo?.dispose();
      const mat = (obj as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => { (m as THREE.MeshStandardMaterial).map?.dispose?.(); m.dispose(); });
      else if (mat) { (mat as THREE.MeshStandardMaterial).map?.dispose?.(); mat.dispose(); }
    }
  });
  studio.objectTexture?.dispose();
  studio.patternPainter?.dispose();
  studio.renderer.dispose();
}

export function PaintStudioScreen({ onExit }: { onExit: () => void; sessionId?: string }) {
  useAudioScope();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const studioRef = useRef<StudioScene | null>(null);
  const rafRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const soundStateRef = useRef<{ lastConveyor: number; lastSpray: number; lastHolder: number; lastFan: number }>({ lastConveyor: 0, lastSpray: 0, lastHolder: 0, lastFan: 0 });

  const [selectedObject, setSelectedObject] = useState<ObjectType>('sphere');
  const [selectedPattern, setSelectedPattern] = useState<string>('orange_blue');
  const [phase, setPhase] = useState<Phase>('menu');
  const [stage, setStage] = useState<StageState>({
    phase: 'menu', label: PHASE_LABELS.menu, layerIndex: -1, layerLabel: '', nozzleHex: '#ffffff', progress: 0,
  });
  const [mutedState, setMutedState] = useState<boolean>(() => isMuted());
  const [showSettings, setShowSettings] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const patternDef = useMemo(() => getPattern(selectedPattern), [selectedPattern]);
  const objectDef = useMemo(() => OBJECT_DEFS[selectedObject], [selectedObject]);

  const totalSprayLayers = patternDef.layers.length;

  // Per-layer tracking: which layer the painter has begun (-1 = none/reset)
  const lastLayerRef = useRef<number>(-1);
  // Tracks the end-of-spray finish marker
  const sprayEndRef = useRef<number>(-1);
  // Tracks the current stage state for sound sync
  const stageRef = useRef<StageState>({
    phase: 'menu', label: PHASE_LABELS.menu, layerIndex: -1, layerLabel: '', nozzleHex: '#ffffff', progress: 0,
  });

  const getLayerIndexAt = useCallback((elapsed: number): number => {
    const loadingEnd = 2000;
    const positioningEnd = 4500;
    if (elapsed < loadingEnd) return -1;
    if (elapsed < positioningEnd) return -1;
    const sprayElapsed = elapsed - positioningEnd;
    const idx = Math.floor(sprayElapsed / 2200);
    return Math.min(idx, totalSprayLayers - 1);
  }, [totalSprayLayers]);

  const getSprayProgressAt = useCallback((elapsed: number): number => {
    const positioningEnd = 4500;
    const sprayElapsed = elapsed - positioningEnd;
    const within = (sprayElapsed % 2200) / 2200;
    return Math.min(1, within);
  }, []);

  const getPhaseAt = useCallback((elapsed: number): Phase => {
    const loadingEnd = 2000;
    const positioningEnd = 4500;
    const sprayEnd = positioningEnd + 2200 * totalSprayLayers;
    const dryingEnd = sprayEnd + 3000;
    if (phase === 'menu') return 'menu';
    if (elapsed < loadingEnd) return 'loading';
    if (elapsed < positioningEnd) return 'positioning';
    if (elapsed < sprayEnd) return 'spraying';
    if (elapsed < dryingEnd) return 'drying';
    return 'showcase';
  }, [phase, totalSprayLayers]);

  const buildObjectMesh = useCallback((studio: StudioScene, objectType: ObjectType, patternId: string) => {
    const def = OBJECT_DEFS[objectType];
    const pattern = getPattern(patternId);

    // Clean previous
    if (studio.objectMesh) {
      studio.objectGroup.remove(studio.objectMesh);
      studio.objectMesh.geometry.dispose();
      (studio.objectMesh.material as THREE.Material).dispose();
      studio.objectMesh = null;
    }
    if (studio.objectTexture) {
      studio.objectTexture.dispose();
      studio.objectTexture = null;
    }
    if (studio.patternPainter) {
      studio.patternPainter.dispose();
      studio.patternPainter = null;
    }

    const painter = new PatternPainter(pattern);
    painter.beginLayer(0);
    painter.applyProgress(0);
    studio.patternPainter = painter;

    const texture = new THREE.CanvasTexture(painter.canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.anisotropy = 8;
    studio.objectTexture = texture;

    const mat = new THREE.MeshPhysicalMaterial({
      map: texture,
      roughness: pattern.finish.roughness,
      metalness: pattern.finish.metalness,
      clearcoat: pattern.finish.clearcoat,
      clearcoatRoughness: 0.25,
    });
    studio.objectMat = mat;

    const geo = def.build() as THREE.BufferGeometry;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    // Normalise height and sit on the holder disc
    geo.computeBoundingBox();
    const bbox = geo.boundingBox!;
    const h = bbox.max.y - bbox.min.y;
    const desiredH = def.paintHeight;
    const scale = desiredH / (h || 1);
    mesh.scale.setScalar(scale);
    // The scaled bbox is centred at 0, so the bottom sits at -desiredH/2.
    // Shift up so the base rests on the spinner disc top (disc centre -0.38, height 0.08, so its top surface is at -0.34 in holder local space;
    // objectGroup shares the holder origin).
    mesh.position.y = -bbox.min.y * scale;

    studio.objectGroup.add(mesh);
    studio.objectMesh = mesh;
    return mesh;
  }, []);

  const initScene = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const studio = buildScene(canvas);
      studioRef.current = studio;
      buildObjectMesh(studio, selectedObject, selectedPattern);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'WebGL unavailable. Paint Studio needs WebGL.');
    }
  }, [buildObjectMesh, selectedObject, selectedPattern]);

  // Initialise scene once on mount / when object or pattern changes while in menu
  useEffect(() => {
    if (!studioRef.current) { initScene(); }
    return () => {
      if (studioRef.current) {
        disposeScene(studioRef.current);
        studioRef.current = null;
      }
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Rebuild object mesh when selection changes (only in menu phase)
  useEffect(() => {
    const studio = studioRef.current;
    if (!studio || phase !== 'menu') return;
    buildObjectMesh(studio, selectedObject, selectedPattern);
  }, [selectedObject, selectedPattern, phase, buildObjectMesh]);

  const setStageAndPhase = useCallback((s: StageState) => {
    // Only update if something actually changed
    setStage((prev) => {
      if (prev.phase === s.phase && prev.layerIndex === s.layerIndex && Math.abs(prev.progress - s.progress) < 0.02) return prev;
      return s;
    });
    setPhase((prev) => (prev === s.phase ? prev : s.phase));
  }, []);

  const handleSelectObject = (id: ObjectType) => { setSelectedObject(id); };
  const handleSelectPattern = (id: string) => { setSelectedPattern(id); };

  const handleStart = useCallback(() => {
    unlockAudio();
    startTimeRef.current = performance.now();
    stageRef.current = {
      phase: 'loading', label: PHASE_LABELS.loading, layerIndex: -1, layerLabel: '', nozzleHex: '#ffffff', progress: 0,
    };
    setStage(stageRef.current);
    setPhase('loading');
    lastLayerRef.current = -1;

    const studio = studioRef.current;
    if (studio?.patternPainter) {
      studio.patternPainter.reset();
      studio.patternPainter.beginLayer(0);
      lastLayerRef.current = 0;
      if (studio.objectTexture) studio.objectTexture.needsUpdate = true;
    }
  }, []);

  const handleResetToMenu = useCallback(() => {
    startTimeRef.current = 0;
    stageRef.current = {
      phase: 'menu', label: PHASE_LABELS.menu, layerIndex: -1, layerLabel: '', nozzleHex: '#ffffff', progress: 0,
    };
    setStage(stageRef.current);
    setPhase('menu');
    lastLayerRef.current = -1;
    const studio = studioRef.current;
    if (studio?.patternPainter) {
      studio.patternPainter.reset();
      studio.patternPainter.beginLayer(0);
      if (studio.objectTexture) studio.objectTexture.needsUpdate = true;
    }
    if (studio) {
      studio.objectGroup.position.set(0, 0.06, 0);
      studio.objectGroup.rotation.set(0, 0, 0);
      studio.showcaseGroup.visible = false;
    }
  }, []);

  const toggleMute = () => {
    const next = !mutedState;
    setMutedState(next);
    setMuted(next);
  };

  // Main animation loop
  useEffect(() => {
    const studio = studioRef.current;
    if (!studio) return;

    let lastTime = performance.now();
    const particleData: { pos: THREE.Vector3; vel: THREE.Vector3; life: number }[] = [];
    const MAX_PARTICLES = 700;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      particleData.push({ pos: new THREE.Vector3(0, -10, 0), vel: new THREE.Vector3(), life: 0 });
    }
    let particleIndex = 0;

    const loop = () => {
      rafRef.current = requestAnimationFrame(loop);
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const studioCurrent = studioRef.current;
      if (!studioCurrent) return;

      // Resize handling
      const canvas = canvasRef.current;
      if (canvas) {
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (w > 0 && h > 0) {
          const dw = Math.floor(w * Math.min(window.devicePixelRatio || 1, 2));
          const dh = Math.floor(h * Math.min(window.devicePixelRatio || 1, 2));
          if (canvas.width !== dw || canvas.height !== dh) {
            studioCurrent.renderer.setSize(w, h, false);
            studioCurrent.camera.aspect = w / h;
            studioCurrent.camera.updateProjectionMatrix();
          }
        }
      }

      const currentPhase = stageRef.current.phase;
      const elapsed = startTimeRef.current ? now - startTimeRef.current : 0;

      // --- Sounds (throttled, stage-synced) ---
      const s = soundStateRef.current;
      if (currentPhase === 'loading') {
        if (now - s.lastConveyor > 700) { playSound('sprayConveyor'); s.lastConveyor = now; }
      } else if (currentPhase === 'positioning') {
        if (now - s.lastSpray > 900) { playSound('sprayPositioner'); s.lastSpray = now; }
        if (now - s.lastHolder > 800) { playSound('sprayHolder'); s.lastHolder = now; }
      } else if (currentPhase === 'spraying') {
        if (now - s.lastSpray > 650) { playSound('sprayGun'); s.lastSpray = now; }
        if (now - s.lastHolder > 900) { playSound('sprayHolder'); s.lastHolder = now; }
      } else if (currentPhase === 'drying') {
        if (now - s.lastFan > 700) { playSound('sprayFan'); s.lastFan = now; }
      } else if (currentPhase === 'showcase') {
        if (now - s.lastConveyor > 900) { playSound('sprayConveyor'); s.lastConveyor = now; }
      }

      // --- Phase / stage progression ---
      if (currentPhase !== 'menu') {
        const ph = getPhaseAt(elapsed);
        const layerIdx = ph === 'spraying' ? getLayerIndexAt(elapsed) : -1;
        const sprayProg = ph === 'spraying' ? getSprayProgressAt(elapsed) : 0;
        const activeLayer = layerIdx >= 0 ? patternDef.layers[layerIdx] : null;

        let label = PHASE_LABELS[ph];
        if (ph === 'spraying' && activeLayer) label = `Spraying ${activeLayer.label}`;
        if (ph === 'drying') label = 'Drying finished coat';

        setStageAndPhase({
          phase: ph, label, layerIndex: layerIdx, layerLabel: activeLayer?.label ?? '',
          nozzleHex: activeLayer?.hex ?? '#ffffff',
          progress: ph === 'spraying' ? sprayProg : ph === 'showcase' || ph === 'drying' ? 1 : 0,
        });

        // Paint reveal: begin each colour layer exactly once as it activates,
        // then accumulate it progressively while its nozzle sprays.
        if (ph === 'spraying' && layerIdx >= 0 && studioCurrent.patternPainter) {
          const painter = studioCurrent.patternPainter;
          if (lastLayerRef.current !== layerIdx) {
            lastLayerRef.current = layerIdx;
            painter.beginLayer(layerIdx);
            painter.applyProgress(0);
            if (studioCurrent.objectTexture) studioCurrent.objectTexture.needsUpdate = true;
          }
          if (painter.applyProgress(sprayProg) && studioCurrent.objectTexture) {
            studioCurrent.objectTexture.needsUpdate = true;
          }
        } else if (ph === 'drying' && studioCurrent.patternPainter) {
          // Finish the final layer exactly once at the end of spraying.
          if (sprayEndRef.current !== -2) {
            sprayEndRef.current = -2;
            studioCurrent.patternPainter.applyProgress(1);
            if (studioCurrent.objectTexture) studioCurrent.objectTexture.needsUpdate = true;
          }
        }

        // Fixed cinematic camera - object is the hero, no moves or zoom
        const cam = studioCurrent.camera;
        cam.position.set(0, 1.55, 5.4);
        cam.lookAt(0, 0.8, 0);

        // --- Animation per phase ---

        // Spraying: rotating object, sequential nozzles, particles + mist, paint reveals per layer
        if (ph === 'spraying') {
          studioCurrent.objectGroup.rotation.y += dt * 1.1;

          const nozzleHex = activeLayer?.hex ?? '#ffffff';
          const layerElapsed = (elapsed - 4500) % 2200;
          const inBurst = layerElapsed < 2100;

          if (inBurst) {
            // Alternate left/top/right nozzles by time slice
            const slice = Math.floor(((elapsed - 4500) / 2200) * 3) % 3;
            let from = new THREE.Vector3(-1.15, 1.05, 0.45);
            let nozzleObj: THREE.Object3D = studioCurrent.leftNozzle;
            if (slice === 1) {
              from = new THREE.Vector3(0, 1.9, 0.35);
              nozzleObj = studioCurrent.topNozzle;
            } else if (slice === 2) {
              from = new THREE.Vector3(1.15, 1.05, 0.45);
              nozzleObj = studioCurrent.rightNozzle;
            }
                        void nozzleObj; // disabled for clean white studio look
            // Simple particle emit for this slice
            if (studioCurrent.particleSystem) {
              const pAttr = studioCurrent.particleSystem.geometry.getAttribute('position') as THREE.BufferAttribute;
              const cAttr = studioCurrent.particleSystem.geometry.getAttribute('color') as THREE.BufferAttribute;
              for (let n = 0; n < 6; n++) {
                const p = particleData[particleIndex];
                p.pos.copy(from);
                p.pos.x += (Math.random() - 0.5) * 0.1;
                p.pos.y += (Math.random() - 0.5) * 0.1;
                p.pos.z += (Math.random() - 0.5) * 0.1;
                const dir = new THREE.Vector3().subVectors(new THREE.Vector3(0, 0.65, 0), from).normalize();
                p.vel.copy(dir).multiplyScalar(2.4 + Math.random() * 0.8);
                p.pos.z += (Math.random() - 0.5) * 0.2;
                p.life = 0.4 + Math.random() * 0.2;
                pAttr.setXYZ(particleIndex, p.pos.x, p.pos.y, p.pos.z);
                const col = new THREE.Color(nozzleHex);
                cAttr.setXYZ(particleIndex, col.r, col.g, col.b);
                particleIndex = (particleIndex + 1) % MAX_PARTICLES;
              }
              pAttr.needsUpdate = true;
              cAttr.needsUpdate = true;
            }
            const mistMat = studioCurrent.mistMat;
            if (mistMat) {
              mistMat.opacity = Math.max(mistMat.opacity, 0.3);
              mistMat.color.set(nozzleHex);
            }
            if (studioCurrent.mist) {
              studioCurrent.mist.position.set(0, 0.75, 0);
            }
          } else {
            // fade particles/mist after burst
            if (studioCurrent.particleSystem) {
              const pAttr = studioCurrent.particleSystem.geometry.getAttribute('position') as THREE.BufferAttribute;
              for (let i = 0; i < MAX_PARTICLES; i++) {
                const p = particleData[i];
                if (p.life <= 0) continue;
                p.life -= dt;
                p.vel.y -= dt * 1.2;
                p.pos.addScaledVector(p.vel, dt);
                if (p.life <= 0) p.pos.set(0, -10, 0);
                pAttr.setXYZ(i, p.pos.x, p.pos.y, p.pos.z);
              }
              pAttr.needsUpdate = true;
            }
            const mistMat = studioCurrent.mistMat;
        if (mistMat) mistMat.opacity = Math.max(0, mistMat.opacity - dt * 2);
            if (studioCurrent.mist) studioCurrent.mist.position.set(0, 0.7, 0);
          }
        } else {
          // fade particles/mist when not spraying
          if (studioCurrent.particleSystem) {
            const pAttr = studioCurrent.particleSystem.geometry.getAttribute('position') as THREE.BufferAttribute;
            for (let i = 0; i < MAX_PARTICLES; i++) {
              const p = particleData[i];
              if (p.life <= 0) continue;
              p.life -= dt;
              p.vel.y -= dt * 1.2;
              p.pos.addScaledVector(p.vel, dt);
              if (p.life <= 0) p.pos.set(0, -10, 0);
              pAttr.setXYZ(i, p.pos.x, p.pos.y, p.pos.z);
            }
            pAttr.needsUpdate = true;
          }
          const mistMat = studioCurrent.mistMat;
        if (mistMat) mistMat.opacity = Math.max(0, mistMat.opacity - dt * 2);
          if (studioCurrent.mist) studioCurrent.mist.position.set(0, 0.7, 0);
        }

        // Drying: object stays centred on turntable, gentle rotation
        if (ph === 'drying') {
          studioCurrent.objectGroup.position.set(0, 0.06, 0);
          studioCurrent.objectGroup.rotation.y += dt * 0.35;
        }

        // Showcase: completed object rotates slowly, centred on clean pedestal
        if (ph === 'showcase') {
          studioCurrent.showcaseGroup.visible = true;
          studioCurrent.objectGroup.position.set(0, 0.06, 0);
          studioCurrent.objectGroup.rotation.y += dt * 0.45;
        } else {
          studioCurrent.showcaseGroup.visible = false;
        }

        // Gloss finish ramps up during drying/showcase
        if (studioCurrent.objectMat) {
          const mat = studioCurrent.objectMat;
          if (ph === 'drying') {
            mat.clearcoat = Math.min(patternDef.finish.clearcoat, mat.clearcoat + dt * 0.15);
            mat.roughness = Math.max(patternDef.finish.roughness, mat.roughness - dt * 0.03);
          }
        }

        // Update particle physics (remaining particles)
        if (studioCurrent.particleSystem) {
          const pAttr = studioCurrent.particleSystem.geometry.getAttribute('position') as THREE.BufferAttribute;
          for (let i = 0; i < MAX_PARTICLES; i++) {
            const p = particleData[i];
            if (p.life <= 0) continue;
            p.life -= dt;
            p.vel.y -= dt * 1.4;
            p.pos.addScaledVector(p.vel, dt);
            if (p.life <= 0) p.pos.set(0, -10, 0);
            pAttr.setXYZ(i, p.pos.x, p.pos.y, p.pos.z);
          }
          pAttr.needsUpdate = true;
        }
      } else {
        // Menu idle: slow turntable of the white object
        const grp = studioCurrent.objectGroup;
        grp.rotation.y += dt * 0.3;
        if (studioCurrent.holderDisc) studioCurrent.holderDisc.rotation.y += dt * 0.3;
        grp.position.x = 0;
        grp.position.y = 0.06;
      }

      studioCurrent.renderer.render(studioCurrent.scene, studioCurrent.camera);
    };

    loop();

    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [getLayerIndexAt, getPhaseAt, getSprayProgressAt, patternDef, setStageAndPhase, totalSprayLayers]);

  // Scene / pattern selected, menu overlay
  const pattern = patternDef;

  const handleCanvasClick = () => {
    if (phase !== 'menu') return;
    handleStart();
  };

  return (
    <div className="flex min-w-0 flex-col overflow-hidden" style={{ height: 'calc(100dvh - 112px)', minHeight: 560, background: '#0a0e1a' }}>
      <div className="flex shrink-0 items-center justify-between px-3 py-2" style={{ background: 'rgba(10,14,26,0.85)' }}>
        <button
          onClick={() => { handleResetToMenu(); onExit(); }}
          className="rounded-xl bg-panel px-3 py-1.5 text-sm font-semibold text-slate-200 active:scale-95"
          aria-label="Back to games"
        >
          ← Games
        </button>
        <h1 className="text-lg font-black tracking-wide text-white">PAINT STUDIO</h1>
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
            {mutedState ? '🔇 Off' : '🔊 On'}
          </button>
        </div>
      </div>

      {showSettings && (
        <div className="shrink-0 border-b border-slate-700 bg-slate-950/95 px-4 py-3 text-sm text-slate-300">
          <p className="font-bold text-white">Sound</p>
          <p className="mt-1">Machine sounds follow the existing BrainRush volume and mute settings.</p>
          <label className="mt-2 flex items-center gap-2">
            <input type="checkbox" checked={!mutedState} onChange={toggleMute} /> Sound on
          </label>
        </div>
      )}

      <div className="relative min-h-[400px] w-full flex-1 overflow-hidden" onClick={handleCanvasClick} role="button" tabIndex={0} aria-label="Paint chamber">
        <canvas
          ref={canvasRef}
          className="absolute inset-0 block h-full w-full"
          style={{ touchAction: 'none' }}
          aria-label="Industrial spray-painting chamber"
        />

        {error && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/90 p-6 text-center text-sm text-red-200">
            <div>
              <p className="font-bold">3D view unavailable</p>
              <p className="mt-1">{error} Try a browser with WebGL enabled.</p>
            </div>
          </div>
        )}

        {/* Status strip */}
        {phase !== 'menu' && (
          <div className="pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2 rounded-full bg-black/60 px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-amber-200">
            {stage.label}
            {stage.layerLabel && stage.phase === 'spraying' && (
              <span className="normal-case text-slate-300"> · {stage.layerIndex + 1}/{totalSprayLayers}: {stage.layerLabel}</span>
            )}
            <span className="ml-2 text-slate-400 normal-case">{pattern.name} · {objectDef.name}</span>
          </div>
        )}

        {phase === 'menu' && (
          <div className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-black/60 px-4 py-1.5 text-xs font-semibold text-slate-200">
            White {objectDef.name.toLowerCase()} ready — pick a pattern, then tap to start
          </div>
        )}

        {/* Menu overlay: object + pattern selection (no other controls) */}
        {phase === 'menu' && (
          <div className="absolute inset-0 z-10 overflow-y-auto bg-slate-950/70 p-3" role="dialog" aria-label="Select object and pattern">
            <div className="mx-auto max-w-md">
              <h2 className="mb-1 text-center text-xl font-black text-white">Choose an object</h2>
              <p className="mb-3 text-center text-sm text-slate-400">A plain white object enters the studio. Pick its shape.</p>
              <div className="space-y-2">
                {OBJECT_ORDER.map((id) => {
                  const o = OBJECT_DEFS[id];
                  const active = id === selectedObject;
                  return (
                    <button
                      key={id}
                      onClick={(e) => { e.stopPropagation(); handleSelectObject(id); }}
                      aria-pressed={active}
                      className={`w-full rounded-2xl p-3 text-left transition ${active ? 'bg-cyan-500/25 ring-2 ring-cyan-300' : 'bg-panel/90 active:scale-[0.99]'}`}
                    >
                      <span className="flex items-center justify-between">
                        <span className="font-bold text-white">{o.name}{active ? ' ✓' : ''}</span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <h2 className="mb-1 mt-5 text-center text-xl font-black text-white">Choose a pattern</h2>
              <p className="mb-3 text-center text-sm text-slate-400">Each colour is sprayed on in turn until the pattern is complete.</p>
              <div className="grid grid-cols-2 gap-2">
                {PATTERN_ORDER.map((id) => {
                  const p = PATTERN_DEFS[id];
                  const active = id === selectedPattern;
                  return (
                    <button
                      key={id}
                      onClick={(e) => { e.stopPropagation(); handleSelectPattern(id); }}
                      aria-pressed={active}
                      className={`rounded-2xl p-2 text-left transition ${active ? 'bg-cyan-500/25 ring-2 ring-cyan-300' : 'bg-panel/90 active:scale-[0.99]'}`}
                    >
                      <span className="block h-12 w-full rounded-xl" style={{ background: p.swatch }} aria-hidden />
                      <span className="mt-1.5 block text-xs font-bold leading-tight text-white">{p.name}</span>
                    </button>
                  );
                })}
              </div>

              <p className="mt-3 text-center text-sm font-semibold text-cyan-200">
                Selected: {objectDef.name} · {pattern.name}
              </p>
              <button
                onClick={(e) => { e.stopPropagation(); handleStart(); }}
                className="mt-3 w-full rounded-2xl bg-gradient-to-r from-amber-500 to-orange-600 py-3 text-base font-black text-slate-950 active:scale-[0.98]"
              >
                ▶ Start simulation
              </button>
              <p className="mt-2 text-center text-[11px] text-slate-500">Or tap the chamber. The machine runs by itself.</p>
            </div>
          </div>
        )}

        {/* Layer progress dots while spraying */}
        {phase === 'spraying' && (
          <div className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/60 px-3 py-1.5">
            {pattern.layers.map((l, i) => (
              <span
                key={l.label + i}
                className="h-2.5 w-2.5 rounded-full ring-1 ring-white/30"
                style={{
                  background: l.hex,
                  opacity: i < stage.layerIndex ? 1 : i === stage.layerIndex ? 0.45 + stage.progress * 0.55 : 0.25,
                }}
                title={l.label}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}