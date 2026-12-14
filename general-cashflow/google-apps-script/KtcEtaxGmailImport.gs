/**
 * KTC e-Tax Invoice (merchant fee) intake for General Cashflow.
 * Uses CashflowMailRuntime.gs: same token, checkpoints and retry rules as the bank sources.
 * KTC mails these to the owner's personal Gmail; a filter there forwards them to solao.acc,
 * which keeps the original sender merchant_service@ktc.co.th.
 */
function importKtcEtaxInvoices() {
  return cashflowMailRun_('ktc');
}

/** Explicit setup only: one hourly trigger. KTC sends at most one invoice a day. */
function createKtcEtaxHourlyTrigger() {
  ScriptApp.getProjectTriggers()
    .filter((trigger) => trigger.getHandlerFunction() === 'importKtcEtaxInvoices')
    .forEach((trigger) => ScriptApp.deleteTrigger(trigger));
  ScriptApp.newTrigger('importKtcEtaxInvoices').timeBased().everyHours(1).create();
}
