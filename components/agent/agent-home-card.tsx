import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { useBottomInset } from '@/hooks/use-bottom-inset';
import { SkoFyApi } from '@/services/api';
import { syncRezBoard } from '@/services/rezBoard';
import { router, useFocusEffect } from 'expo-router';
import { Pause, Users } from 'lucide-react-native';
import { AgentOrb, OrbMood } from './agent-orb';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Animated, {
  Easing, useAnimatedStyle, useSharedValue, withDelay, withSequence, withSpring, withTiming,
} from 'react-native-reanimated';

type State = {
  label: string;
  /** On: dark with a yellow robot. Off: white — a tap offers to turn it on. */
  on: boolean;
  paused: boolean;
  /** Jobs waiting on them (picked, or about to be applied for). */
  waiting: number;
  /** Hands-off: about to apply (or take a request) unless they stop it. */
  acting: boolean;
  go: () => void;
};

/** Its face: busy while about to act, green with jobs waiting, grey off or paused. */
function moodOf({ on, paused, waiting, acting }: State): OrbMood {
  if (!on || paused) return 'off';
  if (acting) return 'working';
  return waiting > 0 ? 'ready' : 'idle';
}

async function ownState(): Promise<State | null> {
  const settings = await SkoFyApi.agent.settings();
  if (!settings.available) return null;
  const picks = settings.enabled ? await SkoFyApi.agent.picks() : [];
  const waiting = picks.length;
  return {
    label: settings.name, on: settings.enabled, paused: settings.enabled && !!settings.paused_until, waiting,
    acting: picks.some((p) => p.status === 'QUEUED'),
    go: () => router.push({ pathname: '/agent', params: waiting ? { tab: 'picks' } : {} } as any),
  };
}

async function teamState(): Promise<State | null> {
  const settings = await SkoFyApi.teamAgent.settings();
  // Off: only the owner can set it up, so only they see the way in.
  if (!settings.enabled && !settings.is_owner) return null;
  const picks = settings.enabled ? await SkoFyApi.teamAgent.picks() : [];
  return {
    label: 'Team Rez', on: settings.enabled, paused: false, waiting: picks.length,
    acting: picks.some((p) => p.status === 'QUEUED'), go: () => router.push('/team-agent' as any),
  };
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

  // Which Rez this is, said when it first shows and whenever they switch
  // between Myself and the business view: it opens into its name for a
  // moment, with a small bounce, then folds back to the robot.
  const open = useSharedValue(0);
  const pop = useSharedValue(1);
  const saidFor = useRef<boolean | null>(null);
  const ready = !!state;
  useEffect(() => {
    if (!ready || saidFor.current === team) return;
    saidFor.current = team;
    pop.value = withSequence(withTiming(1.15, { duration: 180 }), withSpring(1, { damping: 7, stiffness: 180 }));
    open.value = withSequence(withDelay(250, withTiming(1, OPEN)), withDelay(1800, withTiming(0, CLOSE)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, team]);
  const popStyle = useAnimatedStyle(() => ({ transform: [{ scale: pop.value }] }));
  const labelStyle = useAnimatedStyle(() => ({ maxWidth: open.value * LABEL_WIDTH, marginLeft: open.value * 8, opacity: open.value }));

  if (!state || keyboardUp) return null;
  const { label, on, paused, waiting, go } = state;
  const said = !on ? 'off — tap to set it up' : paused ? 'paused for today'
    : waiting ? `${waiting} job${waiting === 1 ? '' : 's'} waiting for you` : 'on';
  const name = team ? 'Team Rez' : `Your ${label}`;
  return (
    <Animated.View style={[s.anchor, { bottom: BOTTOM + bottomInset }, popStyle]}>
      <TouchableOpacity style={[s.btn, on && s.btnOn]} onPress={go} activeOpacity={0.85} hitSlop={4}
        accessibilityRole="button" accessibilityLabel={`${name}: ${said}`}>
        <AgentOrb size={ORB} mood={moodOf(state)} onDark={on} name={name} />
        <Animated.View style={[s.labelWrap, labelStyle]}>
          <Text style={[s.label, on && s.labelOn]} numberOfLines={1} allowFontScaling={false}>{name}</Text>
        </Animated.View>
      </TouchableOpacity>
      {/* Team Rez wears a small team mark, so the two never look the same. */}
      {team && <View style={s.teamMark}><Users size={10} color="#111827" strokeWidth={2.6} /></View>}
      {waiting > 0 ? (
        <View style={s.badge}><ThemedText style={s.badgeText}>{waiting > 9 ? '9+' : waiting}</ThemedText></View>
      ) : paused ? (
        <View style={s.pause}><Pause size={8} color="#111827" fill="#111827" /></View>
      ) : null}
    </Animated.View>
  );
}

const LABEL_WIDTH = 130;
const OPEN = { duration: 340, easing: Easing.out(Easing.cubic) };
const CLOSE = { duration: 280, easing: Easing.in(Easing.cubic) };

// Centred over the rates button (56 wide, 18 from the right, 22 up), 12 above it.
const SIZE = 48;
const ORB = 30;
const BOTTOM = 22 + 56 + 12;

const s = StyleSheet.create({
  // Anchored on the right, so it opens leftward over the list (like the rates button).
  anchor: { position: 'absolute', right: 18 + (56 - SIZE) / 2 },
  btn: {
    height: SIZE, minWidth: SIZE, borderRadius: SIZE / 2, paddingHorizontal: (SIZE - ORB) / 2 - 1,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5E7EB',
    shadowColor: '#0F172A', shadowOpacity: 0.16, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 8,
  },
  labelWrap: { overflow: 'hidden' },
  label: { fontSize: 13.5, lineHeight: 18, fontFamily: Fonts.poppinsBold, color: '#111827' },
  labelOn: { color: '#FFFFFF' },
  teamMark: {
    position: 'absolute', bottom: -2, left: -2, width: 18, height: 18, borderRadius: 9, elevation: 9,
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFCE48', borderWidth: 2, borderColor: '#FFFFFF',
  },
  btnOn: { backgroundColor: '#111827', borderColor: '#111827' },
  badge: {
    position: 'absolute', top: -3, right: -3, elevation: 9, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4,
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFCE48', borderWidth: 2, borderColor: '#FFFFFF',
  },
  badgeText: { fontSize: 10, lineHeight: 12, fontFamily: Fonts.poppinsBold, color: '#111827' },
  pause: {
    position: 'absolute', top: -2, right: -2, elevation: 9, width: 16, height: 16, borderRadius: 8,
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#E5E7EB', borderWidth: 2, borderColor: '#FFFFFF',
  },
});
