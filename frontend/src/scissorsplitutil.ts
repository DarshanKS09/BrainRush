/**
 * Pure geometry for Scissor Split's counter-rotating blades.
 *
 * A ball splits ONLY in the cutting zone: the region where the SAME pair of
 * blades overlaps/touches the ball at the same moment, outside the central
 * pivot hub and inside the blade tips. Touching the pivot, or touching a
 * single (outer) blade, bounces the ball off but never splits it.
 */

export type BladeSegment = { ax: number; ay: number; bx: number; by: number; angle: number; omega: number };

export function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq > 1e-9 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq)) : 0;
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  return { distance: Math.hypot(px - qx, py - qy), x: qx, y: qy };
}

export function getBladeSegments(angle: number, count: number, length: number, angularSpeed = 1): BladeSegment[] {
  const segments: BladeSegment[] = [];
  const safeCount = Math.max(1, Math.min(12, Math.floor(count)));
  // Each scissor is a pair of separate pivoted blades (rays), not two
  // diameter lines. The first blade rotates clockwise and the second counter-clockwise.
  for (let i = 0; i < safeCount; i++) {
    const phase = (Math.PI * i) / safeCount;
    const a1 = phase + angle;
    const a2 = phase - angle;
    for (const [a, omega] of [[a1, angularSpeed], [a2, -angularSpeed]] as const) {
      const dx = Math.cos(a) * length;
      const dy = Math.sin(a) * length;
      segments.push({ ax: 0, ay: 0, bx: dx, by: dy, angle: a, omega });
    }
  }
  return segments;
}

/** Radius of the drawn central pivot cap. Must match the hub drawn in ScissorSplit. */
export function hubRadiusForBladeThickness(bladeThickness: number): number {
  return Math.max(7, bladeThickness * 0.62);
}

export interface BladeCutParams {
  ballRadius: number;
  bladeHalfWidth: number;
  bladeThickness: number;
  bladeLength: number;
}

export interface BladeCutEvaluation {
  hitA: ReturnType<typeof distanceToSegment>;
  hitB: ReturnType<typeof distanceToSegment>;
  touchesA: boolean;
  touchesB: boolean;
  /** True only when the ball is in the overlapping cutting zone of this pair. */
  inCutZone: boolean;
  /** True only when both blades touch the ball simultaneously inside the cutting zone. */
  isCut: boolean;
}

/**
 * Evaluate one blade pair against a ball centre at (px, py) — coordinates are
 * relative to the pivot, matching BladeSegment geometry.
 *
 * Cutting-zone rules (all must hold for `isCut`):
 *  1. The ball touches BOTH blades at this same sample. Sequential contacts
 *     with different blades (earlier code remembered a touch briefly) do not
 *     count — that let a ball grazing the pivot count as touching each blade.
 *  2. The ball centre is outside the pivot hub sphere: its distance from the
 *     centre exceeds hub radius + ball radius, so overlapping the hub can
 *     never split. Both blade contact points must also lie beyond the hub.
 *  3. The contact points lie inside the blade tips (not beyond
 *     `bladeLength - bladeHalfWidth`), so the outer/tip ends never split.
 *
 * Because it is evaluated per swept sample against the blades' current
 * angles, the zone follows the blades' rotation and movement.
 */
export function evaluateBladeCut(
  px: number,
  py: number,
  bladeA: BladeSegment,
  bladeB: BladeSegment,
  params: BladeCutParams,
): BladeCutEvaluation {
  const { ballRadius, bladeHalfWidth, bladeThickness, bladeLength } = params;
  const contactLimit = ballRadius + bladeHalfWidth;

  const hitA = distanceToSegment(px, py, bladeA.ax, bladeA.ay, bladeA.bx, bladeA.by);
  const hitB = distanceToSegment(px, py, bladeB.ax, bladeB.ay, bladeB.bx, bladeB.by);
  const touchesA = hitA.distance <= contactLimit;
  const touchesB = hitB.distance <= contactLimit;

  const hubRadius = hubRadiusForBladeThickness(bladeThickness);
  const outerLimit = Math.max(hubRadius, bladeLength - bladeHalfWidth);
  const centerDistance = Math.hypot(px, py);
  const contactRadiusA = Math.hypot(hitA.x, hitA.y);
  const contactRadiusB = Math.hypot(hitB.x, hitB.y);

  const inCutZone =
    centerDistance > hubRadius + ballRadius &&
    centerDistance <= bladeLength &&
    contactRadiusA > hubRadius &&
    contactRadiusA <= outerLimit &&
    contactRadiusB > hubRadius &&
    contactRadiusB <= outerLimit;

  return {
    hitA,
    hitB,
    touchesA,
    touchesB,
    inCutZone,
    isCut: touchesA && touchesB && inCutZone,
  };
}
