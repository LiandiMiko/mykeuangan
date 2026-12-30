// Kandidat untuk web/supabase-records.js setelah migrasi dan manifest terverifikasi.
module.exports = function debtArchiveCandidate(core, window) {
  const { sb, fail, fetchEntitiesOnly, trxFromRow } = core;
  return {
    async api_archiveDebt(owner, group, name, restore, expected) {
      const { data, error } = await sb.rpc('archive_debt_v1', {
        p_owner: owner, p_group: group, p_name: name, p_restore: restore, p_expected: expected
      });
      fail(error);
      if (owner !== window.__mkAuthUserId) throw new Error('Account changed');
      return { ...(await fetchEntitiesOnly()), addedTransactions: data.map(trxFromRow) };
    },
  };
};
