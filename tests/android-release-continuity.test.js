const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const helper = import('../scripts/check-android-release.mjs');
const cert = 'a'.repeat(64);
const synthetic = ({ version = '3.20.53', code = 3020053, certs = cert, legacy = certs, debuggable = false } = {}) => ({
  certs: 'Signer #1 certificate SHA-256 digest: ' + certs + '\n',
  legacyCerts: 'Signer #1 certificate SHA-256 digest: ' + legacy + '\n',
  badging: "package: name='com.mykeuguech.app' versionCode='" + code + "' versionName='" + version + "'\n" +
    (debuggable ? 'application-debuggable\n' : ''),
});
const prior = synthetic({ version: '3.20.52', code: 3020052, debuggable: true });
const previousTag = 'v3.20.52';
const candidateTag = 'v3.20.53';

test('public APK gate accepts a verified non-debug candidate with forward version and identical signer', async () => {
  const { verifyAndroidRelease } = await helper;
  assert.deepEqual(verifyAndroidRelease(prior, synthetic(), previousTag, candidateTag), {
    certificate: cert, legacyCertificate: cert, version: '3.20.53', versionCode: 3020053, debuggable: false,
  });
});

test('key rotation: first rotation from the pinned debug key to the pinned release key is accepted', async () => {
  const { verifyAndroidRelease, ROTATION_SOURCE_CERT_SHA256 } = await helper;
  const oldKey = ROTATION_SOURCE_CERT_SHA256.replaceAll(':', '').toLowerCase();
  const newKey = 'c'.repeat(64);
  const debugPrior = synthetic({ version: '3.20.52', code: 3020052, certs: oldKey, debuggable: true });
  const rotated = synthetic({ certs: newKey, legacy: oldKey });
  const pins = { release: newKey };
  assert.equal(verifyAndroidRelease(debugPrior, rotated, previousTag, candidateTag, pins).certificate, newKey);
  // The next release keeps both keys and is accepted against the rotated one.
  const next = synthetic({ version: '3.20.54', code: 3020054, certs: newKey, legacy: oldKey });
  assert.equal(verifyAndroidRelease(rotated, next, candidateTag, 'v3.20.54', pins).legacyCertificate, oldKey);
});

test('key rotation fails closed: no pin, wrong new key, dropped old key, or a source that is not the pinned debug key', async () => {
  const { verifyAndroidRelease, ROTATION_SOURCE_CERT_SHA256, EXPECTED_RELEASE_CERT_SHA256 } = await helper;
  const oldKey = ROTATION_SOURCE_CERT_SHA256.replaceAll(':', '').toLowerCase();
  const newKey = 'c'.repeat(64);
  const debugPrior = synthetic({ version: '3.20.52', code: 3020052, certs: oldKey, debuggable: true });
  // Repo pin (27 Des 2026, run 52050761646): only the real release key is
  // accepted by default; any other rotated key is refused.
  assert.equal(EXPECTED_RELEASE_CERT_SHA256,
    'E3:80:36:1E:18:FA:D7:E4:EA:02:12:CA:A1:51:BC:4F:52:34:88:A4:07:B5:15:B8:36:0E:20:DC:99:48:BC:F6');
  const pinnedKey = EXPECTED_RELEASE_CERT_SHA256.replaceAll(':', '').toLowerCase();
  assert.equal(verifyAndroidRelease(debugPrior, synthetic({ certs: pinnedKey, legacy: oldKey }), previousTag, candidateTag).certificate, pinnedKey);
  assert.throws(() => verifyAndroidRelease(debugPrior, synthetic({ certs: newKey, legacy: oldKey }), previousTag, candidateTag), /belum dipin/);
  const pins = { release: newKey };
  assert.throws(() => verifyAndroidRelease(debugPrior, synthetic({ certs: 'd'.repeat(64), legacy: oldKey }), previousTag, candidateTag, pins), /belum dipin/);
  // Signing only with the new key would strand Android 8.0-8.1 devices.
  assert.throws(() => verifyAndroidRelease(debugPrior, synthetic({ certs: newKey, legacy: newKey }), previousTag, candidateTag, pins), /Sertifikat berbeda/);
  // A previous APK signed by some other key is not a valid rotation source.
  const otherPrior = synthetic({ version: '3.20.52', code: 3020052, certs: cert });
  assert.throws(() => verifyAndroidRelease(otherPrior, synthetic({ certs: newKey, legacy: cert }), previousTag, candidateTag, pins), /Sertifikat berbeda/);
  // After rotation, going back to the old key on API 28+ is refused.
  const rotated = synthetic({ certs: newKey, legacy: oldKey });
  assert.throws(() => verifyAndroidRelease(rotated, synthetic({ version: '3.20.54', code: 3020054, certs: oldKey, legacy: oldKey }), candidateTag, 'v3.20.54', pins), /Sertifikat berbeda/);
  assert.throws(() => verifyAndroidRelease(debugPrior, synthetic({ certs: newKey, legacy: 'unknown' }), previousTag, candidateTag, pins), /memastikan satu/);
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

test('workflow publishes only signed APKs from main: auto on a new version push, or the manual gated path', () => {
  const text = fs.readFileSync('.github/workflows/android-build.yml', 'utf8');
  const [build, publish] = text.split(/\n  publish-android:/);
  assert.doesNotMatch(build, /contents: write|gh release/);
  // Jalur manual tetap wajib kedua centang.
  assert.match(publish, /github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main'/);
  assert.match(publish, /inputs\.publish_release && inputs\.device_qa_confirmed/);
  // Jalur otomatis: hanya push ke main yang versinya belum punya tag.
  assert.match(publish, /github\.ref == 'refs\/heads\/main' &&\s*\n\s*needs\.build-android\.outputs\.has_release_apk == 'true'/);
  assert.match(publish, /github\.event_name == 'push' && needs\.build-android\.outputs\.auto_release == 'true'/);
  assert.match(build, /GITHUB_EVENT_NAME" == "push" && "\$GITHUB_REF" == "refs\/heads\/main"/);
  assert.match(build, /git ls-remote --tags origin "refs\/tags\/v\$\{VERSION\}"/);
  assert.match(build, /AUTO_RELEASE=true\s*\n\s*BUILD_TYPE=release-apk/);
  // Rilis otomatis tetap melewati gerbang publishable key.
  assert.match(build, /name: Gerbang rilis APK publishable\s*\n\s*if: inputs\.publish_release \|\| startsWith\(github\.ref, 'refs\/tags\/v'\) \|\| steps\.cfg\.outputs\.auto_release == 'true'/);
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
