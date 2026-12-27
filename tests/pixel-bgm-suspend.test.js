// Lag menetap sesudah ganti tema di APK (27 Des 2026): AudioContext
// backsound Pixel dulu tetap "running" sesudah musik/efek berhenti,
// sehingga thread audio Android jalan terus sampai aplikasi ditutup.
// Mengunci: konteks di-suspend saat tidak ada suara dan dibangunkan
// lagi saat musik/efek dibutuhkan.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const src = fs.readFileSync('web/ui-pixel-bgm.js', 'utf8');

function body(name) {
  const start = src.indexOf('function ' + name + '(');
  return src.slice(start, src.indexOf('\n  }\n', start));
}

test('scheduleIdleSuspend men-suspend konteks hanya bila tidak ada suara', () => {
  const fn = body('scheduleIdleSuspend');
  assert.match(fn, /if \(playing \|\| starting \|\| !ctx \|\| ctx\.state !== 'running'\) return;/);
  assert.match(fn, /ctx\.suspend\(\)/);
});

test('stopPlayback (langsung, pudar, dan tanpa sumber) menjadwalkan suspend', () => {
  const fn = body('stopPlayback');
  assert.equal((fn.match(/scheduleIdleSuspend\(250\)/g) || []).length, 3);
});

test('startPlayback dan playSfx membatalkan suspend lalu membangunkan konteks', () => {
  assert.match(body('startPlayback'), /cancelIdleSuspend\(\);/);
  const sfx = body('playSfx');
  assert.match(sfx, /cancelIdleSuspend\(\);\s*if \(context\.state === 'suspended' && typeof context\.resume === 'function'\)/);
  assert.match(sfx, /if \(!playing && !starting\) scheduleIdleSuspend\(total \* 1000 \+ 400\);/);
  assert.match(body('startPlayback'), /context\.state === 'suspended' && typeof context\.resume === 'function'/);
});
