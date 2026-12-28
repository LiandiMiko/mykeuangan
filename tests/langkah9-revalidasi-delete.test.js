// Langkah 9 gelombang Catat Cepat + Dipercaya (temuan S2 auditor
// penantang 10 Des 2026): revalidasi sesaat sebelum deleteUser.
// Kandidat dipilih dari snapshot awal run; pengguna yang aktif lagi
// DI TENGAH run tidak boleh terhapus. Logika murni diuji langsung,
// wiring index.ts diuji statis (pola guard-test repo).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { classifyUser, revalidateDeletion } = require('../supabase/functions/account-cleanup/logic.ts');
const indexTs = fs.readFileSync('supabase/functions/account-cleanup/index.ts', 'utf8');

const now = new Date('2026-12-10T02:00:00+07:00');
const candidate = {id:'account',role:'user',status:'suspended',suspend_reason:'dormant_auto',
 dormant_since:'2026-11-10T09:00:00+07:00',suspended_at:'2026-11-30T02:00:00+07:00',
 final_warning_at:'2026-12-09T02:00:00+07:00'};
test('revalidasi: suspended login leaves clock frozen, active login resets',()=>{
 assert.equal(classifyUser({...candidate,last_sign_in_at:now.toISOString()},now).action,'delete');
 assert.equal(classifyUser({...candidate,status:'active',last_sign_in_at:now.toISOString()},now).action,'skip');
});
for(const change of [{status:'active'},{role:'admin'},{suspend_reason:'manual'},{final_warning_at:null},
 {final_warning_at:'2026-12-08'},{final_warning_at:now.toISOString()},{dormant_since:null},
 {deletion_claimed_at:'2026-12-10'},{pending:true},{suspended_at:null}]) {
 test('revalidasi: cancel '+JSON.stringify(change),()=>{
   assert.notEqual(classifyUser({...candidate,...change},now).action,'delete');
 });
}
test('revalidasi: fresh check, atomic claim, delete, then clean up',()=>{
 let pos=0;
 for(const step of ['await fetchFreshUser(user.id)','fresh.final_warning_at !== user.final_warning_at',
   'data: claim',"claim !== 'claimed'",'auth.admin.deleteUser(user.id)','await revokeBotWebhook(user.id','await removeReceiptFiles(getAdminClient()','deletionNotification(user, lastChange)']){
   const next=indexTs.indexOf(step,pos);
   assert.ok(next>pos,step);pos=next;
 }
});
