import { Popup } from '@/components/popup';
import { TextInput } from '@/components/scaled-text';
import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { Sparkles } from 'lucide-react-native';
import React, { useState } from 'react';
import { ActivityIndicator, Platform, ScrollView, StyleSheet, Switch, TouchableOpacity, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** One line of the review: shown, and — when it has onChange — changed right there. */
export type ReviewRow = { label: string; note?: string } & (
  | { kind?: 'text'; value: string }
  | { kind: 'switch'; value: boolean; onChange: (v: boolean) => void }
  | { kind: 'money'; value: number | null; onChange: (v: number | null) => void; placeholder?: string }
  | { kind: 'choice'; value: string | number; options: { label: string; value: string | number }[]; onChange: (v: any) => void }
);

interface Props {
  visible: boolean;
  title: string;
  intro: string;
  rows: ReviewRow[];
  saveLabel?: string;
  /** Why it can't be saved as it stands (e.g. a range the wrong way round); null: fine. */
  problem?: string | null;
  onSave: () => Promise<void>;
  onClose: () => void;
}

const parse = (t: string) => {
  const n = Number(t.replace(/[^0-9.]/g, ''));
  return t.trim() && Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

// "Use recommended": everything it would set — the whole hands-off set-up — on
// one sheet, each value changeable right here. Nothing is saved until Save
// (spending and quote limits are never applied silently).
export function ReviewSheet({ visible, title, intro, rows, saveLabel = 'Save these', problem, onSave, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await onSave();
    } catch { /* the caller said why */ } finally {
      setSaving(false);
    }
  };
  return (
    <Popup closeOn={saving ? 'none' : 'back'} visible={visible} transparent animationType="slide"
      statusBarTranslucent navigationBarTranslucent onClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={s.overlay}>
        <View style={[s.sheet, { paddingBottom: Math.max(insets.bottom, Platform.OS === 'ios' ? 28 : 16) + 12 }]}>
          <View style={s.handle} />
          <View style={s.titleRow}>
            <Sparkles size={18} color="#B45309" />
            <ThemedText style={s.title}>{title}</ThemedText>
          </View>
          <ThemedText style={s.intro}>{intro}</ThemedText>
          <ScrollView style={{ maxHeight: 440 }} keyboardShouldPersistTaps="handled">
            {rows.map((r, i) => (
              <View key={r.label} style={[s.row, i < rows.length - 1 && s.rowLine]}>
                <View style={s.rowHead}>
                  <View style={{ flex: 1 }}>
                    <ThemedText style={s.label}>{r.label}</ThemedText>
                    {!!r.note && <ThemedText style={s.note}>{r.note}</ThemedText>}
                  </View>
                  {r.kind === 'switch' ? (
                    <Switch value={r.value} onValueChange={r.onChange} trackColor={{ false: '#D1D5DB', true: '#FFCE48' }}
                      thumbColor="#fff" accessibilityLabel={r.label} />
                  ) : r.kind === 'money' ? (
                    <MoneyBox value={r.value} onChange={r.onChange} placeholder={r.placeholder} label={r.label} />
                  ) : r.kind === 'choice' ? null : (
                    <ThemedText style={s.value}>{r.value}</ThemedText>
                  )}
                </View>
                {r.kind === 'choice' && (
                  <View style={s.chips}>
                    {r.options.map((o) => (
                      <TouchableOpacity key={String(o.value)} style={[s.chip, r.value === o.value && s.chipOn]}
                        onPress={() => r.onChange(o.value)} accessibilityRole="button" accessibilityState={{ selected: r.value === o.value }}>
                        <ThemedText style={[s.chipText, r.value === o.value && s.chipTextOn]}>{o.label}</ThemedText>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </View>
            ))}
          </ScrollView>
          {!!problem && <ThemedText style={s.problem}>{problem}</ThemedText>}
          <View style={s.buttons}>
            <TouchableOpacity style={s.secondary} onPress={onClose} disabled={saving} accessibilityRole="button">
              <ThemedText style={s.secondaryText}>Not now</ThemedText>
            </TouchableOpacity>
            <TouchableOpacity style={[s.primary, !!problem && { opacity: 0.5 }]} onPress={save} disabled={saving || !!problem}
              accessibilityRole="button">
              {saving ? <ActivityIndicator color="#111827" /> : <ThemedText style={s.primaryText}>{saveLabel}</ThemedText>}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Popup>
  );
}

function MoneyBox({ value, onChange, placeholder, label }: {
  value: number | null; onChange: (v: number | null) => void; placeholder?: string; label: string;
}) {
  const [text, setText] = useState(value == null ? '' : String(value));
  return (
    <View style={s.moneyBox}>
      <ThemedText style={s.dollar}>$</ThemedText>
      <TextInput style={s.moneyInput} value={text} keyboardType="decimal-pad" placeholder={placeholder ?? '—'}
        placeholderTextColor="#9CA3AF" accessibilityLabel={label}
        onChangeText={(t) => { setText(t); onChange(parse(t)); }} />
    </View>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 32, borderTopRightRadius: 32, paddingHorizontal: 24, paddingTop: 12, gap: 10 },
  handle: { width: 40, height: 4, backgroundColor: '#E5E7EB', borderRadius: 2, alignSelf: 'center', marginBottom: 8 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, fontSize: 18, lineHeight: 24, fontFamily: Fonts.poppinsBold, color: '#111827' },
  intro: { fontSize: 13, lineHeight: 19, fontFamily: Fonts.poppins, color: '#6B7280' },
  row: { paddingVertical: 10, gap: 8 },
  rowLine: { borderBottomWidth: 1, borderBottomColor: '#F3F4F6' },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  label: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsSemiBold, color: '#111827' },
  note: { fontSize: 11.5, lineHeight: 16, fontFamily: Fonts.poppins, color: '#6B7280' },
  value: { maxWidth: '45%', textAlign: 'right', fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#111827' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: '#E5E7EB', backgroundColor: '#FFFFFF' },
  chipOn: { backgroundColor: '#111827', borderColor: '#111827' },
  chipText: { fontSize: 12, lineHeight: 16, fontFamily: Fonts.poppinsSemiBold, color: '#374151' },
  chipTextOn: { color: '#FFFFFF' },
  moneyBox: {
    flexDirection: 'row', alignItems: 'center', width: 104, borderWidth: 1, borderColor: '#E5E7EB',
    borderRadius: 10, paddingHorizontal: 8, backgroundColor: '#F9FAFB',
  },
  dollar: { fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppinsSemiBold, color: '#6B7280' },
  moneyInput: { flex: 1, paddingVertical: 7, paddingHorizontal: 4, fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppinsSemiBold, color: '#111827' },
  problem: { fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppinsMedium, color: '#DC2626' },
  buttons: { flexDirection: 'row', gap: 10, marginTop: 6 },
  secondary: { flex: 1, paddingVertical: 13, borderRadius: 14, alignItems: 'center', backgroundColor: '#F3F4F6' },
  secondaryText: { fontSize: 14, lineHeight: 19, fontFamily: Fonts.poppinsSemiBold, color: '#374151' },
  primary: { flex: 1, paddingVertical: 13, borderRadius: 14, alignItems: 'center', backgroundColor: '#FFCE48' },
  primaryText: { fontSize: 14, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#111827' },
});
