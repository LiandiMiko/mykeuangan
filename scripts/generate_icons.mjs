import fs from 'node:fs';
import zlib from 'node:zlib';

// FASE B (audit dashboard saran 10): generator ikon diperluas —
// 4 ikon shortcut PWA yang BERBEDA (dulu keempatnya memakai
// icons/icon-192.png yang sama, jadi tidak bisa dibedakan sekilas).
// Tekniknya sama persis dengan generator lama (pixel RGBA + zlib,
// tanpa dependensi baru): latar warna khas per aksi + motif dompet
// putih yang sama + glif tengah (minus / plus / scan / grafik).
// Ikon lama (icon-192/512/maskable) TIDAK DIUBAH — createPNG()
// di bawah ini byte-identik dengan versi sebelumnya.

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const combined = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  let c = ~0;
  for (let i = 0; i < combined.length; i++) {
    c ^= combined[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  crc.writeUInt32BE((~c) >>> 0, 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePNG(width, height, rows) {
  const rawData = Buffer.concat(rows);
  const compressed = zlib.deflateSync(rawData);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([sig, makeChunk('IHDR', ihdr), makeChunk('IDAT', compressed), makeChunk('IEND', Buffer.alloc(0))]);
}

function createPNG(size) {
  const width = size, height = size;
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 4);
    row[0] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const idx = 1 + x * 4;
      // Blue background #2563eb
      row[idx] = 0x25;
      row[idx + 1] = 0x63;
      row[idx + 2] = 0xeb;
      row[idx + 3] = 0xff;
      // Draw centered wallet white rectangle
      const pad = Math.floor(size * 0.22);
      if (x >= pad && x < size - pad && y >= pad && y < size - pad) {
        row[idx] = 0xff;
        row[idx + 1] = 0xff;
        row[idx + 2] = 0xff;
      }
      // Draw clasp
      const claspLeft = Math.floor(size * 0.55), claspRight = size - pad;
      const claspTop = Math.floor(size * 0.44), claspBottom = Math.floor(size * 0.58);
      if (x >= claspLeft && x <= claspRight && y >= claspTop && y <= claspBottom) {
        row[idx] = 0x0f;
        row[idx + 1] = 0x17;
        row[idx + 2] = 0x2a;
      }
    }
    rows.push(row);
  }
  return encodePNG(width, height, rows);
}

// Ikon shortcut: latar warna aksi + dompet putih + glif warna latar
// di tengah dompet (pengganti clasp, supaya glif tidak bertabrakan).
// glyph: 'minus' | 'plus' | 'scan' | 'chart'.
function createShortcutPNG(size, bg, glyph) {
  const width = size, height = size;
  const rows = [];
  const pad = Math.floor(size * 0.22);
  const inRect = (x, y, x0, y0, x1, y1) => x >= x0 && x < x1 && y >= y0 && y < y1;
  // Glif digambar sebagai kumpulan persegi (koordinat fraksi ukuran).
  const glyphRects = (g) => {
    const r = (fx0, fy0, fx1, fy1) => [
      Math.floor(size * fx0), Math.floor(size * fy0),
      Math.floor(size * fx1), Math.floor(size * fy1)
    ];
    if (g === 'minus') return [r(0.36, 0.47, 0.64, 0.53)];
    if (g === 'plus') return [r(0.36, 0.47, 0.64, 0.53), r(0.47, 0.36, 0.53, 0.64)];
    if (g === 'scan') {
      const t = 0.05; // tebal braket
      return [
        r(0.34, 0.34, 0.46, 0.34 + t), r(0.34, 0.34, 0.34 + t, 0.46),
        r(0.54, 0.34, 0.66, 0.34 + t), r(0.66 - t, 0.34, 0.66, 0.46),
        r(0.34, 0.66 - t, 0.46, 0.66), r(0.34, 0.54, 0.34 + t, 0.66),
        r(0.54, 0.66 - t, 0.66, 0.66), r(0.66 - t, 0.54, 0.66, 0.66)
      ];
    }
    if (g === 'chart') {
      return [
        r(0.35, 0.52, 0.42, 0.62),
        r(0.465, 0.44, 0.535, 0.62),
        r(0.58, 0.36, 0.65, 0.62)
      ];
    }
    return [];
  };
  const rects = glyphRects(glyph);
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 4);
    row[0] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const idx = 1 + x * 4;
      row[idx] = bg[0];
      row[idx + 1] = bg[1];
      row[idx + 2] = bg[2];
      row[idx + 3] = 0xff;
      if (x >= pad && x < size - pad && y >= pad && y < size - pad) {
        row[idx] = 0xff;
        row[idx + 1] = 0xff;
        row[idx + 2] = 0xff;
      }
      for (const [x0, y0, x1, y1] of rects) {
        if (inRect(x, y, x0, y0, x1, y1)) {
          row[idx] = bg[0];
          row[idx + 1] = bg[1];
          row[idx + 2] = bg[2];
        }
      }
    }
    rows.push(row);
  }
  return encodePNG(width, height, rows);
}

const SHORTCUT_ICONS = [
  // [nama berkas, warna latar [r,g,b], glif]
  ['shortcut-pengeluaran.png', [0xe1, 0x1d, 0x48], 'minus'], // rose-600
  ['shortcut-pemasukan.png', [0x05, 0x96, 0x69], 'plus'], // emerald-600
  ['shortcut-scan.png', [0xd9, 0x77, 0x06], 'scan'], // amber-600
  ['shortcut-budgeting.png', [0x4f, 0x46, 0xe5], 'chart'] // indigo-600
];

fs.mkdirSync('web/icons', { recursive: true });
fs.writeFileSync('web/icons/icon-192.png', createPNG(192));
fs.writeFileSync('web/icons/icon-512.png', createPNG(512));
fs.writeFileSync('web/icons/icon-maskable.png', createPNG(512));
for (const [name, bg, glyph] of SHORTCUT_ICONS) {
  fs.writeFileSync(`web/icons/${name}`, createShortcutPNG(192, bg, glyph));
}
console.log('Icons generated successfully');
console.log(`Shortcut icons: ${SHORTCUT_ICONS.map(([n]) => n).join(', ')}`);
