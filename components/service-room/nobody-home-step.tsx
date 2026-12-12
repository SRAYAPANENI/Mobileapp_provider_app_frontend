import { Text } from '@/components/scaled-text';
import { Fonts } from '@/constants/theme';
import { SkoFyApi } from '@/services/api';
import { currentPosition } from '@/services/live-position';
import { shrinkPhoto } from '@/services/photo';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { Camera, Home, X } from 'lucide-react-native';
import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';

// Nobody will be home (docs/AI_CUSTOMER_AGENT_DESIGN.md §15): the customer
// agreed the work can be done while they're out. Nobody is there to give a
// code, so photos taken at the address — location checked by the server —
// stand in for it: one on arrival, and the finished work at the end. The
// customer's pay is then held for a day so they can check the photos.

type Photo = { uri: string; mimeType: string };
type OnError = (title: string, message: string) => void;

/** The work photos the server takes at most (app/domain/nobody_home.py). */
const MAX_WORK_PHOTOS = 6;

async function shoot(onError: OnError): Promise<Photo | null> {
  const { status } = await ImagePicker.requestCameraPermissionsAsync();
  if (status !== 'granted') {
    onError('Camera Permission Required', 'Allow camera access in your device settings to take the job photos.');
    return null;
  }
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
  const shot = !result.canceled ? result.assets[0] : null;
  return shot ? shrinkPhoto(shot) : null;   // services/photo.ts
}

async function coordsOrSay(onError: OnError): Promise<{ latitude: number; longitude: number } | null> {
  const coords = await currentPosition();
  if (!coords) onError('Location Required', 'Turn on location — the photos only count at the job’s address.');
  return coords;
}

function explain(err: any, onError: OnError, fallbackTitle: string) {
  onError(err?.error_code === 'NOT_AT_LOCATION' ? 'Not at the Job' : fallbackTitle, err?.message ?? 'Please try again.');
}

function Banner({ body }: { body: string }) {
  return (
    <View style={s.banner}>
      <Home size={16} color="#92400E" />
      <View style={{ flex: 1 }}>
        <Text style={s.bannerTitle}>Nobody will be home</Text>
        <Text style={s.bannerBody}>{body}</Text>
      </View>
    </View>
  );
}

/** On arrival: one photo at the address starts the visit — no code to ask for. */
export function NobodyHomeArrival({ jobId, onStarted, onError }: { jobId: string; onStarted: () => void; onError: OnError }) {
  const [sending, setSending] = useState(false);

  const arrive = async () => {
    const photo = await shoot(onError);
    if (!photo) return;
    setSending(true);
    try {
      const coords = await coordsOrSay(onError);
      if (!coords) return;
      await SkoFyApi.jobs.arriveNobodyHome(jobId, photo, coords.latitude, coords.longitude);
      onStarted();
    } catch (err: any) {
      explain(err, onError, 'Could Not Start');
    } finally {
      setSending(false);
    }
  };

  return (
    <View style={s.wrap}>
      <Banner body="The customer is out and agreed to the work without them. Don't go inside. At the address, take a photo that shows where you are — it starts the job in place of their code." />
      <TouchableOpacity style={[s.primary, sending && s.dim]} onPress={arrive} disabled={sending}>
        {sending ? <ActivityIndicator color="#fff" /> : (
          <>
            <Camera size={18} color="#fff" />
            <Text style={s.primaryText}>Take Arrival Photo</Text>
          </>
        )}
      </TouchableOpacity>
    </View>
  );
}

/** At the end: photos of the finished work complete the job. */
export function NobodyHomeFinish({ jobId, onFinished, onError }: { jobId: string; onFinished: () => void; onError: OnError }) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [sending, setSending] = useState(false);

  const add = async () => {
    if (photos.length >= MAX_WORK_PHOTOS) return;
    const photo = await shoot(onError);
    if (photo) setPhotos((prev) => [...prev, photo]);
  };

  const finish = async () => {
    if (!photos.length || sending) return;
    setSending(true);
    try {
      const coords = await coordsOrSay(onError);
      if (!coords) return;
      await SkoFyApi.jobs.finishNobodyHome(jobId, photos, coords.latitude, coords.longitude);
      onFinished();
    } catch (err: any) {
      explain(err, onError, 'Could Not Finish');
    } finally {
      setSending(false);
    }
  };

  return (
    <View style={s.wrap}>
      <Banner body="Photograph the finished work before you leave — the customer checks these, and you're paid a day later unless they report a problem. Take new photos at the address; older or reused ones are refused." />
      <View style={s.photos}>
        {photos.map((p, i) => (
          <View key={p.uri}>
            <Image source={{ uri: p.uri }} style={s.thumb} contentFit="cover" />
            <TouchableOpacity style={s.remove} onPress={() => setPhotos((prev) => prev.filter((_, j) => j !== i))}>
              <X size={10} color="#fff" />
            </TouchableOpacity>
          </View>
        ))}
        {photos.length < MAX_WORK_PHOTOS && (
          <TouchableOpacity style={s.add} onPress={add}>
            <Camera size={18} color="#374151" />
            <Text style={s.addText}>Photo</Text>
          </TouchableOpacity>
        )}
      </View>
      <TouchableOpacity style={[s.primary, (!photos.length || sending) && s.dim]} onPress={finish} disabled={!photos.length || sending}>
        {sending ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>Send Photos & Finish</Text>}
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 10, marginBottom: 14 },
  banner: {
    flexDirection: 'row', gap: 8, padding: 12, borderRadius: 14,
    backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A',
  },
  bannerTitle: { fontSize: 13.5, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#92400E' },
  bannerBody: { fontSize: 12.5, lineHeight: 18, fontFamily: Fonts.poppins, color: '#78350F' },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumb: { width: 60, height: 60, borderRadius: 10 },
  remove: {
    position: 'absolute', top: -6, right: -6, width: 18, height: 18, borderRadius: 9,
    backgroundColor: '#111827', alignItems: 'center', justifyContent: 'center',
  },
  add: {
    width: 60, height: 60, borderRadius: 10, borderWidth: 1, borderStyle: 'dashed', borderColor: '#9CA3AF',
    alignItems: 'center', justifyContent: 'center', gap: 2,
  },
  addText: { fontSize: 10.5, lineHeight: 14, fontFamily: Fonts.poppinsSemiBold, color: '#374151' },
  // The room's main button (components/service-room/styles.ts primaryBtn).
  primary: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    backgroundColor: '#16A34A', paddingVertical: 16, borderRadius: 16,
  },
  primaryText: { fontSize: 16, lineHeight: 22, fontFamily: Fonts.poppinsBold, color: '#fff' },
  dim: { opacity: 0.6 },
});
