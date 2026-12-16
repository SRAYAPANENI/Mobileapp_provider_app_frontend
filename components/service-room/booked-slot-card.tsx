import { CalendarClock } from 'lucide-react-native';
import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { showDialog } from '@/components/alert-host';
import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { startsIn } from '@/services/slot-window';

// A booked visit before its trip opens (services/slot-window.ts): when it is,
// and when Navigate, "I'm here" and the code open — shown in their place, so
// nobody says "on the way" days early. "Start early" when the customer agreed.

const day = (ms: number) => new Date(ms).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function BookedSlotCard({ startsAt, opensAt, nobodyHome, onStartEarly }: {
  startsAt: number;
  opensAt: number;
  nobodyHome: boolean;
  onStartEarly: () => void;
}) {
  const sameDay = new Date(opensAt).toDateString() === new Date().toDateString();
  const confirm = () => showDialog(
    'Start early?',
    `The customer expects you at ${time(startsAt)} on ${day(startsAt)}. Only go earlier if they've agreed — `
      + "it tells them you're on the way.",
    [
      { text: 'Not yet', style: 'cancel' },
      { text: 'They agreed', onPress: onStartEarly },
    ],
    { type: 'warning' },
  );

  return (
    <View style={s.box} accessibilityRole="summary">
      <View style={s.head}>
        <CalendarClock size={18} color="#1E3A8A" />
        <ThemedText style={s.title}>Booked for {day(startsAt)}, {time(startsAt)}</ThemedText>
      </View>
      <ThemedText style={s.when}>Starts {startsIn(startsAt)}</ThemedText>
      <ThemedText style={s.body}>
        {`Navigate, "I'm here" and the customer's code open at ${time(opensAt)}${sameDay ? '' : ` on ${day(opensAt)}`}. `}
        Chat or call them any time before.
      </ThemedText>
      {nobodyHome ? (
        <ThemedText style={s.foot}>Nobody will be home, so come at the booked time.</ThemedText>
      ) : (
        <TouchableOpacity onPress={confirm} style={s.early} accessibilityRole="button">
          <ThemedText style={s.earlyText}>The customer agreed to earlier? Start early</ThemedText>
        </TouchableOpacity>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  box: { backgroundColor: '#EFF6FF', borderRadius: 16, padding: 14, gap: 6, borderWidth: 1, borderColor: '#BFDBFE', marginBottom: 14 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, fontSize: 15, lineHeight: 21, fontFamily: Fonts.poppinsBold, color: '#1E3A8A' },
  when: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsSemiBold, color: '#2563EB' },
  body: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppins, color: '#1E3A8A' },
  foot: { fontSize: 12.5, lineHeight: 18, fontFamily: Fonts.poppinsSemiBold, color: '#1E40AF', marginTop: 2 },
  early: { alignSelf: 'flex-start', paddingVertical: 6, marginTop: 2 },
  earlyText: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsBold, color: '#2563EB', textDecorationLine: 'underline' },
});
