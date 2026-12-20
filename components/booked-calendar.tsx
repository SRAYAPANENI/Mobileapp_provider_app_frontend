/**
 * Booked Slots as a month: the days with a booking marked, and the chosen
 * day's bookings listed under it — each one the same card as the list, so a
 * tap opens the job as it always does. The list view stays as it is; this is
 * the other way to look at the same jobs — and back through the ones that are
 * over, done, cancelled or given up, read a month at a time.
 */
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Calendar } from 'react-native-calendars';
import { CalendarDays } from 'lucide-react-native';
import { BookedHistoryCard } from '@/components/booked-history-card';
import { ThemedText } from '@/components/themed-text';
import { useBookedHistory } from '@/services/queries/jobs';
import type { BookedHistoryItem } from '@/services/api';
import { Fonts } from '@/constants/theme';

const BRAND = '#FFCE48';

type Booked = { id: string; startTime: number };

/** The phone's own date (not UTC): a 9 pm booking stays on its evening. */
export function localDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The day to open on: today if anything's booked then, else the next booked
 *  day, else the last one (all in the past), else today. */
function firstDay(days: string[], today: string): string {
  if (days.length === 0 || days.includes(today)) return today;
  return days.find(d => d > today) ?? days[days.length - 1];
}

type Colors = { card: string; text: string; textSecondary: string; textMuted: string; border: string };

export function BookedCalendar<T extends Booked>({ jobs, renderJob, colors, dark }: {
  jobs: T[];
  renderJob: (job: T, index: number) => React.ReactNode;
  colors: Colors;
  dark: boolean;
}) {
  const today = localDay(Date.now());
  const byDay = useMemo(() => {
    const map = new Map<string, T[]>();
    for (const job of [...jobs].sort((a, b) => a.startTime - b.startTime)) {
      const day = localDay(job.startTime);
      map.set(day, [...(map.get(day) ?? []), job]);
    }
    return map;
  }, [jobs]);
  const days = useMemo(() => [...byDay.keys()].sort(), [byDay]);
  const [picked, setPicked] = useState<string | null>(null);
  const selected = picked ?? firstDay(days, today);
  const onDay = byDay.get(selected) ?? [];

  // The month on screen, and the chosen day's: swiping on keeps the day listed.
  const [month, setMonth] = useState(selected.slice(0, 7));
  const shown = useBookedHistory(month);
  const chosen = useBookedHistory(selected.slice(0, 7));
  const past = useMemo(() => {
    const live = new Set(jobs.map(j => j.id));
    const map = new Map<string, Map<string, BookedHistoryItem>>();
    for (const item of [...(shown.data ?? []), ...(chosen.data ?? [])]) {
      if (live.has(item.job_id)) continue;
      const day = localDay(new Date(item.scheduled_at).getTime());
      if (!map.has(day)) map.set(day, new Map());
      map.get(day)!.set(item.job_id, item);
    }
    return map;
  }, [jobs, shown.data, chosen.data]);
  const pastOnDay = [...(past.get(selected)?.values() ?? [])]
    .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
  const total = onDay.length + pastOnDay.length;
  const reading = chosen.isPending;
  const failed = chosen.isError && !chosen.data ? chosen : shown.isError && !shown.data ? shown : null;

  const marked = useMemo(() => {
    const out: Record<string, any> = {};
    for (const day of past.keys()) out[day] = { marked: true, dotColor: '#9CA3AF' };
    for (const day of days) {
      out[day] = { marked: true, dotColor: day < today ? '#9CA3AF' : '#10B981' };
    }
    out[selected] = { ...(out[selected] ?? {}), selected: true, selectedColor: BRAND, selectedTextColor: '#000' };
    return out;
  }, [days, past, selected, today]);

  const title = new Date(`${selected}T12:00:00`).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });

  return (
    <View>
      <View style={[styles.calendarCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Calendar
          // Remounted on a theme change: the calendar reads its theme once.
          key={dark ? 'dark' : 'light'}
          current={selected}
          markedDates={marked}
          onDayPress={(day: { dateString: string }) => { setPicked(day.dateString); setMonth(day.dateString.slice(0, 7)); }}
          onMonthChange={(m: { dateString: string }) => setMonth(m.dateString.slice(0, 7))}
          enableSwipeMonths
          theme={{
            calendarBackground: colors.card,
            dayTextColor: colors.text,
            monthTextColor: colors.text,
            textSectionTitleColor: colors.textSecondary,
            textDisabledColor: colors.textMuted,
            todayTextColor: '#D97706',
            selectedDayBackgroundColor: BRAND,
            selectedDayTextColor: '#000',
            arrowColor: '#D97706',
            textMonthFontFamily: Fonts.poppinsBold,
            textDayHeaderFontFamily: Fonts.poppinsSemiBold,
            textDayFontFamily: Fonts.poppins,
          }}
        />
      </View>

      <View style={styles.dayHeader}>
        <ThemedText style={[styles.dayTitle, { color: colors.text }]}>{title}</ThemedText>
        <ThemedText style={[styles.dayCount, { color: colors.textSecondary }]}>
          {total > 0 ? (total === 1 ? '1 booking' : `${total} bookings`) : reading || failed ? '' : 'Nothing booked'}
        </ThemedText>
      </View>

      {failed && (
        <TouchableOpacity style={styles.empty} onPress={() => { void failed.refetch(); }} accessibilityRole="button">
          <ThemedText style={[styles.emptyText, { color: colors.textSecondary }]}>
            Couldn’t load your past bookings. Tap to try again.
          </ThemedText>
        </TouchableOpacity>
      )}
      {total === 0 && reading ? (
        <View style={styles.empty}><ActivityIndicator color={BRAND} /></View>
      ) : total === 0 ? failed ? null : (
        <View style={styles.empty}>
          <CalendarDays size={22} color={colors.textMuted} />
          <ThemedText style={[styles.emptyText, { color: colors.textMuted }]}>
            {days.length === 0 && past.size === 0 ? 'No bookings this month. Swipe back to see earlier ones.' : 'Pick a marked day to see its bookings.'}
          </ThemedText>
        </View>
      ) : (
        <>
          {onDay.map((job, i) => <React.Fragment key={job.id}>{renderJob(job, i)}</React.Fragment>)}
          {pastOnDay.map(item => <BookedHistoryCard key={item.job_id} item={item} colors={colors} />)}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  calendarCard: {
    marginTop: 4, borderRadius: 16, borderWidth: 1, overflow: 'hidden', paddingBottom: 6,
  },
  dayHeader: {
    flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between',
    paddingHorizontal: 4, paddingTop: 16, paddingBottom: 8,
  },
  dayTitle: { fontSize: 15, fontFamily: Fonts.poppinsBold, flexShrink: 1 },
  dayCount: { fontSize: 12, fontFamily: Fonts.poppinsSemiBold, marginLeft: 8 },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 28 },
  emptyText: { fontSize: 13, fontFamily: Fonts.poppins, textAlign: 'center' },
});
