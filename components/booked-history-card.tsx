import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import type { BookedHistoryItem } from '@/services/api';
import { router } from 'expo-router';
import { ChevronRight, Star } from 'lucide-react-native';
import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';

const OUTCOME: Record<BookedHistoryItem['outcome'], { label: string; color: string }> = {
  COMPLETED: { label: 'Completed', color: '#059669' },
  CANCELLED: { label: 'Cancelled', color: '#DC2626' },
  DISPUTED: { label: 'Under review', color: '#B45309' },
  EXPIRED: { label: 'Expired', color: '#6B7280' },
  RELEASED: { label: 'No longer yours', color: '#6B7280' },
};

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** A booking that's over, on the Booked Slots calendar: when, for whom, and
 * what became of it. A tap opens the job. */
export function BookedHistoryCard({ item, colors }: {
  item: BookedHistoryItem;
  colors: { card: string; text: string; textSecondary: string; textMuted: string; border: string };
}) {
  const { label, color } = OUTCOME[item.outcome] ?? { label: item.outcome, color: '#6B7280' };
  const who = [item.customer_name, item.business_name && `for ${item.business_name}`].filter(Boolean).join(' · ');
  return (
    <TouchableOpacity
      style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
      activeOpacity={0.75}
      onPress={() => router.push({ pathname: '/job-details', params: { id: item.job_id } } as any)}
      accessibilityRole="button"
      accessibilityLabel={`${item.title}, ${clock(item.scheduled_at)}, ${label}`}
    >
      <View style={{ flex: 1, gap: 3 }}>
        <View style={styles.top}>
          <ThemedText style={[styles.time, { color: colors.textSecondary }]}>{clock(item.scheduled_at)}</ThemedText>
          <View style={[styles.badge, { backgroundColor: `${color}1F` }]}>
            <ThemedText style={[styles.badgeText, { color }]}>{label}</ThemedText>
          </View>
        </View>
        <ThemedText style={[styles.title, { color: colors.text }]} numberOfLines={2}>{item.title}</ThemedText>
        {!!who && <ThemedText style={[styles.line, { color: colors.textSecondary }]} numberOfLines={1}>{who}</ThemedText>}
        {!!item.note && <ThemedText style={[styles.line, { color: colors.textSecondary }]} numberOfLines={4}>{item.note}</ThemedText>}
        {(item.final_amount != null || item.overall_rating != null) && (
          <View style={styles.facts}>
            {item.final_amount != null && (
              <ThemedText style={[styles.amount, { color: colors.text }]}>${item.final_amount.toLocaleString()}</ThemedText>
            )}
            {item.overall_rating != null && (
              <View style={styles.rating}>
                <Star size={13} color="#F59E0B" fill="#F59E0B" />
                <ThemedText style={[styles.line, { color: colors.textSecondary }]}>{item.overall_rating.toFixed(1)}</ThemedText>
              </View>
            )}
          </View>
        )}
      </View>
      <ChevronRight size={18} color={colors.textMuted} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 16, borderWidth: 1, padding: 14, marginBottom: 10 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  time: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsSemiBold },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  badgeText: { fontSize: 11, lineHeight: 15, fontFamily: Fonts.poppinsSemiBold },
  title: { fontSize: 15, lineHeight: 21, fontFamily: Fonts.poppinsSemiBold },
  line: { fontSize: 12, lineHeight: 17, fontFamily: Fonts.poppins },
  facts: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 2 },
  amount: { fontSize: 14, lineHeight: 19, fontFamily: Fonts.poppinsBold },
  rating: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
