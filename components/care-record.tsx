import { Popup, PopupCard } from '@/components/popup';
import { usePhotoViewer } from '@/components/photo-viewer';
import { Text } from '@/components/scaled-text';
import { Fonts } from '@/constants/theme';
import { SkoFyApi, type CareRecord } from '@/services/api';
import { Image } from 'expo-image';
import { Camera, X } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';

const when = (iso: string) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Whether a job has a care record to show: it took hand-over photos, and they were taken. */
export function hasCareRecord(job: any): boolean {
  return (job?.steps ?? []).includes('HANDOVER_PHOTOS') && !!job?.handover_at;
}

// What was in your care, as the customer sees it too (customer app
// components/care-panel.tsx): the hand-over photos and every update. The
// provider's proof of the state it came in — at the hand-back, after the job,
// in a dispute. Read from GET /jobs/{id}/care-updates (both sides may).
export function CareRecordCard({ jobId, version = 0, sayIfEmpty = false }: {
  jobId: string; version?: number;
  /** Opened on purpose (the history's button): say so when there's nothing, rather than show nothing. */
  sayIfEmpty?: boolean;
}) {
  const [record, setRecord] = useState<CareRecord | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setFailed(false);
    SkoFyApi.jobs.careRecord(jobId)
      .then((r) => { if (live) setRecord(r); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [jobId, version]);

  if (!record) {
    if (failed) return sayIfEmpty ? <Text style={s.empty}>Couldn’t load the photos. Check your connection and try again.</Text> : null;
    return <ActivityIndicator color="#111827" style={{ marginVertical: 8 }} />;
  }
  if (record.handover_photos.length === 0 && record.updates.length === 0) {
    return sayIfEmpty ? <Text style={s.empty}>No photos or updates for this job.</Text> : null;
  }
  return <CareRecordView record={record} />;
}

/** A care record already in hand — e.g. in a business's job detail (its owner and dispatchers). */
export function CareRecordView({ record }: { record: CareRecord }) {
  const photoViewer = usePhotoViewer();
  if (record.handover_photos.length === 0 && record.updates.length === 0) return null;
  return (
    <View style={s.card}>
      <View style={s.head}>
        <Camera size={15} color="#111827" />
        <Text style={s.title}>Photos and updates</Text>
      </View>
      {record.handover_photos.length > 0 && (
        <View style={s.entry}>
          <Text style={s.when}>Handed over {record.handover_at ? when(record.handover_at) : ''}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {record.handover_photos.map((p, i) => (
              <TouchableOpacity key={p.url} activeOpacity={0.9} accessibilityRole="button" accessibilityLabel="Open the photo full size"
                onPress={() => photoViewer.open(record.handover_photos.map((h) => ({ uri: h.url, caption: 'Handed over' })), i)}>
                <Image source={{ uri: p.url }} style={s.photo} contentFit="cover" />
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}
      {/* Newest last, after the hand-over: the stay in order. */}
      {[...record.updates].reverse().map((u) => (
        <View key={u.id} style={s.entry}>
          <Text style={s.when}>{when(u.created_at)}</Text>
          {u.note ? <Text style={s.body}>{u.note}</Text> : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {u.photo_urls.map((url, i) => (
              <TouchableOpacity key={url} activeOpacity={0.9} accessibilityRole="button" accessibilityLabel="Open the photo full size"
                onPress={() => photoViewer.open(u.photo_urls.map((p) => ({ uri: p, caption: u.note || when(u.created_at) })), i)}>
                <Image source={{ uri: url }} style={s.photo} contentFit="cover" />
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      ))}
      {photoViewer.element}
    </View>
  );
}

/** The same, from the job history: a sheet over the list. */
export function CareRecordSheet({ jobId, title, onClose }: { jobId: string | null; title?: string; onClose: () => void }) {
  return (
    <Popup closeOn="outside" visible={!!jobId} transparent animationType="fade" onClose={onClose} statusBarTranslucent>
      <View style={s.backdrop}>
        <PopupCard style={s.sheet}>
          <View style={s.sheetHead}>
            <Text style={[s.title, { flex: 1 }]} numberOfLines={1}>{title || 'Photos and updates'}</Text>
            <TouchableOpacity onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={s.close}>
              <X size={18} color="#111827" />
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={{ paddingBottom: 8 }}>
            {!!jobId && <CareRecordCard jobId={jobId} sayIfEmpty />}
          </ScrollView>
        </PopupCard>
      </View>
    </Popup>
  );
}

const s = StyleSheet.create({
  card: { padding: 14, borderRadius: 14, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E5E7EB', gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 15, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#111827' },
  body: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppins, color: '#111827' },
  empty: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppins, color: '#6B7280', textAlign: 'center', paddingVertical: 16 },
  when: { fontSize: 11.5, lineHeight: 15, fontFamily: Fonts.poppinsSemiBold, color: '#6B7280' },
  entry: { gap: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#F3F4F6' },
  photo: { width: 96, height: 96, borderRadius: 10, marginRight: 8, backgroundColor: '#F3F4F6' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 20 },
  sheet: { maxHeight: '80%', borderRadius: 20, backgroundColor: '#F9FAFB', padding: 14, gap: 10 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  close: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E5E7EB' },
});
