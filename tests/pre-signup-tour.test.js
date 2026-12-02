const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

const authSource = readFileSync('web/supabase-auth.js', 'utf8');

test('tour explains the basics before showing both signup choices in ID and EN', () => {
  const window = {};
  runInNewContext(readFileSync('web/supabase-auth-ui.js', 'utf8'), { window });
  const { buildAuthTour, authTourLength } = window.__mkAuthUi;
  const theme = {};
  assert.equal(authTourLength, 4);
  for (const en of [false, true]) {
    for (let step = 0; step < authTourLength - 1; step += 1) {
      const page = buildAuthTour(step, theme, en);
      assert.match(page, /id="mkTourTitle" tabindex="-1"/);
      assert.match(page, /id="mkTourNext"/);
      assert.match(page, /id="mkLoginLink"/);
      assert.doesNotMatch(page, /id="mkGoogleBtn"|id="mkTourEmail"/);
    }
    const last = buildAuthTour(authTourLength - 1, theme, en);
    assert.match(last, /id="mkGoogleBtn"/);
    assert.match(last, /id="mkTourEmail"/);
    assert.match(last, /id="mkTourBack"/);
    assert.match(last, /id="mkLoginLink"/);
    assert.doesNotMatch(last, /id="mkTourNext"/);
  }
});

test('guest boot opens the tour; session failure still goes to login', async () => {
  for (const sessionError of [null, new Error('network unavailable')]) {
    const events = new Map();
    const rendered = [];
    const overlay = { classList: { add() {}, toggle() {} }, style: {}, querySelector: () => null };
    const window = {
      setInterval() {},
      __mkSb: {
        sb: { auth: { getSession: async () => ({ data: { session: null }, error: sessionError }) } },
        fail(error) { if (error) throw error; },
        showCoreNotice: async () => rendered.push('notice')
      },
      __mkAuthUi: {
        createAuthTheme: () => ({}),
        buildAuthTour: () => { rendered.push('tour'); return ''; },
        buildAuthModeFields: mode => { rendered.push(mode); return ''; },
        safeReplaceHtml() {},
        bindPassControls() {}
      }
    };
    const document = {
      readyState: 'loading',
      addEventListener: (name, callback) => events.set(name, callback),
      createElement: () => overlay,
      body: { appendChild() {} }
    };
    runInNewContext(authSource, { window, document, localStorage: { getItem: () => null } });
    window.__mkSb.bootAuth();
    await events.get('DOMContentLoaded')();
    assert.deepEqual(rendered, sessionError ? ['notice', 'login'] : ['tour']);
  }
});
