/** Paint Studio - automated industrial spray-painting simulation.
 *
 *  User picks a shape + a paint pattern, then taps the simulation screen
 *  once. The machine then runs by itself: conveyor load -> positioning
 *  holder -> sequential nozzle spraying (real progressive texture painting
 *  on the 3D surface) -> drying -> conveyor exit -> rotating showcase.
 *  One Three.js renderer/animation loop, fully disposed. No scores,
 *  no manual controls, no other input.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { playSound, useAudioScope, isMuted, setMuted, unlockAudio } from '../audio';
import {
  PatternPainter,
  PATTERN_DEFS,
  PATTERN_ORDER,
  getPattern,
} from '../games/paint-studio/paintPatterns';
import {
  OBJECT_DEFS,
  OBJECT_ORDER,
  type ObjectType,
} from '../games/paint-studio/objectGeometries';

type Phase =
  | 'menu'
  | 'loading'
  | 'positioning'
  | 'spraying'
  | 'drying'
  | 'showcase';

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
  conveyorBelt: THREE.Mesh;
  rollers: THREE.Mesh[];
  beltStripes: THREE.Mesh[];
  chamberFrame: THREE.Group;
  holder: THREE.Group;
  rollerDisc: THREE.Mesh;
  beltClamp: THREE.Mesh;
  objectGroup: THREE.Group;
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
  dryingFan: THREE.Group;
  fanBlades: THREE.Group;
  fanRunning: boolean;
  showcaseGroup: THREE.Group;
  showcasePodium: THREE.Mesh;
  fanRing: THREE.Mesh;
  keys: Record<string, unknown>;
}

function createConveyorBelt(): THREE.Mesh {
  const beltMat = new THREE.MeshStandardMaterial({ color: 0x1c1f24, roughness: 0.85, metalness: 0.2 });
  const geom = new THREE.BoxGeometry(7.2, 0.05, 1.35);
  const belt = new THREE.Mesh(geom, beltMat);
  belt.receiveShadow = true;
  return belt;
}

function createConveyorRollers(rollerMat: THREE.Material): THREE.Mesh[] {
  const rollers: THREE.Mesh[] = [];
  for (let i = 0; i < 7; i++) {
    const geom = new THREE.CylinderGeometry(0.09, 0.09, 1.5, 20);
    const roller = new THREE.Mesh(geom, rollerMat);
    roller.position.set(-3 + i, -0.06, 0);
    roller.rotation.x = Math.PI / 2;
    rollers.push(roller);
  }
  return rollers;
}

function createBeltStripes(): THREE.Mesh[] {
  const stripeMat = new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.7, metalness: 0.3 });
  const stripes: THREE.Mesh[] = [];
  for (let i = 0; i < 9; i++) {
    const geom = new THREE.BoxGeometry(0.04, 0.012, 1.32);
    const stripe = new THREE.Mesh(geom, stripeMat);
    stripe.position.set(-3.2 + i * 0.8, 0.028, 0);
    stripes.push(stripe);
  }
  return stripes;
}

function createSideRails(): THREE.Group {
  const group = new THREE.Group();
  const railMat = new THREE.MeshStandardMaterial({ color: 0x9aa3ae, metalness: 0.95, roughness: 0.28 });
  const railGeom = new THREE.BoxGeometry(7.4, 0.08, 0.08);
  for (const z of [-0.72, 0.72]) {
    const rail = new THREE.Mesh(railGeom, railMat);
    rail.position.set(0, 0.12, z);
    rail.castShadow = false;
    group.add(rail);
  }
  return group;
}

function createChamberFrame(): THREE.Group {
  const group = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x4a515a, metalness: 0.85, roughness: 0.42 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x2e343c, metalness: 0.6, roughness: 0.55 });
  const addBeam = (
    w: number, h: number, d: number,
    x: number, y: number, z: number,
    mat: THREE.Material = frameMat,
  ) => {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    beam.position.set(x, y, z);
    beam.castShadow = true;
    beam.receiveShadow = true;
    group.add(beam);
    return beam;
  };

  // Corner posts
  addBeam(0.14, 2.7, 0.14, -2.5, 1.35, -1.4);
  addBeam(0.14, 2.7, 0.14, 2.5, 1.35, -1.4);
  addBeam(0.14, 2.7, 0.14, -2.5, 1.35, 1.4);
  addBeam(0.14, 2.7, 0.14, 2.5, 1.35, 1.4);
  // Top beams
  addBeam(5.1, 0.16, 0.16, 0, 2.72, -1.4);
  addBeam(5.1, 0.16, 0.16, 0, 2.72, 1.4);
  addBeam(0.16, 0.16, 2.9, -2.5, 2.72, 0);
  addBeam(0.16, 0.16, 2.9, 2.5, 2.72, 0);
  // Mid beams with vents
  addBeam(5.1, 0.1, 0.1, 0, 2.0, -1.4, darkMat);

  // Roof panel with translucent strip
  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(5.0, 0.04, 2.8),
    new THREE.MeshStandardMaterial({ color: 0x363d46, metalness: 0.5, roughness: 0.6 }),
  );
  roof.position.set(0, 2.78, 0);
  roof.receiveShadow = true;
  group.add(roof);
  const roofStrip = new THREE.Mesh(
    new THREE.BoxGeometry(2.4, 0.02, 0.6),
    new THREE.MeshStandardMaterial({
      color: 0xcfe6ff, metalness: 0.1, roughness: 0.15,
      transparent: true, opacity: 0.28,
    }),
  );
  roofStrip.position.set(0, 2.81, 0);
  group.add(roofStrip);

  // Back glass panel (transparent, so the spray is visible from the front)
  const backGlass = new THREE.Mesh(
    new THREE.PlaneGeometry(5.0, 2.7),
    new THREE.MeshStandardMaterial({
      color: 0xaebfd0, metalness: 0.05, roughness: 0.08,
      transparent: true, opacity: 0.12, side: THREE.DoubleSide,
    }),
  );
  backGlass.position.set(0, 1.35, -1.4);
  group.add(backGlass);

  // Side glass panels
  for (const x of [-2.5, 2.5]) {
    const sideGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(2.8, 2.7),
      new THREE.MeshStandardMaterial({
        color: 0xaebfd0, metalness: 0.05, roughness: 0.08,
        transparent: true, opacity: 0.12, side: THREE.DoubleSide,
      }),
    );
    sideGlass.position.set(x, 1.35, 0);
    sideGlass.rotation.y = Math.PI / 2;
    group.add(sideGlass);
  }

  // Front-left gantry with hazard stripe
  const gantry = new THREE.Group();
  const gantryMat = new THREE.MeshStandardMaterial({ color: 0xf5b301, metalness: 0.3, roughness: 0.5 });
  const gantryBeam = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.18, 0.12), gantryMat);
  gantryBeam.position.set(0, 0, 0);
  gantry.add(gantryBeam);
  const gantryPost = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.7, 0.12), frameMat);
  gantryPost.position.set(-1.2, -1.35, 0);
  gantry.add(gantryPost);
  const gantryPost2 = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.7, 0.12), frameMat);
  gantryPost2.position.set(1.2, -1.35, 0);
  gantry.add(gantryPost2);
  gantry.position.set(-1.3, 2.55, 1.4);
  group.add(gantry);

  return group;
}

function createHolder(): THREE.Group {
  const group = new THREE.Group();
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x8b949e, metalness: 0.92, roughness: 0.3 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x3a4048, metalness: 0.7, roughness: 0.45 });

  // Base block
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.14, 0.8), darkMat);
  base.position.y = -0.5;
  base.castShadow = true;
  base.receiveShadow = true;
  group.add(base);

  // Upright supports (either side of the object)
  for (const x of [-0.52, 0.52]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.0, 0.08), metalMat);
    post.position.set(x, 0.0, 0);
    post.castShadow = true;
    group.add(post);
  }

  // Top crossbar
  const crossbar = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.1, 0.1), metalMat);
  crossbar.position.y = 0.55;
  group.add(crossbar);

  // Spinner disc (the object sits on this and rotates)
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.08, 32), metalMat);
  disc.position.y = -0.38;
  disc.castShadow = true;
  disc.receiveShadow = true;
  disc.name = 'spinnerDisc';
  group.add(disc);

  // Clamps that close onto the object sides
  for (const x of [-0.34, 0.34]) {
    const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.22, 0.3), darkMat);
    clamp.position.set(x, 0.05, 0);
    clamp.castShadow = true;
    clamp.name = x < 0 ? 'clampL' : 'clampR';
    group.add(clamp);
    const pad = new THREE.Mesh(
      new THREE.BoxGeometry(0.03, 0.18, 0.26),
      new THREE.MeshStandardMaterial({ color: 0x1c1f24, roughness: 0.9 }),
    );
    pad.position.set(x < 0 ? 0.045 : -0.045, 0.05, 0);
    clamp.add(pad);
  }

  // Centre hub
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.34, 16), metalMat);
  hub.position.y = 0.45;
  group.add(hub);

  return group;
}

function createNozzleAssembly(): THREE.Group {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x565e68, metalness: 0.9, roughness: 0.32 });
  const tipMat = new THREE.MeshStandardMaterial({ color: 0xd8b046, metalness: 0.95, roughness: 0.25 });

  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.34, 20), bodyMat);
  body.position.y = 0.17;
  body.castShadow = true;
  group.add(body);

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.06, 20), bodyMat);
  collar.position.y = 0.02;
  group.add(collar);

  const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.06, 0.16, 20), tipMat);
  tip.position.y = -0.08;
  group.add(tip);

  // Paint feed hose stub
  const hose = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.3, 12), bodyMat);
  hose.position.set(0, 0.42, 0);
  hose.rotation.z = 0.35;
  group.add(hose);

  return group;
}

function createFan(): { group: THREE.Group; blades: THREE.Group } {
  const group = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x4a515a, metalness: 0.8, roughness: 0.45 });

  // Housing ring
  const housing = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.07, 16, 40), frameMat);
  group.add(housing);
  // Mount
  const mount = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.5, 0.12), frameMat);
  mount.position.y = -0.65;
  mount.castShadow = true;
  group.add(mount);

  // Blades
  const blades = new THREE.Group();
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0x9aa3ae, metalness: 0.9, roughness: 0.3 });
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.12, 20), frameMat);
  hub.rotation.x = Math.PI / 2;
  blades.add(hub);
  for (let i = 0; i < 5; i++) {
    const bladePivot = new THREE.Group();
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.42, 0.02), bladeMat);
    blade.position.y = 0.3;
    blade.rotation.x = 0.5;
    blade.castShadow = true;
    bladePivot.add(blade);
    bladePivot.rotation.z = (i / 5) * Math.PI * 2;
    blades.add(bladePivot);
  }
  group.add(blades);
  return { group, blades };
}

function createParticles(max = 700): THREE.Points {
  const positions = new Float32Array(max * 3);
  const colors = new Float32Array(max * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.PointsMaterial({
    size: 0.055,
    vertexColors: true,
    transparent: true,
    opacity: 0,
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
  grad.addColorStop(0, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.28)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({
    map: tex, transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.7, 1.7, 1);
  return { sprite, mat };
}

function buildScene(canvas: HTMLCanvasElement): StudioScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x14181f);
  scene.fog = new THREE.Fog(0x14181f, 9, 20);

  const camera = new THREE.PerspectiveCamera(42, 1.6, 0.1, 60);
  camera.position.set(0, 2.1, 6.4);
  camera.lookAt(0, 0.95, 0);

  // Lights: hemisphere + key directional with shadows + rim + fill
  const hemi = new THREE.HemisphereLight(0xdfe9f5, 0x2a2f36, 0.75);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xfff2dd, 1.9);
  key.position.set(-3.5, 5.5, 3.5);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -5;
  key.shadow.camera.right = 5;
  key.shadow.camera.top = 5;
  key.shadow.camera.bottom = -3;
  key.shadow.bias = -0.0004;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xbfd9ff, 0.9);
  rim.position.set(2.5, 3, -4);
  scene.add(rim);
  const fill = new THREE.PointLight(0xffd9a0, 0.55, 12);
  fill.position.set(0, 2.2, 2.4);
  scene.add(fill);

  const root = new THREE.Group();
  scene.add(root);

  // Floor
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(16, 16),
    new THREE.MeshStandardMaterial({ color: 0x1f242c, roughness: 0.8, metalness: 0.25 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.68;
  floor.receiveShadow = true;
  root.add(floor);

  // Conveyor: frame, belt, rollers, rails
  const conveyorGroup = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x3d454f, metalness: 0.85, roughness: 0.4 });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(7.8, 0.22, 1.7), frameMat);
  frame.position.y = -0.32;
  frame.castShadow = true;
  frame.receiveShadow = true;
  conveyorGroup.add(frame);
  // Legs
  for (const x of [-3.4, -1.2, 1.2, 3.4]) {
    for (const z of [-0.68, 0.68]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.5, 0.12), frameMat);
      leg.position.set(x, -0.57, z);
      conveyorGroup.add(leg);
    }
  }

  const belt = createConveyorBelt();
  belt.position.y = -0.19;
  conveyorGroup.add(belt);

  const rollerMat = new THREE.MeshStandardMaterial({ color: 0x7c868f, metalness: 0.95, roughness: 0.25 });
  const rollers = createConveyorRollers(rollerMat);
  for (const r of rollers) {
    r.position.y = -0.24;
  }
  rollers.forEach((r) => conveyorGroup.add(r));

  const stripes = createBeltStripes();
  conveyorGroup.add(...stripes);
  conveyorGroup.add(createSideRails());
  conveyorGroup.position.y = -0.1;
  root.add(conveyorGroup);

  // Chamber frame
  const chamberFrame = createChamberFrame();
  root.add(chamberFrame);

  // Control panel box on the frame (decor)
  const panel = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.7, 0.18),
    new THREE.MeshStandardMaterial({ color: 0x22272e, metalness: 0.6, roughness: 0.5 }),
  );
  panel.position.set(2.62, 1.05, 0.9);
  panel.castShadow = true;
  root.add(panel);
  const panelLight = new THREE.Mesh(
    new THREE.CircleGeometry(0.045, 16),
    new THREE.MeshStandardMaterial({ color: 0x34d399, emissive: 0x34d399, emissiveIntensity: 1.2 }),
  );
  panelLight.position.set(2.62, 1.22, 1.0);
  root.add(panelLight);

  // Holder at chamber centre, on the belt line
  const holder = createHolder();
  holder.position.set(0, 0.35, 0);
  root.add(holder);

  const objectGroup = new THREE.Group();
  objectGroup.position.set(0, 0.35, 0);
  root.add(objectGroup);

  // Nozzles: left/right angled in, top straight down
  const leftNozzle = createNozzleAssembly();
  leftNozzle.position.set(-1.45, 1.55, 0);
  leftNozzle.rotation.z = 0.62;
  root.add(leftNozzle);

  const rightNozzle = createNozzleAssembly();
  rightNozzle.position.set(1.45, 1.55, 0);
  rightNozzle.rotation.z = -0.62;
  root.add(rightNozzle);

  const topNozzle = createNozzleAssembly();
  topNozzle.position.set(0, 2.35, 0);
  root.add(topNozzle);

  // Gantry bars the nozzles hang from
  const gantryBarMat = new THREE.MeshStandardMaterial({ color: 0x4a515a, metalness: 0.85, roughness: 0.4 });
  const gantryBar = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.1, 0.1), gantryBarMat);
  gantryBar.position.set(0, 2.5, 0);
  root.add(gantryBar);

  // Paint particles + mist
  const particleSystem = createParticles();
  root.add(particleSystem);
  const { sprite: mist, mat: mistMat } = createMist();
  mist.position.set(0, 0.85, 0);
  root.add(mist);

  // Drying fan at the exit (right)
  const { group: dryingFan, blades: fanBlades } = createFan();
  dryingFan.position.set(3.1, 1.15, 0);
  dryingFan.rotation.y = -Math.PI / 2;
  root.add(dryingFan);
  const fanRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.62, 0.04, 12, 40),
    new THREE.MeshStandardMaterial({ color: 0x4a515a, metalness: 0.8, roughness: 0.45 }),
  );
  fanRing.position.set(3.1, 1.15, 0);
  fanRing.rotation.y = Math.PI / 2;
  root.add(fanRing);

  // Showcase podium on the right
  const showcaseGroup = new THREE.Group();
  const podiumMat = new THREE.MeshStandardMaterial({ color: 0x2c333c, metalness: 0.7, roughness: 0.4 });
  const podium = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.0, 0.28, 36), podiumMat);
  podium.position.y = -0.45;
  podium.castShadow = true;
  podium.receiveShadow = true;
  showcaseGroup.add(podium);
  const podiumTop = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.06, 36), new THREE.MeshStandardMaterial({ color: 0x9aa3ae, metalness: 0.9, roughness: 0.28 }));
  podiumTop.position.y = -0.28;
  showcaseGroup.add(podiumTop);
  showcaseGroup.position.set(3.1, 0.35, 0);
  showcaseGroup.visible = false;
  root.add(showcaseGroup);

  return {
    renderer,
    scene,
    camera,
    root,
    conveyorBelt: belt,
    rollers,
    beltStripes: stripes,
    chamberFrame,
    holder,
    rollerDisc: holder.getObjectByName('spinnerDisc') as THREE.Mesh,
    beltClamp: holder.getObjectByName('clampL') as THREE.Mesh,
    objectGroup,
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
    dryingFan,
    fanBlades,
    fanRunning: false,
    showcaseGroup,
    showcasePodium: podium,
    fanRing,
    keys: {},
  };
}

function disposeScene(studio: StudioScene): void {
  studio.scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Sprite) {
      const geo = (obj as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
      geo?.dispose();
      const mat = (obj as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => {
        (m as THREE.MeshStandardMaterial).map?.dispose?.();
        m.dispose();
      });
      else if (mat) {
        (mat as THREE.MeshStandardMaterial).map?.dispose?.();
        mat.dispose();
      }
    }
  });
  studio.objectTexture?.dispose();
  studio.patternPainter?.dispose();
  studio.renderer.dispose();
}

export function PaintStudioScreen({
  onExit,
}: {
  onExit: () => void;
  sessionId?: string;
}) {
  useAudioScope();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const studioRef = useRef<StudioScene | null>(null);
  const rafRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const soundStateRef = useRef<{
    lastConveyor: number;
    lastSpray: number;
    lastHolder: number;
    lastFan: number;
  }>({ lastConveyor: 0, lastSpray: 0, lastHolder: 0, lastFan: 0 });

  const [selectedObject, setSelectedObject] = useState<ObjectType>('sphere');
  const [selectedPattern, setSelectedPattern] = useState<string>('orange_blue');
  const [phase, setPhase] = useState<Phase>('menu');
  const [stage, setStage] = useState<StageState>({
    phase: 'menu',
    label: PHASE_LABELS.menu,
    layerIndex: -1,
    layerLabel: '',
    nozzleHex: '#ffffff',
    progress: 0,
  });
  const [mutedState, setMutedState] = useState<boolean>(() => isMuted());
  const [showSettings, setShowSettings] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const patternDef = useMemo(() => getPattern(selectedPattern), [selectedPattern]);
  const objectDef = useMemo(() => OBJECT_DEFS[selectedObject], [selectedObject]);

  const totalSprayLayers = patternDef.layers.length;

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

  const stageRef = useRef<StageState>({
    phase: 'menu',
    label: PHASE_LABELS.menu,
    layerIndex: -1,
    layerLabel: '',
    nozzleHex: '#ffffff',
    progress: 0,
  });
  // Which spray layer has been begun in the painter (-1 = none / reset).
  const lastLayerRef = useRef<number>(-1);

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
    // Shift up so the base rests on the spinner disc top (disc centre -0.38,
    // height 0.08, so its top surface is at -0.34 in holder local space;
    // objectGroup shares the holder origin).
    mesh.position.y = desiredH / 2 - 0.34;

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
    if (!studioRef.current) {
      initScene();
    }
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
    stageRef.current = s;
    setStage((prev) => {
      if (
        prev.phase === s.phase &&
        prev.layerIndex === s.layerIndex &&
        Math.abs(prev.progress - s.progress) < 0.02
      ) return prev;
      return s;
    });
    setPhase((prev) => (prev === s.phase ? prev : s.phase));
  }, []);

  const handleSelectObject = (id: ObjectType) => {
    setSelectedObject(id);
  };

  const handleSelectPattern = (id: string) => {
    setSelectedPattern(id);
  };

  const handleStart = useCallback(() => {
    unlockAudio();
    startTimeRef.current = performance.now();
    stageRef.current = {
      phase: 'loading',
      label: PHASE_LABELS.loading,
      layerIndex: -1,
      layerLabel: '',
      nozzleHex: '#ffffff',
      progress: 0,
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
      phase: 'menu',
      label: PHASE_LABELS.menu,
      layerIndex: -1,
      layerLabel: '',
      nozzleHex: '#ffffff',
      progress: 0,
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
      studio.objectGroup.position.set(0, 0.35, 0);
      studio.objectGroup.rotation.set(0, 0, 0);
      studio.showcaseGroup.visible = false;
      studio.fanRunning = false;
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
      particleData.push({
        pos: new THREE.Vector3(0, -10, 0),
        vel: new THREE.Vector3(),
        life: 0,
      });
    }
    let particleIndex = 0;

    const emitParticles = (
      origin: THREE.Vector3,
      target: THREE.Vector3,
      hex: string,
      count: number,
      spread = 0.45,
    ) => {
      const color = new THREE.Color(hex);
      const posAttr = studio.particleSystem!.geometry.getAttribute('position') as THREE.BufferAttribute;
      const colAttr = studio.particleSystem!.geometry.getAttribute('color') as THREE.BufferAttribute;
      for (let n = 0; n < count; n++) {
        const p = particleData[particleIndex];
        p.pos.copy(origin);
        p.pos.x += (Math.random() - 0.5) * 0.08;
        p.pos.y += (Math.random() - 0.5) * 0.08;
        p.pos.z += (Math.random() - 0.5) * 0.08;
        const dir = new THREE.Vector3().subVectors(target, origin).normalize();
        p.vel.copy(dir).multiplyScalar(2.2 + Math.random() * 1.2);
        p.vel.x += (Math.random() - 0.5) * spread;
        p.vel.y += (Math.random() - 0.5) * spread * 0.6;
        p.vel.z += (Math.random() - 0.5) * spread;
        // Slight cone widening mid-flight
        p.life = 0.55 + Math.random() * 0.3;
        posAttr.setXYZ(particleIndex, p.pos.x, p.pos.y, p.pos.z);
        colAttr.setXYZ(particleIndex, color.r, color.g, color.b);
        particleIndex = (particleIndex + 1) % MAX_PARTICLES;
      }
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
    };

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
          phase: ph,
          label,
          layerIndex: layerIdx,
          layerLabel: activeLayer?.label ?? '',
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
          if (lastLayerRef.current !== -2) {
            lastLayerRef.current = -2;
            studioCurrent.patternPainter.applyProgress(1);
            if (studioCurrent.objectTexture) studioCurrent.objectTexture.needsUpdate = true;
          }
        }

        // Camera framing per phase
        const cam = studioCurrent.camera;
        let targetPos = new THREE.Vector3(0, 2.1, 6.4);
        let targetLook = new THREE.Vector3(0, 0.95, 0);
        if (ph === 'loading') {
          targetPos = new THREE.Vector3(-2.2, 1.9, 5.2);
          targetLook = new THREE.Vector3(-0.6, 0.7, 0);
        } else if (ph === 'positioning') {
          targetPos = new THREE.Vector3(0.8, 1.7, 4.6);
          targetLook = new THREE.Vector3(0, 0.85, 0);
        } else if (ph === 'spraying') {
          targetPos = new THREE.Vector3(0, 1.55, 3.9);
          targetLook = new THREE.Vector3(0, 0.9, 0);
        } else if (ph === 'drying') {
          targetPos = new THREE.Vector3(1.8, 1.8, 4.8);
          targetLook = new THREE.Vector3(1.2, 0.9, 0);
        } else if (ph === 'showcase') {
          targetPos = new THREE.Vector3(3.1, 1.7, 4.4);
          targetLook = new THREE.Vector3(3.1, 0.9, 0);
        }
        const lerpAmt = 1 - Math.pow(0.02, dt); // smooth ~ frame-rate independent
        cam.position.lerp(targetPos, Math.min(1, lerpAmt));
        const curLook = new THREE.Vector3();
        cam.getWorldDirection(curLook);
        const desiredDir = new THREE.Vector3().subVectors(targetLook, cam.position).normalize();
        const newDir = curLook.lerp(desiredDir, Math.min(1, lerpAmt));
        cam.lookAt(cam.position.clone().add(newDir));

        // --- Animation per phase ---
        const belt = studioCurrent.conveyorBelt;
        const stripes = studioCurrent.beltStripes;
        const rollers = studioCurrent.rollers;
        const disc = studioCurrent.rollerDisc;
        const clampL = studioCurrent.holder.getObjectByName('clampL') as THREE.Mesh | undefined;
        const clampR = studioCurrent.holder.getObjectByName('clampR') as THREE.Mesh | undefined;
        const fanBlades = studioCurrent.fanBlades;
        const mistMat = studioCurrent.mistMat;
        const particleMat = studioCurrent.particleSystem?.material as THREE.PointsMaterial | undefined;

        const beltSpeed = ph === 'loading' || ph === 'showcase' ? 1.4 : 0;
        if (beltSpeed > 0) {
          for (const st of stripes) {
            st.position.x += beltSpeed * dt;
            if (st.position.x > 3.8) st.position.x -= 7.6;
          }
          for (const r of rollers) r.rotation.y += beltSpeed * dt * 2.2;
        }

        void belt;

        // Loading: object rides the conveyor from the left into the holder
        if (ph === 'loading') {
          const t = Math.min(1, elapsed / 2000);
          const eased = 1 - Math.pow(1 - t, 3);
          studioCurrent.objectGroup.position.x = -2.6 + eased * 2.6;
          studioCurrent.objectGroup.position.z = 0;
          studioCurrent.holder.position.x = 0;
          if (particleMat) particleMat.opacity = 0;
          if (mistMat) mistMat.opacity = 0;
        }

        // Positioning: conveyor stops, clamps close, holder starts rotating
        if (ph === 'positioning') {
          const t = Math.min(1, (elapsed - 2000) / 2500);
          const clampClose = Math.min(1, t * 1.6);
          const clampX = 0.34 - clampClose * 0.10;
          if (clampL) clampL.position.x = -clampX;
          if (clampR) clampR.position.x = clampX;
          studioCurrent.objectGroup.position.x = 0;
          studioCurrent.objectGroup.rotation.y += dt * 0.9;
          if (disc) disc.rotation.y += dt * 0.9;
          if (particleMat) particleMat.opacity = 0;
          if (mistMat) mistMat.opacity = 0;
        }

        // Spraying: rotating object, alternating nozzles, particles + mist, paint reveals per layer
        if (ph === 'spraying') {
          studioCurrent.objectGroup.rotation.y += dt * 1.1;
          if (disc) disc.rotation.y += dt * 1.1;

          const nozzleHex = activeLayer?.hex ?? '#ffffff';
          const layerElapsed = (elapsed - 4500) % 2200;
          const inBurst = layerElapsed < 2100;

          if (inBurst) {
            // Alternate left/top/right nozzles by time slice
            const slice = Math.floor(((elapsed - 4500) / 2200) * 3) % 3;
            let from = new THREE.Vector3(-1.45, 1.5, 0);
            let nozzleObj: THREE.Object3D = studioCurrent.leftNozzle;
            if (slice === 1) {
              from = new THREE.Vector3(0, 2.3, 0);
              nozzleObj = studioCurrent.topNozzle;
            } else if (slice === 2) {
              from = new THREE.Vector3(1.45, 1.5, 0);
              nozzleObj = studioCurrent.rightNozzle;
            }
            void nozzleObj;
            const target = new THREE.Vector3(
              studioCurrent.objectGroup.position.x,
              studioCurrent.objectGroup.position.y + 0.45,
              0,
            );
            if (particleMat) particleMat.opacity = 0.95;
            emitParticles(from, target, nozzleHex, 6, 0.5);
            if (mistMat) {
              mistMat.opacity = Math.max(mistMat.opacity, 0.35);
              mistMat.color.set(nozzleHex);
            }
            if (studioCurrent.mist) {
              studioCurrent.mist.position.copy(target).add(new THREE.Vector3(0, 0.35, 0.15));
            }
          } else {
            if (particleMat) particleMat.opacity = Math.max(0, particleMat.opacity - dt * 3);
            if (mistMat) mistMat.opacity = Math.max(0, mistMat.opacity - dt * 1.5);
          }
        } else {
          if (particleMat) particleMat.opacity = Math.max(0, particleMat.opacity - dt * 4);
          if (mistMat) mistMat.opacity = Math.max(0, mistMat.opacity - dt * 2);
        }

        // Drying: fan spins, object moves toward the fan/exit
        if (ph === 'drying') {
          studioCurrent.fanRunning = true;
          fanBlades.rotation.z += dt * 9;
          const t = Math.min(1, (elapsed - (4500 + 2200 * totalSprayLayers)) / 3000);
          const eased = t * t * (3 - 2 * t);
          studioCurrent.objectGroup.position.x = eased * 3.1;
          studioCurrent.objectGroup.rotation.y += dt * 0.35;
          if (disc) disc.rotation.y += dt * 0.35;
        } else {
          studioCurrent.fanRunning = false;
        }

        // Showcase: object sits on the podium, slow auto rotation
        if (ph === 'showcase') {
          studioCurrent.showcaseGroup.visible = true;
          studioCurrent.objectGroup.position.x = 3.1;
          studioCurrent.objectGroup.position.y = 0.35;
          studioCurrent.objectGroup.rotation.y += dt * 0.55;
          fanBlades.rotation.z += dt * 2.5;
        } else {
          studioCurrent.showcaseGroup.visible = false;
        }

        // Gloss finish ramps up during drying/showcase
        if (studioCurrent.objectMat) {
          const mat = studioCurrent.objectMat;
          if (ph === 'drying') {
            mat.clearcoat = Math.min(patternDef.finish.clearcoat, mat.clearcoat + dt * 0.25);
            mat.roughness = Math.max(patternDef.finish.roughness, mat.roughness - dt * 0.04);
          }
        }

        // Update particle physics
        if (studioCurrent.particleSystem) {
          const posAttr = studioCurrent.particleSystem.geometry.getAttribute('position') as THREE.BufferAttribute;
          for (let i = 0; i < MAX_PARTICLES; i++) {
            const p = particleData[i];
            if (p.life <= 0) continue;
            p.life -= dt;
            p.vel.y -= dt * 1.6; // gravity droop like real overspray
            p.pos.addScaledVector(p.vel, dt);
            if (p.life <= 0) p.pos.set(0, -10, 0);
            posAttr.setXYZ(i, p.pos.x, p.pos.y, p.pos.z);
          }
          posAttr.needsUpdate = true;
        }

        // Mist gentle pulse while spraying
        if (ph === 'spraying' && mistMat && mistMat.opacity > 0) {
          mistMat.opacity = Math.min(0.55, mistMat.opacity + dt * 0.8);
        }
      } else {
        // Menu idle: slow turntable of the white object
        const grp = studioCurrent.objectGroup;
        grp.rotation.y += dt * 0.4;
        if (studioCurrent.rollerDisc) studioCurrent.rollerDisc.rotation.y += dt * 0.4;
        grp.position.x = 0;
        grp.position.y = 0.35;
      }

      studioCurrent.renderer.render(studioCurrent.scene, studioCurrent.camera);
    };

    loop();

    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [getLayerIndexAt, getPhaseAt, getSprayProgressAt, patternDef, setStageAndPhase, totalSprayLayers]);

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
            <input type="checkbox" checked={!mutedState} onChange={toggleMute} />
            Sound on
          </label>
        </div>
      )}

      <div className="relative min-h-[400px] w-full flex-1 overflow-hidden" onClick={handleCanvasClick} role="button" tabIndex={0} aria-label="Paint chamber" onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handleCanvasClick(); }}>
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

        {/* Menu overlay: object + pattern selection (no other controls) */}
        {phase === 'menu' && (
          <div className="absolute inset-0 z-10 overflow-y-auto bg-slate-950/70 p-3" role="dialog" aria-label="Select object and pattern">
            <div className="mx-auto max-w-md">
              <h2 className="mb-1 text-center text-xl font-black text-white">Choose an object</h2>
              <p className="mb-3 text-center text-sm text-slate-400">A plain white object enters the machine. Pick its shape.</p>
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

        {/* Running controls: only menu/reset + sound (no gameplay input) */}
        {phase !== 'menu' && (
          <div className="absolute right-3 top-12 z-10 flex flex-col gap-2">
            <button
              onClick={(e) => { e.stopPropagation(); handleResetToMenu(); }}
              className="rounded-xl bg-panel/90 px-3 py-1.5 text-xs font-bold text-slate-200 active:scale-95"
            >
              New object
            </button>
            {phase === 'showcase' && (
              <button
                onClick={(e) => { e.stopPropagation(); handleStart(); }}
                className="rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 px-3 py-1.5 text-xs font-black text-slate-950 active:scale-95"
              >
                Paint again
              </button>
            )}
          </div>
        )}
      </div>

      {/* Footer status for screen readers / small screens */}
      <div className="shrink-0 px-3 py-1.5 text-center text-[11px] text-slate-500" aria-live="polite">
        {phase === 'menu'
          ? `Ready: ${objectDef.name} with ${pattern.name}. Tap the chamber to run the machine.`
          : `${stage.label}${stage.layerLabel ? ` — ${stage.layerLabel}` : ''}`}
      </div>
    </div>
  );
}
