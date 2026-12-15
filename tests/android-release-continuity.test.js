const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const helper = import('../scripts/check-android-release.mjs');
const cert = 'a'.repeat(64);
const synthetic = ({ version = '3.20.53', code = 3020053, certs = cert, debuggable = false } = {}) => ({
  certs: 'Signer #1 certificate SHA-256 digest: ' + certs + '\n',
  badging: "package: name='com.mykeuguech.app' versionCode='" + code + "' versionName='" + version + "'\n" +
    (debuggable ? 'application-debuggable\n' : ''),
});
const prior = synthetic({ version: '3.20.52', code: 3020052, debuggable: true });
const previousTag = 'v3.20.52';
const candidateTag = 'v3.20.53';

test('public APK gate accepts a verified non-debug candidate with forward version and identical signer', async () => {
  const { verifyAndroidRelease } = await helper;
  assert.deepEqual(verifyAndroidRelease(prior, synthetic(), previousTag, candidateTag), {
    certificate: cert, version: '3.20.53', versionCode: 3020053, debuggable: false,
  });
});

test('public APK gate rejects debug builds and incompatible signing continuity', async () => {
  const { verifyAndroidRelease } = await helper;
  assert.throws(() => verifyAndroidRelease(prior, synthetic({ debuggable: true }), previousTag, candidateTag), /debuggable/);
  assert.throws(() => verifyAndroidRelease(prior, synthetic({ certs: 'b'.repeat(64) }), previousTag, candidateTag), /Sertifikat berbeda/);
  assert.throws(() => verifyAndroidRelease(prior, synthetic({ certs: 'unknown' }), previousTag, candidateTag), /memastikan satu/);
  assert.throws(() => verifyAndroidRelease(prior, synthetic({ certs: cert + '\nSigner #2 certificate SHA-256 digest: ' + cert }), previousTag, candidateTag), /memastikan satu/);
});

test('public APK gate fails closed for wrong package, wrong tag, downgrade or non-increasing versionCode', async () => {
  const { verifyAndroidRelease } = await helper;
  const renamed = synthetic();
  renamed.badging = renamed.badging.replace('com.mykeuguech.app', 'com.mykeuguech.other');
  assert.throws(() => verifyAndroidRelease(prior, renamed, previousTag, candidateTag), /Identitas paket/);
  assert.throws(() => verifyAndroidRelease(prior, synthetic(), previousTag, 'v3.20.54'), /Tag rilis/);
  assert.throws(() => verifyAndroidRelease(prior, synthetic({ code: 3020052 }), previousTag, candidateTag), /versionCode/);
  assert.throws(() => verifyAndroidRelease(prior, synthetic({ version: '3.20.51', code: 3020051 }), previousTag, 'v3.20.51'), /harus maju/);
});

test('workflow publishes only via the manual gated signed-APK path, not debug or push', () => {
  const text = fs.readFileSync('.github/workflows/android-build.yml', 'utf8');
  const [build, publish] = text.split(/\n  publish-android:/);
  assert.doesNotMatch(build, /contents: write|gh release/);
  assert.match(publish, /github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main'/);
  assert.match(publish, /inputs\.publish_release && inputs\.device_qa_confirmed/);
  assert.match(publish, /name: mykeuguech-android-release-apk/);
  assert.match(publish, /APKSIGNER.*verify --print-certs/);
  assert.match(publish, /check-android-release\.mjs/);
  assert.doesNotMatch(publish, /clobber|delete-asset|gh release upload/);
});

const vm = require('node:vm');
const updater = fs.readFileSync('web/ui-feat-updates.js', 'utf8');
const releaseApi = 'https://api.github.com/repos/LiandiMiko/mykeuangan/releases/latest';
const manifestUrl = /^https:\/\/liandimiko\.github\.io\/mykeuangan\/version\.json\?t=/;
const published = (tag, assetSuffix = 'release', extra = {}) => ({
  tag_name: tag, draft: false, prerelease: false, name: 'MyKeuGuech ' + tag,
  assets: [{ name: 'MyKeuGuech-' + tag + '-' + assetSuffix + '.apk', state: 'uploaded', size: 1024 }], ...extra,
});
const updateContext = (native, options = {}) => {
  const calls = [];
  const version = '3.20.52';
  const metadata = options.metadata;
  const page = {
    navigator: { onLine: true },
    location: { protocol: 'https:' },
    isNativeApp: () => native,
    document: {
      getElementById: () => null,
      querySelector: () => ({ getAttribute: () => version }),
    },
    Swal: { fire: async () => { calls.push('dialog'); return {}; } },
    escapeHtmlJS: String,
    fetch: async (url) => {
      calls.push(url);
      return { ok: true, json: async () => metadata };
    },
  };
  page.window = page;
  vm.runInNewContext(updater, page);
  return { page, calls };
};

test('Android ignores the newer Pages version manifest and older signed APKs', async () => {
  for (const metadata of [published('v3.20.51'), { version: '3.20.70', minSupportedVersion: '3.20.70' }]) {
    const { page, calls } = updateContext(true, { metadata });
    const status = await page.checkRemoteAppUpdate();
    assert.equal(status.hasUpdate, false);
    assert.equal(status.forceUpdate, false);
    assert.equal(calls[0], releaseApi);
    assert.match(calls[1], manifestUrl);
    assert.equal(calls.length, 2);
  }
});

test('Android detects a debug-only release (jalur debug) with the tag-page link and no force', async () => {
  const { page, calls } = updateContext(true, { metadata: published('v3.20.58', 'debug') });
  const status = await page.checkRemoteAppUpdate();
  assert.equal(status.hasUpdate, true);
  assert.equal(status.forceUpdate, false);
  assert.equal(status.androidPackageAvailable, true);
  assert.equal(status.androidPackageName, 'MyKeuGuech-v3.20.58-debug.apk');
  assert.equal(status.androidUrl, 'https://github.com/LiandiMiko/mykeuangan/releases/tag/v3.20.58');
  assert.equal(calls[0], releaseApi);
  assert.match(calls[1], manifestUrl);
  assert.equal(calls[2], 'dialog');
  assert.equal(calls.length, 3);
});

test('Android prefers the signed APK when both assets exist, and still fails closed on bad releases', async () => {
  const both = published('v3.20.53', 'release');
  both.assets.push({ name: 'MyKeuGuech-v3.20.53-debug.apk', state: 'uploaded', size: 1024 });
  const { page } = updateContext(true, { metadata: both });
  const status = await page.checkRemoteAppUpdate();
  assert.equal(status.hasUpdate, true);
  assert.equal(status.androidPackageName, 'MyKeuGuech-v3.20.53-release.apk');
  const ev = page.evaluatePublishedAndroidRelease;
  for (const metadata of [
    published('v3.20.53', 'debug', { prerelease: true }),
    published('v3.20.53', 'debug', { draft: true }),
    published('v3.20.53', 'debug', { assets: [] }),
    published('v3.20.53', 'debug', { assets: [{ name: 'MyKeuGuech-v3.20.53-other.apk', state: 'uploaded', size: 1 }] }),
    published('v3.20.53', 'debug', { assets: [{ name: 'MyKeuGuech-v3.20.53-debug.apk', state: 'uploaded', size: 0 }] }),
    published('v3.20.53', 'debug', { assets: [{ name: 'MyKeuGuech-v3.20.53-debug.apk', state: 'created', size: 1 }] }),
    published('3.20.53', 'debug'),
  ]) {
    assert.equal(ev('3.20.52', metadata).hasUpdate, false);
  }
  // Installed equal to or newer than the tag -> no update.
  assert.equal(ev('3.20.53', published('v3.20.53', 'debug')).hasUpdate, false);
  assert.equal(ev('3.20.54', published('v3.20.53', 'debug')).hasUpdate, false);
  // Signed-only still works and reports the signed name; debug-only reports the debug name.
  const signed = ev('3.20.52', published('v3.20.53'));
  assert.equal(signed.hasUpdate, true);
  assert.equal(signed.androidPackageName, 'MyKeuGuech-v3.20.53-release.apk');
  const dbg = ev('3.20.52', published('v3.20.53', 'debug'));
  assert.equal(dbg.hasUpdate, true);
  assert.equal(dbg.androidPackageName, 'MyKeuGuech-v3.20.53-debug.apk');
});

test('Android only offers an actual newer public signed asset, with an exact tag link and no force', async () => {
  const { page, calls } = updateContext(true, { metadata: published('v3.20.53') });
  const status = await page.checkRemoteAppUpdate();
  assert.equal(status.hasUpdate, true);
  assert.equal(status.forceUpdate, false);
  assert.equal(status.androidUrl, 'https://github.com/LiandiMiko/mykeuangan/releases/tag/v3.20.53');
  assert.equal(calls[0], releaseApi);
  assert.match(calls[1], manifestUrl);
  assert.equal(calls[2], 'dialog');
  assert.equal(calls.length, 3);
  for (const metadata of [published('v3.20.53', 'release', { prerelease: true }), published('v3.20.53', 'release', { draft: true }),
    published('v3.20.53', 'release', { assets: [] }), published('v3.20.53', 'release', { assets: [{ name: 'MyKeuGuech-v3.20.52-release.apk', state: 'uploaded', size: 1 }] })]) {
    assert.equal(page.evaluatePublishedAndroidRelease('3.20.52', metadata).hasUpdate, false);
  }
});

test('web update check keeps using the Pages build manifest and never requests the release API', async () => {
  const { page, calls } = updateContext(false, { metadata: { version: '3.20.54', minSupportedVersion: '3.20.53' } });
  const status = await page.checkRemoteAppUpdate();
  assert.equal(status.hasUpdate, true);
  assert.equal(status.forceUpdate, true);
  assert.match(calls[0], /^\.\/version\.json\?t=/);
  assert.notEqual(calls[0], releaseApi);
});
