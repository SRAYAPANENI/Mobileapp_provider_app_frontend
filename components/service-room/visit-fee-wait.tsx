import { Hourglass } from 'lucide-react-native';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';

// Before the customer has paid the visiting fee: nothing to do at the door
// yet — the server refuses the code until it's paid. Shown in place of "I'm
// here" and the code, so the provider doesn't set off on an unpaid visit. The
// room re-reads the job, and a push says when it's paid ("visit_fee_paid").

export function VisitFeeWait({ fee, atYourPlace = false }: { fee?: number | null; atYourPlace?: boolean }) {
  const amount = fee ? ` $${Number(fee).toFixed(2)}` : '';
  return (
    <View style={s.box} accessibilityRole="summary">
      <View style={s.head}>
        <Hourglass size={18} color="#92400E" />
        <ThemedText style={s.title}>Waiting for the visiting fee</ThemedText>
      </View>
      <ThemedText style={s.body}>
        {atYourPlace
          ? `The customer hasn't paid the${amount} visiting fee yet. Once they do, they can come with their code — you'll get a notification.`
          : `The customer hasn't paid the${amount} visiting fee yet. Don't set off until it's paid — you'll get a notification, then ask for their code when you get there.`}
      </ThemedText>
    </View>
  );
}

const s = StyleSheet.create({
  box: { backgroundColor: '#FFFBEB', borderRadius: 16, padding: 14, gap: 6, borderWidth: 1, borderColor: '#FDE68A', marginBottom: 14 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 15, lineHeight: 21, fontFamily: Fonts.poppinsBold, color: '#92400E' },
  body: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppins, color: '#78350F' },
});
