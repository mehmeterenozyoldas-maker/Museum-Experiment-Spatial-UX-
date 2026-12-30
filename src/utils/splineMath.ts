import type { CameraKeyframe } from '../types/studio';

export const DEFAULT_KEYFRAMES: CameraKeyframe[] = [
  {
    id: 'kf-hero',
    label: 'Hero 3/4',
    position: [4.3, 2.3, 4.9],
    target: [0, 0.0, 0],
  },
  {
    id: 'kf-profile',
    label: 'Low Rim',
    position: [-4.6, 1.15, 3.6],
    target: [0, 0.15, 0],
  },
  {
    id: 'kf-overhead',
    label: 'Top Crown',
    position: [-1.4, 5.2, -3.4],
    target: [0, 0.0, 0],
  },
  {
    id: 'kf-close',
    label: 'Detail Close',
    position: [2.8, 0.9, -2.5],
    target: [0, 0.05, 0],
  },
];

/**
 * Formats a compact vector label for camera keyframe listings.
 */
export function formatVec3(v: [number, number, number]): string {
  return `${v[0].toFixed(1)}, ${v[1].toFixed(1)}, ${v[2].toFixed(1)}`;
}

/**
 * Normalizes a spline parameter t into [0, 1] depending on loop mode.
 */
export function advanceSplineT(
  currentT: number,
  delta: number,
  speed: number,
  loop: boolean,
): { t: number; done: boolean } {
  const next = currentT + delta * speed;
  if (loop) {
    return { t: ((next % 1) + 1) % 1, done: false };
  }
  if (next >= 1) {
    return { t: 1, done: true };
  }
  return { t: Math.max(0, next), done: false };
}
