// @depends-on: ui-budget.js, ui-form.js, finance-pro.js
/* global DB, FinancePro, FinanceAnalysis, t, renderHtml, escapeHtmlJS, formatRupiah, callServer, localToday, walletCurrencyOf, openForm, pickFormCategory, formatNominalInputValue */
(function (root) {
  'use strict';
  const sessions = new WeakMap();
  const tr = key => t('shop.' + key);
  const label = key => escapeHtmlJS(tr(key));
  const money = n => formatRupiah(n).replace(',00', '');
  const button = (key, action, accent = false) =>
    `<button type="button" data-action="${action}" data-args='["$this"]'
      class="min-h-11 px-3 rounded-xl text-sm font-bold ${accent ? 'bg-emerald-700 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100'}">${label(key)}</button>`;
  function field(key, value, max, numeric = false) {
    return `<label class="block min-w-0 text-xs font-bold">${label(key)}
      <input data-shop="${key}" type="text" autocomplete="off" maxlength="${max}" ${numeric ? 'inputmode="numeric"' : ''}
        data-action="shoppingInput" data-action-on="input" data-args='["$this"]'
        class="mt-1 min-h-11 w-full min-w-0 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 text-base font-normal"
        value="${escapeHtmlJS(String(value))}"></label>`;
  }
  function addRow(box, item = {}) {
    const row = document.createElement('div');
    row.dataset.shopRow = '';
    row.className = 'space-y-2 rounded-xl bg-slate-50 dark:bg-slate-800 p-3';
    renderHtml(row, field('item',item.label || '',64) +
      `<div class="grid grid-cols-3 gap-2">${field('qty',item.qty || 1,3,true)}
        <div class="col-span-2">${field('price',item.price || '',11,true)}</div></div>
        <div class="flex flex-wrap justify-between items-center gap-2">
          <label class="flex items-center gap-2 min-h-11 text-sm"><input type="checkbox" data-shop="done" class="w-5 h-5"
            data-action="shoppingInput" data-action-on="change" data-args='["$this"]'>${label('done')}</label>
          ${button('remove','shoppingRemove')}</div>`);
    row.querySelector('input[type=checkbox]').checked = !!item.done;
    box.querySelector('[data-shop-list]').append(row);
    return row;
  }
  function active(box) {
    const s = sessions.get(box);
    return s && box.isConnected && !root.hideNominal && s.demo === !!root.__mkDemoMode && s.owner === root.__mkAuthUserId && s.db === DB && s.period === DB.currentPeriod;
  }
  function openShoppingPlan(btn) {
    if (!btn.isConnected || root.hideNominal) return;
    const parent = btn.closest('[data-budget-preview]');
    if (!parent) return;
    const old = parent.querySelector('[data-shopping]');
    if (old && !active(old)) { old.remove(); return; }
    if (old) {
      old.hidden = !old.hidden;
      btn.setAttribute('aria-expanded',String(!old.hidden));
      return;
    }
    const name = btn.dataset.shopCategory;
    const planId = FinancePro.shoppingId(name);
    const saved = FinancePro.normalizeShoppingPlans(DB.shoppingPlans || {}).map[planId];
    if (saved && saved.name !== name) return;
    const box = document.createElement('fieldset');
    box.dataset.shopping = '';
    box.className = 'min-w-0 space-y-3 text-slate-800 dark:text-slate-100';
    sessions.set(box,{db:DB, demo:!!root.__mkDemoMode, owner:root.__mkAuthUserId, period:DB.currentPeriod, name, planId,
      baseHash:FinancePro.shoppingHash(saved), remaining:Number(parent.dataset.budgetPreview)});
    const meals = saved?.meals || Array(7).fill('');
    renderHtml(box,`<p class="text-xs">${label('hint')}</p>
      ${field('people',saved?.people || 1,3,true)}
      <p class="text-sm font-semibold" data-shop-limit></p>
      <details><summary class="min-h-11 text-sm font-semibold cursor-pointer">${label('menu')}</summary>
        <div class="space-y-2">${meals.map((v,i)=>field('day'+i,v,100)).join('')}</div></details>
      <div data-shop-list class="space-y-3"></div>
      ${button('add','shoppingAdd')}
      <p data-shop-total aria-live="polite" class="text-sm font-bold break-words tabular-nums"></p>
      <div class="flex flex-wrap gap-2">${button('save','shoppingSave',true)}${button('review','shoppingReview')}${button('clear','shoppingClear')}</div>
      <p class="text-xs" data-shop-status role="status"></p>`);
    parent.append(box);
    btn.setAttribute('aria-expanded','true');
    (saved?.items || [{}]).forEach(i=>addRow(box,i));
    update(box);
  }
  function number(value) {
    return /^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(value) ? Number(value.replace(/\./g,'')) : 0;
  }
  function update(box) {
    if (!active(box)) return;
    const s = sessions.get(box);
    const value = (el,key) => el.querySelector('[data-shop="'+key+'"]').value.trim();
    const people = number(value(box,'people'));
    const items = Array.from(box.querySelectorAll('[data-shop-row]'), row => ({
      label:value(row,'item'), qty:number(value(row,'qty')), price:number(value(row,'price')),
      done:row.querySelector('[data-shop="done"]').checked
    }));
    const plan = {name:s.name, people, items, meals:Array.from({length:7},(_,i)=>value(box,'day'+i))};
    const totals = FinancePro.shoppingTotals(plan,s.remaining);
    box.querySelector('[data-shop-limit]').textContent = people && people <= 100 ? tr('limit')+' '+money(totals.daily) : tr('invalid');
    const valid = !FinancePro.normalizeShoppingPlans({[s.planId]:plan}).errors.length;
    box.querySelector('[data-shop-total]').textContent = valid ?
      tr('total')+' '+money(totals.total)+' · '+tr(totals.after<0?'over':'left')+' '+money(Math.abs(totals.after))+' · '+tr('done')+' '+money(totals.checked) : tr('invalid');
    box.querySelector('[data-action="shoppingSave"]').disabled = !valid;
    box.querySelector('[data-action="shoppingReview"]').disabled = !valid || !totals.checked;
    box.querySelector('[data-action="shoppingAdd"]').disabled = items.length>=40;
    box.querySelector('[data-action="shoppingClear"]').hidden = !s.baseHash;
    return valid ? {plan,totals} : null;
  }
  function shoppingInput(el) {
    const box = el.closest('[data-shopping]');
    if (!active(box)) return;
    box.querySelector('[data-shop-status]').textContent = tr('dirty');
    update(box);
  }
  function shoppingAdd(el) {
    const box = el.closest('[data-shopping]');
    if (!active(box) || box.querySelectorAll('[data-shop-row]').length>=40) return;
    addRow(box).querySelector('input').focus();
    shoppingInput(el);
  }
  function shoppingRemove(el) {
    const box = el.closest('[data-shopping]');
    if (!active(box)) return;
    el.closest('[data-shop-row]').remove();
    if (!box.querySelector('[data-shop-row]')) addRow(box);
    shoppingInput(box);
  }
  async function persist(el, clear) {
    const box = el.closest('[data-shopping]');
    if (!active(box) || box.disabled) return;
    const s = sessions.get(box);
    const next = clear ? null : update(box)?.plan;
    if (next === undefined || (clear && !root.confirm(tr('confirm')))) return;
    const patch = {planId:s.planId,baseHash:s.baseHash,plan:next};
    box.disabled = true;
    try {
      const saved = await callServer('api_saveShoppingPlans',patch);
      if (s.owner !== root.__mkAuthUserId || s.db !== DB || s.demo !== !!root.__mkDemoMode) return;
      DB.shoppingPlans = saved?.shoppingPlans || FinancePro.applyShoppingPatches(DB.shoppingPlans || {},[patch]);
      if (!s.demo && s.owner) root.saveOfflineSnapshot?.(DB);
      if (!active(box)) return;
      s.baseHash = FinancePro.shoppingHash(next);
      if (clear) {
        box.closest('[data-budget-preview]').querySelector('[data-shop-category]').setAttribute('aria-expanded','false');
        box.remove();
        return;
      }
      update(box);
      box.querySelector('[data-shop-status]').textContent = tr(saved?._offlineQueued ? 'queued':'saved');
    } catch (err) {
      if (active(box)) box.querySelector('[data-shop-status]').textContent = tr('failed');
    } finally { box.disabled = false; }
  }
  function shoppingReview(el) {
    const box = el.closest('[data-shopping]');
    const draft = update(box);
    if (!draft?.totals.checked) return;
    if (draft.totals.checked > 999999999999) {
      box.querySelector('[data-shop-status]').textContent = tr('tooMuch'); return;
    }
    const {name} = draft.plan;
    const status = box.querySelector('[data-shop-status]');
    if (!FinanceAnalysis.isInPeriod(localToday(),DB.currentPeriod,DB.payrollDay) || !DB.categories.pengeluaran.includes(name)) {
      status.textContent = tr('period'); return;
    }
    const wallets = DB.wallets.filter(w=>walletCurrencyOf(w)==='IDR');
    if (!wallets.length) { status.textContent = tr('wallet'); return; }
    if (!root.confirm(tr('reviewHint'))) return;
    openForm('Pengeluaran');
    const wallet = document.getElementById('tr_wallet');
    if (!wallets.some(w=>String(w.id)===wallet.value)) {
      const ids = new Set(wallets.map(w=>String(w.id)));
      wallet.value = Array.from(wallet.options).find(o=>ids.has(o.value))?.value || '';
      wallet.dispatchEvent(new Event('change',{bubbles:true}));
    }
    pickFormCategory(name);
    if (!wallet.value || document.getElementById('tr_kategori').value !== name) return;
    document.getElementById('tr_nominal').value = formatNominalInputValue(draft.totals.checked);
    document.getElementById('tr_keterangan').value = draft.plan.items.filter(i=>i.done).map(i=>i.label).join(', ').slice(0,120);
  }
  Object.assign(root,{openShoppingPlan,shoppingInput,shoppingAdd,shoppingRemove,shoppingReview,
    shoppingSave:el=>persist(el,false), shoppingClear:el=>persist(el,true)});
})(window);
