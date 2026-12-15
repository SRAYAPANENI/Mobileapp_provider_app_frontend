import { KeyRound, MapPin, RefreshCw } from 'lucide-react-native';
import React, { useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import { CodeBoxes, type CodeBoxesHandle } from '@/components/code-boxes';
import { showDialog } from '@/components/alert-host';
import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { SkoFyApi } from '@/services/api';
import { currentPosition } from '@/services/live-position';
import { roomStyles } from './styles';

// At the customer's place: ask for the 4-digit code on their screen, enter it,
// and the inspection starts — checked against where the provider is.
// The fourth digit checks it straight away; a wrong code says so under the
// boxes and clears them, so the next try is just typing again.

const LENGTH = 4;

export function InspectionCode({ jobId, onVerified, arrived, atYourPlace = false }: {
  jobId: string;
  onVerified: () => void;
  /** "I'm here" recorded at the customer's: the code is asked for only then (the server too). */
  arrived: boolean;
  /** The job is at the provider's own place: the customer comes, and shows the code there. */
  atYourPlace?: boolean;
}) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const inputRef = useRef<CodeBoxesHandle>(null);

  const request = async () => {
    setRequesting(true);
    try {
      await SkoFyApi.jobs.requestInspectionOtp(jobId);
      showDialog('Code Sent', 'Ask the customer for the 4-digit code on their screen.', undefined, { type: 'success' });
    } catch (err: any) {
      showDialog('Failed', err?.message ?? 'Could not request the inspection code. Please try again.', undefined, { type: 'error' });
    } finally {
      setRequesting(false);
    }
  };

  const verify = async (value: string) => {
    if (value.length !== LENGTH || verifying) return;
    const coords = await currentPosition();
    if (!coords) {
      showDialog('Location Required', 'Turn on location to start the inspection.', undefined, { type: 'error' });
      return;
    }
    setVerifying(true);
    try {
      await SkoFyApi.jobs.verifyInspectionOtp(jobId, value, coords.latitude, coords.longitude);
      setCode('');
      onVerified();
    } catch (err: any) {
      if (err?.error_code === 'NOT_AT_LOCATION') {
        showDialog('Too Far From Job Site', err.message ?? "You need to be at the customer's location.", undefined, { type: 'warning' });
      } else {
        setError(err?.message ?? 'That code is incorrect or expired.');
        setCode('');
        inputRef.current?.focus();
      }
    } finally {
      setVerifying(false);
    }
  };

  const hint = atYourPlace
    ? 'When the customer arrives at your place, ask for the code on their screen.'
    : arrived
      ? 'It’s on the customer’s screen once their visiting fee is paid.'
      : 'Tap “I’m here” when you arrive — the customer gets a 4-digit code to give you.';

  // "I'm here" first (the button above): there's no code to enter yet.
  if (!arrived) return <ThemedText style={roomStyles.note}>{hint}</ThemedText>;

  const ready = code.length === LENGTH && !verifying;

  return (
    <View style={s.card}>
      <View style={s.header}>
        <View style={s.headerIcon}><KeyRound size={18} color="#B45309" /></View>
        <View style={{ flex: 1 }}>
          <ThemedText style={s.title}>Enter the customer’s code</ThemedText>
          <ThemedText style={s.sub}>{hint}</ThemedText>
        </View>
      </View>

      {/* At the customer's, "I'm here" already sent it: this only sends it again. */}
      {atYourPlace && (
        <TouchableOpacity style={[s.showBtn, requesting && { opacity: 0.6 }]} onPress={request} disabled={requesting} accessibilityRole="button">
          <MapPin size={16} color="#111827" />
          <ThemedText style={s.showBtnText}>{requesting ? 'Sending…' : 'Show the customer their code'}</ThemedText>
        </TouchableOpacity>
      )}

      <View style={s.boxes}>
        <CodeBoxes
          ref={inputRef}
          value={code}
          onChange={(c) => { setError(null); setCode(c); }}
          onComplete={verify}
          error={error}
          disabled={verifying}
          length={LENGTH}
        />
      </View>

      <TouchableOpacity
        style={[s.startBtn, !ready && s.startBtnOff]}
        onPress={() => verify(code)}
        disabled={!ready}
        accessibilityRole="button"
      >
        {verifying
          ? <ActivityIndicator color="#fff" />
          : <ThemedText style={[s.startText, !ready && s.startTextOff]}>Start inspection</ThemedText>}
      </TouchableOpacity>

      {!atYourPlace && (
        <TouchableOpacity onPress={request} disabled={requesting} style={s.resend} accessibilityRole="button" hitSlop={8}>
          <RefreshCw size={14} color="#2563EB" />
          <ThemedText style={s.resendText}>{requesting ? 'Sending…' : 'Customer can’t see it? Send it again'}</ThemedText>
        </TouchableOpacity>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    marginBottom: 14, padding: 16, borderRadius: 20, backgroundColor: '#FFFFFF',
    borderWidth: 1, borderColor: '#E5E7EB',
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headerIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#FEF3C7', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15.5, lineHeight: 21, fontFamily: Fonts.poppinsBold, color: '#111827' },
  sub: { marginTop: 1, fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppins, color: '#6B7280' },
  showBtn: {
    marginTop: 14, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center',
    paddingVertical: 11, borderRadius: 12, backgroundColor: '#FFCE48',
  },
  showBtnText: { fontSize: 14, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#111827' },
  boxes: { marginTop: 18 },
  startBtn: {
    marginTop: 18, minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: '#16A34A',
  },
  startBtnOff: { backgroundColor: '#F3F4F6' },
  startText: { fontSize: 15.5, lineHeight: 21, fontFamily: Fonts.poppinsBold, color: '#FFFFFF' },
  startTextOff: { color: '#9CA3AF' },
  resend: { marginTop: 12, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', paddingVertical: 4 },
  resendText: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsSemiBold, color: '#2563EB' },
});
