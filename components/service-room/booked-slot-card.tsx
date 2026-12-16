import { CalendarClock, Hourglass } from 'lucide-react-native';
import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';
import { showDialog } from '@/components/alert-host';
import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { SkoFyApi } from '@/services/api';
import { type EarlyStart, startsIn } from '@/services/slot-window';

// A booked visit (services/slot-window.ts): when it is, and when Navigate,
// "I'm here" and the code open — shown in their place, so nobody says "on the
// way" days early. Coming earlier is asked and agreed here: the provider asks,
// or answers the customer's ask; the trip opens from the agreed time.

const day = (ms: number) => new Date(ms).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayTime = (ms: number) => (new Date(ms).toDateString() === new Date().toDateString()
  ? `today at ${time(ms)}` : `${day(ms)}, ${time(ms)}`);

// Earlier than the booked time by at least this (the server's LEAST_EARLIER).
const LEAST_EARLIER_MS = 15 * 60 * 1000;

export function BookedSlotCard({ jobId, startsAt, opensAt, nobodyHome, early, onChanged }: {
  jobId: string;
  startsAt: number;
  /** When the trip opens, while it's still held back; null: it's open. */
  opensAt: number | null;
  nobodyHome: boolean;
  early: EarlyStart | null;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const sameDay = opensAt != null && new Date(opensAt).toDateString() === new Date().toDateString();
  const earlyAt = early ? new Date(early.start_at).getTime() : null;

  const run = async (call: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await call();
    } catch (err: any) {
      showDialog("Couldn't change the time", err?.message ?? 'Please try again.', [{ text: 'OK' }], { type: 'error' });
    } finally {
      setBusy(false);
      onChanged();
    }
  };

  const ask = (at: Date) => {
    setPicking(false);
    void run(() => SkoFyApi.jobs.askEarlyStart(jobId, at));
  };

  const callOff = () => showDialog(
    'Call off the earlier time?',
    `You'll come at the booked time, ${dayTime(startsAt)}. The customer is told.`,
    [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Call it off', style: 'destructive', onPress: () => void run(() => SkoFyApi.jobs.cancelEarlyStart(jobId)) },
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
      {opensAt != null && (
        <ThemedText style={s.body}>
          {`Navigate, "I'm here" and the customer's code open at ${time(opensAt)}${sameDay ? '' : ` on ${day(opensAt)}`}. `}
          Chat or call them any time before.
        </ThemedText>
      )}

      {nobodyHome ? (
        <ThemedText style={s.foot}>Nobody will be home, so come at the booked time.</ThemedText>
      ) : busy ? (
        <ActivityIndicator color="#2563EB" style={s.spinner} />
      ) : early?.status === 'ACCEPTED' && earlyAt != null ? (
        <View style={s.agreed}>
          <ThemedText style={s.agreedText}>The customer agreed: come for {dayTime(earlyAt)}.</ThemedText>
          {early.can_ask && (
            <TouchableOpacity onPress={callOff} style={s.link} accessibilityRole="button">
              <ThemedText style={s.linkText}>Call it off</ThemedText>
            </TouchableOpacity>
          )}
        </View>
      ) : early?.status === 'PENDING' && earlyAt != null && early.asked_by === 'CUSTOMER' ? (
        <View style={s.theirAsk}>
          <ThemedText style={s.theirAskText}>
            The customer asks you to come at {dayTime(earlyAt)} instead.
          </ThemedText>
          <View style={s.answerRow}>
            <TouchableOpacity
              style={[s.answer, s.decline]}
              accessibilityRole="button"
              onPress={() => void run(() => SkoFyApi.jobs.answerEarlyStart(jobId, false))}
            >
              <ThemedText style={s.declineText}>Keep booked time</ThemedText>
            </TouchableOpacity>
            <TouchableOpacity
              style={[s.answer, s.accept]}
              accessibilityRole="button"
              onPress={() => void run(() => SkoFyApi.jobs.answerEarlyStart(jobId, true))}
            >
              <ThemedText style={s.acceptText}>Accept</ThemedText>
            </TouchableOpacity>
          </View>
        </View>
      ) : early?.status === 'PENDING' && earlyAt != null ? (
        <View style={s.waiting}>
          <Hourglass size={15} color="#1E40AF" />
          <ThemedText style={s.waitingText}>
            You asked to come at {dayTime(earlyAt)} — waiting for the customer.
          </ThemedText>
          <TouchableOpacity
            onPress={() => void run(() => SkoFyApi.jobs.cancelEarlyStart(jobId))}
            style={s.link}
            accessibilityRole="button"
          >
            <ThemedText style={s.linkText}>Withdraw</ThemedText>
          </TouchableOpacity>
        </View>
      ) : opensAt != null && startsAt - LEAST_EARLIER_MS > Date.now() ? (
        <TouchableOpacity onPress={() => setPicking(true)} style={s.link} accessibilityRole="button">
          <ThemedText style={s.linkText}>Ask to come earlier</ThemedText>
        </TouchableOpacity>
      ) : null}

      <DateTimePickerModal
        isVisible={picking}
        mode="datetime"
        // Inside the range the picker allows, or it shows a time it won't take.
        date={new Date(Math.min(startsAt - LEAST_EARLIER_MS,
          Math.max(Date.now() + 30 * 60 * 1000, Math.min(startsAt - 60 * 60 * 1000, Date.now() + 3 * 3600 * 1000))))}
        minimumDate={new Date()}
        maximumDate={new Date(startsAt - LEAST_EARLIER_MS)}
        minuteInterval={15}
        onConfirm={ask}
        onCancel={() => setPicking(false)}
      />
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
  spinner: { alignSelf: 'flex-start', marginTop: 6 },
  link: { alignSelf: 'flex-start', paddingVertical: 6, marginTop: 2 },
  linkText: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsBold, color: '#2563EB', textDecorationLine: 'underline' },
  agreed: { marginTop: 4, borderTopWidth: 1, borderTopColor: '#BFDBFE', paddingTop: 8 },
  agreedText: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsSemiBold, color: '#166534' },
  waiting: { marginTop: 4, borderTopWidth: 1, borderTopColor: '#BFDBFE', paddingTop: 8, gap: 2 },
  waitingText: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppins, color: '#1E3A8A' },
  theirAsk: { marginTop: 6, backgroundColor: '#FFFFFF', borderRadius: 12, padding: 12, gap: 10, borderWidth: 1, borderColor: '#BFDBFE' },
  theirAskText: { fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppinsSemiBold, color: '#1E3A8A' },
  answerRow: { flexDirection: 'row', gap: 10 },
  answer: { flex: 1, borderRadius: 12, paddingVertical: 10, alignItems: 'center' },
  accept: { backgroundColor: '#2563EB' },
  acceptText: { fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#FFFFFF' },
  decline: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#93C5FD' },
  declineText: { fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppinsSemiBold, color: '#1E40AF' },
});
