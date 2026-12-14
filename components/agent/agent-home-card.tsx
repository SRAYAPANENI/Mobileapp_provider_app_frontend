import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { useBottomInset } from '@/hooks/use-bottom-inset';
import { SkoFyApi } from '@/services/api';
import { syncRezBoard } from '@/services/rezBoard';
import { router, useFocusEffect } from 'expo-router';
import { Pause, Sparkles } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { Keyboard, Platform, StyleSheet, TouchableOpacity, View } from 'react-native';

type State = {
  label: string;
  /** On: dark with a yellow spark. Off: white — a tap offers to turn it on. */
  on: boolean;
  paused: boolean;
  /** Jobs waiting on them (picked, or about to be applied for). */
  waiting: number;
  go: () => void;
};

async function ownState(): Promise<State | null> {
  const settings = await SkoFyApi.agent.settings();
  if (!settings.available) return null;
  const waiting = settings.enabled ? (await SkoFyApi.agent.picks()).length : 0;
  return {
    label: settings.name, on: settings.enabled, paused: settings.enabled && !!settings.paused_until, waiting,
    go: () => router.push({ pathname: '/agent', params: waiting ? { tab: 'picks' } : {} } as any),
  };
}

async function teamState(): Promise<State | null> {
  const settings = await SkoFyApi.teamAgent.settings();
  // Off: only the owner can set it up, so only they see the way in.
  if (!settings.enabled && !settings.is_owner) return null;
  const waiting = settings.enabled ? (await SkoFyApi.teamAgent.picks()).length : 0;
  return { label: 'Team Rez', on: settings.enabled, paused: false, waiting, go: () => router.push('/team-agent' as any) };
}

// Room the home list leaves under its last item for this button and the
// rates button under it.
export const REZ_FAB_CLEARANCE = 60;

// The way to Rez from home (docs/AI_PROVIDER_AGENT_DESIGN.md §4): a round
// button floating just above the rates button (components/rates/rates-fab.tsx)
// — it used to be a card above the jobs, pushing them down the screen, and the
// header has no room. `team`: the business view, so Team Rez. Hidden when it
// can't load (home never waits on it) and while the keyboard is up.
export function RezFab({ team, reloadKey }: { team: boolean; reloadKey?: number }) {
  const bottomInset = useBottomInset();
  const [state, setState] = useState<State | null>(null);
  const [keyboardUp, setKeyboardUp] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboardUp(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboardUp(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const load = useCallback(async () => {
    try {
      setState(await (team ? teamState() : ownState()));
      // Its live line in the shade, kept in step (services/rezBoard.ts).
      void syncRezBoard();
    } catch {
      setState(null);
    }
  }, [team]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useFocusEffect(useCallback(() => { load(); }, [load, reloadKey]));

  if (!state || keyboardUp) return null;
  const { label, on, paused, waiting, go } = state;
  const said = !on ? 'off — tap to set it up' : paused ? 'paused for today'
    : waiting ? `${waiting} job${waiting === 1 ? '' : 's'} waiting for you` : 'on';
  return (
    <TouchableOpacity style={[s.btn, on && s.btnOn, { bottom: BOTTOM + bottomInset }]} onPress={go} activeOpacity={0.85} hitSlop={4}
      accessibilityRole="button" accessibilityLabel={`${label}: ${said}`}>
      <Sparkles size={22} color={on ? '#FFCE48' : '#111827'} />
      {waiting > 0 ? (
        <View style={s.badge}><ThemedText style={s.badgeText}>{waiting > 9 ? '9+' : waiting}</ThemedText></View>
      ) : paused ? (
        <View style={s.pause}><Pause size={8} color="#111827" fill="#111827" /></View>
      ) : null}
    </TouchableOpacity>
  );
}

// Centred over the rates button (56 wide, 18 from the right, 22 up), 12 above it.
const SIZE = 48;
const BOTTOM = 22 + 56 + 12;

const s = StyleSheet.create({
  btn: {
    position: 'absolute', right: 18 + (56 - SIZE) / 2, width: SIZE, height: SIZE, borderRadius: SIZE / 2,
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5E7EB',
    shadowColor: '#0F172A', shadowOpacity: 0.16, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 8,
  },
  btnOn: { backgroundColor: '#111827', borderColor: '#111827' },
  badge: {
    position: 'absolute', top: -3, right: -3, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4,
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFCE48', borderWidth: 2, borderColor: '#FFFFFF',
  },
  badgeText: { fontSize: 10, lineHeight: 12, fontFamily: Fonts.poppinsBold, color: '#111827' },
  pause: {
    position: 'absolute', top: -2, right: -2, width: 16, height: 16, borderRadius: 8,
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#E5E7EB', borderWidth: 2, borderColor: '#FFFFFF',
  },
});
