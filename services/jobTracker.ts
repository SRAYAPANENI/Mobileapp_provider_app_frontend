/**
 * The job they're doing, pinned in the notification bar
 * (docs/NOTIFICATIONS_DESIGN.md) — the provider's side of the customer's
 * tracker: one notification per hired job that moves through its steps
 * ("Hired → On the way → Arrived → Working → Done", by the job's shape), so
 * the job is a tap away all the way through, and "Clear all" leaves it.
 * Android; on iOS the same steps are a Live Activity (services/liveActivities.ts),
 * moved on by the server's push, or from here after their own step.
 *
 * Drawn from the steps a push carries (track_* fields, the server's
 * app/services/job_progress_service.py) with no network, and after their own
 * step in the app — nobody is pushed about what they just did — from
 * GET /jobs/{id}/progress. When the job is done, cancelled or disputed the
 * last update can be swiped away.
 */
import notifee, { AndroidCategory, AndroidImportance, AndroidStyle, AndroidVisibility } from '@notifee/react-native';
import { AppState, Platform } from 'react-native';
import { SkoFyApi, TokenStore } from './api';
import { endJobActivity, showJobActivity } from './liveActivities';
import { onWrite } from './queries/invalidate';

// News from the customer's side (cancelled, quote approved) sounds; their
// own steps, redrawn here, don't — they just tapped them.
const CHANNEL = 'my_job_progress_v2';
const QUIET_CHANNEL = 'my_job_progress_quiet_v1';
const BRAND = '#FFCE48';
const DONE_GREEN = '#059669';
const STOPPED_GREY = '#6B7280';

export const trackerId = (jobId: string) => `job-tracker-${jobId}`;

type Ended = '' | 'DONE' | 'CANCELLED' | 'DISPUTED';

interface Tracked {
  jobId: string;
  title: string;
  body: string;
  steps: string[];
  at: number;
  ended: Ended;
  jobTitle: string;
  customer: string;
  ver: number;
  hire: string;
}

function read(data: Record<string, any> | undefined): Tracked | null {
  if (!data?.job_id || !data?.track_steps || data.track_for !== 'provider') return null;
  const steps = String(data.track_steps).split('|').filter(Boolean);
  const at = Number(data.track_at);
  if (steps.length < 2 || !Number.isInteger(at) || at < 0 || at >= steps.length) return null;
  const ended = String(data.track_ended || '');
  return {
    jobId: String(data.job_id),
    title: String(data.title || steps[at]),
    body: String(data.body || ''),
    steps,
    at,
    ended: (['DONE', 'CANCELLED', 'DISPUTED'].includes(ended) ? ended : '') as Ended,
    jobTitle: String(data.track_title || 'Your job'),
    customer: String(data.track_provider || ''),
    ver: Number(data.track_ver) || 0,
    hire: String(data.track_hire || ''),
  };
}

/** "✓ Hired  ✓ On the way  ● Arrived  ○ Working …" — where it is, at a glance. */
export function stepLine(steps: string[], at: number, ended: Ended): string {
  return steps.map((step, i) => {
    if (ended === 'DONE' || i < at) return `✓ ${step}`;
    if (i === at) return ended === 'CANCELLED' ? `✕ ${step}` : `● ${step}`;
    return `○ ${step}`;
  }).join('   ');
}

function summaryOf(t: Tracked): string {
  if (t.ended === 'CANCELLED') return 'Cancelled';
  if (t.ended === 'DISPUTED') return 'In a dispute — Dodorez is looking into it';
  return t.customer ? `For ${t.customer}` : 'Your job';
}

/** Whether an update is behind the one shown (pushes arrive out of order). A
 * different hire always replaces it; within one, the furthest step stands
 * (an ending always moves it on), and on the same step the later read. */
export function isOlder(t: Pick<Tracked, 'hire' | 'at' | 'ver' | 'ended'>, shown: Record<string, any>): boolean {
  if (!t.hire || String(shown.trackerHire || '') !== t.hire) return false;
  if (shown.trackerEnded && !t.ended) return true;
  if (t.ended && !shown.trackerEnded) return false;
  const shownAt = Number(shown.trackerAt);
  if (Number.isFinite(shownAt) && t.at !== shownAt) return t.at < shownAt;
  return !!t.ver && Number(shown.trackerVer) > t.ver;
}

/** A push (or the app's own read) about a hired job of theirs: draw its
 * tracker. False when it isn't one (or not on Android) — the caller shows the
 * push as before. */
export async function showJobTracker(data: Record<string, any> | undefined,
  { alert = true }: { alert?: boolean } = {}): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const t = read(data);
  if (!t) return false;
  try {
    const shown = (await notifee.getDisplayedNotifications())
      .find((n) => n.id === trackerId(t.jobId))?.notification?.data;
    if (shown && isOlder(t, shown)) return true;
    await notifee.createChannel(alert
      ? { id: CHANNEL, name: 'Your job, step by step', importance: AndroidImportance.HIGH,
          visibility: AndroidVisibility.PUBLIC,
          description: 'The job you’re doing, from hired to done — kept in the notification bar until it’s over.' }
      : { id: QUIET_CHANNEL, name: 'Your job, your own steps', importance: AndroidImportance.LOW,
          visibility: AndroidVisibility.PUBLIC,
          description: 'The job’s bar line moving on after a step you took yourself — without a sound.' });
    // Older single updates for this job go: the tracker is the one place now.
    await notifee.cancelNotification(`job-update-${t.jobId}`).catch(() => {});
    const live = !t.ended;
    const steps = stepLine(t.steps, t.at, t.ended);
    await notifee.displayNotification({
      id: trackerId(t.jobId),
      title: t.title,
      subtitle: t.jobTitle,
      body: t.body || steps,
      data: {
        trackerJobId: t.jobId, trackerLive: live ? '1' : '', trackerVer: String(t.ver),
        trackerHire: t.hire, trackerAt: String(t.at), trackerEnded: t.ended,
      },
      android: {
        channelId: alert ? CHANNEL : QUIET_CHANNEL,
        category: AndroidCategory.PROGRESS,
        visibility: AndroidVisibility.PUBLIC,
        largeIcon: require('@/assets/images/icon-mark.png'),
        circularLargeIcon: true,
        color: t.ended === 'DONE' ? DONE_GREEN : t.ended ? STOPPED_GREY : BRAND,
        // Pinned while the job is going.
        ongoing: live,
        autoCancel: !live,
        onlyAlertOnce: !alert,
        showTimestamp: true,
        timestamp: Date.now(),
        style: { type: AndroidStyle.BIGTEXT, text: t.body ? `${t.body}\n\n${steps}` : steps, summary: summaryOf(t) },
        progress: { max: t.steps.length - 1, current: t.at },
        pressAction: { id: 'default', launchActivity: 'default' },
        actions: [{ title: 'Open job', pressAction: { id: 'tracker-open', launchActivity: 'default' } }],
      },
    });
    return true;
  } catch (err) {
    console.warn('Job tracker failed:', err);
    return false;
  }
}

/** Redraws one job's tracker from the server — after their own step. */
export async function refreshJobTracker(jobId: string): Promise<void> {
  if (!jobId) return;
  try {
    if (!(await TokenStore.getAccessToken().catch(() => null))) return;
    const fields = await SkoFyApi.jobProgress(jobId);
    // iPhone: the job's lock-screen card (services/liveActivities.ts).
    if (Platform.OS === 'ios') {
      const steps = String(fields?.track_steps || '').split('|');
      const shown = !!fields?.track_steps
        && await showJobActivity({ job_id: jobId, title: steps[Number(fields.track_at)] || 'Your job', ...fields });
      if (!shown) await endJobActivity(jobId);    // no longer theirs to follow
      return;
    }
    if (fields?.track_steps) {
      const at = Number(fields.track_at);
      const steps = String(fields.track_steps).split('|');
      await showJobTracker({ job_id: jobId, title: steps[at] || 'Your job', body: '', ...fields }, { alert: false });
    } else {
      // No longer theirs (handed to a teammate, reopened): nothing to track.
      await clearJobTracker(jobId);
    }
  } catch {
    /* offline: the next push or visit puts it right */
  }
}

export async function clearJobTracker(jobId: string | undefined): Promise<void> {
  if (Platform.OS !== 'android' || !jobId) return;
  await notifee.cancelNotification(trackerId(jobId)).catch(() => {});
}

/** Back in the app: every tracker still pinned is read again, so one for a
 * job that ended with no push (cancelled on another phone) doesn't stay. */
async function sweep(): Promise<void> {
  if (Platform.OS !== 'android') return;
  const shown = await notifee.getDisplayedNotifications().catch(() => []);
  for (const n of shown) {
    const d = n.notification?.data;
    if (d?.trackerJobId && d?.trackerLive === '1') await refreshJobTracker(String(d.trackerJobId));
  }
}

let lastSweep = 0;
AppState.addEventListener('change', (state) => {
  if (state !== 'active' || Date.now() - lastSweep < 60_000) return;
  lastSweep = Date.now();
  sweep().catch(() => {});
});

// Their own step on a job (set off, arrived, started, raised the quote,
// finished…): its tracker follows at once. A moment's wait lets the step land.
const JOB_STEP = /^\/jobs\/([0-9a-f-]{36})\//i;
const waiting = new Map<string, ReturnType<typeof setTimeout>>();
onWrite((path) => {
  const jobId = JOB_STEP.exec(path)?.[1];
  if (!jobId) return;
  clearTimeout(waiting.get(jobId));
  waiting.set(jobId, setTimeout(() => { waiting.delete(jobId); refreshJobTracker(jobId).catch(() => {}); }, 1200));
});
