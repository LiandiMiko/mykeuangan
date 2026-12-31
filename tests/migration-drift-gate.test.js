// Gerbang + probe drift migrasi (tambal drift 11 Des 2026).
// Fixture murni di memori — tidak membaca file di luar repo,
// tidak tergantung tanggal/jam nyata.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');

async function loadScripts() {
  const gate = await import(pathToFileURL(path.join(root, 'scripts', 'check-migration-drift.mjs')).href);
  const probe = await import(pathToFileURL(path.join(root, 'scripts', 'probe-migration-drift.mjs')).href);
  return { gate, probe };
}

test('repo asli: manifest selaras file migrasi + RPC klien terdefinisi', async () => {
  const { gate } = await loadScripts();
  const data = gate.collectFromRepo(root);
  assert.deepEqual(gate.checkDrift(data), []);
  assert.ok(data.migrationFiles.length >= 66);
  // RPC kelas drift 5 Des wajib terdeteksi sebagai panggilan klien.
  for (const rpc of [
    'add_split_transaction',
    'get_my_workspaces',
    'get_workspace_ledger_page',
    'archive_shared_workspace',
    'transfer_workspace_ownership',
    'restore_backup',
    'restore_backup_v2'
  ]) {
    assert.ok(data.clientRpcs.has(rpc), `RPC klien tidak terdeteksi: ${rpc}`);
    assert.ok(data.definedFunctions.has(rpc), `RPC tidak terdefinisi migrasi: ${rpc}`);
  }
});

test('gerbang GAGAL bila manifest tertinggal (drift buatan)', async () => {
  const { gate } = await loadScripts();
  const problems = gate.checkDrift({
    migrationFiles: ['20261212000000_belum_dipasang.sql'],
    manifest: { migrations: [] },
    clientRpcs: new Set(),
    definedFunctions: new Set()
  });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /manifest tertinggal/);
});

test('gerbang GAGAL bila status belum applied / ledgerVersion kosong', async () => {
  const { gate } = await loadScripts();
  const problems = gate.checkDrift({
    migrationFiles: ['20261212000000_contoh.sql'],
    manifest: {
      migrations: [{
        file: '20261212000000_contoh.sql',
        version: '20261212000000',
        name: 'contoh',
        ledgerVersion: '',
        status: 'pending'
      }]
    },
    clientRpcs: new Set(),
    definedFunctions: new Set()
  });
  assert.equal(problems.length, 2);
});

test('gerbang GAGAL bila RPC klien tidak didefinisikan migrasi', async () => {
  const { gate } = await loadScripts();
  const problems = gate.checkDrift({
    migrationFiles: [],
    manifest: { migrations: [] },
    clientRpcs: new Set(['rpc_hantu']),
    definedFunctions: new Set(['rpc_lain'])
  });
  assert.deepEqual(problems.length, 1);
  assert.match(problems[0], /rpc_hantu/);
});

test('ekstraksi RPC menangkap bentuk ternary restore', async () => {
  const { gate } = await loadScripts();
  const rpcs = gate.extractClientRpcs(
    "await sb.rpc(v2 ? 'restore_backup_v2' : 'restore_backup', { p_payload: payload });"
  );
  assert.deepEqual([...rpcs].sort(), ['restore_backup', 'restore_backup_v2']);
});

test('probe: snapshot cocok manifest = bersih; drift = melapor', async () => {
  const { probe } = await loadScripts();
  const manifest = {
    migrations: [{
      file: '20261211120000_migration_drift_probe.sql',
      version: '20261211120000',
      name: 'migration_drift_probe',
      ledgerVersion: '20261211120000',
      status: 'applied'
    }]
  };
  const clientRpcs = new Set(['get_my_workspaces']);
  assert.deepEqual(
    probe.compareSnapshot({ manifest, clientRpcs }, {
      ledger: [{ version: '20261211120000', name: 'migration_drift_probe' }],
      functions: ['get_my_workspaces', 'migration_drift_snapshot']
    }),
    []
  );
  const drift = probe.compareSnapshot({ manifest, clientRpcs }, {
    ledger: [{ version: '20261201054338', name: 'di_luar_manifest' }],
    functions: []
  });
  assert.equal(drift.length, 3);
  assert.match(drift.join('\n'), /ABSEN di produksi: get_my_workspaces/);
});

test('workflow probe terjadwal + gerbang terpasang di job verify', () => {
  const probeYml = fs.readFileSync(
    path.join(root, '.github', 'workflows', 'migration-drift-probe.yml'), 'utf8');
  assert.match(probeYml, /schedule:/);
  assert.match(probeYml, /probe-migration-drift\.mjs/);
  const deployYml = fs.readFileSync(
    path.join(root, '.github', 'workflows', 'deploy.yml'), 'utf8');
  assert.match(deployYml, /check-migration-drift\.mjs/);
});
