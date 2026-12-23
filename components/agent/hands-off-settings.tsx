import { Chip, Section, SwitchRow } from '@/components/agent/settings-parts';
import type { ReviewRow } from '@/components/agent/review-sheet';
import { TextInput } from '@/components/scaled-text';
import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { AgentHandsOff, ProviderHandsOff, SkoFyApi } from '@/services/api';
import { useSaveDock } from '@/components/agent/save-dock';
import { ShieldCheck } from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';

const DAILY = [3, 5, 10, 20];
const FLOORS = [80, 85, 90, 95, 100];
const money = (v: number | null) => (v == null ? 'Not set' : `$${v.toLocaleString(undefined, { maximumFractionDigits: 0 })}`);
const parse = (t: string) => {
  const n = Number(t.replace(/[^0-9.]/g, ''));
  return t.trim() && Number.isFinite(n) && n > 0 ? n : null;
};

export const HANDS_OFF_DEFAULT: AgentHandsOff = {
  on: false, auto_apply: true, auto_accept_direct: true, auto_reply: false, daily_applies: 10,
  quote_min: null, quote_max: null, counter_floor_percent: 90,
};

/** What "Use recommended" sets — the quote range only from real prices, else left for them. */
export function recommendedHandsOff(suggested: { quote_min: number; quote_max: number } | null, team = false): AgentHandsOff {
  return {
    on: true, auto_apply: true, auto_accept_direct: !team, auto_reply: false, daily_applies: team ? 20 : 10,
    quote_min: suggested ? Math.round(suggested.quote_min) : null,
    quote_max: suggested ? Math.round(suggested.quote_max) : null,
    counter_floor_percent: 90,
  };
}

/** The hands-off lines of the review sheet, each changeable there. */
export function handsOffReviewRows(h: AgentHandsOff, set: (patch: Partial<AgentHandsOff>) => void,
  from: string | null, team = false): ReviewRow[] {
  const rows: ReviewRow[] = [
    { kind: 'switch', label: 'Hands-off', note: 'Acts after 2 minutes unless you stop it', value: h.on, onChange: (on) => set({ on }) },
  ];
  if (!h.on) return rows;
  rows.push({ kind: 'switch', label: team ? 'Apply for the team' : 'Apply for matching jobs', value: h.auto_apply,
    onChange: (auto_apply) => set({ auto_apply }) });
  if (!team) {
    rows.push({ kind: 'switch', label: 'Accept direct requests that fit your schedule', note: 'Never during your quiet hours',
      value: h.auto_accept_direct, onChange: (auto_accept_direct) => set({ auto_accept_direct }) });
  }
  rows.push(
    { kind: 'switch', label: 'Send routine chat replies', note: 'Times, directions and what to bring; labeled as AI',
      value: h.auto_reply, onChange: (auto_reply) => set({ auto_reply }) },
    { kind: 'choice', label: 'Maximum applications per day', value: h.daily_applies,
      options: DAILY.map((n) => ({ label: String(n), value: n })), onChange: (daily_applies: number) => set({ daily_applies }) },
    { kind: 'money', label: 'Automatic quotes: minimum', value: h.quote_min,
      note: from ? `Suggested from ${from}` : 'Leave blank for no minimum', onChange: (quote_min) => set({ quote_min }) },
    { kind: 'money', label: 'Automatic quotes: maximum', value: h.quote_max,
      note: h.quote_max == null ? 'If blank, it always asks you before sending a quote' : 'Above this amount, it asks you first',
      onChange: (quote_max) => set({ quote_max }) },
    { kind: 'choice', label: 'Accept counter-offers down to', value: h.counter_floor_percent,
      options: FLOORS.map((p) => ({ label: p === 100 ? 'Never lower' : `${p}%`, value: p })),
      onChange: (counter_floor_percent: number) => set({ counter_floor_percent }) },
  );
  return rows;
}

/** Why the review can't be saved as it stands; null: fine. */
export function handsOffProblem(h: AgentHandsOff): string | null {
  if (h.on && h.quote_min != null && h.quote_max != null && h.quote_max < h.quote_min) {
    return 'The maximum quote cannot be lower than the minimum.';
  }
  return null;
}

interface FormProps {
  value: AgentHandsOff;
  onChange: (next: AgentHandsOff) => void;
  agentName: string;
  team?: boolean;
  /** A starting range to offer, never filled in by itself. */
  suggested?: { quote_min: number; quote_max: number; from: string } | null;
}

// The hands-off choices (docs/AI_PROVIDER_AGENT_DESIGN.md §7–§8), for a
// person or a team. The code keeps every limit; Rez only acts inside them.
// What hands-off changes, in plain words, before they turn it on: off, the
// agent only suggests and nothing happens without a tap; on, it does the
// switched-on things itself — always told first, with 2 minutes to stop it.
function HowItWorks({ agentName, team, on }: { agentName: string; team?: boolean; on: boolean }) {
  const who = team ? 'the team' : 'you';
  const steps = [
    `${agentName} finds something that matches ${team ? 'the team’s' : 'your'} settings: a job, a request, a quote or a reply.`,
    // Its push, word for word (provider_agent_service._title/_body, business_agent_service._tell).
    `It tells ${who} first: “${team ? `${agentName} will apply, naming (a member)` : `${agentName} will apply for you`} — in 2 min unless you stop it.”`,
    `If you tap Stop or make the change yourself, it won't go ahead. Otherwise, it proceeds exactly as if you had tapped it.`,
  ];
  return (
    <View style={s.how}>
      <ThemedText style={s.howTitle}>{on ? 'Hands-off is on' : `Currently: ${agentName} only makes suggestions`}</ThemedText>
      <ThemedText style={s.hint}>
        {on
          ? `${agentName} handles the actions turned on below by itself, strictly within your limits.`
          : `It suggests jobs and drafts replies, but nothing happens until ${who === 'you' ? 'you approve it' : 'someone approves it'}. Turn this on to let it act:`}
      </ThemedText>
      {steps.map((t, i) => (
        <View key={i} style={s.step}>
          <View style={s.stepNum}><ThemedText style={s.stepNumText}>{i + 1}</ThemedText></View>
          <ThemedText style={[s.hint, { flex: 1, color: '#374151' }]}>{t}</ThemedText>
        </View>
      ))}
      <ThemedText style={s.hint}>
        Anything outside your limits waits for {who === 'you' ? 'your' : 'the team’s'} review. It never includes prices or contact details in its messages.
      </ThemedText>
    </View>
  );
}

export function HandsOffForm({ value: h, onChange, agentName, team, suggested }: FormProps) {
  const set = (patch: Partial<AgentHandsOff>) => onChange({ ...h, ...patch });
  const [minText, setMinText] = useState(h.quote_min?.toString() ?? '');
  const [maxText, setMaxText] = useState(h.quote_max?.toString() ?? '');
  useEffect(() => { setMinText(h.quote_min?.toString() ?? ''); setMaxText(h.quote_max?.toString() ?? ''); }, [h.quote_min, h.quote_max]);
  return (
    <View style={{ gap: 12 }}>
      <HowItWorks agentName={agentName} team={team} on={h.on} />
      <SwitchRow title={`Let ${agentName} act for ${team ? 'the team' : 'you'}`}
        hint="It notifies you first and waits 2 minutes, so you can stop it." value={h.on} onChange={(on) => set({ on })} />
      {h.on && (
        <>
          <View style={s.rule} />
          <SwitchRow title={team ? 'Apply with a team member assigned' : 'Apply for matching jobs'} hint="Applies through the standard application, with its note."
            value={h.auto_apply} onChange={(auto_apply) => set({ auto_apply })} />
          {!team && (
            <SwitchRow title="Accept direct requests that fit your schedule" hint="Only when you have nothing booked at that time, and never during quiet hours."
              value={h.auto_accept_direct} onChange={(auto_accept_direct) => set({ auto_accept_direct })} />
          )}
          <SwitchRow title="Send routine chat replies" hint="Times, directions and what to bring, labeled as AI. For anything else, it drafts a reply for you."
            value={h.auto_reply} onChange={(auto_reply) => set({ auto_reply })} />
          <View style={s.rule} />
          <ThemedText style={s.label}>Maximum applications per day</ThemedText>
          <View style={s.chips}>
            {DAILY.map((n) => <Chip key={n} label={String(n)} on={h.daily_applies === n} onPress={() => set({ daily_applies: n })} />)}
          </View>
          <ThemedText style={s.label}>Automatic quote range</ThemedText>
          <ThemedText style={s.hint}>
            After the inspection, it drafts your quote. Quotes within this range are sent automatically; anything outside it needs your review. Without a range, it always asks.
          </ThemedText>
          <View style={s.rangeRow}>
            <TextInput style={s.input} value={minText} keyboardType="decimal-pad" placeholder="Min $"
              placeholderTextColor="#9CA3AF" onChangeText={(t) => { setMinText(t); set({ quote_min: parse(t) }); }} />
            <ThemedText style={s.dash}>–</ThemedText>
            <TextInput style={s.input} value={maxText} keyboardType="decimal-pad" placeholder="Max $"
              placeholderTextColor="#9CA3AF" onChangeText={(t) => { setMaxText(t); set({ quote_max: parse(t) }); }} />
          </View>
          {!!suggested && (h.quote_min !== Math.round(suggested.quote_min) || h.quote_max !== Math.round(suggested.quote_max)) && (
            <TouchableOpacity style={s.suggest} accessibilityRole="button"
              onPress={() => set({ quote_min: Math.round(suggested.quote_min), quote_max: Math.round(suggested.quote_max) })}>
              <ThemedText style={s.suggestText}>
                Use {money(suggested.quote_min)} – {money(suggested.quote_max)} (from {suggested.from})
              </ThemedText>
            </TouchableOpacity>
          )}
          <ThemedText style={s.label}>Accept counter-offers down to</ThemedText>
          <View style={s.chips}>
            {FLOORS.map((p) => (
              <Chip key={p} label={p === 100 ? 'Never lower' : `${p}%`} on={h.counter_floor_percent === p}
                onPress={() => set({ counter_floor_percent: p })} />
            ))}
          </View>
          <ThemedText style={s.hint}>Lower offers are declined and your quote remains open. It never goes below your minimum quote.</ThemedText>
        </>
      )}
    </View>
  );
}

// The provider's own hands-off section, under Rez's settings.
export function HandsOffSettings({ agentName, onMessage, reloadKey }: {
  agentName: string;
  /** "Use recommended" saved new ones: read them again. */
  reloadKey?: number;
  onMessage: (kind: 'success' | 'error', title: string, message: string) => void;
}) {
  const [data, setData] = useState<ProviderHandsOff | null>(null);
  const [h, setH] = useState<AgentHandsOff>(HANDS_OFF_DEFAULT);
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    try {
      const d = await SkoFyApi.agent.handsOff();
      setData(d);
      setH(pick(d));
    } catch { /* the section stays hidden */ }
  }, []);
  useEffect(() => { load(); }, [load, reloadKey]);
  const dirty = useMemo(() => !!data && JSON.stringify(h) !== JSON.stringify(pick(data)), [h, data]);

  const store = async (next: AgentHandsOff, done: string): Promise<boolean> => {
    setSaving(true);
    try {
      const d = await SkoFyApi.agent.saveHandsOff(next);
      setData(d);
      setH(pick(d));
      onMessage('success', done, next.on ? `${agentName} will now act within these limits.` : `${agentName} will only make suggestions from now on.`);
      return true;
    } catch (err: any) {
      onMessage('error', 'Not saved', err?.message ?? 'Please try again.');
      return false;
    } finally {
      setSaving(false);
    }
  };
  // Saved from the screen's Save bar, after Rez's other settings.
  useSaveDock('rez-hands-off', {
    dirty: dirty && !!data?.available, saving, save: () => store(h, 'Hands-off saved'),
    undo: () => { if (data) setH(pick(data)); }, order: 2,
  });
  if (!data || !data.available) return null;

  return (
    <Section title="Hands-off" hint={`${agentName} can act on your behalf while you work, always within the limits you set here.`}>
      <View style={s.badge}>
        <ShieldCheck size={14} color="#15803D" />
        <ThemedText style={s.badgeText}>It never leaves ratings, makes payments or shares your contact details.</ThemedText>
      </View>
      <HandsOffForm value={h} onChange={setH} agentName={agentName} suggested={data.suggested} />
    </Section>
  );
}

const pick = (d: AgentHandsOff): AgentHandsOff => ({
  on: d.on, auto_apply: d.auto_apply, auto_accept_direct: d.auto_accept_direct, auto_reply: d.auto_reply,
  daily_applies: d.daily_applies, quote_min: d.quote_min, quote_max: d.quote_max, counter_floor_percent: d.counter_floor_percent,
});

const s = StyleSheet.create({
  rule: { height: 1, backgroundColor: '#F3F4F6' },
  how: { gap: 8, padding: 12, borderRadius: 14, backgroundColor: '#F9FAFB', borderWidth: 1, borderColor: '#F3F4F6' },
  howTitle: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#111827' },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  stepNum: { width: 20, height: 20, borderRadius: 10, marginTop: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFCE48' },
  stepNumText: { fontSize: 11, lineHeight: 14, fontFamily: Fonts.poppinsBold, color: '#111827' },
  label: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsSemiBold, color: '#111827' },
  hint: { fontSize: 12, lineHeight: 17, fontFamily: Fonts.poppins, color: '#6B7280' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  rangeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dash: { fontSize: 16, color: '#6B7280' },
  input: {
    flex: 1, borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10,
    fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppins, color: '#111827', backgroundColor: '#F9FAFB',
  },
  suggest: { alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A' },
  suggestText: { fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppinsSemiBold, color: '#92400E' },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 8, borderRadius: 10, backgroundColor: '#F0FDF4' },
  badgeText: { flex: 1, fontSize: 11.5, lineHeight: 16, fontFamily: Fonts.poppinsMedium, color: '#166534' },
  save: { paddingVertical: 13, borderRadius: 14, alignItems: 'center', backgroundColor: '#FFCE48', marginTop: 4 },
  saveOff: { opacity: 0.5 },
  saveText: { fontSize: 14.5, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#111827' },
});
