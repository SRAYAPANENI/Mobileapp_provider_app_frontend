import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { ProviderDayStop, SkoFyApi } from '@/services/api';
import { router } from 'expo-router';
import { AlertTriangle, CalendarCheck, Car, Globe } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';

const time = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;

const startOf = (offsetDays: number) => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return d;
};

// Your day (docs/AI_PROVIDER_AGENT_DESIGN.md §3): the jobs you're booked for,
// in order, the drive to each, when to leave, and which are too tight.
// Worked out by the code from distance — the app's navigation has the route.
export function AgentDay({ reloadKey }: { reloadKey: number }) {
  const [which, setWhich] = useState<0 | 1>(0);
  const [stops, setStops] = useState<ProviderDayStop[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setStops((await SkoFyApi.agent.day(startOf(which))).stops);
    } catch {
      setFailed(true);
      setStops((prev) => prev ?? []);
    }
  }, [which]);
  useEffect(() => { setStops(null); load(); }, [load, reloadKey]);

  return (
    <View style={{ gap: 12 }}>
      <View style={s.switch} accessibilityRole="tablist">
        {(['Today', 'Tomorrow'] as const).map((label, i) => (
          <TouchableOpacity key={label} style={[s.switchItem, which === i && s.switchOn]} onPress={() => setWhich(i as 0 | 1)}
            accessibilityRole="tab" accessibilityState={{ selected: which === i }}>
            <ThemedText style={[s.switchText, which === i && s.switchTextOn]}>{label}</ThemedText>
          </TouchableOpacity>
        ))}
      </View>

      {stops === null ? (
        <ActivityIndicator color="#FFCE48" style={{ marginTop: 24 }} />
      ) : failed && !stops.length ? (
        <ThemedText style={s.muted}>Couldn&apos;t load your day. Pull down to try again.</ThemedText>
      ) : !stops.length ? (
        <View style={s.empty}>
          <CalendarCheck size={28} color="#D1D5DB" />
          <ThemedText style={s.emptyTitle}>{which === 0 ? 'Nothing booked today' : 'Nothing booked tomorrow'}</ThemedText>
          <ThemedText style={s.muted}>Jobs you&apos;re hired for show here in order, with when to leave.</ThemedText>
        </View>
      ) : (
        stops.map((st, i) => (
          <View key={st.job_id}>
            {i > 0 && !st.online && st.drive_minutes > 0 && (
              <View style={s.drive}>
                <Car size={13} color="#6B7280" />
                <ThemedText style={s.driveText}>About {st.drive_minutes} min drive</ThemedText>
              </View>
            )}
            <TouchableOpacity style={[s.card, st.tight && s.cardTight]} accessibilityRole="button"
              onPress={() => router.push({ pathname: '/job-details', params: { id: st.job_id } } as any)}>
              <View style={s.timeCol}>
                <ThemedText style={s.time}>{time(st.starts_at) ?? 'Any time'}</ThemedText>
              </View>
              <View style={{ flex: 1, gap: 3 }}>
                <ThemedText style={s.title} numberOfLines={2}>{st.title}</ThemedText>
                <View style={s.metaRow}>
                  {st.online ? <Globe size={12} color="#6B7280" /> : null}
                  <ThemedText style={s.meta}>
                    {st.online ? 'Online' : [st.city, st.leave_by && `Leave by ${time(st.leave_by)}`].filter(Boolean).join(' · ') || 'On site'}
                  </ThemedText>
                </View>
                {st.tight && (
                  <View style={s.tightRow}>
                    <AlertTriangle size={13} color="#B45309" />
                    <ThemedText style={s.tightText}>
                      Tight: about {st.tight_minutes} min short after the job before. Let the customer know if you&apos;ll be late.
                    </ThemedText>
                  </View>
                )}
              </View>
            </TouchableOpacity>
          </View>
        ))
      )}
    </View>
  );
}

const s = StyleSheet.create({
  switch: { flexDirection: 'row', padding: 4, borderRadius: 14, backgroundColor: '#F3F4F6', gap: 4 },
  switchItem: { flex: 1, paddingVertical: 8, borderRadius: 10, alignItems: 'center' },
  switchOn: { backgroundColor: '#FFFFFF' },
  switchText: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsSemiBold, color: '#6B7280' },
  switchTextOn: { color: '#111827' },
  muted: { fontSize: 13, lineHeight: 19, fontFamily: Fonts.poppins, color: '#6B7280', textAlign: 'center' },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 32, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 16, lineHeight: 22, fontFamily: Fonts.poppinsBold, color: '#111827' },
  drive: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 22, paddingVertical: 6 },
  driveText: { fontSize: 12, lineHeight: 16, fontFamily: Fonts.poppins, color: '#6B7280' },
  card: {
    flexDirection: 'row', gap: 12, padding: 14, borderRadius: 16, backgroundColor: '#FFFFFF',
    borderWidth: 1, borderColor: '#E5E7EB',
  },
  cardTight: { borderColor: '#FCD34D', backgroundColor: '#FFFBEB' },
  timeCol: { minWidth: 64 },
  time: { fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#111827' },
  title: { fontSize: 14.5, lineHeight: 20, fontFamily: Fonts.poppinsSemiBold, color: '#111827' },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  meta: { fontSize: 12, lineHeight: 17, fontFamily: Fonts.poppins, color: '#6B7280' },
  tightRow: { flexDirection: 'row', gap: 6, marginTop: 4 },
  tightText: { flex: 1, fontSize: 12, lineHeight: 17, fontFamily: Fonts.poppinsMedium, color: '#92400E' },
});
