import { useAppAlert } from '@/components/app-alert';
import { Text } from '@/components/scaled-text';
import { Fonts } from '@/constants/theme';
import * as Location from 'expo-location';
import { PackageCheck, ShieldCheck } from 'lucide-react-native';
import React, { useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import { CodeBoxes, type CodeBoxesHandle } from '@/components/code-boxes';

const CODE_LENGTH = 4;

export interface CodeHandoverFormProps {
  title: string;
  body: string;
  requestLabel: string;
  confirmLabel: string;
  /** Shown once the customer has been sent the code. */
  requestedMessage: string;
  /** Where the phone must be, in words — for "Not at …". */
  placeName: string;
  onRequest: () => Promise<unknown>;
  onVerify: (code: string, lat: number, lng: number) => Promise<unknown>;
  onDone: () => void;
  /** Set: asking for the code waits (e.g. "Tap “I’m here” first") — the server refuses it until then. */
  lockedReason?: string | null;
}

// Ask for the customer's 4-digit code, type it in, done — checked by the
// server against the code and where the phone is. Used for a delivery's
// drop-off, a check-in and a hand-back alike.
export function CodeHandoverForm({
  title, body, requestLabel, confirmLabel, requestedMessage, placeName, onRequest, onVerify, onDone, lockedReason,
}: CodeHandoverFormProps) {
  const appAlert = useAppAlert();
  const inputRef = useRef<CodeBoxesHandle>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [verifying, setVerifying] = useState(false);

  const requestCode = async () => {
    setRequesting(true);
    try {
      await onRequest();
      appAlert.show('success', 'Ask for the code', requestedMessage);
      inputRef.current?.focus();
    } catch (err: any) {
      appAlert.show('error', 'Could not get a code', err?.message ?? 'Please try again.');
    } finally {
      setRequesting(false);
    }
  };

  const confirm = async (value: string = code) => {
    if (value.length !== CODE_LENGTH || verifying) return;
    setVerifying(true);
    try {
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
      if (!loc) {
        appAlert.show('error', 'Location needed', `Turn on location — this only counts at ${placeName}.`);
        return;
      }
      await onVerify(value, loc.coords.latitude, loc.coords.longitude);
      setCode('');
      onDone();
    } catch (err: any) {
      if (err?.error_code === 'NOT_AT_LOCATION') {
        appAlert.show('warning', `Not at ${placeName}`, err.message ?? `You need to be at ${placeName}.`);
      } else {
        setError(err?.message ?? 'That code is incorrect or expired.');
        setCode('');
        inputRef.current?.focus();
      }
    } finally {
      setVerifying(false);
    }
  };

  return (
    <View style={s.wrap}>
      <View style={s.header}>
        <ShieldCheck size={16} color="#111827" />
        <Text style={s.title}>{title}</Text>
      </View>
      <Text style={s.body}>{body}</Text>

      <TouchableOpacity style={[s.secondary, (requesting || !!lockedReason) && s.dim]} onPress={requestCode} disabled={requesting || !!lockedReason}>
        <Text style={s.secondaryText}>{lockedReason || (requesting ? 'Sending…' : requestLabel)}</Text>
      </TouchableOpacity>

      <View style={s.boxes}>
        <CodeBoxes
          ref={inputRef}
          value={code}
          onChange={(c) => { setError(null); setCode(c); }}
          onComplete={confirm}
          error={error}
          disabled={verifying}
          length={CODE_LENGTH}
        />
      </View>

      <TouchableOpacity
        style={[s.primary, code.length !== CODE_LENGTH && !verifying && s.primaryOff]}
        onPress={() => confirm()}
        disabled={code.length !== CODE_LENGTH || verifying}
        accessibilityRole="button"
      >
        {verifying ? <ActivityIndicator color="#fff" /> : (
          <>
            <PackageCheck size={20} color={code.length === CODE_LENGTH ? '#fff' : '#9CA3AF'} />
            <Text style={[s.primaryText, code.length !== CODE_LENGTH && s.primaryTextOff]}>{confirmLabel}</Text>
          </>
        )}
      </TouchableOpacity>
      {appAlert.element}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 10, marginTop: 4 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { fontSize: 15, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#111827' },
  body: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppins, color: '#6B7280' },
  secondary: { height: 46, borderRadius: 14, borderWidth: 1, borderColor: '#E5E7EB', alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  secondaryText: { fontSize: 14, fontFamily: Fonts.poppinsSemiBold, color: '#111827' },
  boxes: { marginVertical: 6 },
  primary: { height: 52, borderRadius: 14, backgroundColor: '#16A34A', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  primaryText: { fontSize: 15, fontFamily: Fonts.poppinsBold, color: '#fff' },
  primaryOff: { backgroundColor: '#F3F4F6' },
  primaryTextOff: { color: '#9CA3AF' },
  dim: { opacity: 0.6 },
});
