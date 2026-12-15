/** Paint Studio object catalogue: real THREE geometries with UVs.

 *  Every geometry keeps its standard UV mapping so the canvas texture
 *  wraps the true surface. `paintHeight` is the spray height of the
 *  fully grown object; the scene scales objects to a common height so
 *  the chamber, nozzles and holder fit every selection.
 */

import * as THREE from 'three';

export type ObjectType = 'sphere' | 'cube' | 'cylinder' | 'vase' | 'egg' | 'ring';

export interface ObjectDef {
  id: ObjectType;
  name: string;
  /** Scaled paint height in scene units. */
  paintHeight: number;
  /** Geometry height before scaling (for normalising). */
  nativeHeight: number;
  build: () => THREE.BufferGeometry;
}

const sphereGeo = () => new THREE.SphereGeometry(0.5, 64, 48);

const cubeGeo = () => {
  // Rounded cube via a superellipsoid-ish BoxGeometry with bevelled feel:
  // plain BoxGeometry keeps per-face UVs, which is exactly what painting needs.
  const g = new THREE.BoxGeometry(0.88, 0.88, 0.88, 4, 4, 4);
  return g;
};

const cylinderGeo = () => {
  const g = new THREE.CylinderGeometry(0.34, 0.34, 1.0, 64, 1, false);
  return g;
};

const eggGeo = () => {
  // Lathe profile gives a true egg with spherical UVs (u around, v along profile).
  const pts: THREE.Vector2[] = [];
  const segments = 40;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments; // 0 bottom .. 1 top
    const phi = Math.PI * (1 - t); // polar angle from top
    const stretch = 1.28;
    const y = (Math.cos(phi) * 0.5 * stretch + 0.5 * stretch) / stretch - 0.5;
    const r = Math.sin(phi) * 0.5 * (0.86 + 0.28 * Math.cos(phi));
    pts.push(new THREE.Vector2(Math.max(0.001, r), y));
  }
  const g = new THREE.LatheGeometry(pts, 64);
  return g;
};

const vaseGeo = () => {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.001, 0),
    new THREE.Vector2(0.30, 0),
    new THREE.Vector2(0.34, 0.06),
    new THREE.Vector2(0.30, 0.22),
    new THREE.Vector2(0.21, 0.42),
    new THREE.Vector2(0.17, 0.58),
    new THREE.Vector2(0.19, 0.74),
    new THREE.Vector2(0.245, 0.88),
    new THREE.Vector2(0.25, 1.0),
    new THREE.Vector2(0.20, 1.0),
    new THREE.Vector2(0.165, 0.86),
    new THREE.Vector2(0.15, 0.7),
  ];
  const g = new THREE.LatheGeometry(pts, 64);
  return g;
};

const ringGeo = () => {
  const g = new THREE.TorusGeometry(0.34, 0.16, 32, 72);
  g.rotateX(Math.PI / 2); // lie flat like a ring on the conveyor; holder lifts it upright
  return g;
};

export const OBJECT_DEFS: Record<ObjectType, ObjectDef> = {
  sphere: {
    id: 'sphere',
    name: 'Marble Sphere',
    paintHeight: 1.0,
    nativeHeight: 1.0,
    build: sphereGeo,
  },
  cube: {
    id: 'cube',
    name: 'Cube',
    paintHeight: 0.95,
    nativeHeight: 0.88,
    build: cubeGeo,
  },
  cylinder: {
    id: 'cylinder',
    name: 'Cylinder',
    paintHeight: 1.05,
    nativeHeight: 1.0,
    build: cylinderGeo,
  },
  vase: {
    id: 'vase',
    name: 'Decorative Vase',
    paintHeight: 1.15,
    nativeHeight: 1.0,
    build: vaseGeo,
  },
  egg: {
    id: 'egg',
    name: 'Egg',
    paintHeight: 1.05,
    nativeHeight: 1.0,
    build: eggGeo,
  },
  ring: {
    id: 'ring',
    name: 'Ring',
    paintHeight: 0.95,
    nativeHeight: 0.32,
    build: ringGeo,
  },
};

export const OBJECT_ORDER: ObjectType[] = ['sphere', 'cube', 'cylinder', 'vase', 'egg', 'ring'];

export function getObjectDef(id: ObjectType): ObjectDef {
  return OBJECT_DEFS[id];
}
