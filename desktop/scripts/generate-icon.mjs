// Generates build/icon.png and build/icon.ico with no external dependencies.
// Run: npm run icon
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const buildDir = path.resolve(here, '..', 'build');
fs.mkdirSync(buildDir, { recursive: true });

const COLORS = {
  cream: [247, 244, 234],
  border: [228, 222, 207],
  green: [47, 90, 60],
  greenDark: [31, 61, 43],
  flesh: [247, 244, 234],
  pit: [184, 107, 75],
  leaf: [157, 184, 154],
  shadow: [31, 61, 43, 0.12]
};

function insideEllipse(x, y, cx, cy, rx, ry, angle = 0) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = x - cx;
  const dy = y - cy;
  const px = dx * cos + dy * sin;
  const py = -dx * sin + dy * cos;
  return (px * px) / (rx * rx) + (py * py) / (ry * ry) <= 1;
}

function insideRoundedRect(x, y, left, top, size, radius) {
  if (x < left || y < top || x > left + size || y > top + size) return false;
  const nx = Math.min(Math.max(x, left + radius), left + size - radius);
  const ny = Math.min(Math.max(y, top + radius), top + size - radius);
  const dx = x - nx;
  const dy = y - ny;
  return dx * dx + dy * dy <= radius * radius;
}

function blend(base, over) {
  const alpha = over[3] === undefined ? 1 : over[3];
  return [
    base[0] + (over[0] - base[0]) * alpha,
    base[1] + (over[1] - base[1]) * alpha,
    base[2] + (over[2] - base[2]) * alpha,
    base[3] === undefined ? 1 : base[3]
  ];
}

function colorAt(x, y, size) {
  const s = size / 256;
  const radius = 46 * s;
  if (!insideRoundedRect(x, y, 0, 0, size - 1, radius)) return [0, 0, 0, 0];

  let color = [...COLORS.cream, 1];
  if (!insideRoundedRect(x, y, 2 * s, 2 * s, size - 6 * s, radius - 2 * s)) {
    // Soft inner edge.
    color = blend(color, [...COLORS.border, 0.55]);
  }
  if (insideRoundedRect(x, y, 6 * s, 6 * s, size - 14 * s, radius - 5 * s)) {
    color = [...COLORS.cream, 1];
  }

  // Ground shadow.
  if (insideEllipse(x, y, 128 * s, 213 * s, 66 * s, 13 * s)) {
    color = blend(color, [...COLORS.green, 0.1]);
  }

  // Leaf sits behind the fruit shoulder.
  if (insideEllipse(x, y, 161 * s, 48 * s, 30 * s, 13 * s, -0.52)) {
    color = [...COLORS.leaf, 1];
  }
  if (insideEllipse(x, y, 133 * s, 34 * s, 7 * s, 22 * s, -0.34)) {
    color = [...COLORS.greenDark, 1];
  }

  // Avocado body: wide base plus a narrower shoulder.
  const body = insideEllipse(x, y, 128 * s, 142 * s, 73 * s, 82 * s)
    || insideEllipse(x, y, 128 * s, 84 * s, 51 * s, 58 * s);
  if (body) {
    color = [...COLORS.green, 1];
    const flesh = insideEllipse(x, y, 128 * s, 146 * s, 59 * s, 68 * s)
      || insideEllipse(x, y, 128 * s, 90 * s, 39 * s, 45 * s);
    if (flesh) {
      color = [...COLORS.flesh, 1];
      if (insideEllipse(x, y, 128 * s, 158 * s, 26 * s, 31 * s)) {
        color = [...COLORS.pit, 1];
      }
    }
  }

  return color;
}

function renderRgba(size) {
  const data = Buffer.alloc(size * size * 4);
  const samples = 3;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const color = colorAt(x + (sx + 0.5) / samples, y + (sy + 0.5) / samples, size);
          const alpha = color[3] === undefined ? 1 : color[3];
          r += color[0] * alpha;
          g += color[1] * alpha;
          b += color[2] * alpha;
          a += alpha;
        }
      }
      const total = samples * samples;
      const alpha = a / total;
      const index = (y * size + x) * 4;
      data[index] = alpha > 0 ? Math.round(r / a) : 0;
      data[index + 1] = alpha > 0 ? Math.round(g / a) : 0;
      data[index + 2] = alpha > 0 ? Math.round(b / a) : 0;
      data[index + 3] = Math.round(alpha * 255);
    }
  }
  return data;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function encodeIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);

  const directory = Buffer.alloc(16 * entries.length);
  let offset = 6 + directory.length;
  const blobs = [];
  entries.forEach((entry, index) => {
    const base = index * 16;
    directory[base] = entry.size >= 256 ? 0 : entry.size;
    directory[base + 1] = entry.size >= 256 ? 0 : entry.size;
    directory[base + 2] = 0;
    directory[base + 3] = 0;
    directory.writeUInt16LE(1, base + 4);
    directory.writeUInt16LE(32, base + 6);
    directory.writeUInt32LE(entry.png.length, base + 8);
    directory.writeUInt32LE(offset, base + 12);
    offset += entry.png.length;
    blobs.push(entry.png);
  });

  return Buffer.concat([header, directory, ...blobs]);
}

const png512 = encodePng(512, renderRgba(512));
fs.writeFileSync(path.join(buildDir, 'icon.png'), png512);

const icoEntries = [16, 24, 32, 48, 64, 128, 256].map((size) => ({
  size,
  png: encodePng(size, renderRgba(size))
}));
fs.writeFileSync(path.join(buildDir, 'icon.ico'), encodeIco(icoEntries));

console.log(`Wrote ${path.join(buildDir, 'icon.png')} and ${path.join(buildDir, 'icon.ico')}`);
