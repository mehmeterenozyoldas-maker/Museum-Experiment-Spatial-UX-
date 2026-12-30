import type { CloudPresetId, PointCloudData, SortMode } from '../types/studio';
import { centerAndNormalizeCloud, sortPointCloud } from './mortonAndSort';

// Deterministic Mulberry32 PRNG so procedural scans are repeatable and testable
function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function setVec3(arr: Float32Array, i3: number, x: number, y: number, z: number): void {
  arr[i3] = x;
  arr[i3 + 1] = y;
  arr[i3 + 2] = z;
}

function setNormalizedNormal(arr: Float32Array, i3: number, x: number, y: number, z: number): void {
  const len = Math.hypot(x, y, z) || 1;
  arr[i3] = x / len;
  arr[i3 + 1] = y / len;
  arr[i3 + 2] = z / len;
}

/**
 * 1. Ribbed Logarithmic Nautilus Shell — iconic museum specimen geometry
 * with warm alabaster, ochre ribs, and slate-teal inner chamber coloration.
 */
function buildNautilus(count: number): PointCloudData {
  const rng = createRng(104729);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);

  const turns = 2.65;
  const maxTheta = turns * Math.PI * 2;
  const growth = 0.165;

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    // Bias distribution toward the larger outer whorl for even surface density
    const u = Math.pow(rng(), 0.44);
    const theta = u * maxTheta;
    const phi = rng() * Math.PI * 2;

    const spiralR = 0.16 * Math.exp(growth * theta);
    const ribPhase = Math.sin(theta * 24.0) * 0.032 + Math.sin(theta * 12.0 + phi * 2.0) * 0.015;
    const tubeR = spiralR * (0.46 + ribPhase);

    // Slight cross-sectional flattening along Z for authentic nautilus profile
    const cosPhi = Math.cos(phi);
    const sinPhi = Math.sin(phi);
    const rad = spiralR + tubeR * cosPhi;
    const x = rad * Math.cos(theta);
    const y = rad * Math.sin(theta);
    const z = tubeR * sinPhi * 0.78;

    // Tilt slightly for dramatic 3/4 silhouette
    const tilt = 0.34;
    const ty = y * Math.cos(tilt) - z * Math.sin(tilt);
    const tz = y * Math.sin(tilt) + z * Math.cos(tilt);

    setVec3(positions, i3, x, ty, tz);

    const nx = cosPhi * Math.cos(theta);
    const ny = cosPhi * Math.sin(theta);
    const nz = sinPhi * 1.15;
    const tny = ny * Math.cos(tilt) - nz * Math.sin(tilt);
    const tnz = ny * Math.sin(tilt) + nz * Math.cos(tilt);
    setNormalizedNormal(normals, i3, nx, tny, tnz);

    // Mineral alabaster + terracotta tiger stripes + muted deep-teal aperture
    const stripe = Math.pow(0.5 + 0.5 * Math.sin(theta * 16.0 + Math.cos(phi) * 1.8), 2.2);
    const depthShade = clamp01(u * 0.9 + 0.1);
    const r = clamp01(lerp(0.24, 0.88, depthShade) + stripe * 0.12 - (1 - depthShade) * 0.08);
    const g = clamp01(lerp(0.32, 0.78, depthShade) - stripe * 0.22);
    const b = clamp01(lerp(0.42, 0.64, depthShade) - stripe * 0.28 + (1 - u) * 0.14);
    setVec3(colors, i3, r, g, b);
  }

  centerAndNormalizeCloud(positions, count, 1.95);
  return { name: 'Nautilus Shell', count, positions, colors, normals };
}

/**
 * 2. Vaulted Ribbed Pavilion — classical architectural dome with oculus,
 * structural meridian ribs, colonnade pillars, and circular stepped plinth.
 */
function buildPavilion(count: number): PointCloudData {
  const rng = createRng(224737);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);

  const domeCount = Math.floor(count * 0.52);
  const pillarCount = Math.floor(count * 0.26);

  const numPillars = 12;
  const ringR = 1.62;
  const plinthY = -0.95;
  const corniceY = 0.25;

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;

    if (i < domeCount) {
      // Ribbed dome with open oculus at top
      const v = lerp(0.18, 1.0, Math.pow(rng(), 0.78));
      const elev = v * Math.PI * 0.48;
      const azim = rng() * Math.PI * 2;
      const rib = Math.pow(Math.abs(Math.cos(azim * 12)), 8) * 0.065;
      const coffer = Math.sin(v * 26.0) * 0.018;
      const r = ringR + rib - coffer;

      const x = r * Math.cos(elev) * Math.cos(azim);
      const y = corniceY + r * Math.sin(elev) * 0.88;
      const z = r * Math.cos(elev) * Math.sin(azim);
      setVec3(positions, i3, x, y, z);
      setNormalizedNormal(normals, i3, Math.cos(elev) * Math.cos(azim), Math.sin(elev), Math.cos(elev) * Math.sin(azim));

      // Travertine ivory dome with warm amber oculus highlight
      const oculusGlow = Math.pow(v, 3.0);
      const cr = clamp01(lerp(0.56, 0.94, oculusGlow) + rib * 1.4);
      const cg = clamp01(lerp(0.58, 0.80, oculusGlow) - rib * 0.4);
      const cb = clamp01(lerp(0.62, 0.62, oculusGlow) - rib * 1.1);
      setVec3(colors, i3, cr, cg, cb);
    } else if (i < domeCount + pillarCount) {
      // Fluted colonnade pillars
      const pIdx = i % numPillars;
      const baseAngle = (pIdx / numPillars) * Math.PI * 2;
      const px = ringR * 0.96 * Math.cos(baseAngle);
      const pz = ringR * 0.96 * Math.sin(baseAngle);
      const h = rng();
      const angle = rng() * Math.PI * 2;
      const flute = Math.sin(angle * 10) * 0.012;
      const colR = 0.095 + flute + (h < 0.08 || h > 0.92 ? 0.035 : 0);

      const x = px + Math.cos(angle) * colR;
      const y = lerp(plinthY, corniceY, h);
      const z = pz + Math.sin(angle) * colR;
      setVec3(positions, i3, x, y, z);
      setNormalizedNormal(normals, i3, Math.cos(angle), 0, Math.sin(angle));

      const warm = lerp(0.5, 0.82, h);
      setVec3(colors, i3, warm * 0.98, warm * 0.92, warm * 0.84);
    } else {
      // Stepped circular plinth & cornice ring
      const isCornice = rng() < 0.32;
      if (isCornice) {
        const angle = rng() * Math.PI * 2;
        const rad = lerp(ringR * 0.86, ringR * 1.07, rng());
        const y = corniceY + (rng() - 0.5) * 0.14;
        setVec3(positions, i3, rad * Math.cos(angle), y, rad * Math.sin(angle));
        setNormalizedNormal(normals, i3, Math.cos(angle) * 0.4, 0.9, Math.sin(angle) * 0.4);
        setVec3(colors, i3, 0.82, 0.66, 0.48);
      } else {
        const step = Math.floor(rng() * 3);
        const angle = rng() * Math.PI * 2;
        const maxR = ringR * (1.06 + step * 0.12);
        const rad = Math.sqrt(rng()) * maxR;
        const y = plinthY - step * 0.12 + (rng() - 0.5) * 0.025;
        setVec3(positions, i3, rad * Math.cos(angle), y, rad * Math.sin(angle));
        setNormalizedNormal(normals, i3, 0, 1, 0);
        const t = clamp01(rad / (ringR * 1.3));
        setVec3(colors, i3, lerp(0.28, 0.44, t), lerp(0.32, 0.48, t), lerp(0.38, 0.54, t));
      }
    }
  }

  centerAndNormalizeCloud(positions, count, 1.95);
  return { name: 'Vaulted Pavilion', count, positions, colors, normals };
}

/**
 * 3. Braided Torus Knot Sculpture — copper, bronze, and verdigris patina ribbon.
 */
function buildTorusKnot(count: number): PointCloudData {
  const rng = createRng(350377);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);

  const p = 3;
  const q = 5;

  const knotPoint = (t: number): [number, number, number] => {
    const r = 1.15 + 0.42 * Math.cos(q * t);
    return [
      r * Math.cos(p * t),
      0.52 * Math.sin(q * t),
      r * Math.sin(p * t),
    ];
  };

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const t = rng() * Math.PI * 2;
    const phi = rng() * Math.PI * 2;

    const [px, py, pz] = knotPoint(t);
    const [nx0, ny0, nz0] = knotPoint(t + 0.008);
    let tx = nx0 - px;
    let ty = ny0 - py;
    let tz = nz0 - pz;
    const tLen = Math.hypot(tx, ty, tz) || 1;
    tx /= tLen;
    ty /= tLen;
    tz /= tLen;

    // Build local frame (tangent, normal, binormal)
    let bx = ty * 0 - tz * 1;
    let by = tz * 0 - tx * 0;
    let bz = tx * 1 - ty * 0;
    const bLen = Math.hypot(bx, by, bz) || 1;
    bx /= bLen;
    by /= bLen;
    bz /= bLen;

    const nxx = by * tz - bz * ty;
    const nyy = bz * tx - bx * tz;
    const nzz = bx * ty - by * tx;

    const ridge = 1 + 0.22 * Math.sin(t * 24 + phi * 3);
    const tubeR = 0.22 * ridge;
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);

    const outNx = nxx * cp + bx * sp;
    const outNy = nyy * cp + by * sp;
    const outNz = nzz * cp + bz * sp;

    setVec3(positions, i3, px + outNx * tubeR, py + outNy * tubeR, pz + outNz * tubeR);
    setNormalizedNormal(normals, i3, outNx, outNy, outNz);

    // Patina verdigris fading into burnished copper on outer crests
    const crest = clamp01(0.5 + 0.5 * Math.cos(q * t));
    const r = lerp(0.24, 0.90, crest);
    const g = lerp(0.56, 0.54, crest);
    const b = lerp(0.54, 0.30, crest);
    setVec3(colors, i3, r, g, b);
  }

  centerAndNormalizeCloud(positions, count, 1.9);
  return { name: 'Torus Sculpture', count, positions, colors, normals };
}

/**
 * 4. Strata Canyon — ridged topographic elevation scan with sedimentary bands.
 */
function buildCanyon(count: number): PointCloudData {
  const rng = createRng(479909);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);

  const heightAt = (x: number, z: number): number => {
    const warp = Math.sin(x * 1.4 + z * 0.9) * 0.35;
    const river = Math.exp(-Math.pow(z - Math.sin(x * 1.1) * 0.55, 2) * 3.8) * 1.05;
    const ridge1 = Math.abs(Math.sin(x * 1.8 + warp)) * 0.35;
    const ridge2 = Math.abs(Math.cos(z * 2.2 - x * 0.9)) * 0.25;
    const terrace = Math.sin((ridge1 + ridge2 - river) * 14) * 0.025;
    return ridge1 + ridge2 - river + terrace;
  };

  const eps = 0.04;
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    // Circular disc footprint for graceful presentation on turntable
    const rad = Math.sqrt(rng()) * 1.95;
    const angle = rng() * Math.PI * 2;
    const x = rad * Math.cos(angle);
    const z = rad * Math.sin(angle);
    const y = heightAt(x, z);

    const hL = heightAt(x - eps, z);
    const hR = heightAt(x + eps, z);
    const hD = heightAt(x, z - eps);
    const hU = heightAt(x, z + eps);

    setVec3(positions, i3, x, y, z);
    setNormalizedNormal(normals, i3, hL - hR, 2 * eps, hD - hU);

    // Sedimentary sandstone & slate-blue riverbed strata
    const t = clamp01((y + 1.0) / 1.65);
    const band = Math.pow(0.5 + 0.5 * Math.sin(y * 22.0), 3.0);
    const r = clamp01(lerp(0.18, 0.88, t) + band * 0.08);
    const g = clamp01(lerp(0.30, 0.62, t) + band * 0.05);
    const b = clamp01(lerp(0.42, 0.44, t) - band * 0.04);
    setVec3(colors, i3, r, g, b);
  }

  centerAndNormalizeCloud(positions, count, 2.0);
  return { name: 'Strata Canyon', count, positions, colors, normals };
}

/**
 * 5. Orbital Double Helix — intertwined ribbons with suspended cross-rungs.
 */
function buildHelix(count: number): PointCloudData {
  const rng = createRng(611953);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);

  const rungs = 18;
  const rungCount = Math.floor(count * 0.24);
  const strandCount = count - rungCount;

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    if (i < strandCount) {
      const strand = i % 2;
      const u = rng();
      const height = (u - 0.5) * 3.4;
      const angle = u * Math.PI * 5.2 + strand * Math.PI;
      const baseR = 0.88 + Math.sin(u * Math.PI) * 0.22;
      const phi = rng() * Math.PI * 2;
      const tubeR = 0.14;

      const cx = baseR * Math.cos(angle);
      const cz = baseR * Math.sin(angle);
      const nx = Math.cos(angle) * Math.cos(phi) - Math.sin(angle) * Math.sin(phi) * 0.25;
      const ny = Math.sin(phi);
      const nz = Math.sin(angle) * Math.cos(phi) + Math.cos(angle) * Math.sin(phi) * 0.25;

      setVec3(positions, i3, cx + nx * tubeR, height + ny * tubeR, cz + nz * tubeR);
      setNormalizedNormal(normals, i3, nx, ny, nz);

      if (strand === 0) {
        setVec3(colors, i3, lerp(0.84, 0.96, u), lerp(0.48, 0.72, u), lerp(0.28, 0.44, u));
      } else {
        setVec3(colors, i3, lerp(0.32, 0.56, u), lerp(0.62, 0.78, u), lerp(0.72, 0.88, u));
      }
    } else {
      const rungIdx = i % rungs;
      const u = (rungIdx + 0.5) / rungs;
      const height = (u - 0.5) * 3.4;
      const angle = u * Math.PI * 5.2;
      const baseR = 0.88 + Math.sin(u * Math.PI) * 0.22;
      const s = rng() * 2 - 1;
      const phi = rng() * Math.PI * 2;
      const tubeR = 0.045;

      const rx = s * baseR * Math.cos(angle);
      const rz = s * baseR * Math.sin(angle);
      const nx = -Math.sin(angle) * Math.cos(phi);
      const ny = Math.sin(phi);
      const nz = Math.cos(angle) * Math.cos(phi);

      setVec3(positions, i3, rx + nx * tubeR, height + ny * tubeR, rz + nz * tubeR);
      setNormalizedNormal(normals, i3, nx, ny, nz);
      setVec3(colors, i3, 0.82, 0.84, 0.86);
    }
  }

  centerAndNormalizeCloud(positions, count, 1.9);
  return { name: 'Orbital Helix', count, positions, colors, normals };
}

export function generateProceduralCloud(
  preset: CloudPresetId,
  count: number,
  sortMode: SortMode = 'morton',
): PointCloudData {
  let raw: PointCloudData;
  switch (preset) {
    case 'nautilus':
      raw = buildNautilus(count);
      break;
    case 'pavilion':
      raw = buildPavilion(count);
      break;
    case 'torus-knot':
      raw = buildTorusKnot(count);
      break;
    case 'canyon':
      raw = buildCanyon(count);
      break;
    case 'helix':
      raw = buildHelix(count);
      break;
  }
  return sortPointCloud(raw, sortMode);
}
