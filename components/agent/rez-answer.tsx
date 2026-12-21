import { AgentOrb } from '@/components/agent/agent-orb';
import { Countdown } from '@/components/agent/countdown';
import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { RezAnswer } from '@/services/api';
import { Timer } from 'lucide-react-native';
import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';

// What Team Rez makes of a request to join or a member's new hours, for the
// owner who answers it (docs/AI_PROVIDER_AGENT_DESIGN.md §12). When it's about
// to accept by itself: when, and Stop.
export function RezAnswerCard({ answer, busy, onStop }: { answer: RezAnswer; busy?: boolean; onStop: () => void }) {
  const queued = answer.status === 'QUEUED' && !!answer.act_at;
  const joining = answer.kind === 'JOIN';
  return (
    <View style={[s.card, answer.fits && s.fits]}>
      <View style={s.head}>
        <AgentOrb size={18} rings={false} name="Team Rez" mood={queued ? 'working' : 'idle'} />
        <ThemedText style={s.title}>
          {answer.fits ? (joining ? 'Meets everything you set' : 'Inside the hours you set') : 'Outside what you set'}
        </ThemedText>
      </View>
      {answer.reasons.map((r) => (
        <View key={r} style={s.reason}>
          <ThemedText style={s.text}>•</ThemedText>
          <ThemedText style={[s.text, { flex: 1 }]}>{r}</ThemedText>
        </View>
      ))}
      {!!answer.note && <ThemedText style={s.text}>{answer.note}</ThemedText>}
      {queued && (
        <View style={s.queued}>
          <Timer size={16} color="#111827" />
          <ThemedText style={s.queuedText}>
            {joining ? 'Team Rez adds them' : 'Team Rez agrees them'} · <Countdown at={answer.act_at!} style={s.queuedText} />
          </ThemedText>
          <TouchableOpacity style={[s.stop, busy && { opacity: 0.5 }]} onPress={onStop} disabled={busy} accessibilityRole="button"
            accessibilityLabel="Stop Team Rez accepting this">
            <ThemedText style={s.stopText}>Stop</ThemedText>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: { gap: 6, padding: 12, borderRadius: 14, backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A' },
  fits: { backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { flex: 1, fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#111827' },
  reason: { flexDirection: 'row', gap: 6 },
  text: { fontSize: 12.5, lineHeight: 18, fontFamily: Fonts.poppins, color: '#374151' },
  queued: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  queuedText: { flexShrink: 1, flexGrow: 1, fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsBold, color: '#111827' },
  stop: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 12, backgroundColor: '#111827' },
  stopText: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsBold, color: '#FFFFFF' },
});
