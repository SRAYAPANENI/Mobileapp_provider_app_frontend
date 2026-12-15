import { Text, TextInput } from '@/components/scaled-text';
import { Fonts } from '@/constants/theme';
import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

export type CodeBoxesHandle = { focus: () => void };

interface Props {
  value: string;
  onChange: (code: string) => void;
  /** Called once, when the last digit is typed — the code checks itself. */
  onComplete?: (code: string) => void;
  /** A wrong code, said under the boxes (and the boxes turn red). */
  error?: string | null;
  disabled?: boolean;
  length?: number;
}

// The customer's code, typed into one box per digit: the box being typed
// shows a caret, a wrong code turns them red with the reason underneath.
// One look for every code a provider enters (inspection, drop-off, check-in,
// hand-back). The real input lies over the boxes, so a tap anywhere on them
// opens the number pad, and the phone can fill a code it received.
export const CodeBoxes = forwardRef<CodeBoxesHandle, Props>(function CodeBoxes(
  { value, onChange, onComplete, error, disabled = false, length = 4 }, ref,
) {
  const inputRef = useRef<React.ElementRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  useImperativeHandle(ref, () => ({ focus: () => inputRef.current?.focus() }), []);

  useEffect(() => {
    if (value.length === length) onComplete?.(value);
    // Only when the code changes — not when the callback does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, length]);

  return (
    <View>
      <Pressable onPress={() => inputRef.current?.focus()} style={s.row} accessibilityLabel={`Enter the ${length}-digit code`}>
        {Array.from({ length }, (_, i) => {
          const digit = value[i] ?? '';
          const active = focused && !disabled && (value.length === i || (value.length === length && i === length - 1));
          return (
            <View key={i} style={[s.box, digit ? s.boxFilled : null, active ? s.boxActive : null, error ? s.boxError : null]}>
              {digit ? <Text style={s.digit}>{digit}</Text> : active ? <View style={s.caret} /> : null}
            </View>
          );
        })}
        <TextInput
          ref={inputRef}
          style={s.input}
          keyboardType="number-pad"
          maxLength={length}
          value={value}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChangeText={(t) => onChange(t.replace(/\D/g, '').slice(0, length))}
          caretHidden
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          editable={!disabled}
        />
      </Pressable>
      {error ? <Text style={s.error}>{error}</Text> : null}
    </View>
  );
});

const s = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'center', gap: 10 },
  box: {
    width: 56, height: 64, borderRadius: 14, borderWidth: 1.5, borderColor: '#E5E7EB',
    backgroundColor: '#F9FAFB', alignItems: 'center', justifyContent: 'center',
  },
  boxFilled: { backgroundColor: '#FFFFFF', borderColor: '#D1D5DB' },
  boxActive: { backgroundColor: '#FFFFFF', borderColor: '#111827', borderWidth: 2 },
  boxError: { borderColor: '#FCA5A5', backgroundColor: '#FEF2F2' },
  digit: { fontSize: 26, lineHeight: 32, fontFamily: Fonts.poppinsBold, color: '#111827', includeFontPadding: false },
  caret: { width: 2, height: 26, borderRadius: 1, backgroundColor: '#111827' },
  input: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, opacity: 0, color: 'transparent' },
  error: { marginTop: 10, fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppinsSemiBold, color: '#B91C1C', textAlign: 'center' },
});
