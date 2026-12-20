/**
 * Pure geometry for Scissor Split's counter-rotating blades.
 *
 * A ball splits only when it touches BOTH blades of the SAME scissor pair
 * at the same instant, outside the central pivot. Segment distance is
 * measured over the full blade from pivot to tip, so the tip, middle, and
 * inner blade area all participate in collision detection.
 */

export type BladeSegment = {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  angle: number;
  omega: number;
};

export function distanceToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t =
    lengthSq > 1e-9
      ? Math.max(
        0,
        Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq),
      )
      : 0;

  const x = ax + t * dx;
  const y = ay + t * dy;

  return {
    distance: Math.hypot(px - x, py - y),
    x,
    y,
  };
}

export function getBladeSegments(
  angle: number,
  count: number,
  length: number,
  angularSpeed = 1,
): BladeSegment[] {
  const segments: BladeSegment[] = [];
  const safeCount = Math.max(1, Math.min(12, Math.floor(count)));

  // Every scissor is two rays sharing the pivot and rotating in opposite
  // directions. Each ray is represented by its complete pivot-to-tip segment.
  for (let i = 0; i < safeCount; i++) {
    const phase = (Math.PI * i) / safeCount;
    const a1 = phase + angle;
    const a2 = phase - angle;

    for (const [a, omega] of [
      [a1, angularSpeed],
      [a2, -angularSpeed],
    ] as const) {
      const dx = Math.cos(a) * length;
      const dy = Math.sin(a) * length;

      segments.push({
        ax: 0,
        ay: 0,
        bx: dx,
        by: dy,
        angle: a,
        omega,
      });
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
  inCutZone: boolean;
  isCut: boolean;
}

/**
 * Evaluate one pair at one instant. Both blade distances are measured against
 * the entire line segment, not just the tips. The ball must be wholly clear
 * of the pivot cap; no separate contact-point radius test is needed because
 * the ball-radius clearance already excludes any pivot overlap.
 */
export function evaluateBladeCut(
  px: number,
  py: number,
  bladeA: BladeSegment,
  bladeB: BladeSegment,
  params: BladeCutParams,
): BladeCutEvaluation {
  const { ballRadius, bladeHalfWidth, bladeThickness } = params;
  const contactLimit = ballRadius + bladeHalfWidth;

  const hitA = distanceToSegment(
    px,
    py,
    bladeA.ax,
    bladeA.ay,
    bladeA.bx,
    bladeA.by,
  );
  const hitB = distanceToSegment(
    px,
    py,
    bladeB.ax,
    bladeB.ay,
    bladeB.bx,
    bladeB.by,
  );

  const touchesA = hitA.distance <= contactLimit;
  const touchesB = hitB.distance <= contactLimit;

  const hubRadius = hubRadiusForBladeThickness(bladeThickness);
  const centerDistance = Math.hypot(px, py);

  // Exclude only the central pivot sphere. Do not require the closest
  // point on BOTH blades to be outside the hub: when a ball touches the
  // middle of blade A, blade B's closest point can naturally be the pivot.
  // That old extra condition incorrectly rejected valid middle-blade cuts.
  const inCutZone = centerDistance > hubRadius + ballRadius;

  return {
    hitA,
    hitB,
    touchesA,
    touchesB,
    inCutZone,
    isCut: touchesA && touchesB && inCutZone,
  };
}
