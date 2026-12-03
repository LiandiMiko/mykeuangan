package com.mykeuguech.app;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

/**
 * FASE B (audit dashboard saran 10) — plugin Capacitor kecil untuk
 * widget Android layar utama.
 *
 * Tugasnya hanya dua:
 *  1. pushSnapshot: terima ringkasan JSON dari WebView, tulis ke
 *     SharedPreferences `mykeuguech_widget` (MODE_PRIVATE, hanya
 *     aplikasi ini yang bisa baca), lalu minta AppWidgetManager
 *     me-refresh kedua ukuran widget SEKETIKA.
 *  2. getLaunchAction: kembalikan aksi deep-link widget ("Catat")
 *     dari Intent peluncuran MainActivity — consume-once.
 *
 * TIDAK ada jaringan, TIDAK ada kredensial/sesi, TIDAK ada rincian
 * transaksi di sini. Satu-satunya data: snapshot ringkasan v1
 * (saldo + runway + stempel waktu) yang disusun web/widget-snapshot.js.
 *
 * File ini TIDAK ditulis manual ke android/ — ia disuntikkan oleh
 * scripts/patch-android-project.mjs (writeWidgetFiles) setiap kali
 * CI menjalankan `npx cap add android` + `npx cap sync android`,
 * mengikuti pola NativeBiometricPlugin yang sudah terbukti selamat.
 */
@CapacitorPlugin(name = "WidgetSnapshot")
public class WidgetSnapshotPlugin extends Plugin {

    public static final String PREFS_NAME = "mykeuguech_widget";
    public static final String KEY_SNAPSHOT = "mk_widget_snapshot";
    public static final String KEY_UPDATED_AT = "mk_widget_updated_at_ms";
    public static final String EXTRA_WIDGET_ACTION = "mk_widget_action";

    private volatile String pendingAction = null;

    @PluginMethod
    public void pushSnapshot(PluginCall call) {
        String snapshotJson = call.getString("snapshot");
        if (snapshotJson == null || snapshotJson.isEmpty()) {
            call.reject("snapshot kosong");
            return;
        }
        try {
            JSONObject obj = new JSONObject(snapshotJson);
            if (obj.optInt("v", 0) != 1) {
                call.reject("versi snapshot tidak dikenal");
                return;
            }
            long updatedAt = obj.optLong("updatedAt", 0);
            if (updatedAt <= 0) {
                call.reject("updatedAt tidak valid");
                return;
            }
            Context ctx = getContext();
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                    .putString(KEY_SNAPSHOT, snapshotJson)
                    .putLong(KEY_UPDATED_AT, updatedAt)
                    .apply();
            MkWidgetProvider.refreshAllWidgets(ctx);
            JSObject ret = new JSObject();
            ret.put("updated", true);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("pushSnapshot gagal: " + ex.getMessage());
        }
    }

    @PluginMethod
    public void getLaunchAction(PluginCall call) {
        String action = pendingAction;
        pendingAction = null;
        if (action == null) {
            try {
                Intent intent = getActivity() != null ? getActivity().getIntent() : null;
                if (intent != null) {
                    action = intent.getStringExtra(EXTRA_WIDGET_ACTION);
                    // Consume-once: hapus extra supaya pemanggilan
                    // berikutnya (mis. visibilitychange) tidak
                    // menjalankan aksi yang sama berulang kali.
                    if (action != null) intent.removeExtra(EXTRA_WIDGET_ACTION);
                }
            } catch (Exception ignored) {
                // abaikan: tidak ada aksi = buka aplikasi biasa
            }
        }
        JSObject ret = new JSObject();
        if (action != null && !action.isEmpty()) ret.put("action", action);
        call.resolve(ret);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent != null) {
            String action = intent.getStringExtra(EXTRA_WIDGET_ACTION);
            if (action != null && !action.isEmpty()) pendingAction = action;
        }
    }
}
