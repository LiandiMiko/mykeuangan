package com.mykeuguech.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/**
 * FASE B (audit dashboard saran 10) — basis AppWidgetProvider untuk
 * widget MyKeuGuech. Dua subclass tipis (MkWidgetProvider4x2 dan
 * MkWidgetProvider2x2) hanya memberi identitas komponen yang
 * berbeda; semua logika tinggal di sini.
 *
 * Sumber data: SATU-SATUNYA SharedPreferences `mykeuguech_widget`
 * (ditulis WidgetSnapshotPlugin.pushSnapshot). Widget TIDAK PERNAH
 * membaca IndexedDB WebView dan TIDAK PERNAH memanggil Supabase —
 * itu dilarang audit (butuh token di native storage + tidak offline).
 *
 * Pembaruan:
 *  - Seketika saat aplikasi push snapshot (plugin memanggil
 *    refreshAllWidgets).
 *  - Berkala hemat baterai via android:updatePeriodMillis=1800000
 *    (30 menit, batas minimum sistem, di-batch OS) di info XML.
 *    TIDAK ada WorkManager / polling / wakeup sendiri: datanya
 *    hanya berubah saat aplikasi berjalan, dan saat itu push
 *    seketika sudah mencakupnya.
 *
 * Stempel waktu SELALU tampil (mitigasi saldo basi): hari yang sama
 * → "diperbarui 14.32", hari lain → "diperbarui 28 Nov".
 */
public abstract class MkWidgetProvider extends AppWidgetProvider {

    private static final int REQ_OPEN_APP = 1001;
    private static final int REQ_RECORD_EXPENSE = 1002;

    private static final String ACTION_OPEN_APP = "com.mykeuguech.app.WIDGET_OPEN";
    private static final String ACTION_RECORD_EXPENSE = "com.mykeuguech.app.WIDGET_RECORD";

    static JSONObject readSnapshot(Context context) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(
                    WidgetSnapshotPlugin.PREFS_NAME, Context.MODE_PRIVATE);
            String raw = prefs.getString(WidgetSnapshotPlugin.KEY_SNAPSHOT, null);
            if (raw == null || raw.isEmpty()) return null;
            JSONObject obj = new JSONObject(raw);
            if (obj.optInt("v", 0) != 1) return null;
            return obj;
        } catch (Exception ignored) {
            return null;
        }
    }

    /** Format ringkas yang sama dengan web/widget-snapshot.js. */
    static String formatWidgetAmount(long value) {
        boolean negative = value < 0;
        long abs = Math.abs(value);
        String sign = negative ? "-" : "";
        Locale id = new Locale("in", "ID");
        if (abs >= 1_000_000_000L) {
            return sign + "Rp " + trimOneDecimal(abs / 1_000_000_000.0) + " M";
        }
        if (abs >= 1_000_000L) {
            return sign + "Rp " + trimOneDecimal(abs / 1_000_000.0) + " jt";
        }
        if (abs >= 1_000L) {
            return sign + "Rp " + trimOneDecimal(abs / 1_000.0) + " rb";
        }
        return sign + "Rp " + String.format(id, "%,d", abs);
    }

    private static String trimOneDecimal(double value) {
        String s = String.format(new Locale("in", "ID"), "%.1f", value);
        if (s.endsWith(",0")) s = s.substring(0, s.length() - 2);
        return s;
    }

    static String formatUpdatedLabel(long updatedAtMs) {
        if (updatedAtMs <= 0) return "belum diperbarui";
        Locale id = new Locale("in", "ID");
        Date date = new Date(updatedAtMs);
        Calendar then = Calendar.getInstance();
        then.setTime(date);
        Calendar now = Calendar.getInstance();
        boolean sameDay = then.get(Calendar.YEAR) == now.get(Calendar.YEAR)
                && then.get(Calendar.DAY_OF_YEAR) == now.get(Calendar.DAY_OF_YEAR);
        if (sameDay) {
            return "diperbarui " + new SimpleDateFormat("HH.mm", id).format(date);
        }
        return "diperbarui " + new SimpleDateFormat("d MMM", id).format(date);
    }

    private static PendingIntent openAppIntent(Context context) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction(ACTION_OPEN_APP);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, REQ_OPEN_APP, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent recordExpenseIntent(Context context) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction(ACTION_RECORD_EXPENSE);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra(WidgetSnapshotPlugin.EXTRA_WIDGET_ACTION, "pengeluaran");
        return PendingIntent.getActivity(context, REQ_RECORD_EXPENSE, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static RemoteViews buildViews(Context context, boolean compact) {
        JSONObject snap = readSnapshot(context);
        int layoutId = compact ? R.layout.mk_widget_2x2 : R.layout.mk_widget_4x2;
        RemoteViews views = new RemoteViews(context.getPackageName(), layoutId);

        String saldoText = "Buka aplikasi untuk memuat saldo";
        String runwayText = "Runway —";
        String updatedText = "belum diperbarui";
        int runwayColor = Color.parseColor("#cbd5e1");

        if (snap != null) {
            // v3.20.30 (A1): snapshot termask (aplikasi terkunci PIN /
            // nominal disembunyikan / saklar saldo widget mati) TIDAK
            // BOLEH menampilkan angka — saldo + safeDaily harian
            // diganti "••••". Status runway + sisa hari tetap tampil
            // (bukan nominal). Snapshot v1 lama tanpa field `masked`
            // diperlakukan seperti dulu (tidak termask).
            boolean masked = snap.optBoolean("masked", false);
            if (masked) {
                saldoText = "Saldo \u2022\u2022\u2022\u2022";
            } else if (snap.has("saldo") && !snap.isNull("saldo")) {
                saldoText = "Saldo " + formatWidgetAmount(snap.optLong("saldo", 0));
            }
            JSONObject rw = snap.optJSONObject("runway");
            if (rw != null) {
                String status = rw.optString("status", "");
                String label = "Aman";
                if ("caution".equals(status)) {
                    label = "Hati-hati";
                    runwayColor = Color.parseColor("#fbbf24");
                } else if ("deficit".equals(status)) {
                    label = "Defisit";
                    runwayColor = Color.parseColor("#fb7185");
                } else {
                    runwayColor = Color.parseColor("#34d399");
                }
                String safeDailyText = (masked || rw.isNull("safeDaily"))
                        ? "\u2022\u2022\u2022\u2022"
                        : formatWidgetAmount(rw.optLong("safeDaily", 0));
                runwayText = "Runway: " + label + " "
                        + safeDailyText + "/hari \u00b7 "
                        + rw.optInt("daysLeft", 0) + " hari lagi";
            }
            updatedText = formatUpdatedLabel(snap.optLong("updatedAt", 0));
        }

        views.setTextViewText(R.id.mk_widget_saldo, saldoText);
        views.setTextViewText(R.id.mk_widget_runway, runwayText);
        views.setTextViewText(R.id.mk_widget_updated, updatedText);
        views.setTextColor(R.id.mk_widget_runway, runwayColor);

        views.setOnClickPendingIntent(R.id.mk_widget_root, openAppIntent(context));
        if (!compact) {
            views.setOnClickPendingIntent(R.id.mk_widget_record, recordExpenseIntent(context));
            views.setOnClickPendingIntent(R.id.mk_widget_updated, openAppIntent(context));
        }
        return views;
    }

    /** Refresh kedua ukuran widget dari snapshot terakhir. */
    static void refreshAllWidgets(Context context) {
        try {
            AppWidgetManager manager = AppWidgetManager.getInstance(context);
            manager.updateAppWidget(
                    new ComponentName(context, MkWidgetProvider4x2.class),
                    buildViews(context, false));
            manager.updateAppWidget(
                    new ComponentName(context, MkWidgetProvider2x2.class),
                    buildViews(context, true));
        } catch (Exception ignored) {
            // Widget tidak terpasang / provider belum terdaftar:
            // snapshot tetap tersimpan; refresh berikutnya mengambilnya.
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        boolean compact = getClass().getSimpleName().contains("2x2");
        RemoteViews views = buildViews(context, compact);
        for (int id : appWidgetIds) {
            appWidgetManager.updateAppWidget(id, views);
        }
    }
}
