import { HandsOffSettings, handsOffProblem, handsOffReviewRows, recommendedHandsOff } from '@/components/agent/hands-off-settings';
import { Chip, Section, SwitchRow } from '@/components/agent/settings-parts';
import { ReviewSheet } from '@/components/agent/review-sheet';
import { TextInput } from '@/components/scaled-text';
import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { AgentHandsOff, ProviderAgentSettings, ProviderHandsOff, SkoFyApi } from '@/services/api';
import { rezLiveOn, setRezLive } from '@/services/rezBoard';
import { useSaveDock } from '@/components/agent/save-dock';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Wand2, X } from 'lucide-react-native';
import { Platform, StyleSheet, TouchableOpacity, View } from 'react-native';

const DISTANCES = [5, 10, 25, 50];
const NOTICE = [0, 1, 2, 4, 12, 24];
const TEXT_MAX = 500;
// Quiet hours, minutes after their midnight (the customer's agent offers the same).
const QUIET: { label: string; from: number | null; to: number | null }[] = [
  { label: 'Off', from: null, to: null },
  { label: '9pm–7am', from: 21 * 60, to: 7 * 60 },
  { label: '10pm–7am', from: 22 * 60, to: 7 * 60 },
  { label: '11pm–8am', from: 23 * 60, to: 8 * 60 },
];
// "Use recommended": how most providers start. Their name, words and notes are kept.
const RECOMMENDED = { min_notice_hours: 2 };
type Rec = {
  picks_on: boolean; drafts_on: boolean; quiet: number; max_km: number | null; min_notice_hours: number;
  hands: AgentHandsOff | null; from: string | null;
};

const deviceZone = () => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; }
};
const clock = (m: number) => {
  const h = Math.floor(m / 60), min = m % 60, h12 = h % 12 || 12;
  return `${h12}${min ? `:${String(min).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
};

interface Props {
  settings: ProviderAgentSettings;
  onSaved: (next: ProviderAgentSettings) => void;
  onMessage: (kind: 'success' | 'error', title: string, message: string) => void;
}

type Draft = {
  name: string; wishes: string; reply_notes: string;
  max_km: number | null; min_notice_hours: number; skill_ids: string[];
};

const draftOf = (s: ProviderAgentSettings): Draft => ({
  name: s.custom_name ? s.name : '', wishes: s.wishes ?? '', reply_notes: s.reply_notes ?? '',
  max_km: s.max_km, min_notice_hours: s.min_notice_hours, skill_ids: s.skill_ids,
});

// How the agent chooses (docs/AI_PROVIDER_AGENT_DESIGN.md §2): its name,
// what you want or won't do in your own words, how far and how soon, which
// of your skills it watches, and what it may say in reply drafts.
export function AgentSettings({ settings, onSaved, onMessage }: Props) {
  const [d, setD] = useState<Draft>(() => draftOf(settings));
  const [saving, setSaving] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [rec, setRec] = useState<Rec | null>(null);
  const [handsKey, setHandsKey] = useState(0);
  const [live, setLive] = useState(true);
  useEffect(() => { rezLiveOn().then(setLive).catch(() => {}); }, []);
  // New settings from the server: the form follows them — unless it has
  // unsaved edits (a switch saved on its own mustn't wipe them).
  const saved = useRef(draftOf(settings));
  useEffect(() => {
    const next = draftOf(settings);
    setD((prev) => (JSON.stringify(prev) === JSON.stringify(saved.current) ? next : prev));
    saved.current = next;
  }, [settings]);
  const dirty = useMemo(() => JSON.stringify(d) !== JSON.stringify(draftOf(settings)), [d, settings]);
  const set = (patch: Partial<Draft>) => setD((prev) => ({ ...prev, ...patch }));

  const save = async (): Promise<boolean> => {
    setSaving(true);
    try {
      const next = await SkoFyApi.agent.save({
        enabled: settings.enabled, name: d.name.trim() || null, wishes: d.wishes.trim() || null,
        reply_notes: d.reply_notes.trim() || null, max_km: d.max_km, min_notice_hours: d.min_notice_hours,
        skill_ids: d.skill_ids,
      });
      onSaved(next);
      onMessage('success', 'Saved', `${next.name} will use these settings from now on.`);
      return true;
    } catch (err: any) {
      onMessage('error', 'Not saved', err?.message ?? 'Please try again.');
      return false;
    } finally {
      setSaving(false);
    }
  };
  // Saved from the screen's Save bar (components/agent/save-dock.tsx).
  useSaveDock('rez-settings', { dirty, saving, save, undo: () => setD(draftOf(settings)), order: 1 });

  // The switches and quiet hours save as they're tapped, like the customer's.
  const control = async (patch: Parameters<typeof SkoFyApi.agent.controls>[0]) => {
    setSwitching(true);
    try {
      onSaved(await SkoFyApi.agent.controls(patch));
    } catch (err: any) {
      onMessage('error', 'Not changed', err?.message ?? 'Please try again.');
    } finally {
      setSwitching(false);
    }
  };

  // "Use recommended": the whole set-up — Rez on, what it does, and hands-off
  // within limits from their own or local prices — on one review sheet they
  // can change line by line. Saved only when they tap Save there.
  const openRecommended = async () => {
    let hands: ProviderHandsOff | null = null;
    try { hands = await SkoFyApi.agent.handsOff(); } catch { /* without hands-off */ }
    setRec({
      picks_on: true, drafts_on: true, quiet: 1, max_km: null, min_notice_hours: RECOMMENDED.min_notice_hours,
      hands: hands?.available ? recommendedHandsOff(hands.suggested) : null,
      from: hands?.suggested?.from ?? null,
    });
  };
  const setRecHands = (patch: Partial<AgentHandsOff>) => setRec((r) => (r && r.hands ? { ...r, hands: { ...r.hands, ...patch } } : r));
  const saveRecommended = async () => {
    if (!rec) return;
    try {
      const q = QUIET[rec.quiet];
      // Turning Rez on goes last: if anything before it fails, nothing acts
      // on a half-saved set-up.
      if (rec.hands) await SkoFyApi.agent.saveHandsOff(rec.hands);
      await SkoFyApi.agent.controls({ picks_on: rec.picks_on, drafts_on: rec.drafts_on, quiet_from: q.from,
        quiet_to: q.to, timezone: deviceZone() });
      const next = await SkoFyApi.agent.save({
        enabled: true, name: d.name.trim() || null, wishes: d.wishes.trim() || null,
        reply_notes: d.reply_notes.trim() || null, max_km: rec.max_km, min_notice_hours: rec.min_notice_hours,
        skill_ids: d.skill_ids,
      });
      setD(draftOf(next));
      saved.current = draftOf(next);
      onSaved(next);
      setHandsKey((k) => k + 1);
      setRec(null);
      onMessage('success', 'Recommended settings saved', 'You can adjust any of them below at any time.');
    } catch (err: any) {
      onMessage('error', 'Not saved', err?.message ?? 'Please try again.');
      throw err;
    }
  };

  const usual = settings.preferred_radius_km;
  const toggleSkill = (id: string) => set({
    skill_ids: d.skill_ids.includes(id) ? d.skill_ids.filter((x) => x !== id) : [...d.skill_ids, id],
  });

  const quietFrom = settings.quiet_from ?? null, quietTo = settings.quiet_to ?? null;
  const quietPreset = QUIET.find((q) => q.from === quietFrom && q.to === quietTo);
  return (
    <View style={{ gap: 14 }}>
      <TouchableOpacity style={s.recommend} onPress={openRecommended} accessibilityRole="button">
        <View style={s.recommendIcon}><Wand2 size={18} color="#111827" /></View>
        <View style={{ flex: 1 }}>
          <ThemedText style={s.recommendTitle}>Use recommended settings</ThemedText>
          <ThemedText style={s.hint}>A complete set-up, including hands-off. Review, adjust and save.</ThemedText>
        </View>
      </TouchableOpacity>
      {rec && (
        <ReviewSheet visible onClose={() => setRec(null)} onSave={saveRecommended}
          title="Recommended set-up"
          intro={`The set-up most providers choose for ${settings.name}. Adjust anything here, then save. Its name, your preferences and your reply notes remain unchanged.`}
          problem={rec.hands ? handsOffProblem(rec.hands) : null}
          rows={[
            { label: `${settings.name}`, value: 'On' },
            { kind: 'switch', label: 'Find matching jobs', value: rec.picks_on, onChange: (picks_on) => setRec({ ...rec, picks_on }) },
            { kind: 'switch', label: 'Draft chat replies', value: rec.drafts_on, onChange: (drafts_on) => setRec({ ...rec, drafts_on }) },
            { kind: 'choice', label: 'Quiet hours', note: 'Notifications are held and sent as one summary afterwards', value: rec.quiet,
              options: QUIET.map((q, i) => ({ label: q.label, value: i })), onChange: (quiet: number) => setRec({ ...rec, quiet }) },
            { kind: 'choice', label: 'Maximum distance', value: rec.max_km ?? 0,
              options: [{ label: usual ? `My usual (${usual} km)` : 'My usual', value: 0 }, ...DISTANCES.map((km) => ({ label: `${km} km`, value: km }))],
              onChange: (km: number) => setRec({ ...rec, max_km: km || null }) },
            { kind: 'choice', label: 'Minimum notice', note: 'Time to prepare and travel to the job', value: rec.min_notice_hours,
              options: NOTICE.map((h) => ({ label: h ? `${h} h` : 'Any', value: h })),
              onChange: (min_notice_hours: number) => setRec({ ...rec, min_notice_hours }) },
            ...(rec.hands ? handsOffReviewRows(rec.hands, setRecHands, rec.from) : []),
          ]} />
      )}
      <Section title="What it does" hint="Your day plan is always available. Each of these can be turned off independently.">
        <SwitchRow title="Find matching jobs" hint="Reviews new jobs and notifies you when one is a good fit."
          value={settings.picks_on ?? true} disabled={switching} onChange={(picks_on) => control({ picks_on })} />
        <View style={s.rule} />
        <SwitchRow title="Draft chat replies" hint="Prepares replies to customer messages for you to review and send."
          value={settings.drafts_on ?? true} disabled={switching} onChange={(drafts_on) => control({ drafts_on })} />
        {Platform.OS === 'android' && (
          <>
            <View style={s.rule} />
            {/* This phone's choice: the quiet line while it runs (services/rezBoard.ts). */}
            <SwitchRow title="Show status in notifications" hint="A silent status line while it works, showing what it's tracking, with a Stop button before it applies."
              value={live} onChange={(on) => { setLive(on); void setRezLive(on); }} />
          </>
        )}
      </Section>

      <Section title="Quiet hours" hint="No notifications during these hours. Anything it finds is sent as one summary when they end.">
        <View style={s.chips}>
          {QUIET.map((q) => (
            <Chip key={q.label} label={q.label} on={quietPreset === q}
              onPress={() => { if (!switching && quietPreset !== q) control({ quiet_from: q.from, quiet_to: q.to, timezone: deviceZone() }); }} />
          ))}
          {!quietPreset && quietFrom != null && quietTo != null && (
            <Chip label={`${clock(quietFrom)}–${clock(quietTo)}`} on onPress={() => {}} />
          )}
        </View>
      </Section>

      <Section title="Assistant name" hint="Called Rez unless you choose another name. Customers will always see it labeled as your AI.">
        <TextInput style={s.input} value={d.name} onChangeText={(name) => set({ name })} placeholder="Rez"
          placeholderTextColor="#9CA3AF" maxLength={20} />
      </Section>

      <Section title="Job preferences" hint="In your own words, e.g. “No roofing or ladder work above two stories. I prefer AC installations.”">
        <TextInput style={[s.input, s.multi]} value={d.wishes} onChangeText={(wishes) => set({ wishes })} multiline
          maxLength={TEXT_MAX} placeholder="Jobs you prefer, and jobs you'd rather avoid" placeholderTextColor="#9CA3AF" />
      </Section>

      <Section title="Maximum distance" hint={usual ? `Your usual distance is ${usual} km.` : undefined}>
        <View style={s.chips}>
          <Chip label={usual ? `My usual (${usual} km)` : 'My usual'} on={d.max_km == null} onPress={() => set({ max_km: null })} />
          {DISTANCES.map((km) => (
            <Chip key={km} label={`${km} km`} on={d.max_km === km} onPress={() => set({ max_km: km })} />
          ))}
        </View>
      </Section>

      <Section title="Minimum notice" hint="Skips jobs that start sooner than this.">
        <View style={s.chips}>
          {NOTICE.map((h) => (
            <Chip key={h} label={h === 0 ? 'Any' : `${h} h`} on={d.min_notice_hours === h}
              onPress={() => set({ min_notice_hours: h })} />
          ))}
        </View>
      </Section>

      {settings.skills.length > 1 && (
        <Section title="Skills to match"
          hint={d.skill_ids.length ? `${d.skill_ids.length} of ${settings.skills.length} selected.` : 'All of your skills.'}>
          <SkillPicker skills={settings.skills} chosen={d.skill_ids} onToggle={toggleSkill}
            onAll={() => set({ skill_ids: [] })} />
        </Section>
      )}

      <Section title="Notes for replies" hint="Information it may share with customers in draft replies, such as the tools you bring, parking needs or how you work.">
        <TextInput style={[s.input, s.multi]} value={d.reply_notes} onChangeText={(reply_notes) => set({ reply_notes })} multiline
          maxLength={TEXT_MAX} placeholder="e.g. I bring my own tools and ladder. Street parking is fine."
          placeholderTextColor="#9CA3AF" />
      </Section>

      <HandsOffSettings agentName={settings.name} onMessage={onMessage} reloadKey={handsKey} />
    </View>
  );
}

const SEARCH_FROM = 6;     // more skills than this: a search box
const SHOWN_AT_FIRST = 12; // and only this many until "Show all"

// Their skills to watch: search when there are many (typing finds one, no
// scrolling a long row of chips), chosen ones first, the rest folded away.
function SkillPicker({ skills, chosen, onToggle, onAll }: {
  skills: { id: string; name: string }[]; chosen: string[];
  onToggle: (id: string) => void; onAll: () => void;
}) {
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const q = query.trim().toLowerCase();
  const found = skills
    .filter((sk) => !q || sk.name.toLowerCase().includes(q))
    // Chosen first, so what's on is always in sight.
    .sort((a, b) => Number(chosen.includes(b.id)) - Number(chosen.includes(a.id)));
  const shown = q || all ? found : found.slice(0, SHOWN_AT_FIRST);
  return (
    <View style={{ gap: 10 }}>
      {skills.length > SEARCH_FROM && (
        <View style={s.search}>
          <Search size={16} color="#9CA3AF" />
          <TextInput style={s.searchInput} value={query} onChangeText={setQuery} placeholder="Search your skills"
            placeholderTextColor="#9CA3AF" autoCorrect={false} returnKeyType="search" accessibilityLabel="Search your skills" />
          {!!query && (
            <TouchableOpacity onPress={() => setQuery('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear search">
              <X size={16} color="#6B7280" />
            </TouchableOpacity>
          )}
        </View>
      )}
      <View style={s.chips}>
        {chosen.length > 0 && !q && <Chip label="Watch all" on={false} onPress={onAll} />}
        {shown.map((sk) => (
          <Chip key={sk.id} label={sk.name} on={chosen.includes(sk.id)} onPress={() => onToggle(sk.id)} />
        ))}
      </View>
      {q && !found.length && <ThemedText style={s.hint}>None of your skills match “{query.trim()}”.</ThemedText>}
      {!q && !all && found.length > SHOWN_AT_FIRST && (
        <TouchableOpacity onPress={() => setAll(true)} accessibilityRole="button">
          <ThemedText style={s.more}>Show all {found.length}</ThemedText>
        </TouchableOpacity>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  search: {
    flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 12,
    paddingHorizontal: 12, backgroundColor: '#F9FAFB',
  },
  searchInput: { flex: 1, paddingVertical: 10, fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppins, color: '#111827' },
  more: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsSemiBold, color: '#B45309' },
  recommend: {
    flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18,
    backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A',
  },
  recommendIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFCE48' },
  recommendTitle: { fontSize: 14, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#111827' },
  section: { padding: 16, borderRadius: 18, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5E7EB', gap: 8 },
  sectionTitle: { fontSize: 14.5, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#111827' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  switchTitle: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsSemiBold, color: '#111827' },
  rule: { height: 1, backgroundColor: '#F3F4F6' },
  hint: { fontSize: 12, lineHeight: 17, fontFamily: Fonts.poppins, color: '#6B7280' },
  input: {
    borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10,
    fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppins, color: '#111827', backgroundColor: '#F9FAFB',
  },
  multi: { minHeight: 84, textAlignVertical: 'top' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: '#E5E7EB', backgroundColor: '#FFFFFF' },
  chipOn: { backgroundColor: '#111827', borderColor: '#111827' },
  chipText: { fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppinsSemiBold, color: '#374151' },
  chipTextOn: { color: '#FFFFFF' },
  save: { paddingVertical: 14, borderRadius: 14, alignItems: 'center', backgroundColor: '#FFCE48' },
  saveOff: { opacity: 0.5 },
  saveText: { fontSize: 15, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#111827' },
});
