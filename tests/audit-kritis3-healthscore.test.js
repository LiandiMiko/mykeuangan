const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

// Audit semua skill 10 Des 2026 — Kritis 3: skor kesehatan
// deterministik dari data, bukan karangan model AI.

const ai = require('../web/finance-analysis-ai.js');
const { computeHealthScore, buildGeminiCashflowPrompt, parseGeminiCashflowResponse, CASHFLOW_ANALYSIS_SCHEMA } = ai;

test('kritis3: rumus skor — fixture sehat terhitung persis', () => {
  // Tabungan 20% -> 100 (bobot 35); dana darurat 6 bln -> 100 (30);
  // utang/aset 0% -> 100 (20); anggaran terpakai 80% -> 100 (15).
  const r = computeHealthScore({
    incomeTotal: 10000000, savingsRate: 20,
    healthRatios: { emergencyRunwayMonths: 6, debtToAssetPct: 0 },
    budgetSummary: { budgetTotal: 5000000, actualTotal: 4000000 }
  });
  assert.equal(r.score, 100);
  assert.equal(r.label, 'Sehat');
  assert.equal(r.components.length, 4);
});

test('kritis3: rumus skor — fixture campur terhitung persis', () => {
  // Tabungan 10% -> 50 (35); dana darurat 3 bln -> 50 (30);
  // utang/aset 30% -> 70 (20); anggaran lewat 25% -> 50 (15).
  // (50*35 + 50*30 + 70*20 + 50*15) / 100 = 54
  const r = computeHealthScore({
    incomeTotal: 8000000, savingsRate: 10,
    healthRatios: { emergencyRunwayMonths: 3, debtToAssetPct: 30 },
    budgetSummary: { budgetTotal: 4000000, actualTotal: 5000000 }
  });
  assert.equal(r.score, 54);
  assert.equal(r.label, 'Waspada');
  const byKey = Object.fromEntries(r.components.map((c) => [c.key, c.score]));
  assert.deepEqual(byKey, { savingsRate: 50, emergencyRunway: 50, debtToAsset: 70, budgetAdherence: 50 });
});

test('kritis3: defisit + tanpa dana darurat skor rendah, bukan tebakan', () => {
  const r = computeHealthScore({
    incomeTotal: 5000000, savingsRate: -10,
    healthRatios: { emergencyRunwayMonths: 0, debtToAssetPct: 100 },
    budgetSummary: { budgetTotal: 0, actualTotal: 0 }
  });
  assert.equal(r.score, 0);
  assert.equal(r.label, 'Perlu Perhatian');
  // Komponen anggaran dilewati (tidak ada budget), bobot dinormalisasi.
  assert.equal(r.components.length, 3);
});

test('kritis3: data tak cukup -> skor null + alasan', () => {
  const noIncome = computeHealthScore({
    incomeTotal: 0, savingsRate: 0,
    healthRatios: { emergencyRunwayMonths: 6, debtToAssetPct: 0 }
  });
  assert.equal(noIncome.score, null);
  assert.match(noIncome.reason, /pemasukan/);

  const empty = computeHealthScore({});
  assert.equal(empty.score, null);
  assert.ok(empty.reason.length > 0);
});

test('kritis3: prompt + skema tidak lagi meminta skor dari model', () => {
  assert.equal(CASHFLOW_ANALYSIS_SCHEMA.properties.healthScore, undefined);
  assert.ok(!CASHFLOW_ANALYSIS_SCHEMA.required.includes('healthScore'));
  const promptId = buildGeminiCashflowPrompt({ period: '2026-12' }, 'id');
  const promptEn = buildGeminiCashflowPrompt({ period: '2026-12' }, 'en');
  assert.doesNotMatch(promptId, /"healthScore": bilangan/);
  assert.match(promptId, /JANGAN mengeluarkan angka skor/);
  assert.match(promptEn, /Do NOT output a health score/);
});

test('kritis3: angka skor dari model diabaikan parser', () => {
  const parsed = parseGeminiCashflowResponse(
    '{"healthScore": 99, "statusLabel": "Sehat", "ringkasan": "Bagus", "sorotan": [], "bocorAnggaran": [], "rekomendasi": []}');
  assert.equal(parsed.healthScore, null);
  assert.equal(parsed.statusLabel, '');
  assert.equal(parsed.ringkasan, 'Bagus');
});

test('kritis3: UI menampilkan dasar rumus skor', () => {
  const uiAi = fs.readFileSync('web/ui-ai.js', 'utf8');
  assert.match(uiAi, /computeHealthScore\(payload\)/);
  assert.match(uiAi, /bukan tebakan AI/);
  assert.doesNotMatch(uiAi, /parsed\.healthScore/);
});
