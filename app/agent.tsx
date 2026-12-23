import { useAppAlert } from '@/components/app-alert';
import { AgentDay } from '@/components/agent/agent-day';
import { AgentOutcomesView } from '@/components/agent/agent-outcomes';
import { AgentPicks } from '@/components/agent/agent-picks';
import { AgentSettings } from '@/components/agent/agent-settings';
import { SAVE_DOCK_CLEARANCE, SaveDockHost } from '@/components/agent/save-dock';
import { OwnerRezAndTeam, YourRezAndTeam } from '@/components/agent/rez-and-team';
import { ApplyNoteSheet } from '@/components/agent/apply-note-sheet';
import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { padBottom, useBottomInset } from '@/hooks/use-bottom-inset';
import { useMyBusiness } from '@/hooks/use-my-business';
import { usePullRefresh } from '@/hooks/use-pull-refresh';
import { ProviderAgentPick, ProviderAgentSettings, SkoFyApi } from '@/services/api';
import { syncRezBoard } from '@/services/rezBoard';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { CalendarClock, ChevronLeft, MessageSquareText, Pause, Play, Power, Sparkles, Target, TrendingUp } from 'lucide-react-native';
import { AgentOrb } from '@/components/agent/agent-orb';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StatusBar, StyleSheet, TouchableOpacity, View } from 'react-native';

type Tab = 'picks' | 'day' | 'results' | 'settings';

// The provider's own agent (docs/AI_PROVIDER_AGENT_DESIGN.md): it watches new
// jobs, has a view on direct requests, drafts chat replies and plans the day.
// It suggests; the provider decides — nothing is sent without their tap.
export default function AgentScreen() {
  const bottomInset = useBottomInset();
  const appAlert = useAppAlert();
  const params = useLocalSearchParams<{ tab?: Tab }>();
  const [tab, setTab] = useState<Tab>(params.tab ?? 'picks');
  // Opened again from a notification while already here: its tab.
  useEffect(() => { if (params.tab) setTab(params.tab); }, [params.tab]);
  const myBusiness = useMyBusiness();
  const [settings, setSettings] = useState<ProviderAgentSettings | null>(null);
  const [picks, setPicks] = useState<ProviderAgentPick[]>([]);
  // Its live line in the shade follows what this screen shows (services/rezBoard.ts).
  useEffect(() => { if (settings) void syncRezBoard(); }, [settings, picks]);
  const [failed, setFailed] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [applying, setApplying] = useState<ProviderAgentPick | null>(null);
  const [dayKey, setDayKey] = useState(0);

  const load = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([SkoFyApi.agent.settings(), SkoFyApi.agent.picks()]);
      setSettings(s);
      setPicks(p);
      setFailed(false);
    } catch {
      setFailed(true);
    }
    setDayKey((k) => k + 1);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const refreshControl = usePullRefresh(load);

  const name = settings?.name ?? 'Rez';
  const toggle = async (enabled: boolean) => {
    setSwitching(true);
    try {
      setSettings(await SkoFyApi.agent.setEnabled(enabled));
      appAlert.show(enabled ? 'success' : 'info', enabled ? `${name} is on` : `${name} is off`,
        enabled ? "It will now review new jobs for you and notify you when one is a good fit."
          : "It will no longer review jobs or draft replies. Your settings have been kept.", undefined, 3500);
      if (enabled) load();
    } catch (err: any) {
      appAlert.show('error', 'Not changed', err?.message ?? 'Please try again.');
    } finally {
      setSwitching(false);
    }
  };

  // "Pause for today": until their midnight. Picks already found stay.
  const pauseToday = async (on: boolean) => {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    setSwitching(true);
    try {
      setSettings(await SkoFyApi.agent.pause(on ? midnight : null));
      appAlert.show('info', on ? `${name} is paused for today` : `${name} is back`,
        on ? "No new job suggestions or reply drafts until midnight. Your day plan is still available."
          : 'It is reviewing new jobs for you again.', undefined, 3500);
    } catch (err: any) {
      appAlert.show('error', 'Not changed', err?.message ?? 'Please try again.');
    } finally {
      setSwitching(false);
    }
  };

  // Hands-off: stopped inside the window, the pick stays theirs to act on.
  const stop = async (pick: ProviderAgentPick) => {
    setBusy(pick.job_id);
    try {
      await SkoFyApi.agent.stopPick(pick.job_id);
      setPicks((all) => all.map((p) => (p.job_id === pick.job_id ? { ...p, status: 'OPEN', act_at: null } : p)));
      appAlert.show('info', `${name} stopped`, "It won't act on this one. The decision is yours.", undefined, 2500);
    } catch (err: any) {
      appAlert.show('error', 'Too late to stop', err?.message ?? 'Please check your jobs.');
      load();
    } finally {
      setBusy(null);
    }
  };

  const drop = (jobId: string) => setPicks((all) => all.filter((p) => p.job_id !== jobId));
  const act = async (pick: ProviderAgentPick, run: () => Promise<unknown>, done: string) => {
    setBusy(pick.job_id);
    try {
      await run();
      drop(pick.job_id);
      appAlert.show('info', done, '', undefined, 2000);
    } catch (err: any) {
      appAlert.show('error', 'Not done', err?.message ?? 'Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const member = myBusiness.data;
  const memberOf = member?.enabled && member.business && member.role !== 'OWNER' && member.hours?.agreed_label
    ? { business: member.business.name, hours: member.hours.agreed_label } : null;
  const paused = !!settings?.paused_until;
  const status = !settings ? '' : !settings.available ? `${name} is paused by Dodorez for now.`
    : !settings.enabled ? 'Off. Turn it on to have it review new jobs for you while you work.'
      : paused ? 'Paused for today. It will resume at midnight.'
      : !settings.picks_on && !settings.drafts_on ? 'On, with job suggestions and reply drafts turned off. Your day plan is still available.'
      : !settings.picks_on ? 'Job suggestions are off. It still drafts your replies.'
      : picks.length ? `${picks.length} job${picks.length === 1 ? '' : 's'} waiting for you`
        : 'On. Reviewing new jobs that match your settings.';

  return (
    <View style={s.container}>
      <StatusBar barStyle="dark-content" />
      <View style={s.header}>
        <TouchableOpacity style={s.back} onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back">
          <ChevronLeft size={24} color="#111827" />
        </TouchableOpacity>
        <ThemedText style={s.headerTitle} numberOfLines={1}>{name}</ThemedText>
        <View style={s.back} />
      </View>

      {!settings ? (
        <View style={s.center}>
          {failed ? (
            <>
              <ThemedText style={s.muted}>Couldn&apos;t load {name}. Please check your connection and try again.</ThemedText>
              <TouchableOpacity style={s.retry} onPress={load}><ThemedText style={s.retryText}>Try again</ThemedText></TouchableOpacity>
            </>
          ) : <ActivityIndicator size="large" color="#FFCE48" />}
        </View>
      ) : (
        // Settings save from one bar pinned at the bottom (components/agent/save-dock.tsx).
        <SaveDockHost bottom={16 + bottomInset}>
        <ScrollView contentContainerStyle={padBottom([s.body, { paddingBottom: tab === 'settings' ? 32 + SAVE_DOCK_CLEARANCE : 32 }], bottomInset)}
          keyboardShouldPersistTaps="handled" refreshControl={refreshControl}>
          <View style={s.hero}>
            <View style={s.heroRow}>
              <AgentOrb size={56} onDark name={name}
                mood={!settings.enabled || !!settings.paused_until ? 'off'
                  : picks.some((p) => p.status === 'QUEUED') ? 'working' : picks.length ? 'ready' : 'idle'} />
              <View style={{ flex: 1 }}>
                <ThemedText style={s.kicker}>Your AI work assistant</ThemedText>
                <ThemedText style={s.heroTitle} numberOfLines={1}>{name}</ThemedText>
              </View>
              {settings.enabled && (
                <TouchableOpacity style={s.offBtn} onPress={() => toggle(false)} disabled={switching}
                  accessibilityRole="button" accessibilityLabel={`Turn off ${name}`} hitSlop={6}>
                  {switching ? <ActivityIndicator size="small" color="#E5E7EB" /> : (
                    <><Power size={13} color="#E5E7EB" /><ThemedText style={s.offText}>Turn off</ThemedText></>
                  )}
                </TouchableOpacity>
              )}
            </View>
            <ThemedText style={s.heroStatus}>{status}</ThemedText>
            {settings.enabled && settings.available && (settings.picks_on || settings.drafts_on) && (
              <TouchableOpacity style={s.pauseBtn} onPress={() => pauseToday(!paused)} disabled={switching}
                accessibilityRole="button" accessibilityLabel={paused ? `Resume ${name}` : `Pause ${name} for today`}>
                {paused ? <Play size={14} color="#FFCE48" /> : <Pause size={14} color="#FFCE48" />}
                <ThemedText style={s.pauseText}>{paused ? 'Resume now' : 'Pause for today'}</ThemedText>
              </TouchableOpacity>
            )}
            {!settings.enabled && settings.available && (
              <TouchableOpacity style={s.cta} onPress={() => toggle(true)} disabled={switching} accessibilityRole="button">
                {switching ? <ActivityIndicator color="#111827" /> : (
                  <><Sparkles size={16} color="#111827" /><ThemedText style={s.ctaText}>Turn on</ThemedText></>
                )}
              </TouchableOpacity>
            )}
            <View style={s.trust}>
              <Trust icon={<Target size={14} color="#FFCE48" />} text="Finds jobs that suit you" />
              <Trust icon={<MessageSquareText size={14} color="#FFCE48" />} text="Drafts replies for you" />
              <Trust icon={<CalendarClock size={14} color="#FFCE48" />} text="Plans your day" />
              <Trust icon={<TrendingUp size={14} color="#FFCE48" />} text="Explains your job outcomes" />
            </View>
          </View>

          {/* Works for an employer too: which jobs are Rez's, which go through them. */}
          {memberOf && <YourRezAndTeam agentName={name} business={memberOf.business} hours={memberOf.hours} />}
          {!!settings.team_takes && <OwnerRezAndTeam agentName={name} business={settings.team_takes} />}

          <View style={s.tabs} accessibilityRole="tablist">
            {([['picks', `Picks${picks.length ? ` (${picks.length})` : ''}`], ['day', 'Day'], ['results', 'Results'], ['settings', 'Settings']] as [Tab, string][])
              .map(([t, label]) => (
                <TouchableOpacity key={t} style={[s.tab, tab === t && s.tabOn]} onPress={() => setTab(t)}
                  accessibilityRole="tab" accessibilityState={{ selected: tab === t }}>
                  <ThemedText style={[s.tabText, tab === t && s.tabTextOn]}>{label}</ThemedText>
                </TouchableOpacity>
              ))}
          </View>

          {tab === 'picks' ? (
            <AgentPicks picks={picks} agentName={name} enabled={settings.enabled} busy={busy}
              onApply={setApplying}
              onDismiss={(p) => act(p, () => SkoFyApi.agent.dismiss(p.job_id), `${name} won't show it again`)}
              onDecline={(p) => act(p, () => SkoFyApi.jobs.declineDirectRequest(p.job_id), 'Declined')}
              onStop={stop} />
          ) : tab === 'day' ? (
            <AgentDay reloadKey={dayKey} />
          ) : tab === 'results' ? (
            <AgentOutcomesView agentName={name} reloadKey={dayKey} />
          ) : (
            <AgentSettings settings={settings} onSaved={setSettings}
              onMessage={(kind, title, message) => appAlert.show(kind, title, message, undefined, 3000)} />
          )}
        </ScrollView>
        </SaveDockHost>
      )}

      <ApplyNoteSheet
        jobId={applying?.job_id ?? null}
        title={applying?.title ?? ''}
        note={applying?.note ?? null}
        direct={applying?.direct}
        agentName={name}
        onApplied={() => { if (applying) drop(applying.job_id); setApplying(null); }}
        onClose={() => setApplying(null)}
        onMessage={(kind, title, message, buttons) => appAlert.show(kind, title, message, buttons, buttons ? undefined : 3000)}
      />
      {appAlert.element}
    </View>
  );
}

function Trust({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <View style={s.trustItem}>
      {icon}
      <ThemedText style={s.trustText}>{text}</ThemedText>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F9FAFB' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 56, paddingHorizontal: 16, paddingBottom: 12 },
  back: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 18, lineHeight: 24, fontFamily: Fonts.poppinsBold, color: '#111827' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  muted: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppins, color: '#6B7280', textAlign: 'center' },
  retry: { paddingVertical: 10, paddingHorizontal: 18, borderRadius: 12, backgroundColor: '#FFCE48' },
  retryText: { fontSize: 14, lineHeight: 19, fontFamily: Fonts.poppinsSemiBold, color: '#111827' },
  body: { paddingHorizontal: 16, gap: 14 },
  hero: { backgroundColor: '#111827', borderRadius: 26, padding: 18, gap: 14 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  kicker: { fontSize: 11, lineHeight: 15, fontFamily: Fonts.poppinsSemiBold, color: '#FFCE48', letterSpacing: 0.8, textTransform: 'uppercase' },
  heroTitle: { fontSize: 20, lineHeight: 27, fontFamily: Fonts.poppinsBold, color: '#FFFFFF' },
  heroStatus: { fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppinsMedium, color: '#E5E7EB' },
  offBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 32, paddingHorizontal: 11,
    borderRadius: 999, borderWidth: 1, borderColor: '#374151', backgroundColor: '#1F2937',
  },
  offText: { fontSize: 12, lineHeight: 16, fontFamily: Fonts.poppinsSemiBold, color: '#E5E7EB' },
  pauseBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, alignSelf: 'flex-start',
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: 'rgba(255,206,72,0.45)',
  },
  pauseText: { fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppinsSemiBold, color: '#FFCE48' },
  cta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 46, borderRadius: 14, backgroundColor: '#FFCE48' },
  ctaText: { fontSize: 15, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#111827' },
  trust: { flexDirection: 'row', gap: 8, borderTopWidth: 1, borderTopColor: '#1F2937', paddingTop: 12 },
  trustItem: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  trustText: { flex: 1, fontSize: 11, lineHeight: 15, fontFamily: Fonts.poppins, color: '#9CA3AF' },
  tabs: { flexDirection: 'row', padding: 4, borderRadius: 14, backgroundColor: '#EEF0F3', gap: 4 },
  tab: { flex: 1, paddingVertical: 9, borderRadius: 10, alignItems: 'center' },
  tabOn: { backgroundColor: '#FFFFFF' },
  tabText: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsSemiBold, color: '#6B7280' },
  tabTextOn: { color: '#111827' },
});
