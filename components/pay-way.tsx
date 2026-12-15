import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { CalendarDays, Clock, Moon, Search, Tag, Truck } from 'lucide-react-native';
import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';

// How a job (or a skill) is paid — one way per skill, set by Dodorez
// (skofy-backend app/domain/skill_pricing.py) — in the words a provider
// thinks in, so "go and look, then quote" never looks like "booked by the hour".
export type PayUnit = 'QUOTE' | 'HOUR' | 'VISIT' | 'NIGHT' | 'DAY' | 'TRIP';

export const PAY_WAY: Record<PayUnit, { label: string; hint: string; Icon: typeof Clock; tint: string; ink: string }> = {
  QUOTE: { label: 'Inspect & quote', hint: 'You go and look, then send your quote for the work. Your visit fee is paid when you’re hired.',
    Icon: Search, tint: '#EEF2FF', ink: '#3730A3' },
  HOUR: { label: 'Per hour', hint: 'Booked for set hours at your hourly price. The customer pays up front.',
    Icon: Clock, tint: '#ECFDF5', ink: '#065F46' },
  VISIT: { label: 'Set price', hint: 'One price per visit or session, from your rates. The customer pays up front.',
    Icon: Tag, tint: '#FFFBEB', ink: '#92400E' },
  NIGHT: { label: 'Per night', hint: 'A stay, priced per night from your rates. The customer pays up front.',
    Icon: Moon, tint: '#F5F3FF', ink: '#5B21B6' },
  DAY: { label: 'Per day', hint: 'Priced per day from your rates. The customer pays up front.',
    Icon: CalendarDays, tint: '#F5F3FF', ink: '#5B21B6' },
  TRIP: { label: 'Trip fare', hint: 'Your base fare plus your price per mile, worked out from the route.',
    Icon: Truck, tint: '#F0F9FF', ink: '#075985' },
};

/** A quote at the provider's place or online has no visit to make. */
export function payWayLabel(unit: PayUnit, venue?: string | null): string {
  return unit === 'QUOTE' && venue && venue !== 'CUSTOMER_PLACE' ? 'You quote' : PAY_WAY[unit].label;
}

export function payWayHint(unit: PayUnit, venue?: string | null): string {
  return unit === 'QUOTE' && venue && venue !== 'CUSTOMER_PLACE'
    ? 'You send your quote for the work. The customer accepts it before paying.' : PAY_WAY[unit].hint;
}

export const isPayUnit = (u: unknown): u is PayUnit => typeof u === 'string' && u in PAY_WAY;

/** A small chip naming how a job is paid. Nothing for an unknown way. */
export function PayWayChip({ unit, venue, style }: { unit?: string | null; venue?: string | null; style?: StyleProp<ViewStyle> }) {
  if (!isPayUnit(unit)) return null;
  const way = PAY_WAY[unit];
  return (
    <View style={[s.chip, { backgroundColor: way.tint }, style]} accessibilityLabel={`Paid: ${payWayLabel(unit, venue)}`}>
      <way.Icon size={12} color={way.ink} />
      <ThemedText style={[s.text, { color: way.ink }]}>{payWayLabel(unit, venue)}</ThemedText>
    </View>
  );
}

const s = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 5, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999 },
  text: { fontSize: 11.5, lineHeight: 16, fontFamily: Fonts.poppinsSemiBold },
});
