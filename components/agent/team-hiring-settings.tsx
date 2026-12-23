import { Chip, SwitchRow } from '@/components/agent/settings-parts';
import type { ReviewRow } from '@/components/agent/review-sheet';
import { deviceTimeZone, hoursLabel, WorkHoursEditor } from '@/components/business/work-hours';
import { TextInput } from '@/components/scaled-text';
import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { SkoFyApi, TeamHiringRules, WorkHours } from '@/services/api';
import { Plus, ShieldCheck } from 'lucide-react-native';
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';

// Team Rez building the team (docs/AI_PROVIDER_AGENT_DESIGN.md §12): which
// people may join and which hours are fine. Fixed rules the server checks,
// never a score; it never declines anyone. Accepting alone is a switch of its
// own for each, off until the owner turns it on.

const RATINGS = [0, 4, 4.5, 4.8];
const JOBS = [0, 5, 10, 25];
const WEEKLY = [0, 10, 20, 30, 40];
const ADDS = [1, 2, 3, 5];
const MATCHES_SHOWN = 8;

const ratingLabel = (n: number) => (n ? `${n.toFixed(1)} ★` : 'Any');
const jobsLabel = (n: number) => (n ? `${n}+` : 'Any');
const weeklyLabel = (n: number) => (n ? `${n} h` : 'Any');
// A saved value from outside the usual choices still shows as chosen.
const withValue = (options: number[], value: number) =>
  (options.includes(value) ? options : [...options, value].sort((a, b) => a - b));

const defaultWindow = (): WorkHours => ({ days: [1, 2, 3, 4, 5], start: '08:00', end: '18:00', tz: deviceTimeZone() });

export type HiringDraft = Omit<TeamHiringRules, 'team_trades' | 'hours'> & { hours: WorkHours };

export function hiringDraft(r: TeamHiringRules): HiringDraft {
  const { team_trades: _offered, hours, ...rest } = r;
  return { ...rest, hours: hours ?? defaultWindow() };
}

/** What "Use recommended" sets: checking on, accepting alone left as they have it. */
export function recommendedHiring(d: HiringDraft, teamTrades: string[]): HiringDraft {
  const trades = d.trades.length ? d.trades : teamTrades.slice(0, 5);
  return { ...d, trades, join_on: trades.length > 0, hours_on: true, min_rating: 4.5, min_jobs: 5, min_weekly_hours: 20, max_adds: 2 };
}

/** Why it can't be saved as it stands; null: fine. The server checks the rest. */
export function hiringProblem(d: HiringDraft | null): string | null {
  return d?.join_on && !d.trades.length ? 'Choose at least one trade you are hiring for.' : null;
}

/** The review sheet's lines, each changeable there. */
export function hiringReviewRows(d: HiringDraft, set: (patch: Partial<HiringDraft>) => void, aloneAvailable: boolean): ReviewRow[] {
  const rows: ReviewRow[] = [
    { kind: 'switch', label: 'Screen join requests',
      note: d.trades.length ? `Verified in ${d.trades.join(', ')}` : 'Choose a trade in Settings first',
      value: d.join_on, onChange: (join_on) => set({ join_on: join_on && d.trades.length > 0, ...(join_on ? {} : { join_alone: false }) }) },
    { kind: 'switch', label: 'Review hour change requests', value: d.hours_on,
      onChange: (hours_on) => set({ hours_on, ...(hours_on ? {} : { hours_alone: false }) }) },
  ];
  if (!d.join_on && !d.hours_on) return rows;
  rows.push(
    { label: 'Accepted working hours', note: 'Change the days and times in Settings', value: hoursLabel(d.hours) },
    { kind: 'choice', label: 'Minimum hours per week', value: d.min_weekly_hours,
      options: withValue(WEEKLY, d.min_weekly_hours).map((n) => ({ label: weeklyLabel(n), value: n })),
      onChange: (min_weekly_hours: number) => set({ min_weekly_hours }) },
  );
  if (d.join_on) {
    rows.push(
      { kind: 'choice', label: 'New members: minimum rating', value: d.min_rating,
        options: withValue(RATINGS, d.min_rating).map((n) => ({ label: ratingLabel(n), value: n })),
        onChange: (min_rating: number) => set({ min_rating }) },
      { kind: 'choice', label: 'New members: jobs completed', value: d.min_jobs,
        options: withValue(JOBS, d.min_jobs).map((n) => ({ label: jobsLabel(n), value: n })),
        onChange: (min_jobs: number) => set({ min_jobs }) },
    );
  }
  if (aloneAvailable && d.join_on) {
    rows.push({ kind: 'switch', label: 'Add members automatically', note: 'You have one hour to stop each one',
      value: d.join_alone, onChange: (join_alone) => set({ join_alone }) });
  }
  if (aloneAvailable && d.hours_on) {
    rows.push({ kind: 'switch', label: 'Approve hour changes automatically', note: 'You have 10 minutes to stop each one',
      value: d.hours_alone, onChange: (hours_alone) => set({ hours_alone }) });
  }
  return rows;
}

export function TeamHiringForm({ value: d, onChange, teamTrades, aloneAvailable }: {
  value: HiringDraft; onChange: (next: HiringDraft) => void; teamTrades: string[]; aloneAvailable: boolean;
}) {
  const set = (patch: Partial<HiringDraft>) => onChange({ ...d, ...patch });
  const on = d.join_on || d.hours_on;
  return (
    <View style={{ gap: 12 }}>
      <SwitchRow title="Screen join requests" hint="Tells you whether each applicant meets the requirements below, or what is missing."
        value={d.join_on} onChange={(join_on) => set({ join_on, ...(join_on ? {} : { join_alone: false }) })} />
      <SwitchRow title="Review hour change requests" hint="When a member asks to work different hours."
        value={d.hours_on} onChange={(hours_on) => set({ hours_on, ...(hours_on ? {} : { hours_alone: false }) })} />

      {on && (
        <>
          <View style={s.badge}>
            <ShieldCheck size={14} color="#15803D" />
            <ThemedText style={s.badgeText}>It never declines anyone. Anyone who doesn&apos;t meet the requirements is left for your decision, with the reason.</ThemedText>
          </View>
          <View style={s.rule} />
          <ThemedText style={s.label}>Accepted working hours</ThemedText>
          <ThemedText style={s.hint}>Requests within these days and times are acceptable.</ThemedText>
          <WorkHoursEditor value={d.hours} onChange={(hours) => set({ hours })} />
          <Choice label="Minimum hours per week" options={WEEKLY} value={d.min_weekly_hours} text={weeklyLabel}
            onPick={(min_weekly_hours) => set({ min_weekly_hours })} />
        </>
      )}

      {d.join_on && (
        <>
          <View style={s.rule} />
          <ThemedText style={s.label}>Trades you are hiring for</ThemedText>
          <ThemedText style={s.hint}>Applicants need a verified skill in at least one of these.</ThemedText>
          <Trades chosen={d.trades} offered={teamTrades} onChange={(trades) => set({ trades })} />
          <Choice label="Minimum rating" options={RATINGS} value={d.min_rating} text={ratingLabel}
            onPick={(min_rating) => set({ min_rating })} />
          <Choice label="Jobs completed on Dodorez" options={JOBS} value={d.min_jobs} text={jobsLabel}
            onPick={(min_jobs) => set({ min_jobs })} />
          <ThemedText style={s.hint}>
            Also always required: verified ID, a clear background check, and no no-shows or late cancellations in the last 90 days.
          </ThemedText>
        </>
      )}

      {on && aloneAvailable && (
        <>
          <View style={s.rule} />
          <ThemedText style={s.label}>Automatic approvals</ThemedText>
          <ThemedText style={s.hint}>When off, it only notifies you and you decide. When on, it notifies you first and you can stop it.</ThemedText>
          {d.join_on && (
            <SwitchRow title="Add members who meet every requirement" hint="After one hour, and never overnight."
              value={d.join_alone} onChange={(join_alone) => set({ join_alone })} />
          )}
          {d.join_on && d.join_alone && (
            <Choice label="Maximum new members per 30 days" options={ADDS} value={d.max_adds} text={String}
              onPick={(max_adds) => set({ max_adds })} />
          )}
          {d.hours_on && (
            <SwitchRow title="Approve hour changes that fit" hint="After 10 minutes, if they don't conflict with a booked job."
              value={d.hours_alone} onChange={(hours_alone) => set({ hours_alone })} />
          )}
        </>
      )}
    </View>
  );
}

function Choice({ label, options, value, text, onPick }: {
  label: string; options: number[]; value: number; text: (n: number) => string; onPick: (n: number) => void;
}) {
  return (
    <>
      <ThemedText style={s.label}>{label}</ThemedText>
      <View style={s.chips}>
        {withValue(options, value).map((n) => <Chip key={n} label={text(n)} on={value === n} onPress={() => onPick(n)} />)}
      </View>
    </>
  );
}

/** The team's own trades first, and any other found by name. */
function Trades({ chosen, offered, onChange }: { chosen: string[]; offered: string[]; onChange: (next: string[]) => void }) {
  const [adding, setAdding] = useState(false);
  const [all, setAll] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (!adding || all) return;
    let live = true;
    setFailed(false);
    SkoFyApi.skills.professions().then((p) => { if (live) setAll(p); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [adding, all]);
  const shown = [...new Set([...offered, ...chosen])];
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? (all ?? []).filter((t) => t.toLowerCase().includes(q) && !chosen.includes(t)).slice(0, MATCHES_SHOWN) : [];
  }, [all, query, chosen]);
  const toggle = (t: string) => onChange(chosen.includes(t) ? chosen.filter((x) => x !== t) : [...chosen, t]);
  return (
    <>
      <View style={s.chips}>
        {shown.map((t) => <Chip key={t} label={t} on={chosen.includes(t)} onPress={() => toggle(t)} />)}
        {!adding && (
          <TouchableOpacity style={s.add} onPress={() => setAdding(true)} accessibilityRole="button">
            <Plus size={14} color="#374151" />
            <ThemedText style={s.addText}>{shown.length ? 'Another trade' : 'Choose a trade'}</ThemedText>
          </TouchableOpacity>
        )}
      </View>
      {adding && (
        <>
          <TextInput style={s.input} value={query} onChangeText={setQuery} placeholder="Search trades, e.g. Electrician"
            placeholderTextColor="#9CA3AF" autoCorrect={false} accessibilityLabel="Search trades" />
          {matches.length > 0 ? (
            <View style={s.chips}>
              {matches.map((t) => <Chip key={t} label={t} on={false} onPress={() => { toggle(t); setQuery(''); }} />)}
            </View>
          ) : failed ? (
            <TouchableOpacity onPress={() => { setAdding(false); }} accessibilityRole="button">
              <ThemedText style={s.hint}>Couldn&apos;t load the trades. Tap here, then try again.</ThemedText>
            </TouchableOpacity>
          ) : query.trim() && all ? <ThemedText style={s.hint}>No trade by that name.</ThemedText> : null}
        </>
      )}
    </>
  );
}

const s = StyleSheet.create({
  rule: { height: 1, backgroundColor: '#F3F4F6' },
  label: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsSemiBold, color: '#111827' },
  hint: { fontSize: 12, lineHeight: 17, fontFamily: Fonts.poppins, color: '#6B7280' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  add: {
    flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999,
    borderWidth: 1, borderStyle: 'dashed', borderColor: '#9CA3AF',
  },
  addText: { fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppinsSemiBold, color: '#374151' },
  input: {
    borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10,
    fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppins, color: '#111827', backgroundColor: '#F9FAFB',
  },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 8, borderRadius: 10, backgroundColor: '#F0FDF4' },
  badgeText: { flex: 1, fontSize: 11.5, lineHeight: 16, fontFamily: Fonts.poppinsMedium, color: '#166534' },
});
