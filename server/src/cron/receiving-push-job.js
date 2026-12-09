import { discoverIssueFollowups } from '../services/receiving-issues-followup.js';
import pool from '../config/database.js';
import { createFcm } from '../services/receiving-fcm.js';
import { createPushDispatcher } from '../services/receiving-push.js';
import { ensurePushTables } from '../models/receiving-push-schema.js';
import { getExpectedItems } from '../models/receiving-documents.model.js';
import { closeSettledOverdueFollowups } from '../models/receiving-followups-store.js';

export function initReceivingPushJob() {
  let busy = false;
  const dispatcher = createPushDispatcher({ db: pool, fcm: createFcm(),
    discoverOverdue: async () => {
      await getExpectedItems({ user: { role: 'super_admin', name: 'ระบบตามของ' } });
      // B10: overdue reminders whose items were all received close themselves.
      try { await closeSettledOverdueFollowups(pool); }
      catch { console.warn('[receiving-followups] auto-close deferred'); }
      try { await discoverIssueFollowups(pool); }
      catch { console.warn('[receiving-issues] reminders deferred'); }
    } });
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { await ensurePushTables(pool); await dispatcher.tick(); }
    catch { console.warn('[receiving-push] deferred'); } // No provider/SQL/token details.
    finally { busy = false; }
  };
  void tick();
  const timer = setInterval(tick, 60000); timer.unref();
  return () => clearInterval(timer);
}
