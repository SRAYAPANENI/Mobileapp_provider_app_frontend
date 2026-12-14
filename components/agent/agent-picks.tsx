import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { ProviderAgentPick } from '@/services/api';
import { router } from 'expo-router';
import { Countdown } from '@/components/agent/countdown';
import { Clock, Globe, MapPin, Timer, UserCheck } from 'lucide-react-native';
import { AgentOrb } from './agent-orb';
import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';

interface Props {
  picks: ProviderAgentPick[];
  agentName: string;
  enabled: boolean;
  busy: string | null;
  onApply: (pick: ProviderAgentPick) => void;
  onDismiss: (pick: ProviderAgentPick) => void;
  onDecline: (pick: ProviderAgentPick) => void;
  /** Hands-off: stop it acting on a queued pick (it stays theirs). */
  onStop?: (pick: ProviderAgentPick) => void;
}

const when = (iso: string | null) => {
  if (!iso) return 'Any time';
  const d = new Date(iso);
  const today = new Date();
  const tomorrow = new Date(); tomorrow.setDate(today.getDate() + 1);
  const day = d.toDateString() === today.toDateString() ? 'Today'
    : d.toDateString() === tomorrow.toDateString() ? 'Tomorrow'
      : d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  return `${day}, ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
};

// What the agent found (docs/AI_PROVIDER_AGENT_DESIGN.md §1): jobs worth
// applying for, with why; direct requests first, with its view either way.
// Nothing is sent until the provider taps.
export function AgentPicks({ picks, agentName, enabled, busy, onApply, onDismiss, onDecline, onStop }: Props) {
  if (!picks.length) {
    return (
      <View style={s.empty}>
        <AgentOrb size={44} rings={false} name={agentName} mood={enabled ? 'idle' : 'off'} />
        <ThemedText style={s.emptyTitle}>{enabled ? 'Nothing waiting' : `${agentName} is off`}</ThemedText>
        <ThemedText style={s.emptyText}>
          {enabled
            ? `When a new job fits your skills, distance and day, ${agentName} puts it here and lets you know.`
            : `Turn ${agentName} on and it watches new jobs for you, while you work.`}
        </ThemedText>
      </View>
    );
  }
  return (
    <View style={{ gap: 12 }}>
      {picks.map((p) => {
        const fits = p.verdict === 'APPLY';
        return (
          <View key={p.job_id} style={[s.card, p.direct && s.directCard]}>
            {p.direct && (
              <View style={s.directBadge}>
                <UserCheck size={12} color="#1D4ED8" />
                <ThemedText style={s.directText}>Asked for you</ThemedText>
              </View>
            )}
            <TouchableOpacity onPress={() => router.push({ pathname: '/job-details', params: { id: p.job_id } } as any)}
              accessibilityRole="button" accessibilityLabel={`Open ${p.title}`}>
              <ThemedText style={s.title} numberOfLines={2}>{p.title}</ThemedText>
              <View style={s.metaRow}>
                <ThemedText style={s.meta}>{p.skill_name}</ThemedText>
                <View style={s.dot} />
                <Clock size={12} color="#6B7280" />
                <ThemedText style={s.meta}>{when(p.scheduled_at)}</ThemedText>
                <View style={s.dot} />
                {p.online ? <Globe size={12} color="#6B7280" /> : <MapPin size={12} color="#6B7280" />}
                <ThemedText style={s.meta}>
                  {p.online ? 'Online' : p.distance_km != null ? `${p.distance_km} km` : p.city ?? 'Nearby'}
                </ThemedText>
              </View>
            </TouchableOpacity>
            <View style={s.why}>
              <AgentOrb size={16} rings={false} name={agentName} mood={p.status === 'QUEUED' ? 'working' : 'idle'} />
              <ThemedText style={s.whyText}>{p.why}</ThemedText>
            </View>
            {!!p.note && <ThemedText style={s.note} numberOfLines={3}>“{p.note}”</ThemedText>}
            {p.status === 'QUEUED' && p.act_at ? (
              <View style={s.queued}>
                <Timer size={16} color="#111827" />
                <View style={{ flex: 1 }}>
                  <ThemedText style={s.queuedTitle}>
                    {p.direct ? `${agentName} takes this request in ` : `${agentName} applies in `}
                    <Countdown at={p.act_at} style={s.queuedTitle} />
                  </ThemedText>
                  <ThemedText style={s.queuedHint}>Hands-off is on. Stop it and the choice is yours again.</ThemedText>
                </View>
                <TouchableOpacity style={s.stop} disabled={busy === p.job_id} onPress={() => onStop?.(p)}
                  accessibilityRole="button" accessibilityLabel={`Stop ${agentName}`}>
                  <ThemedText style={s.stopText}>Stop</ThemedText>
                </TouchableOpacity>
              </View>
            ) : (
            <View style={s.row}>
              <TouchableOpacity style={s.secondary} disabled={busy === p.job_id} accessibilityRole="button"
                onPress={() => (p.direct ? onDecline(p) : onDismiss(p))}>
                <ThemedText style={s.secondaryText}>{p.direct ? 'Decline' : 'Not for me'}</ThemedText>
              </TouchableOpacity>
              <TouchableOpacity style={[s.primary, !fits && s.primaryQuiet]} disabled={busy === p.job_id}
                accessibilityRole="button" onPress={() => onApply(p)}>
                <ThemedText style={s.primaryText}>{p.direct ? 'Accept' : p.note ? 'Apply with note' : 'Apply'}</ThemedText>
              </TouchableOpacity>
            </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  empty: { alignItems: 'center', gap: 8, paddingVertical: 36, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 16, lineHeight: 22, fontFamily: Fonts.poppinsBold, color: '#111827' },
  emptyText: { fontSize: 13, lineHeight: 19, fontFamily: Fonts.poppins, color: '#6B7280', textAlign: 'center' },
  card: { padding: 16, borderRadius: 18, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5E7EB', gap: 10 },
  directCard: { borderColor: '#BFDBFE' },
  directBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start',
    paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: '#EFF6FF',
  },
  directText: { fontSize: 11, lineHeight: 15, fontFamily: Fonts.poppinsSemiBold, color: '#1D4ED8' },
  title: { fontSize: 15.5, lineHeight: 21, fontFamily: Fonts.poppinsBold, color: '#111827' },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5, marginTop: 4 },
  meta: { fontSize: 12, lineHeight: 16, fontFamily: Fonts.poppins, color: '#6B7280' },
  dot: { width: 3, height: 3, borderRadius: 2, backgroundColor: '#D1D5DB' },
  why: { flexDirection: 'row', gap: 6, padding: 10, borderRadius: 12, backgroundColor: '#FFFBEB' },
  whyText: { flex: 1, fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsMedium, color: '#78350F' },
  note: { fontSize: 13, lineHeight: 19, fontFamily: Fonts.poppins, color: '#374151', fontStyle: 'italic' },
  row: { flexDirection: 'row', gap: 10 },
  secondary: { flex: 1, paddingVertical: 11, borderRadius: 12, alignItems: 'center', backgroundColor: '#F3F4F6' },
  secondaryText: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsSemiBold, color: '#374151' },
  primary: { flex: 1, paddingVertical: 11, borderRadius: 12, alignItems: 'center', backgroundColor: '#FFCE48' },
  primaryQuiet: { backgroundColor: '#F3F4F6' },
  queued: {
    flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14,
    backgroundColor: '#FFF7D6', borderWidth: 1, borderColor: '#FDE68A',
  },
  queuedTitle: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#111827' },
  queuedHint: { fontSize: 11.5, lineHeight: 16, fontFamily: Fonts.poppins, color: '#6B7280' },
  stop: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 12, backgroundColor: '#111827' },
  stopText: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsBold, color: '#FFFFFF' },
  primaryText: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#111827' },
});
