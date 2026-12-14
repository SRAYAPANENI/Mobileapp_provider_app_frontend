import type { AlertButton } from '@/components/app-alert';
import { Popup } from '@/components/popup';
import { TextInput } from '@/components/scaled-text';
import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { useButtonRowFit } from '@/hooks/use-button-row-fit';
import { SkoFyApi } from '@/services/api';
import { resolveApplyGate } from '@/services/applyErrorGate';
import { openServiceRoom } from '@/services/service-room';
import { router } from 'expo-router';
import { AgentOrb } from './agent-orb';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const NOTE_MAX = 600;

interface Props {
  /** The job to apply for; null hides the sheet. */
  jobId: string | null;
  title: string;
  /** The note Rez wrote — theirs to change, or to clear. */
  note: string | null;
  agentName: string;
  direct?: boolean;
  onApplied: () => void;
  onClose: () => void;
  /** Shown by the screen, over everything (the sheet has closed by then). */
  onMessage: (kind: 'success' | 'error' | 'warning', title: string, message: string, buttons?: AlertButton[]) => void;
}

// Applying with the agent's note (docs/AI_PROVIDER_AGENT_DESIGN.md §2): the
// provider reads it, may change it, and sends it themselves. No price goes
// with it — the price is set after the inspection — and a note with contact
// details or an amount is refused by the server; the customer would see it.
export function ApplyNoteSheet({ jobId, title, note, agentName, direct, onApplied, onClose, onMessage }: Props) {
  const insets = useSafeAreaInsets();
  const fit = useButtonRowFit();
  const [text, setText] = useState(note ?? '');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (jobId) { setText(note ?? ''); setError(null); } }, [jobId, note]);

  const send = async () => {
    if (!jobId) return;
    setSending(true);
    setError(null);
    try {
      const result: any = await SkoFyApi.agent.applyWithNote(jobId, text.trim() || null);
      onApplied();
      if (result?.hired) {
        // A direct request accepted is a hire: straight to the job, as the job page does.
        openServiceRoom(jobId);
        return;
      }
      onMessage('success', direct ? 'Accepted' : 'Applied',
        direct ? "The customer's booking is yours." : 'The customer sees your application now.');
    } catch (err: any) {
      const gate = resolveApplyGate(err);
      if (gate) {
        onClose();
        onMessage('warning', gate.title, gate.message, [
          { text: 'Not Now', variant: 'secondary' },
          { text: gate.actionLabel, onPress: () => router.push({ pathname: '/(tabs)/profile', params: { section: 'verification' } } as any) },
        ]);
      } else {
        // Kept open with their words: a refused note is theirs to fix.
        setError(err?.message ?? 'Please try again.');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <Popup closeOn={sending ? 'none' : 'back'} visible={!!jobId} transparent animationType="slide"
      statusBarTranslucent navigationBarTranslucent onClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={s.overlay}>
        <View style={[s.sheet, { paddingBottom: Math.max(insets.bottom, Platform.OS === 'ios' ? 28 : 16) + 12 }]}>
          <View style={s.handle} />
          <ThemedText style={s.title} numberOfLines={2}>{direct ? 'Accept' : 'Apply for'} “{title}”</ThemedText>
          <View style={s.byRow}>
            <AgentOrb size={16} rings={false} name={agentName} />
            <ThemedText style={s.by}>
              {note ? `${agentName} wrote this note for the customer. Change it as you like.` : 'Add a short note for the customer, if you like.'}
            </ThemedText>
          </View>
          <TextInput
            style={s.input}
            value={text}
            onChangeText={(t) => { setText(t); setError(null); }}
            multiline
            maxLength={NOTE_MAX}
            placeholder="What you'd do, and how you work"
            placeholderTextColor="#9CA3AF"
            editable={!sending}
          />
          {!!error && <ThemedText style={s.error}>{error}</ThemedText>}
          <ThemedText style={s.hint}>No prices, phone numbers or emails — the price comes after you&apos;ve seen the job.</ThemedText>
          <View style={[s.row, fit.row]}>
            <TouchableOpacity style={[s.secondary, fit.button]} onPress={onClose} disabled={sending} accessibilityRole="button">
              <ThemedText onTextLayout={fit.onLabelLayout} style={s.secondaryText}>Not now</ThemedText>
            </TouchableOpacity>
            <TouchableOpacity style={[s.primary, fit.button]} onPress={send} disabled={sending} accessibilityRole="button">
              {sending ? <ActivityIndicator color="#111827" /> : (
                <ThemedText onTextLayout={fit.onLabelLayout} style={s.primaryText}>
                  {direct ? 'Accept' : text.trim() ? 'Apply with this note' : 'Apply'}
                </ThemedText>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Popup>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 32, borderTopRightRadius: 32, paddingHorizontal: 24, paddingTop: 12, gap: 10 },
  handle: { width: 40, height: 4, backgroundColor: '#E5E7EB', borderRadius: 2, alignSelf: 'center', marginBottom: 8 },
  title: { fontSize: 18, lineHeight: 24, fontFamily: Fonts.poppinsBold, color: '#111827' },
  byRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  by: { flex: 1, fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppins, color: '#92400E' },
  input: {
    minHeight: 110, maxHeight: 220, borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 14, padding: 12,
    fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppins, color: '#111827', textAlignVertical: 'top', backgroundColor: '#F9FAFB',
  },
  error: { fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppinsSemiBold, color: '#B91C1C' },
  hint: { fontSize: 11.5, lineHeight: 16, fontFamily: Fonts.poppins, color: '#6B7280' },
  row: { flexDirection: 'row', gap: 10, marginTop: 4 },
  secondary: { flex: 1, paddingVertical: 13, borderRadius: 14, alignItems: 'center', backgroundColor: '#F3F4F6' },
  secondaryText: { fontSize: 14, lineHeight: 19, fontFamily: Fonts.poppinsSemiBold, color: '#374151' },
  primary: { flex: 1, paddingVertical: 13, borderRadius: 14, alignItems: 'center', backgroundColor: '#FFCE48' },
  primaryText: { fontSize: 14, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#111827' },
});
