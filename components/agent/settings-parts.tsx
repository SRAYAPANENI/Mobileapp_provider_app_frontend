import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import React from 'react';
import { StyleSheet, Switch, TouchableOpacity, View } from 'react-native';

// The pieces Rez's settings screens are built from (person and team).
export function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <View style={s.section}>
      <ThemedText style={s.sectionTitle}>{title}</ThemedText>
      {!!hint && <ThemedText style={s.hint}>{hint}</ThemedText>}
      {children}
    </View>
  );
}

export function SwitchRow({ title, hint, value, disabled, onChange }: {
  title: string; hint: string; value: boolean; disabled?: boolean; onChange: (v: boolean) => void;
}) {
  return (
    <View style={s.switchRow}>
      <View style={{ flex: 1 }}>
        <ThemedText style={s.switchTitle}>{title}</ThemedText>
        <ThemedText style={s.hint}>{hint}</ThemedText>
      </View>
      <Switch value={value} onValueChange={onChange} disabled={disabled} trackColor={{ false: '#D1D5DB', true: '#FFCE48' }}
        thumbColor="#fff" accessibilityLabel={title} />
    </View>
  );
}

export function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity style={[s.chip, on && s.chipOn]} onPress={onPress} accessibilityRole="button"
      accessibilityState={{ selected: on }}>
      <ThemedText style={[s.chipText, on && s.chipTextOn]}>{label}</ThemedText>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  section: { padding: 16, borderRadius: 18, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5E7EB', gap: 8 },
  sectionTitle: { fontSize: 14.5, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#111827' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  switchTitle: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsSemiBold, color: '#111827' },
  hint: { fontSize: 12, lineHeight: 17, fontFamily: Fonts.poppins, color: '#6B7280' },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: '#E5E7EB', backgroundColor: '#FFFFFF' },
  chipOn: { backgroundColor: '#111827', borderColor: '#111827' },
  chipText: { fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppinsSemiBold, color: '#374151' },
  chipTextOn: { color: '#FFFFFF' },
});
