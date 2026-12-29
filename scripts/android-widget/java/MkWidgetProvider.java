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
    private static final int REQ_RECORD_INCOME = 1003;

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

    private static PendingIntent recordIncomeIntent(Context context) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction(ACTION_RECORD_EXPENSE);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra(WidgetSnapshotPlugin.EXTRA_WIDGET_ACTION, "pemasukan");
        return PendingIntent.getActivity(context, REQ_RECORD_INCOME, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // G9: palet per tema resmi (Forest/Pink/Blue/Pixel/Ramp — tepat 5;
    // Indigo/Mission sengaja dihapus, jangan hidupkan). Warna teks
    // dipilih lolos WCAG AA >= 4,5:1 di atas latar temanya (diuji
    // statis di tests/widget-g9.test.js). Indeks: brand, ink, muted,
    // chipText, runwayAman.
    private static String[] paletteFor(String theme) {
        switch (theme) {
            case "pink":
                return new String[]{"#BE185D", "#422338", "#765066", "#ffffff", "#047857"};
            case "blue":
                return new String[]{"#1D4ED8", "#172F4B", "#465F7A", "#ffffff", "#047857"};
            case "pixel":
                return new String[]{"#306230", "#0F380F", "#425629", "#ffffff", "#306230"};
            case "ramp":
                return new String[]{"#0C0A08", "#0C0A08", "#6D6C6B", "#0C0A08", "#047857"};
            case "forest":
            default:
                return new String[]{"#176B4D", "#17241E", "#5F7166", "#ffffff", "#047857"};
        }
    }

    private static int backgroundFor(String theme) {
        switch (theme) {
            case "pink": return R.drawable.mk_widget_bg_pink;
            case "blue": return R.drawable.mk_widget_bg_blue;
            case "pixel": return R.drawable.mk_widget_bg_pixel;
            case "ramp": return R.drawable.mk_widget_bg_ramp;
            case "forest":
            default: return R.drawable.mk_widget_bg_forest;
        }
    }

    private static int chipFor(String theme) {
        switch (theme) {
            case "pink": return R.drawable.mk_widget_chip_pink;
            case "blue": return R.drawable.mk_widget_chip_blue;
            case "pixel": return R.drawable.mk_widget_chip_pixel;
            case "ramp": return R.drawable.mk_widget_chip_ramp;
            case "forest":
            default: return R.drawable.mk_widget_chip_forest;
        }
    }

    /** Tema tak dikenal/absen (snapshot lama) -> forest. */
    static String normalizeTheme(String raw) {
        String t = raw == null ? "" : raw.toLowerCase(Locale.US);
        if ("pink".equals(t) || "blue".equals(t) || "pixel".equals(t) || "ramp".equals(t)) {
            return t;
        }
        return "forest";
    }

    static RemoteViews buildViews(Context context, boolean compact) {
        JSONObject snap = readSnapshot(context);
        int layoutId = compact ? R.layout.mk_widget_2x2 : R.layout.mk_widget_4x2;
        RemoteViews views = new RemoteViews(context.getPackageName(), layoutId);

        // G9: tema dari snapshot (dipilih pengguna di Pengaturan,
        // dibawa snapshot-push; widget tetap tanpa jaringan/Supabase).
        String theme = normalizeTheme(snap != null ? snap.optString("theme", "forest") : "forest");
        String[] pal = paletteFor(theme);
        int brandColor = Color.parseColor(pal[0]);
        int inkColor = Color.parseColor(pal[1]);
        int mutedColor = Color.parseColor(pal[2]);
        int chipTextColor = Color.parseColor(pal[3]);

        String saldoText = "Buka aplikasi";
        String todayText = "Keluar hari ini \u2014";
        String runwayText = "Runway \u2014";
        String updatedText = "belum diperbarui";
        int runwayColor = Color.parseColor(pal[4]);

        if (snap != null) {
            // v3.20.30 (A1) + G9: snapshot termask (terkunci biometrik/
            // PIN lama, nominal disembunyikan, saklar saldo mati) TIDAK
            // BOLEH menampilkan angka — saldo, pengeluaran hari ini,
            // dan safeDaily diganti "\u2022\u2022\u2022\u2022".
            // Snapshot v1 lama tanpa field `masked`/`theme`/
            // `todayExpense` diperlakukan aman (default di atas).
            boolean masked = snap.optBoolean("masked", false);
            if (masked) {
                saldoText = "\u2022\u2022\u2022\u2022";
                todayText = "Keluar hari ini \u2022\u2022\u2022\u2022";
            } else if (snap.has("saldo") && !snap.isNull("saldo")) {
                saldoText = formatWidgetAmount(snap.optLong("saldo", 0));
            }
            if (!masked && snap.has("todayExpense") && !snap.isNull("todayExpense")) {
                todayText = "Keluar hari ini " + formatWidgetAmount(snap.optLong("todayExpense", 0));
            }
            JSONObject rw = snap.optJSONObject("runway");
            if (rw != null) {
                String status = rw.optString("status", "");
                String label = "Aman";
                if ("caution".equals(status)) {
                    label = "Hati-hati";
                    runwayColor = Color.parseColor("#92400E");
                } else if ("deficit".equals(status)) {
                    label = "Defisit";
                    runwayColor = Color.parseColor("#BE123C");
                }
                String safeDailyText = (masked || rw.isNull("safeDaily"))
                        ? "\u2022\u2022\u2022\u2022"
                        : formatWidgetAmount(rw.optLong("safeDaily", 0));
                runwayText = label + " \u00b7 " + safeDailyText + "/hari \u00b7 "
                        + rw.optInt("daysLeft", 0) + " hari";
            }
            updatedText = formatUpdatedLabel(snap.optLong("updatedAt", 0));
        }

        views.setInt(R.id.mk_widget_root, "setBackgroundResource", backgroundFor(theme));
        views.setTextViewText(R.id.mk_widget_saldo, saldoText);
        views.setTextViewText(R.id.mk_widget_today, todayText);
        views.setTextViewText(R.id.mk_widget_runway, runwayText);
        views.setTextViewText(R.id.mk_widget_updated, updatedText);
        views.setTextColor(R.id.mk_widget_brand, brandColor);
        views.setTextColor(R.id.mk_widget_label, mutedColor);
        views.setTextColor(R.id.mk_widget_saldo, inkColor);
        views.setTextColor(R.id.mk_widget_today, inkColor);
        views.setTextColor(R.id.mk_widget_runway, runwayColor);
        views.setTextColor(R.id.mk_widget_updated, mutedColor);

        views.setOnClickPendingIntent(R.id.mk_widget_root, openAppIntent(context));
        if (!compact) {
            boolean en = snap != null && "en".equals(snap.optString("lang"));
            views.setTextViewText(R.id.mk_widget_record, en ? "− Expense" : "− Keluar");
            views.setTextViewText(R.id.mk_widget_income, en ? "+ Income" : "+ Masuk");
            views.setInt(R.id.mk_widget_income, "setBackgroundResource", chipFor(theme));
            views.setTextColor(R.id.mk_widget_income, chipTextColor);
            views.setOnClickPendingIntent(R.id.mk_widget_income, recordIncomeIntent(context));
            views.setInt(R.id.mk_widget_record, "setBackgroundResource", chipFor(theme));
            views.setTextColor(R.id.mk_widget_record, chipTextColor);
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
