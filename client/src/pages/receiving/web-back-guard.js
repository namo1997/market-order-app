// Web /receiving: the browser's Back button reaches the page through one same-URL history entry,
// held only while a page has registered a Back destination. Without it Back leaves normally.
// Sheets that push their own entry (bill-viewer-history.js) copy our mark, so closing them is not ours.
const MARK = 'solaoReceivingBack';

export function createWebBack(browser, onBack) {
  const history = browser.history;
  if (!history?.pushState) return { want() {}, dispose() {} };
  let wanted = false, skip = 0, queued = false, active = true;
  const owns = () => history.state?.[MARK] === true;
  const sync = () => {
    if (wanted && !owns()) history.pushState({ ...history.state, [MARK]: true }, '');
    // Remove our entry only when it is on top; a leftover entry costs one extra Back, nothing else.
    else if (!wanted && owns() && !history.state.solaoBillViewer && !skip) { skip++; history.back(); }
  };
  const pop = () => {
    if (!active) return;
    if (skip) { skip--; sync(); return; }
    if (owns() || !wanted) return;
    sync();
    onBack();
  };
  browser.addEventListener('popstate', pop);
  return {
    // Coalesced: a page that re-registers in one commit must not pop and push the entry.
    want(value) {
      wanted = Boolean(value);
      if (queued) return;
      queued = true;
      Promise.resolve().then(() => { queued = false; if (active) sync(); });
    },
    dispose() { active = false; browser.removeEventListener('popstate', pop); },
  };
}
