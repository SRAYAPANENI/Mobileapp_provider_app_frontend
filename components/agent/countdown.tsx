import { ThemedText } from '@/components/themed-text';
import React, { useEffect, useState } from 'react';
import { TextStyle } from 'react-native';

/** "1:42" until `at` — Rez acts then unless stopped. "now" once it's passed. */
export function Countdown({ at, style }: { at: string; style?: TextStyle | TextStyle[] }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, Math.round((new Date(at).getTime() - now) / 1000));
  const label = left <= 0 ? 'now'
    : left >= 3600 ? new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  return <ThemedText style={style}>{label}</ThemedText>;
}
