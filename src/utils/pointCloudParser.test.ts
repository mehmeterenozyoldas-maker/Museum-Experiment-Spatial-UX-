import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBounds,
  computeSortOrder,
  mortonCode3D,
  resamplePointCloud,
  sanitizeCropBounds,
} from './mortonAndSort';
import {
  ingestPointCloudBuffer,
  parseAsciiCloud,
  parsePlyBuffer,
} from './pointCloudParser';
import { generateProceduralCloud } from './proceduralClouds';
import { advanceSplineT } from './splineMath';

test('mortonCode3D orders origin before far corner', () => {
  assert.equal(mortonCode3D(0, 0, 0), 0);
  assert.ok(mortonCode3D(1, 1, 1) > mortonCode3D(0.5, 0.5, 0.5));
  assert.ok(mortonCode3D(0.5, 0.5, 0.5) > mortonCode3D(0, 0, 0));
});

test('computeSortOrder sorts ascending on X and radial axes', () => {
  const positions = new Float32Array([
    3, 0, 0,
    -2, 0, 0,
    0.5, 0, 0,
  ]);
  const xOrder = Array.from(computeSortOrder(positions, 3, 'x'));
  assert.deepEqual(xOrder, [1, 2, 0]);

  const radialOrder = Array.from(computeSortOrder(positions, 3, 'radial'));
  assert.deepEqual(radialOrder, [2, 1, 0]);
});

test('parsePlyBuffer parses ASCII PLY with colors and centers cloud', () => {
  const ply = [
    'ply',
    'format ascii 1.0',
    'element vertex 2',
    'property float x',
    'property float y',
    'property float z',
    'property uchar red',
    'property uchar green',
    'property uchar blue',
    'end_header',
    '10 0 0 255 0 0',
    '20 0 0 0 255 0',
  ].join('\n');

  const buf = new TextEncoder().encode(ply).buffer;
  const cloud = parsePlyBuffer(buf, 'ascii-test');
  assert.equal(cloud.count, 2);
  // Centered around 0 on X and scaled symmetrically
  const b = computeBounds(cloud.positions, cloud.count);
  assert.ok(Math.abs((b.minX + b.maxX) * 0.5) < 1e-4);
  assert.ok(Math.abs(cloud.colors[0] - 1) < 1e-4);
  assert.ok(Math.abs(cloud.colors[4] - 1) < 1e-4);
});

test('parsePlyBuffer parses binary_little_endian PLY correctly', () => {
  const header = [
    'ply',
    'format binary_little_endian 1.0',
    'element vertex 2',
    'property float x',
    'property float y',
    'property float z',
    'property uchar red',
    'property uchar green',
    'property uchar blue',
    'end_header\n',
  ].join('\n');

  const headerBytes = new TextEncoder().encode(header);
  const stride = 15; // 3 floats + 3 uchars
  const total = headerBytes.byteLength + stride * 2;
  const out = new ArrayBuffer(total);
  new Uint8Array(out).set(headerBytes, 0);
  const view = new DataView(out);

  // Vertex 0
  let o = headerBytes.byteLength;
  view.setFloat32(o, 0, true);
  view.setFloat32(o + 4, 0, true);
  view.setFloat32(o + 8, 0, true);
  view.setUint8(o + 12, 200);
  view.setUint8(o + 13, 100);
  view.setUint8(o + 14, 50);

  // Vertex 1
  o += stride;
  view.setFloat32(o, 4, true);
  view.setFloat32(o + 4, 0, true);
  view.setFloat32(o + 8, 0, true);
  view.setUint8(o + 12, 50);
  view.setUint8(o + 13, 150);
  view.setUint8(o + 14, 250);

  const cloud = parsePlyBuffer(out, 'bin-test');
  assert.equal(cloud.count, 2);
  assert.ok(Math.abs(cloud.colors[0] - 200 / 255) < 1e-4);
  assert.ok(Math.abs(cloud.colors[5] - 250 / 255) < 1e-4);
});

test('parseAsciiCloud supports XYZ and PTS formats with errors on empty files', () => {
  const xyz = '0 0 0 255 128 0\n2 4 6 0 128 255\n';
  const cXyz = parseAsciiCloud(xyz, 'xyz', 'sample');
  assert.equal(cXyz.count, 2);
  assert.ok(Math.abs(cXyz.colors[0] - 1) < 1e-4);

  const pts = '2\n0 0 0 120 100 150 200\n1 1 1 80 255 255 255\n';
  const cPts = parseAsciiCloud(pts, 'pts', 'pts-sample');
  assert.equal(cPts.count, 2);
  assert.ok(Math.abs(cPts.colors[0] - 100 / 255) < 1e-4);

  assert.throws(() => parseAsciiCloud('# only comments\n', 'xyz'), /No valid 3D points/);
});

test('ingestPointCloudBuffer rejects unsupported extension and subsamples cleanly', () => {
  const fakeBuf = new TextEncoder().encode('hello').buffer;
  assert.throws(
    () => ingestPointCloudBuffer(fakeBuf, 'model.obj', 100, 'morton'),
    /Unsupported file format/,
  );

  const lines = Array.from({ length: 20 }, (_, i) => `${i} ${i * 0.5} 0`).join('\n');
  const buf = new TextEncoder().encode(lines).buffer;
  const cloud = ingestPointCloudBuffer(buf, 'line.xyz', 8, 'x');
  assert.equal(cloud.count, 8);
  assert.equal(cloud.sourceFile, 'line.xyz');
});

test('generateProceduralCloud is deterministic and resamplePointCloud matches target count', () => {
  const a = generateProceduralCloud('nautilus', 500, 'morton');
  const b = generateProceduralCloud('nautilus', 500, 'morton');
  assert.equal(a.count, 500);
  assert.deepEqual(a.positions, b.positions);

  const resampled = resamplePointCloud(a, 1200);
  assert.equal(resampled.count, 1200);
});

test('sanitizeCropBounds enforces min < max gap and advanceSplineT wraps/clamps', () => {
  const crop = sanitizeCropBounds({
    minX: 0.5,
    maxX: 0.2,
    minY: -1,
    maxY: 1,
    minZ: 0,
    maxZ: 0,
  });
  assert.ok(crop.minX < crop.maxX);
  assert.ok(crop.minZ < crop.maxZ);

  assert.deepEqual(advanceSplineT(0.95, 1, 0.1, true).done, false);
  assert.deepEqual(advanceSplineT(0.95, 1, 0.1, false), { t: 1, done: true });
});
