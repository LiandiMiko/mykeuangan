const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const loadPatch = () => import(pathToFileURL(path.resolve('scripts/patch-android-project.mjs')).href);

function makeAndroidDir({ vars, gradle, mainActivity }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mykeu-cap9-'));
  const appMain = path.join(dir, 'app', 'src', 'main');
  const javaDir = path.join(appMain, 'java', 'com', 'mykeuguech', 'app');
  fs.mkdirSync(javaDir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'variables.gradle'), vars);
  fs.writeFileSync(path.join(appMain, 'AndroidManifest.xml'),
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n    <application>\n        <activity android:name=".MainActivity">\n        </activity>\n    </application>\n</manifest>\n');
  fs.writeFileSync(path.join(dir, 'app', 'build.gradle'), gradle);
  fs.writeFileSync(path.join(javaDir, 'MainActivity.java'), mainActivity);
  return {
    dir,
    read: (rel) => fs.readFileSync(path.join(dir, rel), 'utf8'),
    mainActivity: () => fs.readFileSync(path.join(javaDir, 'MainActivity.java'), 'utf8')
  };
}

const CAP9_GRADLE = [
  'apply plugin: \'com.android.application\'',
  'android {',
  '    defaultConfig {',
  '        versionCode 1',
  '        versionName "1.0"',
  '    }',
  '    buildTypes {',
  '        release {',
  '            minifyEnabled true',
  '            proguardFiles getDefaultProguardFile(\'proguard-android-optimize.txt\'), \'proguard-rules.pro\'',
  '        }',
  '    }',
  '}',
  'dependencies {',
  '    implementation "androidx.appcompat:appcompat:1.8.0"',
  '}',
  ''
].join('\n');

test('Capacitor 9: package.json pins every Capacitor package to major 9 and Node 24', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  const capPkgs = Object.entries(all).filter(([name]) => name.startsWith('@capacitor/') && name !== '@capacitor/assets');
  assert.ok(capPkgs.length >= 11);
  for (const [name, version] of capPkgs) assert.match(version, /^9\.\d+\.\d+$/, name);
  assert.equal(pkg.engines.node, '>=24');
  for (const wf of ['android-build.yml', 'deploy.yml', 'e2e.yml', 'migration-drift-probe.yml']) {
    const text = fs.readFileSync(path.join('.github', 'workflows', wf), 'utf8');
    assert.doesNotMatch(text, /node-version:\s*22\b/, wf);
  }
  assert.match(fs.readFileSync('.github/workflows/android-build.yml', 'utf8'), /platforms;android-37/);
});

test('Capacitor 9: config keeps CSS safe-area variables and the 200 ms splash fade', () => {
  const cfg = JSON.parse(fs.readFileSync('capacitor.config.json', 'utf8'));
  assert.equal(cfg.plugins.SystemBars.insetsHandling, 'css');
  assert.equal(cfg.plugins.SplashScreen.launchFadeOutDuration, 200);
});

test('Capacitor 9: patch raises old SDK levels but never lowers a newer template', async () => {
  const mod = await loadPatch();
  const old = makeAndroidDir({
    vars: 'minSdkVersion = 24\ncompileSdkVersion = 36\ntargetSdkVersion = 36\n',
    gradle: CAP9_GRADLE,
    mainActivity: 'package com.mykeuguech.app;\n\nimport com.getcapacitor.BridgeActivity;\n\npublic class MainActivity extends BridgeActivity {}\n'
  });
  const newer = makeAndroidDir({
    vars: 'minSdkVersion = 27\ncompileSdkVersion = 38\ntargetSdkVersion = 38\n',
    gradle: CAP9_GRADLE,
    mainActivity: 'package com.mykeuguech.app;\n\nimport com.getcapacitor.BridgeActivity;\n\npublic class MainActivity extends BridgeActivity {}\n'
  });
  try {
    mod.patchAndroidProject(old.dir, '3.24.2');
    mod.patchAndroidProject(newer.dir, '3.24.2');
    assert.match(old.read('variables.gradle'), /minSdkVersion = 26\ncompileSdkVersion = 37\ntargetSdkVersion = 37/);
    assert.match(newer.read('variables.gradle'), /minSdkVersion = 27\ncompileSdkVersion = 38\ntargetSdkVersion = 38/);
  } finally {
    fs.rmSync(old.dir, { recursive: true, force: true });
    fs.rmSync(newer.dir, { recursive: true, force: true });
  }
});

test('Capacitor 9: MainActivity enables edge-to-edge once, after super.onCreate and after plugin registration', async () => {
  const mod = await loadPatch();
  const a = makeAndroidDir({
    vars: 'minSdkVersion = 26\ncompileSdkVersion = 37\ntargetSdkVersion = 37\n',
    gradle: CAP9_GRADLE,
    mainActivity: 'package com.mykeuguech.app;\n\nimport com.getcapacitor.BridgeActivity;\n\npublic class MainActivity extends BridgeActivity {}\n'
  });
  try {
    mod.patchAndroidProject(a.dir, '3.24.2');
    mod.patchAndroidProject(a.dir, '3.24.2');
    const java = a.mainActivity();
    assert.equal((java.match(/import androidx\.activity\.EdgeToEdge;/g) || []).length, 1);
    assert.equal((java.match(/EdgeToEdge\.enable\(this\);/g) || []).length, 1);
    const superIdx = java.indexOf('super.onCreate(savedInstanceState);');
    const edgeIdx = java.indexOf('EdgeToEdge.enable(this);');
    assert.ok(superIdx > 0 && edgeIdx > superIdx, 'edge-to-edge must come after super.onCreate');
    for (const plugin of ['NativeBiometricPlugin', 'WidgetSnapshotPlugin', 'ScreenPrivacyPlugin']) {
      const regIdx = java.indexOf(`registerPlugin(${plugin}.class);`);
      assert.ok(regIdx > 0 && regIdx < superIdx, `${plugin} registers before super.onCreate`);
    }
  } finally {
    fs.rmSync(a.dir, { recursive: true, force: true });
  }
});

test('Capacitor 9: a template that already enables edge-to-edge is left alone', async () => {
  const mod = await loadPatch();
  const a = makeAndroidDir({
    vars: 'minSdkVersion = 26\ncompileSdkVersion = 37\ntargetSdkVersion = 37\n',
    gradle: CAP9_GRADLE,
    mainActivity: [
      'package com.mykeuguech.app;',
      '',
      'import android.os.Bundle;',
      'import androidx.activity.EdgeToEdge;',
      'import com.getcapacitor.BridgeActivity;',
      '',
      'public class MainActivity extends BridgeActivity {',
      '    @Override',
      '    public void onCreate(Bundle savedInstanceState) {',
      '        super.onCreate(savedInstanceState);',
      '        EdgeToEdge.enable(this);',
      '    }',
      '}',
      ''
    ].join('\n')
  });
  try {
    mod.patchAndroidProject(a.dir, '3.24.2');
    const java = a.mainActivity();
    assert.equal((java.match(/EdgeToEdge\.enable\(this\);/g) || []).length, 1);
    assert.equal((java.match(/import androidx\.activity\.EdgeToEdge;/g) || []).length, 1);
  } finally {
    fs.rmSync(a.dir, { recursive: true, force: true });
  }
});

test('Capacitor 9: release build keeps R8 off until a minified APK passes device QA', async () => {
  const mod = await loadPatch();
  const a = makeAndroidDir({
    vars: 'minSdkVersion = 26\ncompileSdkVersion = 37\ntargetSdkVersion = 37\n',
    gradle: CAP9_GRADLE,
    mainActivity: 'package com.mykeuguech.app;\n\nimport com.getcapacitor.BridgeActivity;\n\npublic class MainActivity extends BridgeActivity {}\n'
  });
  try {
    mod.patchAndroidProject(a.dir, '3.24.2');
    mod.patchAndroidProject(a.dir, '3.24.2');
    const gradle = a.read(path.join('app', 'build.gradle'));
    assert.doesNotMatch(gradle, /minifyEnabled true/);
    assert.equal((gradle.match(/minifyEnabled false/g) || []).length, 1);
    assert.equal((gradle.match(/signingConfig signingConfigs\.release/g) || []).length, 1);
  } finally {
    fs.rmSync(a.dir, { recursive: true, force: true });
  }
});
