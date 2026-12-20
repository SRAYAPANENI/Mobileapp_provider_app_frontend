import { CircleAlert, Info } from 'lucide-react-native';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, TextInput, TouchableOpacity, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { showDialog } from '@/components/alert-host';
import { Popup, PopupCard } from '@/components/popup';
import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { ProviderCancelPreview, SkoFyApi } from '@/services/api';
import { pauseChanged } from '@/services/queries/invalidate';

// Withdrawing from a hired job, with a reason the customer is told. Cancels
// THIS room's job — it used to cancel the dashboard's "active" job, which with
// more than one booked job could be a different one.
//
// What it does to their record is said before they confirm — above all when it
// pauses them from new jobs, and for how long (the server works it out with the
// rule the cancel itself uses).

const REASONS = [
  'Personal emergency',
  'Vehicle breakdown',
  "Can't reach the location",
  'Unexpected schedule conflict',
  'Customer not responding',
  'Other',
];

export function CancelJobSheet({ jobId, visible, title = 'Withdraw from Job', subtitle = 'The customer will be told why.', recordNote = 'This may affect your reliability score.', onClose, onCancelled }: {
  jobId: string;
  visible: boolean;
  title?: string;
  subtitle?: string;
  /** Said about their record if the server can't be asked. */
  recordNote?: string;
  onClose: () => void;
  onCancelled: () => void;
}) {
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollView>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [other, setOther] = useState('');
  const [cancelling, setCancelling] = useState(false);
  // undefined: being asked; null: couldn't be.
  const [effect, setEffect] = useState<ProviderCancelPreview | null | undefined>(undefined);
  useEffect(() => {
    if (!visible) return;
    let live = true;
    setEffect(undefined);
    SkoFyApi.jobs.providerCancelPreview(jobId)
      .then((e) => { if (live) setEffect(e ?? null); })
      .catch(() => { if (live) setEffect(null); });
    return () => { live = false; };
  }, [visible, jobId]);
  const pauses = !!effect?.pauses;
  const finalReason = reason === 'Other' ? other.trim() : reason;

  // The box for "Other" is last: kept in view as it appears and the keyboard opens.
  const showOther = () => { if (reason === 'Other') scroll.current?.scrollToEnd({ animated: true }); };

  const close = () => { setReason(null); setOther(''); onClose(); };

  const confirm = async () => {
    if (!finalReason || cancelling) return;
    setCancelling(true);
    try {
      await SkoFyApi.jobs.cancelJob(jobId, finalReason);
      setReason(null); setOther('');
      pauseChanged();   // the dashboard says so at once, if it paused them
      onCancelled();
    } catch (err: any) {
      showDialog('Cancel Failed', err?.message ?? 'Could not cancel this job. Please try again.', undefined, { type: 'error' });
    } finally {
      setCancelling(false);
    }
  };

  return (
    <Popup closeOn={cancelling ? 'none' : 'back'} statusBarTranslucent navigationBarTranslucent visible={visible} transparent animationType="fade" onClose={close}>
      <KeyboardAvoidingView style={st.backdrop} behavior="padding" automaticOffset>
      <View style={[st.overlay, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20 }]}>
        <PopupCard style={st.card}>
          {/* Scrolls on a small phone, or with the keyboard up; the buttons stay in view. */}
          <ScrollView ref={scroll} style={st.scroll} onLayout={showOther} onContentSizeChange={showOther} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <ThemedText style={st.title}>{title}</ThemedText>
          <ThemedText style={st.subtitle}>{subtitle}</ThemedText>
          <View style={[st.effect, pauses && st.effectPause]} accessibilityLiveRegion="polite">
            {effect === undefined ? <ActivityIndicator size="small" color="#6B7280" />
              : pauses ? <CircleAlert size={18} color="#B91C1C" /> : <Info size={18} color="#6B7280" />}
            <ThemedText style={[st.effectText, pauses && st.effectTextPause]}>
              {effect === undefined ? 'Checking what this does to your record…' : effect?.text ?? recordNote}
            </ThemedText>
          </View>
          <View style={{ gap: 8, marginTop: 16 }}>
            {REASONS.map((r) => (
              <TouchableOpacity key={r} style={[st.chip, reason === r && st.chipOn]} onPress={() => setReason(r)}>
                <ThemedText style={[st.chipText, reason === r && st.chipTextOn]}>{r}</ThemedText>
              </TouchableOpacity>
            ))}
          </View>
          {reason === 'Other' && (
            <TextInput
              style={st.otherInput}
              placeholder="Please describe the reason"
              placeholderTextColor="#9CA3AF"
              value={other}
              onChangeText={setOther}
              multiline
            />
          )}
          </ScrollView>
          <View style={{ flexDirection: 'row', gap: 12, marginTop: 20 }}>
            <TouchableOpacity style={st.secondaryBtn} onPress={close} disabled={cancelling}>
              <ThemedText style={st.secondaryBtnText}>Keep the job</ThemedText>
            </TouchableOpacity>
            <TouchableOpacity
              style={[st.primaryBtn, (!finalReason || cancelling) && { opacity: 0.5 }]}
              disabled={!finalReason || cancelling}
              onPress={confirm}
            >
              <ThemedText style={st.primaryBtnText}>{cancelling ? 'Cancelling...' : pauses ? 'Cancel anyway' : 'Confirm Cancel'}</ThemedText>
            </TouchableOpacity>
          </View>
        </PopupCard>
      </View>
      </KeyboardAvoidingView>
    </Popup>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  overlay: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20 },
  card: { backgroundColor: '#fff', borderRadius: 24, padding: 24, width: '100%', maxWidth: 400, maxHeight: '100%' },
  scroll: { flexGrow: 0, flexShrink: 1 },
  title: { fontSize: 18, lineHeight: 24, fontFamily: Fonts.poppinsBold, color: '#111827' },
  subtitle: { fontSize: 13, lineHeight: 19, fontFamily: Fonts.poppins, color: '#6B7280', marginTop: 4 },
  effect: {
    flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12, padding: 12, borderRadius: 14,
    backgroundColor: '#F9FAFB', borderWidth: 1, borderColor: '#E5E7EB',
  },
  effectPause: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  effectText: { flex: 1, fontSize: 13, lineHeight: 19, fontFamily: Fonts.poppins, color: '#374151' },
  effectTextPause: { fontFamily: Fonts.poppinsSemiBold, color: '#991B1B' },
  chip: { paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, borderWidth: 1.5, borderColor: '#E5E7EB', backgroundColor: '#F9FAFB' },
  chipOn: { borderColor: '#EF4444', backgroundColor: '#FEF2F2' },
  chipText: { fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppinsSemiBold, color: '#374151' },
  chipTextOn: { color: '#EF4444' },
  otherInput: {
    marginTop: 8, borderWidth: 1.5, borderColor: '#E5E7EB', borderRadius: 14, padding: 12, minHeight: 70,
    textAlignVertical: 'top', fontFamily: Fonts.poppins, fontSize: 14, color: '#111827',
  },
  secondaryBtn: { flex: 1, paddingVertical: 14, borderRadius: 16, backgroundColor: '#F3F4F6', alignItems: 'center' },
  secondaryBtnText: { fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#374151' },
  primaryBtn: { flex: 1, paddingVertical: 14, borderRadius: 16, backgroundColor: '#EF4444', alignItems: 'center' },
  primaryBtnText: { fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#fff' },
});
