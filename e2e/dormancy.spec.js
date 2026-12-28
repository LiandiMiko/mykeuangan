// UI integration against disposable state. Database permissions and clock are
// exercised separately by tests/sql/dormancy-regression.sql.
const {test,expect}=require('@playwright/test');
const fs=require('node:fs');
function source(file,start,end){
  const js=fs.readFileSync(file,'utf8');
  const a=js.indexOf(start),b=js.indexOf(end,a);
  if(a<0||b<0) throw Error('Missing UI boundary in '+file);
  return js.slice(a,b);
}
for(const width of [390,1280]) test('Dorman: request, reject, retry, approve '+width,async({page},testInfo)=>{
  await page.setViewportSize({width,height:844});
  await page.setContent('<html lang="id"><style>body{font:16px system-ui;background:#eef7f4;color:#152d25}*{box-sizing:border-box}dialog::backdrop{background:#13281d55}button{border:none}</style><section id="adm-account-requests"></section></html>');
  await page.addScriptTag({content:[
    "const info={user_id:'demo',suspended_at:'2026-12-20',due:'2026-12-30',cap:'2027-01-06',can_request:true};",
    "const isAuthEn=()=>document.documentElement.lang==='en',sb={rpc:async(n,v)=>{if(n==='request_unsuspend'){info.status='pending';info.reason=v.p_reason;}return {data:info}}};",
    "const maskEmailsInText=()=> 'a***@example.com',Swal={fire:async()=>({isConfirmed:true,value:'demo'})},t=k=>k,getSwalClass=()=>'',promptAdminReauth=async()=> 'proof',callServer=async(name,id,status,token,rid,note)=>{if(token!=='proof'||rid!=='request')throw Error();info.status=status==='active'?'approved':'rejected';info.note=note;info.can_request=false},loadAdminData=async()=>renderAccountRequests([]);",
    source('web/supabase-auth.js','async function showDormantAccount','async function finishLogin'),
    source('web/ui-admin.js','function accountText','function buildAdminUserMeta')
  ].join('\n')});
  for(const approve of [false,true]){
    await page.evaluate(()=>{info.can_request=true;void showDormantAccount('demo');});
    await expect(page.locator('dialog')).toBeVisible();
    expect(await page.locator('dialog').evaluate(v=>v.scrollWidth<=v.clientWidth)).toBeTruthy();
    await testInfo.attach('suspend-'+width,{body:await page.screenshot(),contentType:'image/png'});
    await page.locator('textarea').fill('Uji <b>teks</b>');
    await page.locator('dialog button').first().click();
    await expect(page.locator('[role=status]')).toContainText('terkirim');
    await page.locator('dialog button').last().click();
    await expect(page.locator('dialog')).toHaveCount(0);
    await page.evaluate(()=>{void showDormantAccount('demo');});
    await expect(page.locator('dialog')).toContainText('Menunggu');
    await expect(page.locator('textarea')).toHaveCount(0);
    await page.locator('dialog button').last().click();
    await page.evaluate(()=>renderAccountRequests([{id:'demo',request_id:'request',request_reason:info.reason,requested_at:'2026-12-21'}]));
    await expect(page.locator('article b')).toHaveCount(0);
    await page.locator('article button').nth(approve?0:1).click();
    await expect(page.locator('article')).toHaveCount(0);
    expect(await page.evaluate(()=>info.status)).toBe(approve?'approved':'rejected');
    if(!approve){
      await page.evaluate(()=>{void showDormantAccount('demo');});
      await expect(page.locator('dialog')).toContainText('ditolak');
      await page.locator('dialog button').last().click();
      await expect(page.locator('dialog')).toHaveCount(0);
    }
  }
});
