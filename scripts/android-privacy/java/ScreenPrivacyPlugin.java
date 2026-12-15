package com.mykeuguech.app;

import android.app.Activity;
import android.view.WindowManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// C2 (15 Des 2026): FLAG_SECURE — blokir screenshot, rekam layar,
// dan pratinjau recent-apps untuk jendela aplikasi Android.
// Template ini disalin ke android/ oleh
// scripts/patch-android-project.mjs (writeScreenPrivacyPlugin)
// setiap patch berjalan, pola yang sama dengan widget: folder
// android/ digenerate CI, jadi kode native yang di-commit
// sebagai template di repo adalah sumber kebenarannya.
//
// Keputusan desain (dicatat di tracker/PR): sakelar di
// Pengaturan > Privasi; bawaan otomatis NYALA bila kunci
// aplikasi (PIN/biometrik) aktif dan pengguna belum memilih
// eksplisit. Pilihan eksplisit pengguna selalu menang —
// screenshot sah untuk dibagikan tetap bisa dengan mematikan
// sakelarnya, tidak ada kunci mati tanpa jalan keluar.
// Logika bawaan/eksplisit hidup di web/native-bridge.js;
// plugin ini hanya menerapkan flag ke jendela.
@CapacitorPlugin(name = "ScreenPrivacy")
public class ScreenPrivacyPlugin extends Plugin {

    @PluginMethod
    public void setSecure(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.reject("Activity unavailable", "unavailable");
            return;
        }
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        activity.runOnUiThread(() -> {
            try {
                if (enabled) {
                    activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                } else {
                    activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                }
                JSObject result = new JSObject();
                result.put("enabled", isSecure(activity));
                call.resolve(result);
            } catch (Exception ex) {
                call.reject("Failed to apply FLAG_SECURE", "flag_secure_failed");
            }
        });
    }

    @PluginMethod
    public void getSecure(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.reject("Activity unavailable", "unavailable");
            return;
        }
        JSObject result = new JSObject();
        result.put("enabled", isSecure(activity));
        call.resolve(result);
    }

    private boolean isSecure(Activity activity) {
        int flags = activity.getWindow().getAttributes().flags;
        return (flags & WindowManager.LayoutParams.FLAG_SECURE) != 0;
    }
}
