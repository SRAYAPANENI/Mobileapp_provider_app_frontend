import { showDialog } from '@/components/alert-host';
import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { ProviderAgentJobView, SkoFyApi } from '@/services/api';
import { Timer } from 'lucide-react-native';
import { AgentOrb } from './agent-orb';
import { Countdown } from './countdown';
import React, { useEffect, useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { ApplyNoteSheet } from './apply-note-sheet';

interface Props {
  jobId: string;
  title: string;
  /** Only while they can still apply: not applied, not hired, the job open. */
  canApply: boolean;
  onApplied: () => void;
}

// The agent's view on this job (docs/AI_PROVIDER_AGENT_DESIGN.md §4): why it
// fits (or, on a direct request, why it may not), and its note for the
// customer, to apply with. Nothing shows if it hasn't looked at this job.
export function AgentJobView({ jobId, title, canApply, onApplied }: Props) {
  const [view, setView] = useState<ProviderAgentJobView | null>(null);
  const [name, setName] = useState('Rez');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.all([SkoFyApi.agent.pickFor(jobId), SkoFyApi.agent.settings()])
      .then(([v, s]) => { if (live) { setView(v); setName(s.name); } })
      .catch(() => {});
    return () => { live = false; };
  }, [jobId]);

  const stop = async () => {
    try {
      await SkoFyApi.agent.stopPick(jobId);
      setView((v) => (v ? { ...v, status: 'OPEN', act_at: null } : v));
    } catch (err: any) {
      showDialog('Too late to stop', err?.message ?? 'Please check your jobs.', undefined, { type: 'error' });
    }
  };

  if (!view) return null;
  // Hands-off: it applied for them — say so, and why.
  if (view.status === 'APPLIED' && view.by_rez) {
    return (
      <View style={s.card}>
        <View style={s.row}>
          <AgentOrb size={20} rings={false} name={name} />
          <ThemedText style={s.label}>{name} {view.direct ? 'accepted this for you' : 'applied for you'}</ThemedText>
        </View>
        <ThemedText style={s.why}>{view.why}</ThemedText>
      </View>
    );
  }
  if (view.status === 'QUEUED' && view.act_at && canApply) {
    return (
      <View style={s.card}>
        <View style={s.row}>
          <Timer size={16} color="#B45309" />
          <ThemedText style={[s.label, { flex: 1 }]}>
            {name} {view.direct ? 'accepts' : 'applies'} in <Countdown at={view.act_at} style={s.label} />
          </ThemedText>
          <TouchableOpacity style={s.stop} onPress={stop} accessibilityRole="button" accessibilityLabel={`Stop ${name}`}>
            <ThemedText style={s.stopText}>Stop</ThemedText>
          </TouchableOpacity>
        </View>
        <ThemedText style={s.why}>{view.why}</ThemedText>
      </View>
    );
  }
  if (view.status !== 'OPEN' || !canApply) return null;
  const fits = view.verdict === 'APPLY';
  return (
    <View style={[s.card, !fits && s.cardWarn]}>
      <View style={s.row}>
        <AgentOrb size={20} rings={false} name={name} mood={fits ? 'ready' : 'idle'} />
        <ThemedText style={s.label}>{name}{fits ? ' thinks this one fits' : ' has a concern'}</ThemedText>
      </View>
      <ThemedText style={s.why}>{view.why}</ThemedText>
      {!!view.note && fits && (
        <>
          <ThemedText style={s.note} numberOfLines={4}>“{view.note}”</ThemedText>
          <TouchableOpacity style={s.button} onPress={() => setOpen(true)} accessibilityRole="button">
            <ThemedText style={s.buttonText}>{view.direct ? 'Accept with this note' : 'Apply with this note'}</ThemedText>
          </TouchableOpacity>
        </>
      )}
      <ApplyNoteSheet
        jobId={open ? jobId : null}
        title={title}
        note={view.note}
        direct={view.direct}
        agentName={name}
        onApplied={() => { setOpen(false); setView({ ...view, status: 'APPLIED' }); onApplied(); }}
        onClose={() => setOpen(false)}
        onMessage={(kind, t, message, buttons) => showDialog(t, message,
          buttons?.map((b) => ({ text: b.text, onPress: b.onPress, style: b.variant === 'secondary' ? 'cancel' as const : undefined })),
          { type: kind })}
      />
    </View>
  );
}

const s = StyleSheet.create({
  card: { marginBottom: 12, padding: 14, borderRadius: 16, backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', gap: 8 },
  cardWarn: { backgroundColor: '#FFF7ED', borderColor: '#FED7AA' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  label: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#78350F' },
  why: { fontSize: 13, lineHeight: 19, fontFamily: Fonts.poppins, color: '#78350F' },
  note: { fontSize: 13, lineHeight: 19, fontFamily: Fonts.poppins, color: '#374151', fontStyle: 'italic' },
  button: { paddingVertical: 11, borderRadius: 12, alignItems: 'center', backgroundColor: '#FFCE48' },
  stop: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 10, backgroundColor: '#111827' },
  stopText: { fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppinsBold, color: '#FFFFFF' },
  buttonText: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#111827' },
});
