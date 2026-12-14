import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import * as Haptics from 'expo-haptics';
import { Check, PencilLine } from 'lucide-react-native';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';

// One Save for a whole settings screen, pinned at the bottom the moment
// anything changes — like the customer app's agent settings (its
// AgentSaveBar). Each section with its own unsaved edits (Rez's settings,
// hands-off, Team Rez's) registers them here; Save saves every changed
// section in turn and stops at the first that fails (its own message says
// why), Undo puts them all back. Before, each section had its own Save at the
// end of a long form, which meant scrolling down to find it.

export interface DockEntry {
  dirty: boolean;
  saving: boolean;
  /** Resolves true when saved; false when refused (the section said why). */
  save: () => Promise<boolean>;
  undo: () => void;
  /** Saved in this order (lowest first). */
  order: number;
}

type Register = (id: string, entry: DockEntry | null) => void;
const DockContext = createContext<Register | null>(null);

/** A section's unsaved edits, shown on the screen's Save bar. No-op outside a host. */
export function useSaveDock(id: string, entry: DockEntry): void {
  const register = useContext(DockContext);
  // The latest closures every render; the bar redraws only when
  // dirty/saving change, so this never loops.
  useEffect(() => { register?.(id, entry); });
  useEffect(() => () => register?.(id, null), [id, register]);
}

/** Holds the screen's sections and draws the Save bar over them. `bottom`:
 *  its distance from the bottom edge (the screen's safe area included). */
export function SaveDockHost({ bottom, children }: { bottom: number; children: React.ReactNode }) {
  const entries = useRef(new Map<string, DockEntry>());
  const [, redraw] = useState(0);
  const [busy, setBusy] = useState(false);
  // Stable, so the sections reading it never re-render because of the bar.
  const register = useCallback<Register>((id, entry) => {
    const before = entries.current.get(id);
    if (entry) entries.current.set(id, entry);
    else entries.current.delete(id);
    if (!!before?.dirty !== !!entry?.dirty || !!before?.saving !== !!entry?.saving) redraw((n) => n + 1);
  }, []);

  const changed = [...entries.current.values()].filter((e) => e.dirty).sort((a, b) => a.order - b.order);
  const saving = busy || [...entries.current.values()].some((e) => e.saving);

  const saveAll = async () => {
    setBusy(true);
    try {
      for (const e of changed) {
        if (!(await e.save())) return;
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  return (
    <DockContext.Provider value={register}>
      {children}
      <SaveBar visible={changed.length > 0} saving={saving} bottom={bottom}
        onSave={saveAll} onUndo={() => changed.forEach((e) => e.undo())} />
    </DockContext.Provider>
  );
}

/** The bar itself, for a screen whose whole form is one draft (Team Rez). */
export function SaveBar({ visible, saving, bottom, onSave, onUndo }: {
  visible: boolean; saving: boolean; bottom: number; onSave: () => void; onUndo: () => void;
}) {
  if (!visible) return null;
  return (
    <Animated.View entering={FadeInDown} exiting={FadeOutDown} style={[s.bar, { bottom }]}>
      <View style={s.info}>
        <PencilLine size={16} color="#FFCE48" />
        <ThemedText style={s.text}>Your changes aren&apos;t saved yet.</ThemedText>
      </View>
      <View style={s.actions}>
        <TouchableOpacity style={s.undo} onPress={onUndo} disabled={saving} accessibilityRole="button">
          <ThemedText style={s.undoText}>Undo</ThemedText>
        </TouchableOpacity>
        <TouchableOpacity style={s.save} onPress={onSave} disabled={saving} accessibilityRole="button">
          {saving ? <ActivityIndicator size="small" color="#111827" /> : (
            <><Check size={16} color="#111827" /><ThemedText style={s.saveText}>Save</ThemedText></>
          )}
        </TouchableOpacity>
      </View>
    </Animated.View>
  );
}

/** Room a screen's list leaves at its end so the bar never hides the last field. */
export const SAVE_DOCK_CLEARANCE = 130;

const s = StyleSheet.create({
  bar: {
    position: 'absolute', left: 16, right: 16, backgroundColor: '#111827', borderRadius: 18, padding: 14, gap: 12,
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 10,
  },
  info: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  text: { flex: 1, fontSize: 12.5, lineHeight: 18, fontFamily: Fonts.poppins, color: '#E5E7EB' },
  actions: { flexDirection: 'row', gap: 10 },
  undo: { flex: 1, minHeight: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#374151' },
  undoText: { fontSize: 13.5, lineHeight: 18, fontFamily: Fonts.poppinsSemiBold, color: '#F9FAFB' },
  save: { flex: 2, minHeight: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6, backgroundColor: '#FFCE48' },
  saveText: { fontSize: 13.5, lineHeight: 18, fontFamily: Fonts.poppinsBold, color: '#111827' },
});
