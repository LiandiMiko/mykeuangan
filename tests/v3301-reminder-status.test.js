const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync('web/ui-reminders.js', 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));

function fixture(response, demo = false) {
  let time = 100000;
  const state = { calls: 0, renders: 0, html: '', response };
  const context = {
    __mkDemoMode: demo, __mkAuthUserId: 'a', DB: {}, Date: { now: () => time },
    // Bound runaway microtasks even when run against the original regression.
    document: { getElementById: () => state.renders < 100 ? {} : null },
    renderHtml: (_, html) => { state.renders++; state.html = html; },
    t: k => k, escapeHtmlJS: String, mkActionAttrs: name => 'data-action="' + name + '"',
    callServer: async name => {
      state.calls++;
      assert.equal(name, 'api_getTelegramBotStatus');
      if (state.response instanceof Error) throw state.response;
      return state.response;
    }
  };
  vm.runInNewContext(source,context);
  return { state, context, tick: ms => {time += ms;} };
}

for (const [label, response, key, ttl] of [
  ['disconnected',{connected:false},'bot_not_connected',10000],
  ['offline',new Error('offline'),'bot_unavailable',10000],
  ['connected',{connected:true},'bot_connected',60000]
]) test('Settings settles after one status request: '+label,async()=>{
  const {state,context,tick} = fixture(response);
  context.renderReminderSettings();
  await settle();
  assert.equal(state.renders,2);
  assert.equal(state.calls,1);
  assert.ok(state.html.includes('reminder.'+key));
  assert.ok(state.html.includes('refreshReminderBotStatus'));
  tick(ttl-1);
  context.renderReminderSettings();
  await settle();
  assert.equal(state.renders,3);
  assert.equal(state.calls,1);
  tick(1);
  context.renderReminderSettings();
  await settle();
  assert.equal(state.calls,2);
  assert.equal(state.renders,5);
});

test('manual refresh bypasses cached negative result and coalesces repeated clicks',async()=>{
  const {state,context} = fixture({connected:false});
  context.renderReminderSettings();
  await settle();
  let finish;
  state.response = new Promise(resolve=>{finish=resolve;});
  context.refreshReminderBotStatus();
  context.refreshReminderBotStatus();
  context.renderReminderSettings();
  await settle();
  assert.equal(state.calls,2);
  const before=state.renders;
  finish({connected:true});
  await settle();
  assert.equal(state.renders,before+1);
  assert.match(state.html,/reminder\.bot_connected/);
});

test('demo never checks Telegram',async()=>{
  const {state,context} = fixture(null,true);
  context.renderReminderSettings();
  await settle();
  assert.equal(state.renders,1);
  assert.equal(state.calls,0);
  assert.doesNotMatch(state.html,/refreshReminderBotStatus/);
});

test('late response cannot replace another account status',async()=>{
  let finish;
  const {state,context}=fixture(new Promise(resolve=>{finish=resolve;}));
  context.renderReminderSettings();
  await settle();
  context.__mkAuthUserId='b';
  state.response={connected:false};
  context.renderReminderSettings();
  await settle();
  finish({connected:true});
  await settle();
  assert.equal(state.calls,2);
  assert.match(state.html,/reminder\.bot_not_connected/);
});
