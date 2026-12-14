import { TextInput } from '@/components/scaled-text';
import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { ProviderAgentSettings, SkoFyApi } from '@/services/api';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';

const DISTANCES = [5, 10, 25, 50];
const NOTICE = [0, 1, 2, 4, 12, 24];
const TEXT_MAX = 500;

interface Props {
  settings: ProviderAgentSettings;
  onSaved: (next: ProviderAgentSettings) => void;
  onMessage: (kind: 'success' | 'error', title: string, message: string) => void;
}

type Draft = {
  name: string; wishes: string; reply_notes: string;
  max_km: number | null; min_notice_hours: number; skill_ids: string[];
};

const draftOf = (s: ProviderAgentSettings): Draft => ({
  name: s.custom_name ? s.name : '', wishes: s.wishes ?? '', reply_notes: s.reply_notes ?? '',
  max_km: s.max_km, min_notice_hours: s.min_notice_hours, skill_ids: s.skill_ids,
});

// How the agent chooses (docs/AI_PROVIDER_AGENT_DESIGN.md §2): its name,
// what you want or won't do in your own words, how far and how soon, which
// of your skills it watches, and what it may say in reply drafts.
export function AgentSettings({ settings, onSaved, onMessage }: Props) {
  const [d, setD] = useState<Draft>(() => draftOf(settings));
  const [saving, setSaving] = useState(false);
  useEffect(() => { setD(draftOf(settings)); }, [settings]);
  const dirty = useMemo(() => JSON.stringify(d) !== JSON.stringify(draftOf(settings)), [d, settings]);
  const set = (patch: Partial<Draft>) => setD((prev) => ({ ...prev, ...patch }));

  const save = async () => {
    setSaving(true);
    try {
      const next = await SkoFyApi.agent.save({
        enabled: settings.enabled, name: d.name.trim() || null, wishes: d.wishes.trim() || null,
        reply_notes: d.reply_notes.trim() || null, max_km: d.max_km, min_notice_hours: d.min_notice_hours,
        skill_ids: d.skill_ids,
      });
      onSaved(next);
      onMessage('success', 'Saved', `${next.name} works this way from now on.`);
    } catch (err: any) {
      onMessage('error', 'Not saved', err?.message ?? 'Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const usual = settings.preferred_radius_km;
  const toggleSkill = (id: string) => set({
    skill_ids: d.skill_ids.includes(id) ? d.skill_ids.filter((x) => x !== id) : [...d.skill_ids, id],
  });

  return (
    <View style={{ gap: 14 }}>
      <Section title="Its name" hint="Rez until you choose another. Customers will see it marked as your AI.">
        <TextInput style={s.input} value={d.name} onChangeText={(name) => set({ name })} placeholder="Rez"
          placeholderTextColor="#9CA3AF" maxLength={20} />
      </Section>

      <Section title="What you want, or won't do" hint="In your own words. e.g. “No roofs or ladders over 2 floors. I like AC installs.”">
        <TextInput style={[s.input, s.multi]} value={d.wishes} onChangeText={(wishes) => set({ wishes })} multiline
          maxLength={TEXT_MAX} placeholder="Jobs you like, and jobs you'd rather not" placeholderTextColor="#9CA3AF" />
      </Section>

      <Section title="How far" hint={usual ? `Your usual distance is ${usual} km.` : undefined}>
        <View style={s.chips}>
          <Chip label={usual ? `My usual (${usual} km)` : 'My usual'} on={d.max_km == null} onPress={() => set({ max_km: null })} />
          {DISTANCES.map((km) => (
            <Chip key={km} label={`${km} km`} on={d.max_km === km} onPress={() => set({ max_km: km })} />
          ))}
        </View>
      </Section>

      <Section title="Least notice" hint="Skip jobs that start sooner than this.">
        <View style={s.chips}>
          {NOTICE.map((h) => (
            <Chip key={h} label={h === 0 ? 'Any' : `${h} h`} on={d.min_notice_hours === h}
              onPress={() => set({ min_notice_hours: h })} />
          ))}
        </View>
      </Section>

      {settings.skills.length > 1 && (
        <Section title="Skills it watches" hint={d.skill_ids.length ? undefined : 'All of your skills.'}>
          <View style={s.chips}>
            {settings.skills.map((sk) => (
              <Chip key={sk.id} label={sk.name} on={d.skill_ids.includes(sk.id)} onPress={() => toggleSkill(sk.id)} />
            ))}
          </View>
        </Section>
      )}

      <Section title="Notes for replies" hint="What it may tell customers when it drafts a reply: tools you bring, parking, how you work.">
        <TextInput style={[s.input, s.multi]} value={d.reply_notes} onChangeText={(reply_notes) => set({ reply_notes })} multiline
          maxLength={TEXT_MAX} placeholder="e.g. I bring my own tools and ladder. Street parking is fine."
          placeholderTextColor="#9CA3AF" />
      </Section>

      <TouchableOpacity style={[s.save, (!dirty || saving) && s.saveOff]} onPress={save} disabled={!dirty || saving}
        accessibilityRole="button">
        {saving ? <ActivityIndicator color="#111827" /> : <ThemedText style={s.saveText}>Save</ThemedText>}
      </TouchableOpacity>
    </View>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <View style={s.section}>
      <ThemedText style={s.sectionTitle}>{title}</ThemedText>
      {!!hint && <ThemedText style={s.hint}>{hint}</ThemedText>}
      {children}
    </View>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity style={[s.chip, on && s.chipOn]} onPress={onPress} accessibilityRole="button"
      accessibilityState={{ selected: on }}>
      <ThemedText style={[s.chipText, on && s.chipTextOn]}>{label}</ThemedText>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  section: { padding: 16, borderRadius: 18, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5E7EB', gap: 8 },
  sectionTitle: { fontSize: 14.5, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#111827' },
  hint: { fontSize: 12, lineHeight: 17, fontFamily: Fonts.poppins, color: '#6B7280' },
  input: {
    borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10,
    fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppins, color: '#111827', backgroundColor: '#F9FAFB',
  },
  multi: { minHeight: 84, textAlignVertical: 'top' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: '#E5E7EB', backgroundColor: '#FFFFFF' },
  chipOn: { backgroundColor: '#111827', borderColor: '#111827' },
  chipText: { fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppinsSemiBold, color: '#374151' },
  chipTextOn: { color: '#FFFFFF' },
  save: { paddingVertical: 14, borderRadius: 14, alignItems: 'center', backgroundColor: '#FFCE48' },
  saveOff: { opacity: 0.5 },
  saveText: { fontSize: 15, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#111827' },
});
