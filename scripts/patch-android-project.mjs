import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ANDROID_DIR = 'android';
const DEEP_LINK_SCHEME = 'com.mykeuguech.app';
const DEEP_LINK_HOST = 'auth-callback';
const BIOMETRIC_DEP = 'implementation "androidx.biometric:biometric:1.1.0"';

const NATIVE_BIOMETRIC_PLUGIN_JAVA = `package com.mykeuguech.app;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.Mac;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "NativeBiometric")
public class NativeBiometricPlugin extends Plugin {

    private String mapStatusReason(int statusCode) {
        switch (statusCode) {
            case BiometricManager.BIOMETRIC_SUCCESS:
                return "available";
            case BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED:
                return "none_enrolled";
            case BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE:
                return "no_hardware";
            case BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE:
                return "hw_unavailable";
            default:
                return "unavailable";
        }
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        BiometricManager manager = BiometricManager.from(getContext());
        int statusCode = manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK);
        int strongStatusCode = manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG);
        JSObject result = new JSObject();
        result.put("isAvailable", statusCode == BiometricManager.BIOMETRIC_SUCCESS);
        result.put("strongAvailable", strongStatusCode == BiometricManager.BIOMETRIC_SUCCESS);
        result.put("strongReason", mapStatusReason(strongStatusCode));
        result.put("statusCode", statusCode);
        result.put("reason", mapStatusReason(statusCode));
        call.resolve(result);
    }

    @PluginMethod
    public void verifyIdentity(PluginCall call) {
        FragmentActivity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.reject("Activity unavailable", "unavailable");
            return;
        }
        BiometricManager manager = BiometricManager.from(activity);
        int statusCode = manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK);
        if (statusCode != BiometricManager.BIOMETRIC_SUCCESS) {
            call.reject("Biometric unavailable", mapStatusReason(statusCode));
            return;
        }

        String rawTitle = call.getString("title", "MyKeuGuech");
        String title = (rawTitle == null || rawTitle.trim().isEmpty()) ? "MyKeuGuech" : rawTitle.trim();
        String rawSubtitle = call.getString("subtitle", "");
        String subtitle = rawSubtitle == null ? "" : rawSubtitle.trim();
        String rawReason = call.getString("reason", "");
        String reason = rawReason == null ? "" : rawReason.trim();
        String rawNeg = call.getString("negativeButtonText", "Gunakan PIN");
        String negativeText = (rawNeg == null || rawNeg.trim().isEmpty()) ? "Gunakan PIN" : rawNeg.trim();

        AtomicBoolean settled = new AtomicBoolean(false);
        activity.runOnUiThread(() -> {
            try {
                Executor executor = ContextCompat.getMainExecutor(activity);
                BiometricPrompt prompt = new BiometricPrompt(activity, executor, new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                        super.onAuthenticationError(errorCode, errString);
                        if (settled.compareAndSet(false, true)) {
                            call.reject(errString.toString(), String.valueOf(errorCode));
                        }
                    }

                    @Override
                    public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                        super.onAuthenticationSucceeded(result);
                        if (settled.compareAndSet(false, true)) {
                            JSObject ret = new JSObject();
                            ret.put("verified", true);
                            call.resolve(ret);
                        }
                    }

                    @Override
                    public void onAuthenticationFailed() {
                        super.onAuthenticationFailed();
                    }
                });

                BiometricPrompt.PromptInfo.Builder builder = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(title)
                        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK)
                        .setNegativeButtonText(negativeText);
                if (!subtitle.isEmpty()) {
                    builder.setSubtitle(subtitle);
                }
                if (!reason.isEmpty()) {
                    builder.setDescription(reason);
                }
                prompt.authenticate(builder.build());
            } catch (Exception ex) {
                if (settled.compareAndSet(false, true)) {
                    String msg = ex.getMessage() != null ? ex.getMessage() : "Biometric prompt failed";
                    call.reject(msg, "prompt_error");
                }
            }
        });
    }
    // ============================================================
    // Gelombang 7 — kunci aplikasi biometrik tanpa PIN.
    // Rahasia kunci aplikasi dibungkus kunci AES-256-GCM di Android
    // Keystore yang WAJIB autentikasi biometrik per pemakaian
    // (CryptoObject). Assertion saja tidak membuka apa pun: cipher
    // hanya bisa dipakai sesudah sidik jari/wajah yang benar.
    // Kunci tidak valid lagi bila sidik jari/wajah baru ditambah
    // (setInvalidatedByBiometricEnrollment) — JS jatuh ke password
    // akun lalu mendaftarkan ulang. CryptoObject hanya sah untuk
    // biometrik KELAS 3 (sidik jari / wajah kuat); wajah kelas 2
    // tidak bisa membuka cipher Keystore. Perangkat yang hanya
    // punya biometrik lemah jatuh ke password akun (jujur, tidak
    // pura-pura terkunci kripto).
    // ============================================================
    private static final String LOCK_KEY_ALIAS = "mk_biometric_lock_key_v1";

    private SecretKey getOrCreateLockKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(LOCK_KEY_ALIAS)) {
            return (SecretKey) ks.getKey(LOCK_KEY_ALIAS, null);
        }
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec.Builder builder = new KeyGenParameterSpec.Builder(
                LOCK_KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setUserAuthenticationRequired(true)
                .setInvalidatedByBiometricEnrollment(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            builder.setUserAuthenticationParameters(0,
                    KeyProperties.AUTH_BIOMETRIC_STRONG);
        } else {
            builder.setUserAuthenticationValidityDurationSeconds(-1);
        }
        gen.init(builder.build());
        return gen.generateKey();
    }

    private void authenticateWithCipher(PluginCall call, Cipher cipher, boolean encrypting, byte[] input) {
        FragmentActivity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.reject("Activity unavailable", "unavailable");
            return;
        }
        BiometricManager manager = BiometricManager.from(activity);
        int statusCode = manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG);
        if (statusCode != BiometricManager.BIOMETRIC_SUCCESS) {
            call.reject("Strong biometric unavailable", mapStatusReason(statusCode));
            return;
        }
        String rawSubtitle = call.getString("subtitle", "");
        String subtitle = rawSubtitle == null ? "" : rawSubtitle.trim();
        String rawNeg = call.getString("negativeButtonText", "Gunakan password");
        String negativeText = (rawNeg == null || rawNeg.trim().isEmpty()) ? "Gunakan password" : rawNeg.trim();
        AtomicBoolean settled = new AtomicBoolean(false);
        activity.runOnUiThread(() -> {
            try {
                Executor executor = ContextCompat.getMainExecutor(activity);
                BiometricPrompt prompt = new BiometricPrompt(activity, executor, new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                        super.onAuthenticationError(errorCode, errString);
                        if (settled.compareAndSet(false, true)) {
                            call.reject(errString.toString(), String.valueOf(errorCode));
                        }
                    }

                    @Override
                    public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                        super.onAuthenticationSucceeded(result);
                        if (!settled.compareAndSet(false, true)) return;
                        try {
                            Cipher authed = result.getCryptoObject() != null
                                    ? result.getCryptoObject().getCipher() : null;
                            if (authed == null) {
                                call.reject("CryptoObject unavailable", "crypto_unavailable");
                                return;
                            }
                            byte[] output = authed.doFinal(input);
                            JSObject ret = new JSObject();
                            if (encrypting) {
                                ret.put("iv", Base64.encodeToString(authed.getIV(), Base64.NO_WRAP));
                                ret.put("ct", Base64.encodeToString(output, Base64.NO_WRAP));
                            } else {
                                ret.put("secret", new String(output, StandardCharsets.UTF_8));
                            }
                            call.resolve(ret);
                        } catch (Exception ex) {
                            call.reject(ex.getMessage() != null ? ex.getMessage() : "Crypto failed", "crypto_failed");
                        }
                    }

                    @Override
                    public void onAuthenticationFailed() {
                        super.onAuthenticationFailed();
                    }
                });
                BiometricPrompt.PromptInfo.Builder builder = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle("MyKeuGuech")
                        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                        .setNegativeButtonText(negativeText);
                if (!subtitle.isEmpty()) builder.setSubtitle(subtitle);
                prompt.authenticate(builder.build(), new BiometricPrompt.CryptoObject(cipher));
            } catch (Exception ex) {
                if (settled.compareAndSet(false, true)) {
                    call.reject(ex.getMessage() != null ? ex.getMessage() : "Biometric prompt failed", "prompt_error");
                }
            }
        });
    }

    @PluginMethod
    public void wrapLockSecret(PluginCall call) {
        String secret = call.getString("secret", "");
        if (secret == null || secret.isEmpty()) {
            call.reject("Secret missing", "invalid_input");
            return;
        }
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateLockKey());
            authenticateWithCipher(call, cipher, true, secret.getBytes(StandardCharsets.UTF_8));
        } catch (KeyPermanentlyInvalidatedException ex) {
            // Pendaftaran ulang sesudah sidik jari/wajah berubah:
            // kunci lama mati permanen, buat kunci baru lalu ulangi.
            try {
                KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
                ks.load(null);
                if (ks.containsAlias(LOCK_KEY_ALIAS)) ks.deleteEntry(LOCK_KEY_ALIAS);
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, getOrCreateLockKey());
                authenticateWithCipher(call, cipher, true, secret.getBytes(StandardCharsets.UTF_8));
            } catch (Exception ex2) {
                call.reject(ex2.getMessage() != null ? ex2.getMessage() : "Wrap failed", "crypto_failed");
            }
        } catch (Exception ex) {
            call.reject(ex.getMessage() != null ? ex.getMessage() : "Wrap failed", "crypto_failed");
        }
    }

    @PluginMethod
    public void unwrapLockSecret(PluginCall call) {
        String ivB64 = call.getString("iv", "");
        String ctB64 = call.getString("ct", "");
        if (ivB64 == null || ivB64.isEmpty() || ctB64 == null || ctB64.isEmpty()) {
            call.reject("Wrapped secret missing", "invalid_input");
            return;
        }
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateLockKey(),
                    new GCMParameterSpec(128, Base64.decode(ivB64, Base64.NO_WRAP)));
            authenticateWithCipher(call, cipher, false, Base64.decode(ctB64, Base64.NO_WRAP));
        } catch (KeyPermanentlyInvalidatedException ex) {
            call.reject("Biometric key invalidated", "key_invalidated");
        } catch (Exception ex) {
            call.reject(ex.getMessage() != null ? ex.getMessage() : "Unwrap failed", "crypto_failed");
        }
    }

    @PluginMethod
    public void deleteLockKey(PluginCall call) {
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            if (ks.containsAlias(LOCK_KEY_ALIAS)) ks.deleteEntry(LOCK_KEY_ALIAS);
            JSObject ret = new JSObject();
            ret.put("deleted", true);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject(ex.getMessage() != null ? ex.getMessage() : "Delete failed", "crypto_failed");
        }
    }

    // ============================================================
    // Gelombang 8 — rahasia perangkat untuk PIN.
    // Kunci HMAC-SHA256 di Android Keystore yang tidak bisa diekspor.
    // JS mencampur HMAC(PIN) ke hash verifikasi dan KEK PIN, jadi
    // salinan data aplikasi saja tidak cukup untuk menebak PIN secara
    // offline. Kunci ini SENGAJA tanpa syarat biometrik: PIN harus
    // tetap jalan di HP tanpa sidik jari. create=false tidak pernah
    // membuat kunci baru; kunci yang hilang dilaporkan key_missing
    // supaya JS mengarahkan ke verifikasi password akun.
    // ============================================================
    private static final String PIN_PEPPER_KEY_ALIAS = "mk_pin_pepper_key_v1";
    private static final int PIN_PEPPER_MAX_INPUT = 512;

    private static synchronized SecretKey getPinPepperKey(boolean create) throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(PIN_PEPPER_KEY_ALIAS)) {
            return (SecretKey) ks.getKey(PIN_PEPPER_KEY_ALIAS, null);
        }
        if (!create) return null;
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(PIN_PEPPER_KEY_ALIAS, KeyProperties.PURPOSE_SIGN).build());
        return gen.generateKey();
    }

    @PluginMethod
    public void hasPinKey(PluginCall call) {
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            JSObject ret = new JSObject();
            ret.put("exists", ks.containsAlias(PIN_PEPPER_KEY_ALIAS));
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject(ex.getMessage() != null ? ex.getMessage() : "Keystore unavailable", "crypto_failed");
        }
    }

    @PluginMethod
    public void pinKeyHmac(PluginCall call) {
        String data = call.getString("data", "");
        if (data == null || data.isEmpty() || data.length() > PIN_PEPPER_MAX_INPUT) {
            call.reject("Input missing", "invalid_input");
            return;
        }
        Boolean createFlag = call.getBoolean("create", false);
        boolean create = createFlag != null && createFlag;
        try {
            SecretKey key = getPinPepperKey(create);
            if (key == null) {
                call.reject("PIN key missing", "key_missing");
                return;
            }
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(key);
            byte[] out = mac.doFinal(data.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(out.length * 2);
            for (byte b : out) hex.append(String.format("%02x", b & 0xff));
            JSObject ret = new JSObject();
            ret.put("hmac", hex.toString());
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject(ex.getMessage() != null ? ex.getMessage() : "HMAC failed", "crypto_failed");
        }
    }
}
`;


// Gelombang 5.2 / Q12 — skema versionCode BARU: major*1000000 +
// minor*1000 + patch (tahan hingga minor/patch 999; skema lama
// major*10000+minor*100+patch bertabrakan bila minor/patch mencapai 100).
// Nilai HARUS naik monoton dari 32008 (3.20.8 skema lama): 3.20.9 baru =
// 3020009 > 32008. Skema ini diduplikasi di build.mjs (parseVersionCode)
// — ubah keduanya bersamaan.
export function computeAndroidVersion(pkgVersion) {
  const parts = String(pkgVersion || '1.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  const [major = 1, minor = 0, patch = 0] = parts;
  return { versionName: `${major}.${minor}.${patch}`, versionCode: major * 1000000 + minor * 1000 + patch };
}

// Capacitor 9 (Android 16 / API 36): template `cap add android` sudah
// memakai minSdk 26 dan compile/target 36. Patch ini menyamakan proyek
// android/ lama (dibuat dengan Capacitor 8) ke nilai yang sama, dan
// tidak pernah menurunkan nilai yang lebih baru.
const ANDROID_SDK_LEVELS = { minSdkVersion: 26, compileSdkVersion: 36, targetSdkVersion: 36 };

export function patchVariablesGradle(filePath) {
  if (!fs.existsSync(filePath)) return;
  let text = fs.readFileSync(filePath, 'utf8');
  for (const [key, wanted] of Object.entries(ANDROID_SDK_LEVELS)) {
    text = text.replace(new RegExp(`${key}\\s*=\\s*(\\d+)`), (match, current) =>
      Number(current) >= wanted ? match : `${key} = ${wanted}`);
  }
  fs.writeFileSync(filePath, text);
}

// Gelombang 8 — Android 12+ tetap menyalin data aplikasi saat pindah
// HP (device-to-device) walau allowBackup="false". Aturan ini menolak
// semua domain untuk cadangan cloud dan transfer perangkat, jadi
// localStorage WebView (hash PIN, wrap DEK, sesi terenkripsi) tidak
// ikut pindah ke HP lain. fullBackupContent="false" menutup jalur
// yang sama untuk Android 11 ke bawah.
const DATA_EXTRACTION_DOMAINS = [
  'root', 'file', 'database', 'sharedpref', 'external',
  'device_root', 'device_file', 'device_database', 'device_sharedpref'
];

export const DATA_EXTRACTION_RULES_XML = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<!-- Dibuat scripts/patch-android-project.mjs. Jangan diedit manual. -->',
  '<data-extraction-rules>',
  ...['cloud-backup', 'device-transfer'].flatMap((section) => [
    `    <${section}>`,
    ...DATA_EXTRACTION_DOMAINS.map((domain) => `        <exclude domain="${domain}" path="." />`),
    `    </${section}>`
  ]),
  '</data-extraction-rules>',
  ''
].join('\n');

export function writeDataExtractionRules(androidDir) {
  const dest = path.join(androidDir, 'app', 'src', 'main', 'res', 'xml', 'data_extraction_rules.xml');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, DATA_EXTRACTION_RULES_XML);
  return dest;
}

function setApplicationAttr(xml, name, value) {
  const re = new RegExp(`android:${name}="[^"]*"`);
  if (re.test(xml)) return xml.replace(re, `android:${name}="${value}"`);
  return xml.replace(/<application\b/, `<application\n        android:${name}="${value}"`);
}

export function patchAndroidManifest(filePath) {
  if (!fs.existsSync(filePath)) return;
  let xml = fs.readFileSync(filePath, 'utf8');
  if (/android:allowBackup="[^"]*"/.test(xml)) {
    xml = xml.replace(/android:allowBackup="[^"]*"/, 'android:allowBackup="false"');
  } else {
    xml = xml.replace(/<application\b/, '<application\n        android:allowBackup="false"');
  }
  xml = setApplicationAttr(xml, 'fullBackupContent', 'false');
  xml = setApplicationAttr(xml, 'dataExtractionRules', '@xml/data_extraction_rules');
  const permissions = [
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.USE_BIOMETRIC',
    'android.permission.USE_FINGERPRINT'
  ];
  for (const perm of permissions) {
    if (!xml.includes(perm)) {
      xml = xml.replace(/<application\b/, `<uses-permission android:name="${perm}" />\n    <application`);
    }
  }
  if (!xml.includes(`android:scheme="${DEEP_LINK_SCHEME}"`)) {
    xml = xml.replace(/([ \t]*)<\/activity>/, (_, indent) => [
      `${indent}    <intent-filter>`,
      `${indent}        <action android:name="android.intent.action.VIEW" />`,
      `${indent}        <category android:name="android.intent.category.DEFAULT" />`,
      `${indent}        <category android:name="android.intent.category.BROWSABLE" />`,
      `${indent}        <data android:scheme="${DEEP_LINK_SCHEME}" android:host="${DEEP_LINK_HOST}" />`,
      `${indent}    </intent-filter>`,
      `${indent}</activity>`
    ].join('\n'));
  }
  fs.writeFileSync(filePath, xml);
}

const KEYSTORE_PROPS_HEADER = [
  '// MYKEU_KEYSTORE_PATCH',
  'def keystorePropsFile = rootProject.file("keystore.properties")',
  'def keystoreProps = new Properties()',
  'if (keystorePropsFile.exists()) {',
  '    keystorePropsFile.withInputStream { keystoreProps.load(it) }',
  '}',
  'def debugKeystorePropsFile = rootProject.file("debug-keystore.properties")',
  'def debugKeystoreProps = new Properties()',
  'if (debugKeystorePropsFile.exists()) {',
  '    debugKeystorePropsFile.withInputStream { debugKeystoreProps.load(it) }',
  '}',
  '',
  'android {'
].join('\n');

const SIGNING_CONFIGS_BLOCK = [
  '    signingConfigs {',
  '        debug {',
  '            if (debugKeystorePropsFile.exists()) {',
  '                storeFile rootProject.file(debugKeystoreProps.getProperty("storeFile"))',
  '                storePassword debugKeystoreProps.getProperty("storePassword")',
  '                keyAlias debugKeystoreProps.getProperty("keyAlias")',
  '                keyPassword debugKeystoreProps.getProperty("keyPassword")',
  '            }',
  '        }',
  '        release {',
  '            if (keystorePropsFile.exists()) {',
  '                storeFile rootProject.file(keystoreProps.getProperty("storeFile"))',
  '                storePassword keystoreProps.getProperty("storePassword")',
  '                keyAlias keystoreProps.getProperty("keyAlias")',
  '                keyPassword keystoreProps.getProperty("keyPassword")',
  '            }',
  '        }',
  '    }',
  '    buildTypes {'
].join('\n');

function findMatchingBraceEnd(str, openBraceIdx) {
  let depth = 0;
  for (let i = openBraceIdx; i < str.length; i++) {
    if (str[i] === '{') depth++;
    else if (str[i] === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

function injectBuildTypesSigning(gradle) {
  const btMatch = /\bbuildTypes\s*\{/.exec(gradle);
  if (!btMatch) return gradle;
  const btEnd = findMatchingBraceEnd(gradle, btMatch.index + btMatch[0].length - 1);
  if (btEnd <= btMatch.index) return gradle;
  let btBlock = gradle.slice(btMatch.index, btEnd);
  if (/\brelease\s*\{/.test(btBlock) && !btBlock.includes('signingConfigs.release')) {
    btBlock = btBlock.replace(
      /(\brelease\s*\{)/,
      '$1\n            if (keystorePropsFile.exists()) { signingConfig signingConfigs.release }'
    );
  }
  if (/\bdebug\s*\{/.test(btBlock) && !btBlock.includes('signingConfigs.debug')) {
    btBlock = btBlock.replace(
      /(\bdebug\s*\{)/,
      '$1\n            if (debugKeystorePropsFile.exists()) { signingConfig signingConfigs.debug }'
    );
  } else if (!btBlock.includes('signingConfigs.debug')) {
    btBlock = btBlock.replace(
      /(buildTypes\s*\{)/,
      '$1\n        debug {\n            if (debugKeystorePropsFile.exists()) { signingConfig signingConfigs.debug }\n        }'
    );
  }
  return gradle.slice(0, btMatch.index) + btBlock + gradle.slice(btEnd);
}

export function patchAppBuildGradle(filePath, versionInfo) {
  if (!fs.existsSync(filePath)) return;
  let gradle = fs.readFileSync(filePath, 'utf8');
  gradle = gradle
    .replace(/versionCode\s+\d+/, `versionCode ${versionInfo.versionCode}`)
    .replace(/versionName\s+"[^"]*"/, `versionName "${versionInfo.versionName}"`);

  if (!gradle.includes('MYKEU_KEYSTORE_PATCH')) {
    gradle = gradle.replace(/^android\s*\{/m, KEYSTORE_PROPS_HEADER);
    gradle = injectBuildTypesSigning(gradle);
    gradle = gradle.replace(/\n\s*buildTypes\s*\{/, `\n${SIGNING_CONFIGS_BLOCK}`);
  }
  if (!gradle.includes('androidx.biometric:biometric')) {
    gradle = gradle.replace(/^dependencies\s*\{/m, `dependencies {\n    ${BIOMETRIC_DEP}`);
  }
  gradle = disableReleaseMinify(gradle);
  fs.writeFileSync(filePath, gradle);
}

// Capacitor 9 menyalakan R8 (`minifyEnabled true`) di build release.
// Plugin native kita (NativeBiometric, WidgetSnapshot, ScreenPrivacy)
// dan widget belum diuji di bawah R8, jadi release tetap tanpa minify
// seperti di Capacitor 8 sampai APK release R8 lolos QA di HP fisik.
function disableReleaseMinify(gradle) {
  const btMatch = /\bbuildTypes\s*\{/.exec(gradle);
  if (!btMatch) return gradle;
  const btEnd = findMatchingBraceEnd(gradle, btMatch.index + btMatch[0].length - 1);
  if (btEnd <= btMatch.index) return gradle;
  let btBlock = gradle.slice(btMatch.index, btEnd);
  const relMatch = /\brelease\s*\{/.exec(btBlock);
  if (!relMatch) return gradle;
  const relEnd = findMatchingBraceEnd(btBlock, relMatch.index + relMatch[0].length - 1);
  if (relEnd <= relMatch.index) return gradle;
  let relBlock = btBlock.slice(relMatch.index, relEnd);
  if (/minifyEnabled\s+true/.test(relBlock)) {
    relBlock = relBlock.replace(/minifyEnabled\s+true/, 'minifyEnabled false');
  } else if (!/minifyEnabled\s+false/.test(relBlock)) {
    relBlock = relBlock.replace(/(\brelease\s*\{)/, '$1\n            minifyEnabled false');
  } else {
    return gradle;
  }
  btBlock = btBlock.slice(0, relMatch.index) + relBlock + btBlock.slice(relEnd);
  return gradle.slice(0, btMatch.index) + btBlock + gradle.slice(btEnd);
}

export function writeNativeBiometricPlugin(androidDir) {
  const dest = path.join(androidDir, 'app', 'src', 'main', 'java', 'com', 'mykeuguech', 'app', 'NativeBiometricPlugin.java');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, NATIVE_BIOMETRIC_PLUGIN_JAVA);
  return dest;
}

// ===== FASE B — Widget Android (audit dashboard saran 10) =====
// Template Java/XML tinggal di scripts/android-widget/ (di-commit di
// repo) dan DISALIN ke android/ setiap patch berjalan — jadi widget
// selamat dari `npx cap add android` + `npx cap sync android`
// (pola yang sama dengan NativeBiometricPlugin, hanya saja template
// tidak di-embed sebagai string: 10 berkas lebih mudah direview dan
// diuji sebagai berkas daripada sebagai string raksasa).
const WIDGET_TEMPLATE_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)), 'android-widget');

const WIDGET_JAVA_FILES = [
  'WidgetSnapshotPlugin.java',
  'MkWidgetProvider.java',
  'MkWidgetProvider4x2.java',
  'MkWidgetProvider2x2.java'
];

const WIDGET_RES_FILES = [
  ['res-layout', 'mk_widget_4x2.xml', path.join('app', 'src', 'main', 'res', 'layout')],
  ['res-layout', 'mk_widget_2x2.xml', path.join('app', 'src', 'main', 'res', 'layout')],
  ['res-xml', 'mk_widget_info_4x2.xml', path.join('app', 'src', 'main', 'res', 'xml')],
  ['res-xml', 'mk_widget_info_2x2.xml', path.join('app', 'src', 'main', 'res', 'xml')],
  ['res-drawable', 'mk_widget_background.xml', path.join('app', 'src', 'main', 'res', 'drawable')],
  ['res-drawable', 'mk_widget_chip.xml', path.join('app', 'src', 'main', 'res', 'drawable')],
  // G9: latar + chip per 5 tema resmi widget.
  ...['forest', 'pink', 'blue', 'pixel', 'ramp'].flatMap((theme) => [
    ['res-drawable', `mk_widget_bg_${theme}.xml`, path.join('app', 'src', 'main', 'res', 'drawable')],
    ['res-drawable', `mk_widget_chip_${theme}.xml`, path.join('app', 'src', 'main', 'res', 'drawable')]
  ])
];

const WIDGET_RECEIVERS_XML = [
  '    <receiver',
  '        android:name=".MkWidgetProvider4x2"',
  '        android:exported="true"',
  '        android:label="MyKeuGuech Saldo">',
  '        <intent-filter>',
  '            <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />',
  '        </intent-filter>',
  '        <meta-data',
  '            android:name="android.appwidget.provider"',
  '            android:resource="@xml/mk_widget_info_4x2" />',
  '    </receiver>',
  '    <receiver',
  '        android:name=".MkWidgetProvider2x2"',
  '        android:exported="true"',
  '        android:label="MyKeuGuech Saldo Ringkas">',
  '        <intent-filter>',
  '            <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />',
  '        </intent-filter>',
  '        <meta-data',
  '            android:name="android.appwidget.provider"',
  '            android:resource="@xml/mk_widget_info_2x2" />',
  '    </receiver>'
].join('\n');

export function writeWidgetFiles(androidDir) {
  const written = [];
  const javaDest = path.join(androidDir, 'app', 'src', 'main', 'java', 'com', 'mykeuguech', 'app');
  fs.mkdirSync(javaDest, { recursive: true });
  for (const name of WIDGET_JAVA_FILES) {
    const src = path.join(WIDGET_TEMPLATE_DIR, 'java', name);
    if (!fs.existsSync(src)) throw new Error(`Template widget tidak ada: ${src}`);
    const dest = path.join(javaDest, name);
    fs.copyFileSync(src, dest);
    written.push(dest);
  }
  for (const [subDir, name, destRel] of WIDGET_RES_FILES) {
    const src = path.join(WIDGET_TEMPLATE_DIR, subDir, name);
    if (!fs.existsSync(src)) throw new Error(`Template widget tidak ada: ${src}`);
    const destDir = path.join(androidDir, destRel);
    fs.mkdirSync(destDir, { recursive: true });
    const dest = path.join(destDir, name);
    fs.copyFileSync(src, dest);
    written.push(dest);
  }
  return written;
}

// Idempotent: tidak menulis ulang bila receiver sudah ada.
export function patchAndroidManifestWidget(filePath) {
  if (!fs.existsSync(filePath)) return;
  let xml = fs.readFileSync(filePath, 'utf8');
  if (xml.includes('MkWidgetProvider4x2')) return;
  xml = xml.replace(/([ \t]*)<\/application>/, (_, indent) =>
    `${WIDGET_RECEIVERS_XML}\n${indent}</application>`);
  fs.writeFileSync(filePath, xml);
}

// Idempotent: tidak menulis ulang bila registrasi sudah ada.
// Meniru pola patchMainActivity (sisip sebelum super.onCreate).
export function patchMainActivityWidget(filePath) {
  if (!fs.existsSync(filePath)) return;
  let java = fs.readFileSync(filePath, 'utf8');
  if (java.includes('WidgetSnapshotPlugin')) return;
  if (/super\.onCreate\s*\(/.test(java)) {
    java = java.replace(/([ \t]*)(super\.onCreate\s*\()/,
      '$1registerPlugin(WidgetSnapshotPlugin.class);\n$1$2');
  } else {
    java = java.replace(
      /public\s+class\s+MainActivity\s+extends\s+BridgeActivity\s*\{[\s\S]*?\}/,
      [
        'public class MainActivity extends BridgeActivity {',
        '    @Override',
        '    public void onCreate(Bundle savedInstanceState) {',
        '        registerPlugin(WidgetSnapshotPlugin.class);',
        '        super.onCreate(savedInstanceState);',
        '    }',
        '}'
      ].join('\n')
    );
  }
  fs.writeFileSync(filePath, java);
}

export function patchMainActivity(filePath) {
  if (!fs.existsSync(filePath)) return;
  let java = fs.readFileSync(filePath, 'utf8');
  if (java.includes('NativeBiometricPlugin')) return;
  if (!java.includes('import android.os.Bundle;')) {
    if (java.includes('import com.getcapacitor.BridgeActivity;')) {
      java = java.replace('import com.getcapacitor.BridgeActivity;', 'import android.os.Bundle;\nimport com.getcapacitor.BridgeActivity;');
    } else {
      java = java.replace(/(package\s+[^;]+;)/, '$1\n\nimport android.os.Bundle;');
    }
  }
  if (/super\.onCreate\s*\(/.test(java)) {
    java = java.replace(/([ \t]*)(super\.onCreate\s*\()/, '$1registerPlugin(NativeBiometricPlugin.class);\n$1$2');
  } else {
    java = java.replace(
      /public\s+class\s+MainActivity\s+extends\s+BridgeActivity\s*\{[\s\S]*?\}/,
      [
        'public class MainActivity extends BridgeActivity {',
        '    @Override',
        '    public void onCreate(Bundle savedInstanceState) {',
        '        registerPlugin(NativeBiometricPlugin.class);',
        '        super.onCreate(savedInstanceState);',
        '    }',
        '}'
      ].join('\n')
    );
  }
  fs.writeFileSync(filePath, java);
}

// ===== C2 — FLAG_SECURE / ScreenPrivacy (15 Des 2026) =====
// Template Java di scripts/android-privacy/ disalin ke android/
// setiap patch berjalan (pola widget). Registrasi plugin disisip
// sebelum super.onCreate, idempoten.
const PRIVACY_TEMPLATE_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)), 'android-privacy');

export function writeScreenPrivacyPlugin(androidDir) {
  const src = path.join(PRIVACY_TEMPLATE_DIR, 'java', 'ScreenPrivacyPlugin.java');
  if (!fs.existsSync(src)) throw new Error(`Template ScreenPrivacy tidak ada: ${src}`);
  const destDir = path.join(androidDir, 'app', 'src', 'main', 'java', 'com', 'mykeuguech', 'app');
  fs.mkdirSync(destDir, { recursive: true });
  const dest = path.join(destDir, 'ScreenPrivacyPlugin.java');
  fs.copyFileSync(src, dest);
  return dest;
}

export function patchMainActivityScreenPrivacy(filePath) {
  if (!fs.existsSync(filePath)) return;
  let java = fs.readFileSync(filePath, 'utf8');
  if (java.includes('ScreenPrivacyPlugin')) return;
  if (/super\.onCreate\s*\(/.test(java)) {
    java = java.replace(/([ \t]*)(super\.onCreate\s*\()/,
      '$1registerPlugin(ScreenPrivacyPlugin.class);\n$1$2');
  } else {
    java = java.replace(
      /public\s+class\s+MainActivity\s+extends\s+BridgeActivity\s*\{[\s\S]*?\}/,
      [
        'public class MainActivity extends BridgeActivity {',
        '    @Override',
        '    public void onCreate(Bundle savedInstanceState) {',
        '        registerPlugin(ScreenPrivacyPlugin.class);',
        '        super.onCreate(savedInstanceState);',
        '    }',
        '}'
      ].join('\n')
    );
  }
  fs.writeFileSync(filePath, java);
}

// Capacitor 9: SystemBars (insetsHandling 'css' maupun 'native') butuh
// MainActivity edge-to-edge, dipanggil SESUDAH super.onCreate. Template
// Capacitor 9 / `npx cap migrate` biasanya sudah memasangnya; patch ini
// menutup proyek android/ lama. Idempoten. Jalankan setelah patch lain
// yang menjamin onCreate ada.
export function patchMainActivityEdgeToEdge(filePath) {
  if (!fs.existsSync(filePath)) return;
  let java = fs.readFileSync(filePath, 'utf8');
  if (/EdgeToEdge\.enable\s*\(|enableEdgeToEdge\s*\(/.test(java)) return;
  if (!/super\.onCreate\s*\([^)]*\)\s*;/.test(java)) return;
  if (!java.includes('import androidx.activity.EdgeToEdge;')) {
    java = java.replace(/(package\s+[^;]+;)/, '$1\n\nimport androidx.activity.EdgeToEdge;');
  }
  java = java.replace(/([ \t]*)(super\.onCreate\s*\([^)]*\)\s*;)/, '$1$2\n$1EdgeToEdge.enable(this);');
  fs.writeFileSync(filePath, java);
}

function writeKeystoreExample(androidDir) {
  const dest = path.join(androidDir, 'keystore.properties.example');
  const content = [
    'storeFile=mykeuguech-upload.jks',
    'storePassword=GANTI_PASSWORD_KEYSTORE',
    'keyAlias=mykeuguech-upload',
    'keyPassword=GANTI_PASSWORD_KEY',
    ''
  ].join('\n');
  fs.writeFileSync(dest, content);
}

export function patchAndroidProject(androidDir = ANDROID_DIR, pkgVersion = null) {
  const versionInfo = computeAndroidVersion(
    pkgVersion || JSON.parse(fs.readFileSync('package.json', 'utf8')).version
  );
  patchVariablesGradle(path.join(androidDir, 'variables.gradle'));
  writeDataExtractionRules(androidDir);
  patchAndroidManifest(path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml'));
  patchAppBuildGradle(path.join(androidDir, 'app', 'build.gradle'), versionInfo);
  writeNativeBiometricPlugin(androidDir);
  patchMainActivity(path.join(androidDir, 'app', 'src', 'main', 'java', 'com', 'mykeuguech', 'app', 'MainActivity.java'));
  writeWidgetFiles(androidDir);
  patchAndroidManifestWidget(path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml'));
  patchMainActivityWidget(path.join(androidDir, 'app', 'src', 'main', 'java', 'com', 'mykeuguech', 'app', 'MainActivity.java'));
  writeScreenPrivacyPlugin(androidDir);
  patchMainActivityScreenPrivacy(path.join(androidDir, 'app', 'src', 'main', 'java', 'com', 'mykeuguech', 'app', 'MainActivity.java'));
  patchMainActivityEdgeToEdge(path.join(androidDir, 'app', 'src', 'main', 'java', 'com', 'mykeuguech', 'app', 'MainActivity.java'));
  writeKeystoreExample(androidDir);
  return versionInfo;
}

function main() {
  if (!fs.existsSync(ANDROID_DIR)) {
    process.stdout.write('ℹ️ Folder android/ belum ditemukan. Jalankan "npm install && npm run cap:init:android" terlebih dahulu.\n');
    return;
  }
  const versionInfo = patchAndroidProject(ANDROID_DIR);
  process.stdout.write(`✅ Android project patched (API 36, Capacitor 9 edge-to-edge, v${versionInfo.versionName} / code ${versionInfo.versionCode}, NativeBiometric + PIN Keystore HMAC + D2D/backup ditolak + OAuth deep link + Widget Android 4x2/2x2 + ScreenPrivacy FLAG_SECURE + release keystore hook).\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
