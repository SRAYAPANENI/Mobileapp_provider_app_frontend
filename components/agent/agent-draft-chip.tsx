import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { ProviderAgentDraft, SkoFyApi } from '@/services/api';
import { X } from 'lucide-react-native';
import { AgentOrb } from './agent-orb';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';

/** The draft for this chat: loaded on opening, replaced by the socket's
 * `agent_draft`, gone once anyone writes. */
export function useAgentDraft(jobId: string | undefined) {
  const [draft, setDraft] = useState<ProviderAgentDraft | null>(null);
  const [name, setName] = useState('Rez');
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    if (!jobId) return;
    SkoFyApi.agent.draftFor(jobId).then((d) => { if (live.current) setDraft(d); }).catch(() => {});
    SkoFyApi.agent.settings().then((s) => { if (live.current) setName(s.name); }).catch(() => {});
    return () => { live.current = false; };
  }, [jobId]);

  /** From the chat's socket: true if it was the agent's. */
  const onSocket = useCallback((data: any): boolean => {
    if (data?.type === 'agent_draft' && data.payload?.job_id === jobId) {
      setDraft({ message_id: data.payload.message_id, text: data.payload.text });
      return true;
    }
    // Someone wrote: a draft for an older message no longer answers it.
    if (data?.type === 'chat_message' && data.payload?.message_type !== 'SYSTEM') setDraft(null);
    return false;
  }, [jobId]);

  const current = useRef(draft);
  current.current = draft;
  /** Used (put in the box) or not wanted: either way it goes, and the server hears which. */
  const resolve = useCallback((used: boolean) => {
    const d = current.current;
    if (!d) return;
    setDraft(null);
    SkoFyApi.agent.resolveDraft(d.message_id, used).catch(() => {});
  }, []);

  return { draft, name, onSocket, resolve };
}

// The agent's draft reply (docs/AI_PROVIDER_AGENT_DESIGN.md §1): "Use" puts
// it in the box to read and change; the provider sends it. Never sent alone.
export function AgentDraftChip({ draft, name, onUse, onDismiss }: {
  draft: ProviderAgentDraft; name: string; onUse: () => void; onDismiss: () => void;
}) {
  return (
    <View style={s.wrap}>
      <TouchableOpacity style={s.body} onPress={onUse} accessibilityRole="button"
        accessibilityLabel={`Use ${name}'s suggested reply: ${draft.text}`}>
        <View style={s.row}>
          <AgentOrb size={16} rings={false} name={name} />
          <ThemedText style={s.label}>{name} suggests</ThemedText>
          <ThemedText style={s.use}>Use</ThemedText>
        </View>
        <ThemedText style={s.text} numberOfLines={3}>{draft.text}</ThemedText>
      </TouchableOpacity>
      <TouchableOpacity style={s.close} onPress={onDismiss} hitSlop={8} accessibilityRole="button" accessibilityLabel="Dismiss the suggestion">
        <X size={14} color="#92400E" />
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginHorizontal: 12, marginBottom: 6,
    padding: 10, borderRadius: 14, backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A',
  },
  body: { flex: 1, gap: 3 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  label: { flex: 1, fontSize: 11.5, lineHeight: 15, fontFamily: Fonts.poppinsSemiBold, color: '#92400E' },
  use: { fontSize: 12, lineHeight: 16, fontFamily: Fonts.poppinsBold, color: '#B45309' },
  text: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppins, color: '#111827' },
  close: { padding: 2 },
});
