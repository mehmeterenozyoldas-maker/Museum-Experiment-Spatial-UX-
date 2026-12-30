import type { PointCloudData, SortMode } from '../types/studio';
import {
  centerAndNormalizeCloud,
  estimateRadialNormals,
  resamplePointCloud,
  sortPointCloud,
} from './mortonAndSort';

interface PlyProperty {
  name: string;
  type: string;
  byteSize: number;
  offset: number;
}

const PLY_TYPE_SIZE: Record<string, number> = {
  char: 1,
  int8: 1,
  uchar: 1,
  uint8: 1,
  short: 2,
  int16: 2,
  ushort: 2,
  uint16: 2,
  int: 4,
  int32: 4,
  uint: 4,
  uint32: 4,
  float: 4,
  float32: 4,
  double: 8,
  float64: 8,
};

function readPlyValue(
  view: DataView,
  byteOffset: number,
  type: string,
  littleEndian: boolean,
): number {
  switch (type) {
    case 'char':
    case 'int8':
      return view.getInt8(byteOffset);
    case 'uchar':
    case 'uint8':
      return view.getUint8(byteOffset);
    case 'short':
    case 'int16':
      return view.getInt16(byteOffset, littleEndian);
    case 'ushort':
    case 'uint16':
      return view.getUint16(byteOffset, littleEndian);
    case 'int':
    case 'int32':
      return view.getInt32(byteOffset, littleEndian);
    case 'uint':
    case 'uint32':
      return view.getUint32(byteOffset, littleEndian);
    case 'float':
    case 'float32':
      return view.getFloat32(byteOffset, littleEndian);
    case 'double':
    case 'float64':
      return view.getFloat64(byteOffset, littleEndian);
    default:
      return 0;
  }
}

function colorToFloat(val: number, isIntType: boolean): number {
  if (isIntType || val > 1.001) {
    return Math.max(0, Math.min(1, val / 255));
  }
  return Math.max(0, Math.min(1, val));
}

function elevationFallbackColor(y: number, minY: number, maxY: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, (y - minY) / Math.max(maxY - minY, 1e-6)));
  // Warm stone-to-copper-to-ivory studio ramp
  const r = 0.28 + t * 0.64;
  const g = 0.34 + t * 0.44 - Math.sin(t * Math.PI) * 0.05;
  const b = 0.44 + t * 0.22 - t * t * 0.14;
  return [Math.min(1, r), Math.min(1, g), Math.min(1, b)];
}

/**
 * Parses an ASCII, binary_little_endian, or binary_big_endian .PLY buffer.
 */
export function parsePlyBuffer(
  buffer: ArrayBuffer,
  name = 'PLY Cloud',
): PointCloudData {
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder('ascii');
  // Header is typically well within the first 64KB
  const headerProbeLen = Math.min(bytes.byteLength, 65536);
  const headerProbe = decoder.decode(bytes.subarray(0, headerProbeLen));

  const endHeaderMatch = /end_header\r?\n/.exec(headerProbe);
  if (!endHeaderMatch) {
    throw new Error('Invalid PLY file: missing "end_header" marker.');
  }

  const headerEndOffset = endHeaderMatch.index + endHeaderMatch[0].length;
  const headerText = headerProbe.slice(0, endHeaderMatch.index);
  const lines = headerText.split(/\r?\n/);

  let format: 'ascii' | 'binary_little_endian' | 'binary_big_endian' = 'ascii';
  let vertexCount = 0;
  let inVertexElement = false;
  const properties: PlyProperty[] = [];
  let stride = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('comment')) continue;
    const parts = line.split(/\s+/);

    if (parts[0] === 'format') {
      if (parts[1] === 'binary_little_endian') format = 'binary_little_endian';
      else if (parts[1] === 'binary_big_endian') format = 'binary_big_endian';
      else format = 'ascii';
    } else if (parts[0] === 'element') {
      inVertexElement = parts[1] === 'vertex';
      if (inVertexElement) {
        vertexCount = parseInt(parts[2], 10);
      }
    } else if (parts[0] === 'property' && inVertexElement) {
      if (parts[1] === 'list') {
        throw new Error('Unsupported list property inside PLY vertex element.');
      }
      const type = parts[1];
      const propName = parts[2];
      const byteSize = PLY_TYPE_SIZE[type];
      if (!byteSize) {
        throw new Error(`Unsupported PLY property type "${type}".`);
      }
      properties.push({ name: propName, type, byteSize, offset: stride });
      stride += byteSize;
    }
  }

  if (!Number.isFinite(vertexCount) || vertexCount <= 0) {
    throw new Error('Invalid PLY file: vertex count is zero or missing.');
  }

  const propByName = new Map<string, PlyProperty>();
  properties.forEach((p) => propByName.set(p.name, p));

  const px = propByName.get('x');
  const py = propByName.get('y');
  const pz = propByName.get('z');
  if (!px || !py || !pz) {
    throw new Error('Invalid PLY file: missing x, y, or z vertex properties.');
  }

  const pr = propByName.get('red') ?? propByName.get('r') ?? propByName.get('diffuse_red');
  const pg = propByName.get('green') ?? propByName.get('g') ?? propByName.get('diffuse_green');
  const pb = propByName.get('blue') ?? propByName.get('b') ?? propByName.get('diffuse_blue');
  const hasColor = Boolean(pr && pg && pb);

  const pnx = propByName.get('nx');
  const pny = propByName.get('ny');
  const pnz = propByName.get('nz');
  const hasNormal = Boolean(pnx && pny && pnz);

  const positions = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);

  let minY = Infinity;
  let maxY = -Infinity;

  if (format === 'ascii') {
    const bodyText = decoder.decode(bytes.subarray(headerEndOffset));
    const dataLines = bodyText.split(/\r?\n/);
    const idxMap = new Map<string, number>();
    properties.forEach((p, idx) => idxMap.set(p.name, idx));

    const ix = idxMap.get(px.name)!;
    const iy = idxMap.get(py.name)!;
    const iz = idxMap.get(pz.name)!;
    const ir = pr ? idxMap.get(pr.name)! : -1;
    const ig = pg ? idxMap.get(pg.name)! : -1;
    const ib = pb ? idxMap.get(pb.name)! : -1;
    const inx = pnx ? idxMap.get(pnx.name)! : -1;
    const iny = pny ? idxMap.get(pny.name)! : -1;
    const inz = pnz ? idxMap.get(pnz.name)! : -1;

    const rIsInt = pr ? !pr.type.includes('float') && !pr.type.includes('double') : false;

    let parsed = 0;
    for (let li = 0; li < dataLines.length && parsed < vertexCount; li++) {
      const line = dataLines[li].trim();
      if (!line) continue;
      const cols = line.split(/\s+/);
      if (cols.length < 3) continue;

      const i3 = parsed * 3;
      const x = parseFloat(cols[ix]);
      const y = parseFloat(cols[iy]);
      const z = parseFloat(cols[iz]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;

      positions[i3] = x;
      positions[i3 + 1] = y;
      positions[i3 + 2] = z;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      if (hasColor && cols.length > Math.max(ir, ig, ib)) {
        colors[i3] = colorToFloat(parseFloat(cols[ir]), rIsInt);
        colors[i3 + 1] = colorToFloat(parseFloat(cols[ig]), rIsInt);
        colors[i3 + 2] = colorToFloat(parseFloat(cols[ib]), rIsInt);
      }

      if (hasNormal && cols.length > Math.max(inx, iny, inz)) {
        normals[i3] = parseFloat(cols[inx]) || 0;
        normals[i3 + 1] = parseFloat(cols[iny]) || 1;
        normals[i3 + 2] = parseFloat(cols[inz]) || 0;
      }

      parsed++;
    }

    if (parsed === 0) {
      throw new Error('No valid vertices could be read from ASCII PLY file.');
    }

    const finalPos: Float32Array = parsed === vertexCount ? positions : positions.subarray(0, parsed * 3);
    const finalCol: Float32Array = parsed === vertexCount ? colors : colors.subarray(0, parsed * 3);
    let finalNorm: Float32Array = parsed === vertexCount ? normals : normals.subarray(0, parsed * 3);

    if (!hasColor) {
      for (let i = 0; i < parsed; i++) {
        const [r, g, b] = elevationFallbackColor(finalPos[i * 3 + 1], minY, maxY);
        finalCol[i * 3] = r;
        finalCol[i * 3 + 1] = g;
        finalCol[i * 3 + 2] = b;
      }
    }

    centerAndNormalizeCloud(finalPos, parsed);
    if (!hasNormal) {
      finalNorm = estimateRadialNormals(finalPos, parsed);
    }

    return {
      name,
      count: parsed,
      positions: finalPos.slice(),
      colors: finalCol.slice(),
      normals: finalNorm.slice(),
    };
  }

  // Binary PLY
  const littleEndian = format === 'binary_little_endian';
  const expectedBytes = headerEndOffset + vertexCount * stride;
  if (bytes.byteLength < expectedBytes) {
    throw new Error('Truncated binary PLY file: buffer is smaller than header specifies.');
  }

  const view = new DataView(buffer);
  const rIsInt = pr ? !pr.type.includes('float') && !pr.type.includes('double') : false;

  for (let i = 0; i < vertexCount; i++) {
    const base = headerEndOffset + i * stride;
    const i3 = i * 3;
    const x = readPlyValue(view, base + px.offset, px.type, littleEndian);
    const y = readPlyValue(view, base + py.offset, py.type, littleEndian);
    const z = readPlyValue(view, base + pz.offset, pz.type, littleEndian);

    positions[i3] = x;
    positions[i3 + 1] = y;
    positions[i3 + 2] = z;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;

    if (hasColor && pr && pg && pb) {
      colors[i3] = colorToFloat(readPlyValue(view, base + pr.offset, pr.type, littleEndian), rIsInt);
      colors[i3 + 1] = colorToFloat(readPlyValue(view, base + pg.offset, pg.type, littleEndian), rIsInt);
      colors[i3 + 2] = colorToFloat(readPlyValue(view, base + pb.offset, pb.type, littleEndian), rIsInt);
    }

    if (hasNormal && pnx && pny && pnz) {
      normals[i3] = readPlyValue(view, base + pnx.offset, pnx.type, littleEndian);
      normals[i3 + 1] = readPlyValue(view, base + pny.offset, pny.type, littleEndian);
      normals[i3 + 2] = readPlyValue(view, base + pnz.offset, pnz.type, littleEndian);
    }
  }

  if (!hasColor) {
    for (let i = 0; i < vertexCount; i++) {
      const [r, g, b] = elevationFallbackColor(positions[i * 3 + 1], minY, maxY);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }
  }

  centerAndNormalizeCloud(positions, vertexCount);
  const finalNormals = hasNormal ? normals : estimateRadialNormals(positions, vertexCount);

  return {
    name,
    count: vertexCount,
    positions,
    colors,
    normals: finalNormals,
  };
}

/**
 * Parses .XYZ or .PTS ASCII point cloud files.
 * Supports formats:
 * - x y z
 * - x y z r g b
 * - x y z intensity r g b (common .PTS format)
 * - x y z nx ny nz r g b
 */
export function parseAsciiCloud(
  text: string,
  ext: 'xyz' | 'pts',
  name = 'Imported Cloud',
): PointCloudData {
  const lines = text.split(/\r?\n/);
  const posList: number[] = [];
  const colList: number[] = [];
  let hasExplicitColor = false;
  let minY = Infinity;
  let maxY = -Infinity;

  let startIdx = 0;
  // .PTS files often start with a single integer declaring point count
  if (ext === 'pts') {
    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) continue;
      if (/^\d+$/.test(trimmed)) {
        startIdx = i + 1;
      }
      break;
    }
  }

  for (let i = startIdx; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) continue;
    const cols = trimmed.split(/[\s,;]+/);
    if (cols.length < 3) continue;

    const x = parseFloat(cols[0]);
    const y = parseFloat(cols[1]);
    const z = parseFloat(cols[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;

    posList.push(x, y, z);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;

    if (ext === 'pts' && cols.length >= 7) {
      hasExplicitColor = true;
      const r = parseFloat(cols[4]);
      const g = parseFloat(cols[5]);
      const b = parseFloat(cols[6]);
      colList.push(
        colorToFloat(r, r > 1.001 || g > 1.001 || b > 1.001),
        colorToFloat(g, r > 1.001 || g > 1.001 || b > 1.001),
        colorToFloat(b, r > 1.001 || g > 1.001 || b > 1.001),
      );
    } else if (cols.length >= 6) {
      hasExplicitColor = true;
      const cOffset = cols.length >= 9 ? 6 : 3;
      const r = parseFloat(cols[cOffset]);
      const g = parseFloat(cols[cOffset + 1]);
      const b = parseFloat(cols[cOffset + 2]);
      const is255 = r > 1.001 || g > 1.001 || b > 1.001;
      colList.push(
        colorToFloat(r, is255),
        colorToFloat(g, is255),
        colorToFloat(b, is255),
      );
    } else {
      colList.push(0, 0, 0);
    }
  }

  const count = posList.length / 3;
  if (count === 0) {
    throw new Error(`No valid 3D points found in .${ext.toUpperCase()} file.`);
  }

  const positions = new Float32Array(posList);
  const colors = new Float32Array(colList);

  if (!hasExplicitColor) {
    for (let i = 0; i < count; i++) {
      const [r, g, b] = elevationFallbackColor(positions[i * 3 + 1], minY, maxY);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }
  }

  centerAndNormalizeCloud(positions, count);
  const normals = estimateRadialNormals(positions, count);

  return { name, count, positions, colors, normals };
}

/**
 * Full browser ingestion pipeline: detects format (.PLY / .XYZ / .PTS),
 * parses, centers & normalizes, subsamples to targetCount, and spatially sorts.
 */
export function ingestPointCloudBuffer(
  buffer: ArrayBuffer,
  filename: string,
  targetCount: number,
  sortMode: SortMode,
): PointCloudData {
  const lower = filename.toLowerCase();
  const baseName = filename.replace(/\.[^.]+$/, '');
  let cloud: PointCloudData;

  if (lower.endsWith('.ply')) {
    cloud = parsePlyBuffer(buffer, baseName);
  } else if (lower.endsWith('.pts')) {
    const text = new TextDecoder('utf-8').decode(buffer);
    cloud = parseAsciiCloud(text, 'pts', baseName);
  } else if (lower.endsWith('.xyz') || lower.endsWith('.txt') || lower.endsWith('.asc')) {
    const text = new TextDecoder('utf-8').decode(buffer);
    cloud = parseAsciiCloud(text, 'xyz', baseName);
  } else {
    throw new Error('Unsupported file format. Please drop a .PLY, .XYZ, or .PTS point cloud.');
  }

  cloud.sourceFile = filename;
  // Sort first for spatially stratified subsampling, or resample then sort
  const sorted = sortPointCloud(cloud, sortMode);
  return sorted.count > targetCount ? resamplePointCloud(sorted, targetCount) : sorted;
}
