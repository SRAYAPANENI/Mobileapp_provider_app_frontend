import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { useProviderProfile } from '@/services/queries/provider';
import { Briefcase, ChevronRight } from 'lucide-react-native';
import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';

/**
 * On a job right now (ProviderProfileResponse.on_a_job): new-job alerts wait
 * until it's done. The online switch stays as they set it — a job used to
 * turn it off, and it looked like the app had taken them offline. Shown only
 * while online and not paused (PausedBanner says that instead). Tap: the job.
 */
export default function OnAJobBanner({ onOpen }: { onOpen?: () => void }) {
  const { data: profile } = useProviderProfile();
  const pausedUntil: string | null = profile?.paused_until ?? null;
  const paused = !!pausedUntil && new Date(pausedUntil).getTime() > Date.now();
  if (!profile?.on_a_job || !profile?.is_available || paused) return null;

  return (
    <Animated.View entering={FadeInDown} exiting={FadeOutUp}>
      <TouchableOpacity
        style={styles.wrap}
        activeOpacity={0.85}
        onPress={onOpen}
        disabled={!onOpen}
        accessibilityRole={onOpen ? 'button' : 'text'}
        accessibilityLabel="You're on a job. New job alerts are paused until it's done. You're still online."
      >
        <View style={styles.icon}><Briefcase size={18} color="#1D4ED8" /></View>
        <View style={{ flex: 1 }}>
          <ThemedText style={styles.title}>You’re on a job</ThemedText>
          <ThemedText style={styles.text}>
            New job alerts are paused until it’s done. You’re still online, and you can apply for jobs at other times.
          </ThemedText>
        </View>
        {onOpen && <ChevronRight size={18} color="#1D4ED8" />}
      </TouchableOpacity>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#EFF6FF', borderRadius: 14, borderWidth: 1, borderColor: '#BFDBFE',
    paddingVertical: 12, paddingHorizontal: 14, marginHorizontal: 16, marginBottom: 12,
  },
  icon: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#DBEAFE', alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: Fonts.poppinsBold, fontSize: 13.5, lineHeight: 19, color: '#1E3A8A' },
  text: { fontFamily: Fonts.poppins, fontSize: 12.5, lineHeight: 18, color: '#1E40AF', marginTop: 2 },
});
