const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = (name) => fs.readFileSync(path.join(__dirname, '../web', name), 'utf8');

function setupHandlers(rpc) {
  const core = { sb: { rpc }, handlers: {}, fail: (err) => { if (err) throw new Error(err.message); } };
  vm.runInNewContext(source('supabase-planning.js'), { window: { __mkSb: core } });
  return core.handlers;
}

const fixture = {
  archived: true, role: 'editor',
  summary: { income: '9007199254740993.10', expense: '0.15', net: '9007199254740992.95', count: 1002 },
  transactions: [{ id: 'last', tanggal: '2026-12-01', created_at: '2026-12-05T04:00:00+00:00', nominal: '70.15' }],
  has_more: true
};

test('ledger API uses server totals, drops email, and sends the full cursor', async () => {
  const requests = [];
  const data = await setupHandlers(async (name, params) => {
    requests.push([name, params]);
    return { data: name === 'get_workspace_ledger_page' ? fixture : [{
      user_id: 'user', role: 'viewer', display_name: 'Kasir', email: 'redacted@example.invalid'
    }] };
  }).api_getWorkspaceLedger('test', { date: '2026-12-05', createdAt: '2026-12-05T05:00:00+00:00', id: 'before' });
  assert.equal(requests[0][0], 'get_workspace_ledger_page');
  assert.equal(requests[0][1].p_before_id, 'before');
  assert.equal(requests[0][1].p_before_date, '2026-12-05');
  assert.equal(data.summary.net, '9007199254740992.95');
  assert.equal(data.nextCursor.createdAt, '2026-12-05T04:00:00+00:00');
  assert.equal('email' in data.members[0], false);
  assert.equal(data.archived, true);
});

test('new workspace UI advertises no writes on older schema or an archived ledger', async () => {
  const unavailable = await setupHandlers(async () => ({ error: { code: 'PGRST202' } })).api_getWorkspaces();
  assert.equal(unavailable.migrationNeeded, true);

  const displays = [];
  const window = {};
  vm.runInNewContext(source('ui-feat-settings.js'), {
    window, Swal: { fire: async (args) => displays.push(args) },
    callServer: async (method) => (method === 'api_getWorkspaces' ? unavailable : {
      ...fixture, members: [{ userId: 'user', role: 'viewer', displayName: 'Kasir', email: 'redacted@example.invalid' }],
      nextCursor: { date: '2026-12-01', createdAt: '2026-12-05T04:00:00+00:00', id: 'last' },
    }),
    t: (key) => key, getSwalClass: () => '', escapeHtmlJS: String, escapeAttrJS: String,
    showActionError: (err) => { throw err; }
  });
  await window.openSharedWorkspacesModal();
  assert.doesNotMatch(displays[0].html, /ws-create-btn|ws-join-btn/);
  await window.openWorkspaceLedgerModal({ id: 'test', name: 'Tutup', role: 'owner' });
  const html = displays[1].html;
  assert.match(html, /Ringkasan semua transaksi \(1002\)/);
  assert.match(html, /9\.007\.199\.254\.740\.992,95/);
  assert.match(html, /ws-btn-next/);
  assert.doesNotMatch(html, /ws-btn-add-tx|ws-btn-close-ws|ws-btn-transfer-owner|redacted@example/);
});
