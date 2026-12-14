import { showDialog } from '@/components/alert-host';
import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { ProviderAgentJobView, SkoFyApi } from '@/services/api';
import { Sparkles } from 'lucide-react-native';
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

  if (!view || view.status !== 'OPEN' || !canApply) return null;
  const fits = view.verdict === 'APPLY';
  return (
    <View style={[s.card, !fits && s.cardWarn]}>
      <View style={s.row}>
        <Sparkles size={16} color="#B45309" />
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
  buttonText: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#111827' },
});
