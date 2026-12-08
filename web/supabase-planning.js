// @depends-on: error-messages.js
/* supabase-planning.js — goals, budgets & recurring schedules */
(function () {
  'use strict';
  const core = window.__mkSb;
  if (!core) return;
  const { sb, fail, num, ymd, fetchAll, fetchCategoriesOnly, fetchBudgetsOnly, fetchRecurringOnly, trxFromRow, syncPeriod, goalFromRow, createConflictError, loadVersionedRow, resolveExpectedVersion } = core;

  // Kolom versi yang dibaca bersama baris (untuk konflik + fetch-first).
  const goalVersionColumns = 'id,name,target_amount,current_amount,target_date,created_at,version';
  const budgetVersionColumns = 'id,kategori,bulan,jumlah,version';
  const recurringVersionColumns = 'id,tipe,kategori,nominal,keterangan,day_of_month,last_run,active,version';

  // `active` boleh boolean (pemanggil UI) atau string 'true'/'false'
  // (bentuk DB dari fetchRecurringOnly / hasil merge konflik) —
  // Boolean('false') === true, jadi normalisasi eksplisit di sini.
  function recurringActiveValue(d) {
    if (d.active === undefined) return true;
    if (typeof d.active === 'string') return d.active.toLowerCase() !== 'false';
    return Boolean(d.active);
  }

  function validateGoalRow(goal) {
    if (!goal || typeof goal !== 'object') throw new Error('Data target keuangan tidak valid.');
    const name = typeof goal.name === 'string' ? goal.name.trim() : '';
    const targetAmount = Number(goal.targetAmount);
    const currentAmount = Number(goal.currentAmount);
    const targetDate = String(goal.targetDate || '');
    if (!name || name.length > 80) throw new Error('Nama target harus berisi 1 sampai 80 karakter.');
    if (!Number.isFinite(targetAmount) || targetAmount <= 0 || targetAmount > 999999999999.99) {
      throw new Error('Nominal target harus lebih dari 0 dan tidak melebihi Rp 999.999.999.999,99.');
    }
    if (!Number.isFinite(currentAmount) || currentAmount < 0 || currentAmount > 999999999999.99) {
      throw new Error('Progres target tidak valid.');
    }
    if (targetDate) {
      // Gelombang 5.3 (Q10): validasi via isValidIsoDate() bersama
      // (komponen lokal) — BUKAN round-trip toISOString() (UTC).
      if (!isValidIsoDate(targetDate)) {
        throw new Error('Tanggal target tidak valid.');
      }
    }
    return { name, target_amount: targetAmount, current_amount: currentAmount, target_date: targetDate || null };
  }

  Object.assign(core.handlers, {
    // Optimistic locking (Gelombang 7c): update bersyarat versi —
    // pola yang sama dengan api_updateTransaction (lihat
    // supabase-records.js). Insert (tanpa id) tidak butuh cek.
    async api_saveGoal(goal, expectedVersion) {
      const base = (goal && goal.__base && typeof goal.__base === 'object') ? goal.__base : null;
      const row = validateGoalRow(goal);
      if (!goal.id) {
        const { data, error } = await sb.from('financial_goals').insert(row).select(goalVersionColumns).maybeSingle();
        fail(error);
        if (!data) throw new Error('Target tidak ditemukan atau tidak dapat diakses.');
        return { goal: goalFromRow(data) };
      }
      const mine = { id: goal.id, name: row.name, targetAmount: row.target_amount, currentAmount: row.current_amount, targetDate: row.target_date || '' };
      const resolved = await resolveExpectedVersion('financial_goals', goal.id, goalVersionColumns, expectedVersion);
      if (resolved.expected === null) {
        throw createConflictError('goal', {
          operation: 'update', id: goal.id, mine, current: null, base, deletedByOther: true,
          op: 'api_saveGoal', args: [Object.assign({}, goal)]
        });
      }
      const { data, error } = await sb.from('financial_goals').update(row).eq('id', goal.id).eq('version', resolved.expected).select(goalVersionColumns).maybeSingle();
      fail(error);
      if (!data) {
        const current = await loadVersionedRow('financial_goals', goal.id, goalVersionColumns);
        if (!current) {
          throw createConflictError('goal', {
            operation: 'update', id: goal.id, mine, current: null, base, deletedByOther: true,
            op: 'api_saveGoal', args: [Object.assign({}, goal)]
          });
        }
        throw createConflictError('goal', {
          operation: 'update', id: goal.id, mine, current: goalFromRow(current), base, deletedByOther: false,
          op: 'api_saveGoal', args: [Object.assign({}, goal)]
        });
      }
      return { goal: goalFromRow(data) };
    },

    async api_contributeGoal(d) {
      if (!d || typeof d !== 'object' || !d.goalId) throw new Error('Target keuangan tidak valid.');
      const amount = Number(d.amount);
      if (!Number.isFinite(amount) || amount <= 0) throw new Error('Nominal alokasi harus lebih dari nol.');
      const date = String(d.tanggal || ymd(new Date())).slice(0, 10);
      const { data, error } = await (d && d.idempotencyKey
        ? sb.rpc('execute_financial_request', { p_request_id: d.idempotencyKey, p_operation: 'contribute_to_goal', p_payload: {
        p_goal_id: d.goalId, p_amount: amount, p_wallet_id: d.walletId || null, p_date: date
      } })
        : sb.rpc('contribute_to_goal', {
        p_goal_id: d.goalId, p_amount: amount, p_wallet_id: d.walletId || null, p_date: date
      }));
      fail(error);
      const payload = { goal: data && data.goal };
      if (data && data.transaction) {
        payload.transaction = data.transaction;
        payload.categories = (await fetchCategoriesOnly()).categories;
      }
      return payload;
    },

    async api_deleteGoal(id, expectedVersion) {
      const resolved = await resolveExpectedVersion('financial_goals', id, goalVersionColumns, expectedVersion);
      if (resolved.expected === null) return { deletedGoalId: id, alreadyDeleted: true };
      const { data, error } = await sb.from('financial_goals').delete().eq('id', id).eq('version', resolved.expected).select('id').maybeSingle();
      fail(error);
      if (!data) {
        const current = await loadVersionedRow('financial_goals', id, goalVersionColumns);
        if (!current) return { deletedGoalId: id, alreadyDeleted: true };
        throw createConflictError('goal', {
          operation: 'delete', id, mine: null, current: goalFromRow(current), base: null, deletedByOther: false,
          op: 'api_deleteGoal', args: [id]
        });
      }
      return { deletedGoalId: data.id };
    },

    // Optimistic locking (Gelombang 7c): upsert PostgREST tidak bisa
    // bersyarat versi (selalu menang) — penegakan lewat RPC
    // save_budget_checked (SELECT ... FOR UPDATE + bandingkan versi di
    // dalam transaksi). expectedVersion: angka / 'force' / undefined
    // (fetch-first dari server; null = baris belum ada → insert).
    async api_saveBudget(kategori, bulan, jumlah, expectedVersion, base, opts) {
      const amount = Number(jumlah);
      if (typeof kategori !== 'string' || !kategori.trim() || typeof bulan !== 'string' ||
          !/^\d{4}-(0[1-9]|1[0-2])$/.test(bulan) || !Number.isFinite(amount) || amount <= 0) {
        throw new Error('Kategori, periode, atau nominal budget tidak valid.');
      }
      const kat = kategori.trim();
      const mine = { kategori: kat, bulan, jumlah: amount };
      let expected = expectedVersion;
      if (expected === 'force' || expected === undefined) {
        const { data: existing, error: existingError } = await sb.from('budgets')
          .select('id,version').eq('kategori', kat).eq('bulan', bulan).maybeSingle();
        fail(existingError);
        expected = existing ? (Number(existing.version) || 1) : null;
      }
      const { data, error } = await sb.rpc('save_budget_checked', {
        p_kategori: kat, p_bulan: bulan, p_jumlah: amount, p_expected_version: expected
      });
      if (error) {
        const msg = String(error.message || '');
        if (/could not find the function|PGRST202|404/i.test(msg)) {
          throw new Error('Fitur anggaran belum tersedia: migrasi save_budget_checked belum diterapkan di server.');
        }
        fail(error);
      }
      const row = Array.isArray(data) ? data[0] : data;
      if (!row) throw new Error('Anggaran tidak mengembalikan data.');
      if (row.conflict) {
        throw createConflictError('budget', {
          operation: 'update', id: row.id, mine,
          current: { id: row.id, kategori: row.kategori, bulan: row.bulan, jumlah: num(row.current_jumlah), version: num(row.current_version) || 1 },
          base: (base && typeof base === 'object') ? base : null, deletedByOther: false,
          op: 'api_saveBudget', args: [kat, bulan, amount]
        });
      }
      if (opts && typeof opts === 'object' && ('rolloverEnabled' in opts || 'rolloverCap' in opts) && row.id) {
        const patch = {};
        if ('rolloverEnabled' in opts) patch.rollover_enabled = Boolean(opts.rolloverEnabled);
        if ('rolloverCap' in opts) {
          const capNum = (opts.rolloverCap === null || opts.rolloverCap === '' || opts.rolloverCap === undefined) ? null : Number(opts.rolloverCap);
          patch.rollover_cap = (capNum !== null && Number.isFinite(capNum) && capNum >= 0) ? capNum : null;
        }
        const { error: rErr } = await sb.from('budgets').update(patch).eq('id', row.id);
        if (rErr && !/rollover_|column|does not exist|schema cache|PGRST/i.test(String(rErr.message || rErr))) {
          fail(rErr);
        }
      }
      return fetchBudgetsOnly();
    },

    async api_deleteBudget(id, expectedVersion) {
      const resolved = await resolveExpectedVersion('budgets', id, budgetVersionColumns, expectedVersion);
      if (resolved.expected === null) return fetchBudgetsOnly();
      const { data, error } = await sb.from('budgets').delete().eq('id', id).eq('version', resolved.expected).select('id').maybeSingle();
      fail(error);
      if (!data) {
        const current = await loadVersionedRow('budgets', id, budgetVersionColumns);
        if (!current) return fetchBudgetsOnly();
        throw createConflictError('budget', {
          operation: 'delete', id, mine: null,
          current: { id: current.id, kategori: current.kategori, bulan: current.bulan, jumlah: num(current.jumlah), version: num(current.version) || 1 },
          base: null, deletedByOther: false,
          op: 'api_deleteBudget', args: [id]
        });
      }
      return fetchBudgetsOnly();
    },

    async api_copyBudget(fromBulan, toBulan) {
      const fB = String(fromBulan || '').slice(0, 7);
      const tB = String(toBulan || '').slice(0, 7);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(fB) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(tB) || fB === tB) {
        throw new Error('Periode budget tidak valid.');
      }
      let all;
      let hasRolloverCols = true;
      try {
        all = await fetchAll('budgets', 'kategori,bulan,jumlah,rollover_enabled,rollover_cap', ['kategori']);
      } catch (colErr) {
        if (colErr && /rollover_|column|does not exist|schema cache|PGRST/i.test(String(colErr.message || colErr))) {
          hasRolloverCols = false;
          all = await fetchAll('budgets', 'kategori,bulan,jumlah', ['kategori']);
        } else {
          throw colErr;
        }
      }
      const normCat = (v) => String(v || '').trim().toLocaleLowerCase();
      const have = new Set(all.filter((b) => b.bulan === tB).map((b) => normCat(b.kategori)));
      const rows = all.filter((b) => b.bulan === fB && !have.has(normCat(b.kategori)))
        .map((b) => {
          const base = { kategori: String(b.kategori || '').trim(), bulan: tB, jumlah: num(b.jumlah) };
          if (hasRolloverCols) {
            base.rollover_enabled = Boolean(b.rollover_enabled);
            base.rollover_cap = (b.rollover_cap !== null && b.rollover_cap !== undefined && b.rollover_cap !== '') ? num(b.rollover_cap) : null;
          }
          return base;
        });
      if (rows.length) {
        const { error } = await sb.from('budgets').insert(rows);
        fail(error);
      }
      return fetchBudgetsOnly();
    },

    async api_saveRecurring(d, expectedVersion) {
      if (!d || typeof d !== 'object') throw new Error('Data jadwal rutin tidak valid.');
      const tipe = String(d.tipe || '');
      const kategori = String(d.kategori || '').trim();
      const nominal = Number(d.nominal);
      const dayOfMonth = Math.trunc(Number(d.dayOfMonth));
      const freqRaw = String(d.frequency || 'monthly').toLowerCase();
      const frequency = (freqRaw === 'weekly' || freqRaw === 'biweekly' || freqRaw === 'yearly') ? freqRaw : 'monthly';
      const isSubscription = d.isSubscription === true || d.isSubscription === 'true';
      const anchorRaw = String(d.anchorDate || '').slice(0, 10);
      const anchorMs = /^\d{4}-\d{2}-\d{2}$/.test(anchorRaw) ? Date.parse(anchorRaw + 'T00:00:00Z') : NaN;
      const anchorDate = Number.isFinite(anchorMs) && new Date(anchorMs).toISOString().slice(0, 10) === anchorRaw ? anchorRaw : null;
      // Gelombang 4: interval fleksibel + tanggal berakhir + skip.
      const intervalRaw = Math.trunc(Number(d.intervalCount ?? d.interval_count) || 1);
      const intervalCount = Number.isFinite(intervalRaw) ? Math.max(1, Math.min(12, intervalRaw)) : 1;
      const parseDay = (v) => {
        const raw = String(v || '').slice(0, 10);
        const ms = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? Date.parse(raw + 'T00:00:00Z') : NaN;
        return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === raw ? raw : null;
      };
      const endsOn = parseDay(d.endsOn ?? d.ends_on);
      if ((d.endsOn ?? d.ends_on) && !endsOn) throw new Error('Tanggal berakhir jadwal rutin tidak valid.');
      if (endsOn && anchorDate && endsOn < anchorDate) {
        throw new Error('Tanggal berakhir tidak boleh sebelum tanggal acuan.');
      }
      const skippedInput = d.skippedDates ?? d.skipped_dates ?? [];
      if (!Array.isArray(skippedInput) || skippedInput.length > 366) {
        throw new Error('Daftar periode dilewati tidak valid.');
      }
      const skippedDates = Array.from(new Set(skippedInput.map(parseDay).filter(Boolean))).sort();
      if (skippedDates.length !== new Set(skippedInput.map((x) => String(x).slice(0, 10))).size) {
        throw new Error('Tanggal periode dilewati tidak valid.');
      }
      if ((frequency !== 'monthly' || intervalCount > 1) && !anchorDate) {
        throw new Error('Isi tanggal acuan untuk jadwal rutin nonbulanan atau interval lebih dari 1.');
      }
      if (tipe !== 'Pemasukan' && tipe !== 'Pengeluaran') throw new Error('Tipe transaksi rutin tidak valid.');
      if (!kategori) throw new Error('Kategori transaksi rutin wajib diisi.');
      if (!Number.isFinite(nominal) || nominal <= 0) throw new Error('Nominal harus lebih dari 0.');
      if (!Number.isFinite(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31) {
        throw new Error('Tanggal eksekusi bulanan harus antara 1 dan 31.');
      }
      const row = {
        tipe, kategori, nominal,
        keterangan: String(d.keterangan || '').trim(),
        day_of_month: dayOfMonth,
        active: recurringActiveValue(d)
      };
      const extRow = Object.assign({}, row, {
        frequency,
        is_subscription: isSubscription,
        anchor_date: anchorDate,
        interval_count: intervalCount,
        ends_on: endsOn,
        skipped_dates: skippedDates
      });
      const isMissingExtCol = (err) => err && ['PGRST204', '42703'].includes(err.code) && /frequency|is_subscription|anchor_date|interval_count|ends_on|skipped_dates/i.test(String(err.message || err));
      const assertLegacyRecurringCompatible = () => {
        if (frequency !== 'monthly' || isSubscription || anchorDate || intervalCount > 1 || endsOn || skippedDates.length) {
          throw new Error('Database belum mendukung pengaturan jadwal ini. Pengaturan tidak disimpan.');
        }
      };
      // Optimistic locking (Gelombang 7c): insert tanpa cek; update
      // bersyarat versi (pola yang sama dengan api_saveGoal).
      if (!d.id) {
        let { error } = await sb.from('recurring').insert(extRow);
        if (isMissingExtCol(error)) {
          assertLegacyRecurringCompatible();
          ({ error } = await sb.from('recurring').insert(row));
        }
        fail(error);
        return fetchRecurringOnly();
      }
      const base = (d.__base && typeof d.__base === 'object') ? d.__base : null;
      const mine = {
        id: d.id, tipe: row.tipe, kategori: row.kategori, nominal: row.nominal,
        keterangan: row.keterangan, dayOfMonth: row.day_of_month,
        frequency, isSubscription, anchorDate: anchorDate || '', intervalCount, endsOn: endsOn || '',
        skippedDates, active: row.active
      };
      const resolved = await resolveExpectedVersion('recurring', d.id, recurringVersionColumns, expectedVersion);
      if (resolved.expected === null) {
        throw createConflictError('recurring', {
          operation: 'update', id: d.id, mine, current: null, base, deletedByOther: true,
          op: 'api_saveRecurring', args: [Object.assign({}, d)]
        });
      }
      let { data, error } = await sb.from('recurring').update(extRow).eq('id', d.id).eq('version', resolved.expected).select('id').maybeSingle();
      if (isMissingExtCol(error)) {
        assertLegacyRecurringCompatible();
        ({ data, error } = await sb.from('recurring').update(row).eq('id', d.id).eq('version', resolved.expected).select('id').maybeSingle());
      }
      fail(error);
      if (!data) {
        const current = await loadVersionedRow('recurring', d.id, recurringVersionColumns);
        if (!current) {
          throw createConflictError('recurring', {
            operation: 'update', id: d.id, mine, current: null, base, deletedByOther: true,
            op: 'api_saveRecurring', args: [Object.assign({}, d)]
          });
        }
        throw createConflictError('recurring', {
          operation: 'update', id: d.id, mine,
          current: {
            id: current.id, tipe: current.tipe, kategori: current.kategori, nominal: num(current.nominal),
            keterangan: current.keterangan || '', dayOfMonth: current.day_of_month,
            lastRun: current.last_run || '', active: String(current.active),
            version: num(current.version) || 1
          },
          base, deletedByOther: false,
          op: 'api_saveRecurring', args: [Object.assign({}, d)]
        });
      }
      return fetchRecurringOnly();
    },

    // Toggle satu-field sistem: update bersyarat versi + SATU kali
    // retry otomatis dengan versi segar (tidak memakai dialog konflik
    // — toggle tidak punya "versi saya" yang perlu dipilih pengguna).
    async api_toggleRecurring(id, active) {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const current = await loadVersionedRow('recurring', id, 'id,version');
        if (!current) throw new Error('Jadwal rutin tidak ditemukan.');
        const { data, error } = await sb.from('recurring').update({ active: Boolean(active) })
          .eq('id', id).eq('version', Number(current.version) || 1).select('id').maybeSingle();
        fail(error);
        if (data) return fetchRecurringOnly();
        // 0 baris: versi bergerak di antara baca dan tulis — coba
        // sekali lagi dengan versi segar.
      }
      throw new Error('Jadwal rutin sudah berubah. Coba lagi.');
    },

    // Gelombang 4: lewati / batalkan lewati SATU kemunculan tanpa
    // menghapus jadwal. Update bersyarat versi + satu retry segar
    // (pola toggle); tanggal divalidasi sebagai kemunculan nyata
    // oleh pemanggil UI dan constraint DB menjaga bentuknya.
    async api_skipRecurringOccurrence(id, occurrenceDate, skip) {
      const date = String(occurrenceDate || '').slice(0, 10);
      const ms = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date + 'T00:00:00Z') : NaN;
      if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== date) {
        throw new Error('Tanggal kemunculan tidak valid.');
      }
      for (let attempt = 0; attempt < 2; attempt += 1) {
        let current;
        try {
          current = await loadVersionedRow('recurring', id, 'id,version,skipped_dates');
        } catch (err) {
          if (err && /skipped_dates|column|schema cache|PGRST/i.test(String(err.message || err))) {
            throw new Error('Fitur lewati periode belum tersedia sampai migrasi database selesai.');
          }
          throw err;
        }
        if (!current) throw new Error('Jadwal rutin tidak ditemukan.');
        const existing = Array.isArray(current.skipped_dates)
          ? current.skipped_dates.map((d) => String(d).slice(0, 10)) : [];
        const next = skip === false
          ? existing.filter((d) => d !== date)
          : Array.from(new Set(existing.concat(date))).sort();
        if (next.length > 366) throw new Error('Terlalu banyak periode dilewati pada jadwal ini.');
        const { data, error } = await sb.from('recurring').update({ skipped_dates: next })
          .eq('id', id).eq('version', Number(current.version) || 1).select('id').maybeSingle();
        if (error && ['PGRST204', '42703'].includes(error.code)) {
          throw new Error('Fitur lewati periode belum tersedia sampai migrasi database selesai.');
        }
        fail(error);
        if (data) return fetchRecurringOnly();
      }
      throw new Error('Jadwal rutin sudah berubah. Coba lagi.');
    },

    async api_deleteRecurring(id, expectedVersion) {
      const resolved = await resolveExpectedVersion('recurring', id, recurringVersionColumns, expectedVersion);
      if (resolved.expected === null) return fetchRecurringOnly();
      const { data, error } = await sb.from('recurring').delete().eq('id', id).eq('version', resolved.expected).select('id').maybeSingle();
      fail(error);
      if (!data) {
        const current = await loadVersionedRow('recurring', id, recurringVersionColumns);
        if (!current) return fetchRecurringOnly();
        throw createConflictError('recurring', {
          operation: 'delete', id, mine: null,
          current: {
            id: current.id, tipe: current.tipe, kategori: current.kategori, nominal: num(current.nominal),
            keterangan: current.keterangan || '', dayOfMonth: current.day_of_month,
            lastRun: current.last_run || '', active: String(current.active),
            version: num(current.version) || 1
          },
          base: null, deletedByOther: false,
          op: 'api_deleteRecurring', args: [id]
        });
      }
      return fetchRecurringOnly();
    },

    // Online-only: server commits occurrence + last_run together.
    async api_postRecurringOccurrence(id, occurrenceDate, postDate, walletId) {
      const { data, error } = await sb.rpc('post_recurring_occurrence_v2', {
        p_rule_id: id, p_occurrence_date: occurrenceDate, p_post_date: postDate, p_wallet_id: walletId || null
      });
      if (error && error.code === 'PGRST202') throw new Error('Pencatatan rutin belum tersedia sampai migrasi database selesai.');
      fail(error);
      if (!data || typeof data.created !== 'boolean') throw new Error('Status pencatatan rutin belum dapat dipastikan.');
      const outcome = {
        transaction: data.transaction ? trxFromRow(data.transaction) : null,
        created: data.created,
        recurringPostStatus: data.status,
        recurringPostMessage: data.message || ''
      };
      try { Object.assign(outcome, await fetchRecurringOnly()); }
      catch (_) { outcome.recurringRefreshPending = true; }
      if (outcome.transaction && data.created) {
        try {
          const currentPeriod = await syncPeriod(outcome.transaction.tanggal);
          if (currentPeriod) outcome.currentPeriod = currentPeriod;
        } catch (_) { outcome.recurringRefreshPending = true; }
      }
      return outcome;
    },

    async api_markRecurringRun(ids, dateStr) {
      const cleanIds = (Array.isArray(ids) ? ids : [ids]).map((x) => String(x || '').trim()).filter(Boolean);
      const runDate = String(dateStr || ymd(new Date())).slice(0, 10);
      if (!cleanIds.length || !/^\d{4}-\d{2}-\d{2}$/.test(runDate)) return fetchRecurringOnly();
      // Penanda jalan sistem per baris: update bersyarat versi + satu
      // retry otomatis (pola toggle di atas). Baris yang sudah dihapus
      // dilewati — jangan gagalkan seluruh run karenanya.
      for (const rid of cleanIds) {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const current = await loadVersionedRow('recurring', rid, 'id,version');
          if (!current) break;
          const { data, error } = await sb.from('recurring').update({ last_run: runDate })
            .eq('id', rid).eq('version', Number(current.version) || 1).select('id').maybeSingle();
          fail(error);
          if (data) break;
        }
      }
      return fetchRecurringOnly();
    },

    // ============================================================
    // Shared Workspaces Multi-Member (Sprint 3 Fitur #8)
    // ============================================================
    async api_getWorkspaces() {
      const { data, error } = await sb.rpc('get_my_workspaces');
      if (error && (error.code === 'PGRST202' || error.code === '42883')) {
        return { workspaces: [], migrationNeeded: true };
      }
      fail(error);
      return {
        workspaces: (data || []).map((w) => ({
          id: w.id, name: w.name, role: w.role, createdAt: w.created_at || '', archived: w.archived === true
        })),
        migrationNeeded: false
      };
    },

    async api_createWorkspace(name) {
      const cleanName = String(name || '').trim();
      if (!cleanName || cleanName.length > 80) throw new Error('Nama workspace wajib 1-80 karakter.');
      const { data, error } = await sb.rpc('create_shared_workspace', { p_name: cleanName });
      if (error && /could not find the function|PGRST202|404/i.test(String(error.message || ''))) {
        throw new Error('Fitur Shared Workspace memerlukan migrasi SQL Step 49 di Supabase.');
      }
      fail(error);
      const row = Array.isArray(data) ? data[0] : data;
      return { workspace: row || null };
    },

    async api_createWorkspaceInvite(workspaceId, role) {
      const targetRole = String(role || '').toLowerCase() === 'viewer' ? 'viewer' : 'editor';
      const { data, error } = await sb.rpc('create_workspace_invite', {
        p_workspace_id: workspaceId,
        p_role: targetRole
      });
      if (error && /could not find the function|PGRST202|404/i.test(String(error.message || ''))) {
        throw new Error('Fitur Shared Workspace memerlukan migrasi SQL Step 49 di Supabase.');
      }
      fail(error);
      const row = Array.isArray(data) ? data[0] : data;
      return {
        inviteCode: (row && (row.invite_code || row.inviteCode)) || '',
        role: (row && row.role) || targetRole,
        expiresAt: (row && (row.expires_at || row.expiresAt)) || ''
      };
    },

    async api_joinWorkspaceByCode(inviteCode) {
      const code = String(inviteCode || '').trim().toUpperCase();
      if (!code) throw new Error('Kode undangan wajib diisi.');
      const { data, error } = await sb.rpc('join_workspace_by_code', { p_invite_code: code });
      if (error && /could not find the function|PGRST202|404/i.test(String(error.message || ''))) {
        throw new Error('Fitur Shared Workspace memerlukan migrasi SQL Step 49 di Supabase.');
      }
      fail(error);
      const row = Array.isArray(data) ? data[0] : data;
      return {
        workspaceId: (row && (row.workspace_id || row.workspaceId)) || '',
        name: (row && row.name) || 'Workspace',
        role: (row && row.role) || 'editor'
      };
    },

    async api_getWorkspaceLedger(workspaceId, cursor = null) {
      if (!workspaceId) throw new Error('Workspace tidak valid.');
      const arg = { p_workspace_id: workspaceId };
      if (cursor) {
        arg.p_before_date = cursor.date;
        arg.p_before_created_at = cursor.createdAt;
        arg.p_before_id = cursor.id;
      }
      const [ledgerRes, memRes] = await Promise.all([
        sb.rpc('get_workspace_ledger_page', arg),
        sb.rpc('get_workspace_members_info', { p_workspace_id: workspaceId })
      ]);
      fail(ledgerRes.error);
      fail(memRes.error);
      const ledger = ledgerRes.data;
      if (!ledger || !ledger.summary) throw new Error('Ringkasan semua transaksi tidak tersedia.');
      const transactions = (ledger.transactions || []).map((x) => ({
        id: x.id, tanggal: String(x.tanggal || '').slice(0, 10), createdAt: x.created_at,
        tipe: x.tipe, kategori: x.kategori, nominal: x.nominal, keterangan: x.keterangan || ''
      }));
      const members = (memRes.data || []).map((m) => ({
        userId: m.user_id, role: m.role, joinedAt: m.joined_at || '', displayName: m.display_name || 'Anggota'
      }));
      let invites = [];
      if (ledger.role === 'owner' && !ledger.archived) {
        const invRes = await sb.from('workspace_invites')
          .select('id,invite_code,role,expires_at')
          .eq('workspace_id', workspaceId)
          .is('used_at', null)
          .is('used_by', null)
          .gt('expires_at', new Date().toISOString())
          .order('created_at', { ascending: false })
          .limit(5);
        fail(invRes.error);
        invites = (invRes.data || []).map((i) => ({
          id: i.id, inviteCode: i.invite_code, role: i.role, expiresAt: i.expires_at
        }));
      }
      const last = transactions.at(-1);
      return {
        transactions, members, invites, summary: ledger.summary,
        archived: ledger.archived === true, role: ledger.role,
        nextCursor: ledger.has_more && last ? { date: last.tanggal, createdAt: last.createdAt, id: last.id } : null
      };
    },

    async api_addWorkspaceTransaction(workspaceId, tx) {
      if (!workspaceId || !tx || typeof tx !== 'object') throw new Error('Data transaksi workspace tidak valid.');
      const tanggal = String(tx.tanggal || '').slice(0, 10);
      const tipe = String(tx.tipe || '');
      const kategori = String(tx.kategori || '').trim();
      const nominal = Number(tx.nominal);
      const keterangan = String(tx.keterangan || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) throw new Error('Tanggal transaksi tidak valid.');
      if (tipe !== 'Pemasukan' && tipe !== 'Pengeluaran') throw new Error('Tipe transaksi tidak valid.');
      if (!kategori || kategori.length > 80) throw new Error('Kategori wajib diisi.');
      if (!Number.isFinite(nominal) || nominal <= 0) throw new Error('Nominal harus lebih dari 0.');
      const { error } = await sb.from('workspace_transactions').insert({
        workspace_id: workspaceId,
        tanggal,
        tipe,
        kategori,
        nominal,
        keterangan
      });
      fail(error);
      return { ok: true };
    },

    async api_deleteWorkspaceTransaction(workspaceId, txId) {
      if (!workspaceId || !txId) throw new Error('Transaksi workspace tidak valid.');
      const { error } = await sb.from('workspace_transactions')
        .delete()
        .eq('workspace_id', workspaceId)
        .eq('id', txId);
      fail(error);
      return { ok: true };
    },

    async api_removeWorkspaceMember(workspaceId, userId) {
      if (!workspaceId || !userId) throw new Error('Anggota tidak valid.');
      const { error } = await sb.from('workspace_members')
        .delete()
        .eq('workspace_id', workspaceId)
        .eq('user_id', userId);
      fail(error);
      return { ok: true };
    },

    async api_archiveWorkspace(workspaceId) {
      if (!workspaceId) throw new Error('Workspace tidak valid.');
      const { data, error } = await sb.rpc('archive_shared_workspace', { p_workspace_id: workspaceId });
      fail(error);
      if (data !== true) throw new Error('Workspace tidak ditutup.');
      return { ok: true };
    },

    async api_transferWorkspaceOwner(workspaceId, memberId) {
      if (!workspaceId || !memberId) throw new Error('Anggota tidak valid.');
      const { data, error } = await sb.rpc('transfer_workspace_ownership', {
        p_workspace_id: workspaceId, p_member_id: memberId
      });
      fail(error);
      if (data !== true) throw new Error('Kepemilikan workspace tidak dialihkan.');
      return { ok: true };
    }

  });
})();
