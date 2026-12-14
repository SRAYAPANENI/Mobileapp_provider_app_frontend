import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { AgentOutcome, AgentOutcomes, SkoFyApi } from '@/services/api';
import { router } from 'expo-router';
import { CheckCircle2, Clock3, Lightbulb, XCircle } from 'lucide-react-native';
import { AgentOrb } from './agent-orb';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';

const TONE: Record<AgentOutcome['result'], { color: string; bg: string; icon: 'won' | 'lost' | 'wait' }> = {
  HIRED: { color: '#15803D', bg: '#F0FDF4', icon: 'won' },
  WAITING: { color: '#B45309', bg: '#FFFBEB', icon: 'wait' },
  OTHER_HIRED: { color: '#B91C1C', bg: '#FEF2F2', icon: 'lost' },
  TURNED_DOWN: { color: '#B91C1C', bg: '#FEF2F2', icon: 'lost' },
  WITHDRAWN: { color: '#6B7280', bg: '#F3F4F6', icon: 'lost' },
  NOBODY_HIRED: { color: '#6B7280', bg: '#F3F4F6', icon: 'lost' },
};

interface Props {
  agentName: string;
  /** The team's results instead of their own. */
  team?: boolean;
  reloadKey?: number;
}

// Why applications worked or didn't, and what to change (docs/AI_PROVIDER_AGENT_DESIGN.md §9).
// Counted from what the customer saw; another provider's figures are never shown.
export function AgentOutcomesView({ agentName, team, reloadKey }: Props) {
  const [data, setData] = useState<AgentOutcomes | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    try {
      setData(await (team ? SkoFyApi.teamAgent.outcomes() : SkoFyApi.agent.outcomes()));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [team]);
  useEffect(() => { load(); }, [load, reloadKey]);

  if (!data) {
    return (
      <View style={s.empty}>
        {failed ? (
          <TouchableOpacity onPress={load}><ThemedText style={s.emptyText}>Couldn&apos;t load. Tap to try again.</ThemedText></TouchableOpacity>
        ) : <ActivityIndicator color="#FFCE48" />}
      </View>
    );
  }
  const { summary, tips, applications } = data;
  if (!applications.length) {
    return (
      <View style={s.empty}>
        <AgentOrb size={44} rings={false} name={agentName} />
        <ThemedText style={s.emptyTitle}>No applications in the last 30 days</ThemedText>
        <ThemedText style={s.emptyText}>
          Once {team ? 'the team applies' : 'you apply'}, {agentName} shows what happened to each one and why.
        </ThemedText>
      </View>
    );
  }
  const rate = summary.hired + summary.lost ? Math.round((summary.hired / (summary.hired + summary.lost)) * 100) : null;

  return (
    <View style={{ gap: 12 }}>
      <View style={s.stats}>
        <Stat label="Applied" value={summary.applied} />
        <Stat label="Hired" value={summary.hired} tone="#15803D" />
        <Stat label="Lost" value={summary.lost} tone="#B91C1C" />
        <Stat label="Win rate" value={rate == null ? '–' : `${rate}%`} />
      </View>
      <ThemedText style={s.period}>Last 30 days</ThemedText>

      {tips.length > 0 && (
        <View style={s.tips}>
          <View style={s.tipsHead}>
            <Lightbulb size={16} color="#B45309" />
            <ThemedText style={s.tipsTitle}>What would help most</ThemedText>
          </View>
          {tips.map((t) => (
            <View key={t.reason} style={s.tip}>
              <ThemedText style={s.tipText}>{t.text}</ThemedText>
              <ThemedText style={s.tipCount}>Came up {t.times} of {t.out_of} times</ThemedText>
            </View>
          ))}
        </View>
      )}

      {applications.map((a) => {
        const tone = TONE[a.result];
        return (
          <TouchableOpacity key={a.job_id} style={s.card} accessibilityRole="button"
            onPress={() => router.push({ pathname: '/job-details', params: { id: a.job_id } } as any)}>
            <View style={s.cardHead}>
              <View style={{ flex: 1 }}>
                <ThemedText style={s.title} numberOfLines={1}>{a.title}</ThemedText>
                <ThemedText style={s.meta}>
                  {a.skill_name}{a.worker_name ? ` · ${a.worker_name}` : ''} · {new Date(a.applied_at).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                </ThemedText>
              </View>
              <View style={[s.pill, { backgroundColor: tone.bg }]}>
                {tone.icon === 'won' ? <CheckCircle2 size={12} color={tone.color} />
                  : tone.icon === 'wait' ? <Clock3 size={12} color={tone.color} /> : <XCircle size={12} color={tone.color} />}
                <ThemedText style={[s.pillText, { color: tone.color }]}>{a.headline}</ThemedText>
              </View>
            </View>
            {(a.by_rez || a.rez_suggested) && (
              <View style={s.why}>
                <AgentOrb size={15} rings={false} name={agentName} />
                <ThemedText style={s.whyText}>
                  <ThemedText style={s.whyLead}>{a.by_rez ? `${agentName} applied: ` : `${agentName} suggested it: `}</ThemedText>
                  {a.rez_why ?? 'it fit your skills and day.'}
                </ThemedText>
              </View>
            )}
            {a.reasons.length > 0 && (
              <View style={{ gap: 4 }}>
                <ThemedText style={s.reasonsHead}>{a.result === 'HIRED' ? 'About the quote' : 'Why it may not have worked'}</ThemedText>
                {a.reasons.map((r) => <ThemedText key={r.code} style={s.reason}>• {r.text}</ThemedText>)}
              </View>
            )}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

function Stat({ label, value, tone }: { label: string; value: number | string; tone?: string }) {
  return (
    <View style={s.stat}>
      <ThemedText style={[s.statValue, tone ? { color: tone } : null]}>{value}</ThemedText>
      <ThemedText style={s.statLabel}>{label}</ThemedText>
    </View>
  );
}

const s = StyleSheet.create({
  empty: { alignItems: 'center', gap: 8, paddingVertical: 36, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 16, lineHeight: 22, fontFamily: Fonts.poppinsBold, color: '#111827', textAlign: 'center' },
  emptyText: { fontSize: 13, lineHeight: 19, fontFamily: Fonts.poppins, color: '#6B7280', textAlign: 'center' },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, paddingVertical: 12, borderRadius: 16, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5E7EB', alignItems: 'center' },
  statValue: { fontSize: 18, lineHeight: 24, fontFamily: Fonts.poppinsBold, color: '#111827' },
  statLabel: { fontSize: 11, lineHeight: 15, fontFamily: Fonts.poppins, color: '#6B7280' },
  period: { fontSize: 11.5, lineHeight: 15, fontFamily: Fonts.poppins, color: '#9CA3AF', textAlign: 'right', marginTop: -6 },
  tips: { padding: 14, borderRadius: 18, backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', gap: 10 },
  tipsHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tipsTitle: { fontSize: 14, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#78350F' },
  tip: { gap: 2 },
  tipText: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsMedium, color: '#111827' },
  tipCount: { fontSize: 11.5, lineHeight: 15, fontFamily: Fonts.poppins, color: '#92400E' },
  card: { padding: 14, borderRadius: 18, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5E7EB', gap: 10 },
  cardHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  title: { fontSize: 14.5, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#111827' },
  meta: { fontSize: 12, lineHeight: 16, fontFamily: Fonts.poppins, color: '#6B7280' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, maxWidth: '50%' },
  pillText: { fontSize: 11, lineHeight: 15, fontFamily: Fonts.poppinsSemiBold },
  why: { flexDirection: 'row', gap: 6, padding: 10, borderRadius: 12, backgroundColor: '#FFFBEB' },
  whyText: { flex: 1, fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppins, color: '#78350F' },
  whyLead: { fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppinsSemiBold, color: '#78350F' },
  reasonsHead: { fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppinsSemiBold, color: '#374151' },
  reason: { fontSize: 12.5, lineHeight: 18, fontFamily: Fonts.poppins, color: '#4B5563' },
});
