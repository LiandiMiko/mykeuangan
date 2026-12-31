const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const read=p=>fs.readFileSync(p,'utf8');
test('release: version, lockfile, update card and count stay synchronized',()=>{
 const pkg=JSON.parse(read('package.json')),lock=JSON.parse(read('package-lock.json'));
 const html=read('src/Index.html'),updates=read('src/updates.html'),readme=read('README.md'),setupDoc=read('docs/SETUP.md');
 assert.equal(lock.version,pkg.version);assert.equal(lock.packages[''].version,pkg.version);
 assert.ok(html.includes('name="app-version" content="'+pkg.version+'"'));
 assert.match(html,new RegExp('id="navUpdatesVersion"[^>]*>v'+pkg.version.replaceAll('.','\\.')+'<'));
 assert.ok(updates.includes('data-latest-version="v'+pkg.version+'"'));
 const ids=[...updates.matchAll(/data-release-id="([^"]+)"/g)].map(m=>m[1]);
 assert.equal(new Set(ids).size,ids.length);
 assert.ok(ids[0].endsWith('-v'+pkg.version));
 const cardCount=(updates.match(/<(?:article|details)\s+data-release-card\b/g)||[]).length;
 assert.ok(updates.includes('Menampilkan '+cardCount+' rilis'));
 assert.ok(readme.includes('**v'+pkg.version+'**'));
 assert.ok(readme.includes('Version-v'+pkg.version+'-'));
 assert.ok(setupDoc.includes('MyKeuGuech-v'+pkg.version+'-debug.apk'));
});
test('release reconciliation: historical v3.20.38 card retained and migration mapping recorded',()=>{
 const updates=read('src/updates.html');
 assert.match(updates,/<details data-release-card data-release-details data-release-id="2026-12-01-v3\.20\.38"/);
 const audit=read('anti-slop/audit-063-release-reconciliation-2026-12-01.md');
 for(const file of ['pin_default_wallet_search_path','wallet_ownership_and_privileges','financial_rpc_active_account','financial_insert_locking','atomic_recurring','financial_rpc_idempotency','financial_balance_precision','restore_integrity'])assert.ok(audit.includes(file),file);
 assert.ok(audit.includes('20261201054338'));
 assert.ok(audit.includes('20261201082114'));
});
