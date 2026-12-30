import type { CropBounds, PointCloudData, SortMode } from '../types/studio';

/**
 * Expands a 10-bit integer (0..1023) so each bit is separated by 2 zero bits,
 * enabling 3D Z-order Morton curve interleaving within a 30-bit unsigned int.
 */
export function expandBits10(v: number): number {
  let x = Math.max(0, Math.min(1023, Math.floor(v))) & 0x000003ff;
  x = (x | (x << 16)) & 0x030000ff;
  x = (x | (x << 8)) & 0x0300f00f;
  x = (x | (x << 4)) & 0x030c30c3;
  x = (x | (x << 2)) & 0x09249249;
  return x >>> 0;
}

/**
 * Computes a 30-bit Morton Z-order code for normalized coordinates in [0, 1]^3.
 */
export function mortonCode3D(nx: number, ny: number, nz: number): number {
  const ix = expandBits10(nx * 1023);
  const iy = expandBits10(ny * 1023);
  const iz = expandBits10(nz * 1023);
  return ((ix << 2) | (iy << 1) | iz) >>> 0;
}

export interface BoundingBox {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export function computeBounds(positions: Float32Array, count: number): BoundingBox {
  if (count === 0) {
    return { minX: -1, minY: -1, minZ: -1, maxX: 1, maxY: 1, maxZ: 1 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const x = positions[i3];
    const y = positions[i3 + 1];
    const z = positions[i3 + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  return { minX, minY, minZ, maxX, maxY, maxZ };
}

/**
 * Centers a point cloud around (0, 0, 0) and uniformly scales its largest
 * extent to `targetRadius * 2`. Mutates arrays in place for zero-copy speed.
 */
export function centerAndNormalizeCloud(
  positions: Float32Array,
  count: number,
  targetRadius = 1.9,
): BoundingBox {
  if (count === 0) {
    return { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };
  }
  const b = computeBounds(positions, count);
  const cx = (b.minX + b.maxX) * 0.5;
  const cy = (b.minY + b.maxY) * 0.5;
  const cz = (b.minZ + b.maxZ) * 0.5;
  const spanX = b.maxX - b.minX;
  const spanY = b.maxY - b.minY;
  const spanZ = b.maxZ - b.minZ;
  const maxSpan = Math.max(spanX, spanY, spanZ, 1e-6);
  const scale = (targetRadius * 2) / maxSpan;

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    positions[i3] = (positions[i3] - cx) * scale;
    positions[i3 + 1] = (positions[i3 + 1] - cy) * scale;
    positions[i3 + 2] = (positions[i3 + 2] - cz) * scale;
  }

  return {
    minX: (b.minX - cx) * scale,
    minY: (b.minY - cy) * scale,
    minZ: (b.minZ - cz) * scale,
    maxX: (b.maxX - cx) * scale,
    maxY: (b.maxY - cy) * scale,
    maxZ: (b.maxZ - cz) * scale,
  };
}

/**
 * Estimates radial outward normals when an ingested file lacks normal data.
 */
export function estimateRadialNormals(positions: Float32Array, count: number): Float32Array {
  const normals = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const x = positions[i3];
    const y = positions[i3 + 1];
    const z = positions[i3 + 2];
    const len = Math.hypot(x, y, z);
    if (len > 1e-5) {
      normals[i3] = x / len;
      normals[i3 + 1] = y / len;
      normals[i3 + 2] = z / len;
    } else {
      normals[i3] = 0;
      normals[i3 + 1] = 1;
      normals[i3 + 2] = 0;
    }
  }
  return normals;
}

/**
 * Returns a permutation of indices [0..count-1] sorted according to `mode`.
 */
export function computeSortOrder(
  positions: Float32Array,
  count: number,
  mode: SortMode,
): Uint32Array {
  const indices = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    indices[i] = i;
  }
  if (mode === 'original' || count <= 1) {
    return indices;
  }

  const keys = new Float64Array(count);
  if (mode === 'x') {
    for (let i = 0; i < count; i++) keys[i] = positions[i * 3];
  } else if (mode === 'y') {
    for (let i = 0; i < count; i++) keys[i] = positions[i * 3 + 1];
  } else if (mode === 'z') {
    for (let i = 0; i < count; i++) keys[i] = positions[i * 3 + 2];
  } else if (mode === 'radial') {
    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const x = positions[i3];
      const y = positions[i3 + 1];
      const z = positions[i3 + 2];
      keys[i] = x * x + y * y + z * z;
    }
  } else if (mode === 'morton') {
    const b = computeBounds(positions, count);
    const invX = 1 / Math.max(b.maxX - b.minX, 1e-6);
    const invY = 1 / Math.max(b.maxY - b.minY, 1e-6);
    const invZ = 1 / Math.max(b.maxZ - b.minZ, 1e-6);
    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const nx = (positions[i3] - b.minX) * invX;
      const ny = (positions[i3 + 1] - b.minY) * invY;
      const nz = (positions[i3 + 2] - b.minZ) * invZ;
      keys[i] = mortonCode3D(nx, ny, nz);
    }
  }

  indices.sort((a, b) => keys[a] - keys[b]);
  return indices;
}

/**
 * Applies a sort order to a PointCloudData object, returning a reordered clone.
 */
export function sortPointCloud(cloud: PointCloudData, mode: SortMode): PointCloudData {
  if (mode === 'original') return cloud;
  const order = computeSortOrder(cloud.positions, cloud.count, mode);
  const positions = new Float32Array(cloud.count * 3);
  const colors = new Float32Array(cloud.count * 3);
  const normals = new Float32Array(cloud.count * 3);

  for (let i = 0; i < cloud.count; i++) {
    const src = order[i] * 3;
    const dst = i * 3;
    positions[dst] = cloud.positions[src];
    positions[dst + 1] = cloud.positions[src + 1];
    positions[dst + 2] = cloud.positions[src + 2];
    colors[dst] = cloud.colors[src];
    colors[dst + 1] = cloud.colors[src + 1];
    colors[dst + 2] = cloud.colors[src + 2];
    normals[dst] = cloud.normals[src];
    normals[dst + 1] = cloud.normals[src + 1];
    normals[dst + 2] = cloud.normals[src + 2];
  }

  return {
    ...cloud,
    positions,
    colors,
    normals,
  };
}

/**
 * Resamples a point cloud to exactly `targetCount` points (downsampling via
 * uniform stride or upsampling via deterministic modulo jitter) so two clouds
 * can smoothly morph 1:1 on the GPU.
 */
export function resamplePointCloud(
  cloud: PointCloudData,
  targetCount: number,
): PointCloudData {
  if (cloud.count === targetCount || cloud.count === 0) {
    return cloud;
  }

  const positions = new Float32Array(targetCount * 3);
  const colors = new Float32Array(targetCount * 3);
  const normals = new Float32Array(targetCount * 3);

  const ratio = cloud.count / targetCount;
  for (let i = 0; i < targetCount; i++) {
    const srcIdx = Math.min(cloud.count - 1, Math.floor(i * ratio));
    const src = srcIdx * 3;
    const dst = i * 3;
    positions[dst] = cloud.positions[src];
    positions[dst + 1] = cloud.positions[src + 1];
    positions[dst + 2] = cloud.positions[src + 2];
    colors[dst] = cloud.colors[src];
    colors[dst + 1] = cloud.colors[src + 1];
    colors[dst + 2] = cloud.colors[src + 2];
    normals[dst] = cloud.normals[src];
    normals[dst + 1] = cloud.normals[src + 1];
    normals[dst + 2] = cloud.normals[src + 2];
  }

  return {
    ...cloud,
    count: targetCount,
    positions,
    colors,
    normals,
  };
}

/**
 * Clamps crop bounds so min <= max - 0.02 on every axis.
 */
export function sanitizeCropBounds(crop: CropBounds): CropBounds {
  const gap = 0.02;
  return {
    minX: Math.min(crop.minX, crop.maxX - gap),
    maxX: Math.max(crop.maxX, crop.minX + gap),
    minY: Math.min(crop.minY, crop.maxY - gap),
    maxY: Math.max(crop.maxY, crop.minY + gap),
    minZ: Math.min(crop.minZ, crop.maxZ - gap),
    maxZ: Math.max(crop.maxZ, crop.minZ + gap),
  };
}
