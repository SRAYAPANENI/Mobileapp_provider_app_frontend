import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { SkoFyApi } from '@/services/api';
import { router, useFocusEffect } from 'expo-router';
import { ChevronRight, Sparkles } from 'lucide-react-native';
import React, { useCallback, useState } from 'react';
import { StyleProp, StyleSheet, TouchableOpacity, View, ViewStyle } from 'react-native';

type State = { name: string; enabled: boolean; available: boolean; picks: number; paused: boolean; picksOn: boolean };

// The way to the provider's agent from home (docs/AI_PROVIDER_AGENT_DESIGN.md
// §4): how many jobs it picked, or an offer to turn it on. Hidden if it
// can't load — home never waits on it.
export function AgentHomeCard({ reloadKey, style }: { reloadKey?: number; style?: StyleProp<ViewStyle> }) {
  const [state, setState] = useState<State | null>(null);

  const load = useCallback(async () => {
    try {
      const settings = await SkoFyApi.agent.settings();
      const picks = settings.enabled ? (await SkoFyApi.agent.picks()).length : 0;
      setState({ name: settings.name, enabled: settings.enabled, available: settings.available, picks,
        paused: !!settings.paused_until, picksOn: settings.picks_on ?? true });
    } catch {
      setState(null);
    }
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useFocusEffect(useCallback(() => { load(); }, [load, reloadKey]));

  if (!state || !state.available) return null;
  const { name, enabled, picks, paused, picksOn } = state;
  const found = `${picks} job${picks === 1 ? '' : 's'} picked for you`;
  const line = !enabled ? `Let ${name} find jobs that fit you while you work`
    : paused ? (picks ? `Paused for today · ${found}` : 'Paused for today')
      : picks ? found
        : picksOn ? 'On · watching new jobs for you' : 'On · drafting your replies';

  return (
    <TouchableOpacity style={[s.card, style]} activeOpacity={0.85} accessibilityRole="button"
      accessibilityLabel={`${name}: ${line}`}
      onPress={() => router.push({ pathname: '/agent', params: picks ? { tab: 'picks' } : {} } as any)}>
      <View style={[s.orb, enabled && s.orbOn]}>
        <Sparkles size={18} color={enabled ? '#111827' : '#FFCE48'} />
      </View>
      <View style={{ flex: 1 }}>
        <ThemedText style={s.name}>{name}</ThemedText>
        <ThemedText style={s.line} numberOfLines={2}>{line}</ThemedText>
      </View>
      {picks > 0 ? (
        <View style={s.badge}><ThemedText style={s.badgeText}>{picks}</ThemedText></View>
      ) : !enabled ? (
        <View style={s.turnOn}><ThemedText style={s.turnOnText}>Turn on</ThemedText></View>
      ) : (
        <ChevronRight size={18} color="#9CA3AF" />
      )}
    </TouchableOpacity>
  );
}

// Team Rez on the team's home (owner and dispatchers): jobs it picked for the
// team, or an offer to set it up. Hidden when business agents are off.
export function TeamAgentHomeCard({ reloadKey }: { reloadKey?: number }) {
  const [state, setState] = useState<{ enabled: boolean; picks: number; queued: number; owner: boolean } | null>(null);
  const load = useCallback(async () => {
    try {
      const settings = await SkoFyApi.teamAgent.settings();
      const picks = settings.enabled ? await SkoFyApi.teamAgent.picks() : [];
      setState({ enabled: settings.enabled, picks: picks.length, queued: picks.filter((p) => p.status === 'QUEUED').length,
        owner: settings.is_owner });
    } catch {
      setState(null);
    }
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useFocusEffect(useCallback(() => { load(); }, [load, reloadKey]));
  if (!state || (!state.enabled && !state.owner)) return null;
  const { enabled, picks, queued } = state;
  const line = !enabled ? 'Let Team Rez find jobs for your team and pick who goes'
    : queued ? `Applying for ${queued} job${queued === 1 ? '' : 's'} soon — tap to check`
      : picks ? `${picks} job${picks === 1 ? '' : 's'} picked for the team` : 'On · watching new jobs for the team';
  return (
    <TouchableOpacity style={s.card} activeOpacity={0.85} accessibilityRole="button"
      accessibilityLabel={`Team Rez: ${line}`} onPress={() => router.push('/team-agent' as any)}>
      <View style={[s.orb, enabled && s.orbOn]}>
        <Sparkles size={18} color={enabled ? '#111827' : '#FFCE48'} />
      </View>
      <View style={{ flex: 1 }}>
        <ThemedText style={s.name}>Team Rez</ThemedText>
        <ThemedText style={s.line} numberOfLines={2}>{line}</ThemedText>
      </View>
      {picks > 0 ? (
        <View style={s.badge}><ThemedText style={s.badgeText}>{picks}</ThemedText></View>
      ) : !enabled ? (
        <View style={s.turnOn}><ThemedText style={s.turnOnText}>Set up</ThemedText></View>
      ) : (
        <ChevronRight size={18} color="#9CA3AF" />
      )}
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  // Full width of the list it sits in (the list has the side padding), so it
  // lines up with the cards and sections under it.
  card: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingVertical: 14, paddingHorizontal: 16, borderRadius: 16, backgroundColor: '#111827',
  },
  orb: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: '#1F2937' },
  orbOn: { backgroundColor: '#FFCE48' },
  name: { fontSize: 14.5, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#FFFFFF' },
  line: { fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppins, color: '#D1D5DB' },
  badge: { minWidth: 26, height: 26, borderRadius: 13, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFCE48' },
  badgeText: { fontSize: 13, lineHeight: 17, fontFamily: Fonts.poppinsBold, color: '#111827' },
  turnOn: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, backgroundColor: '#FFCE48' },
  turnOnText: { fontSize: 12, lineHeight: 16, fontFamily: Fonts.poppinsBold, color: '#111827' },
});
