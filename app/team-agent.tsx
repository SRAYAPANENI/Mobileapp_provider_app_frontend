import { useAppAlert } from '@/components/app-alert';
import { AgentOutcomesView } from '@/components/agent/agent-outcomes';
import { Countdown } from '@/components/agent/countdown';
import { TeamRezAndMembers } from '@/components/agent/rez-and-team';
import { SAVE_DOCK_CLEARANCE, SaveBar } from '@/components/agent/save-dock';
import { HANDS_OFF_DEFAULT, HandsOffForm, handsOffProblem, handsOffReviewRows, recommendedHandsOff } from '@/components/agent/hands-off-settings';
import { ReviewSheet } from '@/components/agent/review-sheet';
import { Chip, Section, SwitchRow } from '@/components/agent/settings-parts';
import { HiringDraft, hiringDraft, hiringProblem, hiringReviewRows, recommendedHiring, TeamHiringForm } from '@/components/agent/team-hiring-settings';
import { TextInput } from '@/components/scaled-text';
import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { padBottom, useBottomInset } from '@/hooks/use-bottom-inset';
import { usePullRefresh } from '@/hooks/use-pull-refresh';
import { AgentHandsOff, SkoFyApi, TeamAgentPick, TeamAgentSettings, TeamAgentSwap } from '@/services/api';
import { syncRezBoard } from '@/services/rezBoard';
import { router, useFocusEffect } from 'expo-router';
import { ArrowRightLeft, ChevronLeft, Clock, MapPin, Timer, Users, Wand2 } from 'lucide-react-native';
import { AgentOrb } from '@/components/agent/agent-orb';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StatusBar, StyleSheet, TouchableOpacity, View } from 'react-native';

type Tab = 'picks' | 'results' | 'settings';
const DISTANCES = [10, 25, 50, 80];
const NOTICE = [0, 2, 4, 12, 24];
const TEXT_MAX = 500;

type Draft = { enabled: boolean; wishes: string; reply_notes: string; max_km: number | null; min_notice_hours: number; hands_off: AgentHandsOff;
  /** Null: a server from before it. */
  hiring: HiringDraft | null };
const draftOf = (s: TeamAgentSettings): Draft => ({
  enabled: s.enabled, wishes: s.wishes ?? '', reply_notes: s.reply_notes ?? '', max_km: s.max_km,
  min_notice_hours: s.min_notice_hours, hands_off: { ...HANDS_OFF_DEFAULT, ...s.hands_off, auto_accept_direct: false },
  hiring: s.hiring ? hiringDraft(s.hiring) : null,
});
// "Use recommended" for a team: always reviewed on a sheet before saving.
const RECOMMENDED = { max_km: 25, min_notice_hours: 2 };

const when = (iso: string | null) => (iso
  ? new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  : 'Any time');

// Team Rez (docs/AI_PROVIDER_AGENT_DESIGN.md §10): a business's agent. It
// finds jobs for the team and the member who could go, by every check
// applying would make. The owner sets it up; the owner and dispatchers use it.
// It never takes a direct request — those are the person's.
export default function TeamAgentScreen() {
  const bottomInset = useBottomInset();
  const appAlert = useAppAlert();
  const [tab, setTab] = useState<Tab>('picks');
  const [settings, setSettings] = useState<TeamAgentSettings | null>(null);
  const [picks, setPicks] = useState<TeamAgentPick[]>([]);
  // Its live line in the shade follows what this screen shows (services/rezBoard.ts).
  useEffect(() => { if (settings) void syncRezBoard(); }, [settings, picks]);
  const [swaps, setSwaps] = useState<TeamAgentSwap[]>([]);
  const [d, setD] = useState<Draft | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [rec, setRec] = useState<Draft | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(async () => {
    try {
      const s = await SkoFyApi.teamAgent.settings();
      setSettings(s);
      setD(draftOf(s));
      const [p, w] = s.enabled ? await Promise.all([SkoFyApi.teamAgent.picks(), SkoFyApi.teamAgent.swaps()]) : [[], []];
      setPicks(p);
      setSwaps(w);
      setFailed(null);
    } catch (err: any) {
      setFailed(err?.message ?? "Couldn't load Team Rez. Please check your connection and try again.");
    }
    setReloadKey((k) => k + 1);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const refreshControl = usePullRefresh(load);
  const dirty = useMemo(() => !!settings && !!d && JSON.stringify(d) !== JSON.stringify(draftOf(settings)), [d, settings]);

  const store = async (next: Draft, title: string) => {
    setSaving(true);
    try {
      const { auto_accept_direct: _ignored, ...hands } = next.hands_off;
      const s = await SkoFyApi.teamAgent.save({
        enabled: next.enabled, wishes: next.wishes.trim() || null, reply_notes: next.reply_notes.trim() || null,
        max_km: next.max_km, min_notice_hours: next.min_notice_hours, hands_off: hands,
        ...(next.hiring ? { hiring: next.hiring } : {}),
      });
      setSettings(s);
      setD(draftOf(s));
      if (s.enabled) {
        const [p, w] = await Promise.all([SkoFyApi.teamAgent.picks(), SkoFyApi.teamAgent.swaps()]);
        setPicks(p);
        setSwaps(w);
      }
      appAlert.show('success', title, s.enabled ? 'Team Rez will use these settings for your team from now on.' : 'Team Rez is off.', undefined, 3000);
    } catch (err: any) {
      appAlert.show('error', 'Not saved', err?.message ?? 'Please try again.');
      throw err;
    } finally {
      setSaving(false);
    }
  };

  const act = async (p: TeamAgentPick, run: () => Promise<unknown>, done: string, keep = false) => {
    setBusy(p.job_id);
    try {
      await run();
      setPicks((all) => (keep ? all.map((x) => (x.job_id === p.job_id ? { ...x, status: 'OPEN', act_at: null } : x))
        : all.filter((x) => x.job_id !== p.job_id)));
      appAlert.show('info', done, '', undefined, 2200);
    } catch (err: any) {
      appAlert.show('error', 'Not done', err?.message ?? 'Please try again.');
      load();
    } finally {
      setBusy(null);
    }
  };

  const swapAct = async (w: TeamAgentSwap, run: () => Promise<unknown>, done: string, keep = false) => {
    setBusy(`swap-${w.job_id}`);
    try {
      await run();
      setSwaps((all) => (keep ? all.map((x) => (x.job_id === w.job_id ? { ...x, status: 'OPEN', act_at: null } : x))
        : all.filter((x) => x.job_id !== w.job_id)));
      appAlert.show('info', done, '', undefined, 2500);
    } catch (err: any) {
      appAlert.show('error', 'Not done', err?.message ?? 'Please try again.');
      load();
    } finally {
      setBusy(null);
    }
  };

  // "Use recommended": the whole set-up, hands-off included, on a sheet the
  // owner can change line by line before saving.
  const openRecommended = () => d && setRec({
    ...d, enabled: true, max_km: RECOMMENDED.max_km, min_notice_hours: RECOMMENDED.min_notice_hours,
    hands_off: settings?.hands_off_available ? recommendedHandsOff(settings.suggested, true) : { ...d.hands_off, on: false },
    hiring: d.hiring && recommendedHiring(d.hiring, settings?.hiring?.team_trades ?? []),
  });
  const owner = !!settings?.is_owner;

  return (
    <View style={s.container}>
      <StatusBar barStyle="dark-content" />
      <View style={s.header}>
        <TouchableOpacity style={s.back} onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back">
          <ChevronLeft size={24} color="#111827" />
        </TouchableOpacity>
        <ThemedText style={s.headerTitle}>Team Rez</ThemedText>
        <View style={s.back} />
      </View>

      {!settings || !d ? (
        <View style={s.center}>
          {failed ? (
            <>
              <ThemedText style={s.muted}>{failed}</ThemedText>
              <TouchableOpacity style={s.retry} onPress={load}><ThemedText style={s.retryText}>Try again</ThemedText></TouchableOpacity>
            </>
          ) : <ActivityIndicator size="large" color="#FFCE48" />}
        </View>
      ) : (
        <ScrollView contentContainerStyle={padBottom([s.body, { paddingBottom: tab === 'settings' && owner ? 32 + SAVE_DOCK_CLEARANCE : 32 }], bottomInset)}
          keyboardShouldPersistTaps="handled" refreshControl={refreshControl}>
          <View style={s.hero}>
            <View style={s.heroRow}>
              <AgentOrb size={56} onDark name={'Team Rez'}
                mood={!settings.enabled ? 'off'
                  : picks.some((p) => p.status === 'QUEUED') ? 'working' : picks.length ? 'ready' : 'idle'} />
              <View style={{ flex: 1 }}>
                <ThemedText style={s.kicker}>Your team&apos;s AI dispatcher</ThemedText>
                <ThemedText style={s.heroTitle}>Team Rez</ThemedText>
              </View>
            </View>
            <ThemedText style={s.heroStatus}>
              {!settings.enabled ? (owner ? 'Off. Set it up to have it review new jobs for your team.' : 'Off. Only the owner can turn it on.')
                : settings.hands_off.on ? 'On · applies for the team after 2 minutes unless you stop it.'
                  : picks.length ? `${picks.length} job${picks.length === 1 ? '' : 's'} picked for the team` : 'On · reviewing new jobs for the team.'}
              {settings.enabled && swaps.length ? ` · ${swaps.length} job${swaps.length === 1 ? '' : 's'} need${swaps.length === 1 ? 's' : ''} someone else` : ''}
            </ThemedText>
            {!settings.enabled && owner && (
              <TouchableOpacity style={s.cta} onPress={openRecommended} accessibilityRole="button">
                <Wand2 size={16} color="#111827" />
                <ThemedText style={s.ctaText}>Set up with recommended settings</ThemedText>
              </TouchableOpacity>
            )}
          </View>

          {/* How it shares members' time with their own Rez. */}
          <TeamRezAndMembers />

          <View style={s.tabs} accessibilityRole="tablist">
            {([['picks', `Picks${picks.length ? ` (${picks.length})` : ''}`], ['results', 'Results'], ['settings', 'Settings']] as [Tab, string][])
              .map(([t, label]) => (
                <TouchableOpacity key={t} style={[s.tab, tab === t && s.tabOn]} onPress={() => setTab(t)}
                  accessibilityRole="tab" accessibilityState={{ selected: tab === t }}>
                  <ThemedText style={[s.tabText, tab === t && s.tabTextOn]}>{label}</ThemedText>
                </TouchableOpacity>
              ))}
          </View>

          {tab === 'picks' && swaps.map((w) => (
            <View key={`swap-${w.job_id}`} style={[s.card, s.swapCard]}>
              <View style={s.swapHead}>
                <ArrowRightLeft size={16} color="#B91C1C" />
                <ThemedText style={s.swapTitle}>
                  {swapHeadline(w)}
                </ThemedText>
              </View>
              <TouchableOpacity onPress={() => router.push({ pathname: '/business-job', params: { jobId: w.job_id } } as any)}
                accessibilityRole="button">
                <ThemedText style={s.title} numberOfLines={2}>{w.title}</ThemedText>
                <View style={s.metaRow}>
                  <Clock size={12} color="#6B7280" />
                  <ThemedText style={s.meta}>{when(w.scheduled_at)}</ThemedText>
                  {!!w.city && <><MapPin size={12} color="#6B7280" /><ThemedText style={s.meta}>{w.city}</ThemedText></>}
                </View>
              </TouchableOpacity>
              <ThemedText style={s.whyText}>{w.why}</ThemedText>
              {w.status === 'NOBODY' ? (
                <View style={s.row}>
                  <TouchableOpacity style={s.secondary} disabled={busy === `swap-${w.job_id}`} accessibilityRole="button"
                    onPress={() => swapAct(w, () => SkoFyApi.teamAgent.dismissSwap(w.job_id), 'Noted')}>
                    <ThemedText style={s.secondaryText}>Got it</ThemedText>
                  </TouchableOpacity>
                  <TouchableOpacity style={s.primary} accessibilityRole="button"
                    onPress={() => router.push({ pathname: '/business-job', params: { jobId: w.job_id } } as any)}>
                    <ThemedText style={s.primaryText}>Choose someone</ThemedText>
                  </TouchableOpacity>
                </View>
              ) : w.status === 'QUEUED' && w.act_at ? (
                <View style={s.queued}>
                  <Timer size={16} color="#111827" />
                  <ThemedText style={[s.queuedText, { flex: 1 }]}>
                    Swaps in <Countdown at={w.act_at} style={s.queuedText} />
                  </ThemedText>
                  <TouchableOpacity style={s.stop} disabled={busy === `swap-${w.job_id}`} accessibilityRole="button"
                    onPress={() => swapAct(w, () => SkoFyApi.teamAgent.stopSwap(w.job_id), 'Stopped — it’s your call', true)}>
                    <ThemedText style={s.stopText}>Stop</ThemedText>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={s.row}>
                  <TouchableOpacity style={s.secondary} disabled={busy === `swap-${w.job_id}`} accessibilityRole="button"
                    onPress={() => swapAct(w, () => SkoFyApi.teamAgent.dismissSwap(w.job_id), 'Left as it is')}>
                    <ThemedText style={s.secondaryText}>Leave it</ThemedText>
                  </TouchableOpacity>
                  <TouchableOpacity style={s.primary} disabled={busy === `swap-${w.job_id}`} accessibilityRole="button"
                    onPress={() => swapAct(w, () => SkoFyApi.teamAgent.acceptSwap(w.job_id), `${w.to_name?.split(' ')[0]} has it now`)}>
                    {busy === `swap-${w.job_id}` ? <ActivityIndicator color="#111827" /> : (
                      <ThemedText style={s.primaryText}>Send {w.to_name?.split(' ')[0]}</ThemedText>
                    )}
                  </TouchableOpacity>
                </View>
              )}
            </View>
          ))}
          {tab === 'picks' ? (
            picks.length === 0 && swaps.length === 0 ? (
              <View style={s.empty}>
                <AgentOrb size={44} rings={false} name="Team Rez" mood={settings.enabled ? 'idle' : 'off'} />
                <ThemedText style={s.emptyTitle}>{settings.enabled ? 'Nothing waiting' : 'Team Rez is off'}</ThemedText>
                <ThemedText style={s.muted}>
                  When a job fits the team, it shows who could go — verified for it, free then, and sharing the work fairly.
                </ThemedText>
              </View>
            ) : picks.length === 0 ? null : picks.map((p) => (
              <View key={p.job_id} style={s.card}>
                <TouchableOpacity onPress={() => router.push({ pathname: '/business-job', params: { jobId: p.job_id } } as any)}
                  accessibilityRole="button">
                  <ThemedText style={s.title} numberOfLines={2}>{p.title}</ThemedText>
                  <View style={s.metaRow}>
                    <ThemedText style={s.meta}>{p.skill_name}</ThemedText>
                    <Clock size={12} color="#6B7280" />
                    <ThemedText style={s.meta}>{when(p.scheduled_at)}</ThemedText>
                    {!!p.city && <><MapPin size={12} color="#6B7280" /><ThemedText style={s.meta}>{p.city}</ThemedText></>}
                  </View>
                </TouchableOpacity>
                {!!p.worker_name && (
                  <View style={s.worker}>
                    <Users size={14} color="#1D4ED8" />
                    <ThemedText style={s.workerText}>Send {p.worker_name}</ThemedText>
                  </View>
                )}
                <View style={s.why}>
                  <AgentOrb size={16} rings={false} name="Team Rez" mood={p.status === 'QUEUED' ? 'working' : 'idle'} />
                  <ThemedText style={s.whyText}>{p.why}</ThemedText>
                </View>
                {p.status === 'QUEUED' && p.act_at ? (
                  <View style={s.queued}>
                    <Timer size={16} color="#111827" />
                    <ThemedText style={[s.queuedText, { flex: 1 }]}>
                      Applies in <Countdown at={p.act_at} style={s.queuedText} />
                    </ThemedText>
                    <TouchableOpacity style={s.stop} disabled={busy === p.job_id} accessibilityRole="button"
                      onPress={() => act(p, () => SkoFyApi.teamAgent.stop(p.job_id), 'Stopped — it’s your call', true)}>
                      <ThemedText style={s.stopText}>Stop</ThemedText>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View style={s.row}>
                    <TouchableOpacity style={s.secondary} disabled={busy === p.job_id} accessibilityRole="button"
                      onPress={() => act(p, () => SkoFyApi.teamAgent.dismiss(p.job_id), 'It won’t show this again')}>
                      <ThemedText style={s.secondaryText}>Not for us</ThemedText>
                    </TouchableOpacity>
                    <TouchableOpacity style={s.primary} disabled={busy === p.job_id || !p.worker_id} accessibilityRole="button"
                      onPress={() => act(p, () => SkoFyApi.teamAgent.apply(p.job_id, p.worker_id, p.note), 'Applied for the team')}>
                      {busy === p.job_id ? <ActivityIndicator color="#111827" /> : (
                        <ThemedText style={s.primaryText}>{p.worker_name ? `Apply, sending ${p.worker_name.split(' ')[0]}` : 'Apply'}</ThemedText>
                      )}
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            ))
          ) : tab === 'results' ? (
            <AgentOutcomesView agentName="Team Rez" team reloadKey={reloadKey} />
          ) : (
            <View style={{ gap: 14 }} pointerEvents={owner ? 'auto' : 'none'}>
              {!owner && <ThemedText style={s.ownerOnly}>Only the owner can change these settings. You can view them.</ThemedText>}
              {owner && (
                <TouchableOpacity style={s.recommend} onPress={openRecommended} accessibilityRole="button">
                  <View style={s.recommendIcon}><Wand2 size={18} color="#111827" /></View>
                  <View style={{ flex: 1 }}>
                    <ThemedText style={s.recommendTitle}>Use recommended settings</ThemedText>
                    <ThemedText style={s.hint}>Review our suggested set-up, then save it in one tap.</ThemedText>
                  </View>
                </TouchableOpacity>
              )}
              <Section title="Team Rez">
                <SwitchRow title="On for the team" hint="Finds jobs for the team and suggests who could take them."
                  value={d.enabled} onChange={(enabled) => setD({ ...d, enabled })} />
              </Section>
              <Section title="Team job preferences" hint="e.g. “No roofing work. We prefer commercial jobs.”">
                <TextInput style={[s.input, s.multi]} value={d.wishes} onChangeText={(wishes) => setD({ ...d, wishes })}
                  multiline maxLength={TEXT_MAX} placeholderTextColor="#9CA3AF" placeholder="Jobs you prefer, and jobs you'd rather avoid" />
              </Section>
              <Section title="Maximum travel distance">
                <View style={s.chips}>
                  <Chip label="Any" on={d.max_km == null} onPress={() => setD({ ...d, max_km: null })} />
                  {DISTANCES.map((km) => <Chip key={km} label={`${km} km`} on={d.max_km === km} onPress={() => setD({ ...d, max_km: km })} />)}
                </View>
              </Section>
              <Section title="Minimum notice">
                <View style={s.chips}>
                  {NOTICE.map((h) => <Chip key={h} label={h ? `${h} h` : 'Any'} on={d.min_notice_hours === h}
                    onPress={() => setD({ ...d, min_notice_hours: h })} />)}
                </View>
              </Section>
              <Section title="Notes for replies" hint="Information it may share with customers on the team's jobs, labeled as the team's AI.">
                <TextInput style={[s.input, s.multi]} value={d.reply_notes} onChangeText={(reply_notes) => setD({ ...d, reply_notes })}
                  multiline maxLength={TEXT_MAX} placeholderTextColor="#9CA3AF" placeholder="e.g. Our vans carry ladders. We invoice through the app." />
              </Section>
              {settings.hands_off_available && (
                <Section title="Hands-off" hint="Applies for the team, sends quotes and responds to counter-offers, strictly within these limits.">
                  <HandsOffForm team agentName="Team Rez" value={d.hands_off} suggested={settings.suggested}
                    onChange={(hands_off) => setD({ ...d, hands_off })} />
                </Section>
              )}
              {d.hiring && (
                <Section title="Building your team" hint="Checks join requests and members' hour changes against the requirements you set.">
                  <TeamHiringForm value={d.hiring} onChange={(hiring) => setD({ ...d, hiring })}
                    teamTrades={settings.hiring?.team_trades ?? []} aloneAvailable={settings.hands_off_available} />
                  {!d.enabled && (d.hiring.join_on || d.hiring.hours_on) && (
                    <ThemedText style={s.hint}>Only works while Team Rez is on for the team.</ThemedText>
                  )}
                </Section>
              )}
            </View>
          )}
        </ScrollView>
      )}

      {rec && (
        <ReviewSheet visible onClose={() => setRec(null)} title="Recommended for your team"
          intro="The set-up most teams choose for Team Rez. Adjust anything here, then save. Your preferences and reply notes remain unchanged."
          problem={handsOffProblem(rec.hands_off) ?? hiringProblem(rec.hiring)}
          rows={[
            { label: 'Team Rez', value: 'On' },
            { kind: 'choice', label: 'Maximum travel distance', value: rec.max_km ?? 0,
              options: [{ label: 'Any', value: 0 }, ...DISTANCES.map((km) => ({ label: `${km} km`, value: km }))],
              onChange: (km: number) => setRec({ ...rec, max_km: km || null }) },
            { kind: 'choice', label: 'Minimum notice', value: rec.min_notice_hours,
              options: NOTICE.map((h) => ({ label: h ? `${h} h` : 'Any', value: h })),
              onChange: (min_notice_hours: number) => setRec({ ...rec, min_notice_hours }) },
            ...(settings?.hands_off_available
              ? handsOffReviewRows(rec.hands_off, (patch) => setRec({ ...rec, hands_off: { ...rec.hands_off, ...patch } }),
                settings.suggested?.from ?? null, true)
              : [{ label: 'Hands-off', value: 'Not yet available', note: 'It suggests jobs; you apply' }]),
            ...(rec.hiring ? hiringReviewRows(rec.hiring,
              (patch) => setRec({ ...rec, hiring: rec.hiring && { ...rec.hiring, ...patch } }), !!settings?.hands_off_available) : []),
          ]}
          onSave={async () => { await store(rec, 'Recommended settings saved'); setRec(null); }} />
      )}
      {/* One Save pinned at the bottom while the owner has changes (components/agent/save-dock.tsx). */}
      <SaveBar visible={owner && tab === 'settings' && dirty} saving={saving} bottom={16 + bottomInset}
        onSave={() => { if (d) store(d, 'Saved').catch(() => {}); }}
        onUndo={() => { if (settings) setD(draftOf(settings)); }} />
      {appAlert.element}
    </View>
  );
}

/** "Send Ana instead of Sam?" — or, for a job back with the owner, "Send Ana?" */
function swapHeadline(w: TeamAgentSwap): string {
  const from = w.from_name.split(' ')[0];
  const to = w.to_name?.split(' ')[0];
  if (!to) return w.held_by_owner ? 'Nobody on the team is free for it' : `${from} can't make it — nobody else is free`;
  return w.held_by_owner ? `Send ${to}?` : `Send ${to} instead of ${from}?`;
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F9FAFB' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 56, paddingHorizontal: 16, paddingBottom: 12 },
  back: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 18, lineHeight: 24, fontFamily: Fonts.poppinsBold, color: '#111827' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  muted: { fontSize: 13, lineHeight: 19, fontFamily: Fonts.poppins, color: '#6B7280', textAlign: 'center' },
  retry: { paddingVertical: 10, paddingHorizontal: 18, borderRadius: 12, backgroundColor: '#FFCE48' },
  retryText: { fontSize: 14, lineHeight: 19, fontFamily: Fonts.poppinsSemiBold, color: '#111827' },
  body: { paddingHorizontal: 16, gap: 14 },
  hero: { backgroundColor: '#111827', borderRadius: 26, padding: 18, gap: 14 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  kicker: { fontSize: 11, lineHeight: 15, fontFamily: Fonts.poppinsSemiBold, color: '#FFCE48', letterSpacing: 0.8, textTransform: 'uppercase' },
  heroTitle: { fontSize: 20, lineHeight: 27, fontFamily: Fonts.poppinsBold, color: '#FFFFFF' },
  heroStatus: { fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppinsMedium, color: '#E5E7EB' },
  cta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 46, borderRadius: 14, backgroundColor: '#FFCE48' },
  ctaText: { fontSize: 14.5, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#111827' },
  tabs: { flexDirection: 'row', padding: 4, borderRadius: 14, backgroundColor: '#EEF0F3', gap: 4 },
  tab: { flex: 1, paddingVertical: 9, borderRadius: 10, alignItems: 'center' },
  tabOn: { backgroundColor: '#FFFFFF' },
  tabText: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsSemiBold, color: '#6B7280' },
  tabTextOn: { color: '#111827' },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 36, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 16, lineHeight: 22, fontFamily: Fonts.poppinsBold, color: '#111827' },
  card: { padding: 16, borderRadius: 18, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5E7EB', gap: 10 },
  title: { fontSize: 15.5, lineHeight: 21, fontFamily: Fonts.poppinsBold, color: '#111827' },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5, marginTop: 4 },
  meta: { fontSize: 12, lineHeight: 16, fontFamily: Fonts.poppins, color: '#6B7280' },
  swapCard: { borderColor: '#FECACA', backgroundColor: '#FFFBFB' },
  swapHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swapTitle: { flex: 1, fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#B91C1C' },
  worker: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: '#EFF6FF' },
  workerText: { fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppinsSemiBold, color: '#1D4ED8' },
  why: { flexDirection: 'row', gap: 6, padding: 10, borderRadius: 12, backgroundColor: '#FFFBEB' },
  whyText: { flex: 1, fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsMedium, color: '#78350F' },
  queued: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, backgroundColor: '#FFF7D6', borderWidth: 1, borderColor: '#FDE68A' },
  queuedText: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#111827' },
  stop: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 12, backgroundColor: '#111827' },
  stopText: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsBold, color: '#FFFFFF' },
  row: { flexDirection: 'row', gap: 10 },
  secondary: { flex: 1, paddingVertical: 11, borderRadius: 12, alignItems: 'center', backgroundColor: '#F3F4F6' },
  secondaryText: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsSemiBold, color: '#374151' },
  primary: { flex: 1.4, paddingVertical: 11, borderRadius: 12, alignItems: 'center', backgroundColor: '#FFCE48' },
  primaryText: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#111827' },
  ownerOnly: { fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppinsMedium, color: '#6B7280', textAlign: 'center' },
  recommend: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18, backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A' },
  recommendIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFCE48' },
  recommendTitle: { fontSize: 14, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#111827' },
  hint: { fontSize: 12, lineHeight: 17, fontFamily: Fonts.poppins, color: '#6B7280' },
  input: {
    borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10,
    fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppins, color: '#111827', backgroundColor: '#F9FAFB',
  },
  multi: { minHeight: 84, textAlignVertical: 'top' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  save: { paddingVertical: 14, borderRadius: 14, alignItems: 'center', backgroundColor: '#FFCE48' },
  saveOff: { opacity: 0.5 },
  saveText: { fontSize: 15, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#111827' },
});
