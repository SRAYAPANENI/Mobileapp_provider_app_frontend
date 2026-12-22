/**
 * Rez in the notification shade while it's running (Android) — like the
 * customer app's hiring agent (skofy-customer-app/services/agentBoard.ts),
 * docs/AI_PROVIDER_AGENT_DESIGN.md §4.
 *
 * One quiet line for their own Rez, and one for Team Rez when they run a
 * team's. It says what Rez is doing: watching new jobs, the jobs it picked,
 * or that it's about to apply. What it's about to do counts down on lines of
 * its own, one each with its own Stop (services/countdowns.ts) — this line
 * only says so. Gone while Rez is off, paused for today, its job picks are
 * off, or they're offline (it doesn't look for jobs then).
 *
 * Redrawn from the server whenever something may have changed: home and the
 * Rez screens coming into view, a Rez push arriving (also in the background),
 * Stop pressed, availability switched. Re-posting an unchanged line is silent.
 * A switch in Rez's settings hides it (their phone's choice; alerts still come).
 *
 * iOS can't keep a quiet line like this: there Rez's pushes arrive as
 * ordinary notifications and the Rez screen has the live view.
 */
import notifee, { AndroidImportance, AndroidStyle, AndroidVisibility } from '@notifee/react-native';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { forgetOnSignOut, ProviderAgentPick, SkoFyApi, TeamAgentPick } from './api';
import { syncCountdowns } from './countdowns';

const CHANNEL = 'rez_live';
const GROUP = 'com.dodorez.rez';
const OWN_ID = 'rez-live-own';
const TEAM_ID = 'rez-live-team';
const LIVE_KEY = 'dodorez_rez_live_board';
const ONLINE_KEY = 'dodorez_rez_online';

/** Pushes that change what Rez is doing: the board is redrawn when one arrives. */
export const REZ_PUSH_TYPES = new Set([
  'agent_pick', 'agent_picks', 'agent_acted', 'agent_quote', 'team_agent_pick', 'team_agent_swap',
]);

const supported = () => Platform.OS === 'android';

forgetOnSignOut(() => {
  SecureStore.deleteItemAsync(LIVE_KEY).catch(() => {});
  SecureStore.deleteItemAsync(ONLINE_KEY).catch(() => {});
});

// Several pushes can come at once: one redraw at a time, or an older read
// could draw over a newer one.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.catch(() => undefined);
  return run;
}

export async function rezLiveOn(): Promise<boolean> {
  return (await SecureStore.getItemAsync(LIVE_KEY).catch(() => null)) !== '0';
}

/** Their switch for the live line (Rez's alerts still come). */
export async function setRezLive(on: boolean): Promise<void> {
  await SecureStore.setItemAsync(LIVE_KEY, on ? '1' : '0').catch(() => {});
  await syncRezBoard();
}

/** Their availability switch: offline, Rez doesn't look for jobs. */
export async function setRezOnline(online: boolean): Promise<void> {
  const before = await SecureStore.getItemAsync(ONLINE_KEY).catch(() => null);
  if (before === (online ? '1' : '0')) return;
  await SecureStore.setItemAsync(ONLINE_KEY, online ? '1' : '0').catch(() => {});
  await syncRezBoard();
}

type Line = { title: string; body: string; lines: string[]; route: string };

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function ownLine(name: string, picks: ProviderAgentPick[]): Line {
  const queued = picks.filter((p) => p.status === 'QUEUED' && p.act_at)
    .sort((a, b) => Date.parse(a.act_at!) - Date.parse(b.act_at!));
  const next = queued[0];
  if (next) {
    const actAt = Date.parse(next.act_at!);
    const doing = next.direct ? 'Taking the direct request' : 'Applying for';
    // Each one counts down on its own line, with its own Stop (services/countdowns.ts).
    return {
      title: `${name} · ${actAt > Date.now() ? 'about to act for you' : 'acting for you now'}`,
      body: `${doing} “${next.title}”${queued.length > 1 ? ` and ${queued.length - 1} more` : ''} unless you stop it.`,
      lines: picks.slice(0, 5).map((p) => `${p.status === 'QUEUED' ? '⏱ ' : ''}${p.title}`), route: '/agent',
    };
  }
  if (picks.length) {
    return {
      title: `${name} · ${plural(picks.length, 'job')} picked for you`,
      body: picks.slice(0, 3).map((p) => p.title).join(' · '),
      lines: picks.slice(0, 5).map((p) => p.title), route: '/agent',
    };
  }
  return { title: `${name} is on`, body: 'Watching new jobs that fit you. It tells you when one does.',
           lines: [], route: '/agent' };
}

function teamLine(picks: TeamAgentPick[]): Line {
  const queued = picks.filter((p) => p.status === 'QUEUED' && p.act_at)
    .sort((a, b) => Date.parse(a.act_at!) - Date.parse(b.act_at!));
  const next = queued[0];
  if (next) {
    const actAt = Date.parse(next.act_at!);
    return {
      title: `Team Rez · ${actAt > Date.now() ? 'about to apply' : 'applying now'}`,
      body: `For “${next.title}”${next.worker_name ? `, naming ${next.worker_name}` : ''}, unless you stop it.`,
      lines: picks.slice(0, 5).map((p) => `${p.status === 'QUEUED' ? '⏱ ' : ''}${p.title}${p.worker_name ? ` — ${p.worker_name}` : ''}`), route: '/team-agent',
    };
  }
  if (picks.length) {
    return {
      title: `Team Rez · ${plural(picks.length, 'job')} picked for the team`,
      body: picks.slice(0, 3).map((p) => p.title).join(' · '),
      lines: picks.slice(0, 5).map((p) => `${p.title}${p.worker_name ? ` — ${p.worker_name}` : ''}`), route: '/team-agent',
    };
  }
  return { title: 'Team Rez is on', body: 'Watching new jobs for the team.', lines: [], route: '/team-agent' };
}

async function show(id: string, line: Line, team: boolean): Promise<void> {
  await notifee.displayNotification({
    id,
    title: line.title,
    body: line.body,
    data: { rezLive: team ? 'team' : 'own', rezRoute: line.route },
    android: {
      channelId: CHANNEL, groupId: GROUP, color: '#FFCE48',
      // Running, not news: it stays while Rez runs and is redrawn in place.
      ongoing: true, onlyAlertOnce: true, autoCancel: false,
      pressAction: { id: 'default' },
      style: line.lines.length > 1
        ? { type: AndroidStyle.INBOX, lines: line.lines }
        : { type: AndroidStyle.BIGTEXT, text: line.body },
      actions: [{ title: 'Open', pressAction: { id: 'default' } }],
    },
  });
}

async function ownWanted(): Promise<{ name: string; picks: ProviderAgentPick[] } | null> {
  const online = (await SecureStore.getItemAsync(ONLINE_KEY).catch(() => null)) !== '0';
  if (!online) return null;
  const s = await SkoFyApi.agent.settings();
  if (!s.available || !s.enabled || !s.picks_on || s.paused_until) return null;
  return { name: s.name, picks: await SkoFyApi.agent.picks() };
}

async function teamWanted(): Promise<TeamAgentPick[] | null> {
  // Not part of a team, or not one who handles its jobs: there's no Team Rez for them.
  const s = await SkoFyApi.teamAgent.settings().catch(() => null);
  if (!s?.enabled) return null;
  return SkoFyApi.teamAgent.picks();
}

/** Redraws both lines from the server. Never throws; a failed read leaves
 *  the lines as they were (no network is not "Rez is off"). */
export function syncRezBoard(): Promise<void> {
  if (!supported()) return Promise.resolve();
  return serial(async () => {
    try {
      await notifee.createChannel({
        id: CHANNEL, name: 'Rez — while it runs', importance: AndroidImportance.LOW,
        visibility: AndroidVisibility.PRIVATE, vibration: false,
        description: 'What Rez is doing for you: watching jobs, its picks, and when it is about to apply.',
      });
      const live = await rezLiveOn();
      let own: Awaited<ReturnType<typeof ownWanted>> = null;
      let team: TeamAgentPick[] | null = null;
      try {
        [own, team] = await Promise.all([live ? ownWanted() : null, live ? teamWanted() : null]);
      } catch {
        return;
      }
      if (own) await show(OWN_ID, ownLine(own.name, own.picks), false);
      else await notifee.cancelNotification(OWN_ID).catch(() => {});
      if (team) await show(TEAM_ID, teamLine(team), true);
      else await notifee.cancelNotification(TEAM_ID).catch(() => {});
      syncCountdowns().catch(() => {});
    } catch {
      /* best effort: the Rez screen is the live view */
    }
  });
}

/** A press on a Rez line, from the shade (app open or not): the screen to open. */
export function rezRoute(data: Record<string, any>): string {
  return String(data.rezRoute || '/agent');
}
