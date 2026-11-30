import { ThemedText } from '@/components/themed-text';
import { Colors, Fonts } from '@/constants/theme';
import { liftBottom, useBottomInset } from '@/hooks/use-bottom-inset';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { SkoFyApi, type CustomerTrip } from '@/services/api';
import { callTapAllowed } from '@/services/callManager';
import { decodePolyline } from '@/services/route';
import { openServiceRoom } from '@/services/service-room';
import { router, useLocalSearchParams } from 'expo-router';
import { ChevronLeft, MapPin, MessageSquare, Phone, Radio } from 'lucide-react-native';
import React, { useEffect, useRef, useState } from 'react';
import { Platform, StatusBar, StyleSheet, TouchableOpacity, View } from 'react-native';

let MapView: any;
let Marker: any;
let Polyline: any;
let PROVIDER_GOOGLE: any;

if (Platform.OS !== 'web') {
  try {
    const maps = require('react-native-maps');
    MapView = maps.default;
    Marker = maps.Marker;
    Polyline = maps.Polyline;
    PROVIDER_GOOGLE = maps.PROVIDER_GOOGLE;
  } catch {}
}

type LatLng = { latitude: number; longitude: number };

const POLL_MS = 4000;
const ANIM_TICK_MS = 50;

// A job at your place: the customer coming to you — the mirror of the
// customer's tracking screen. Their in-app directions share where they are
// and what's left (skofy-backend app/domain/host_trip.py); this asks for it
// every few seconds. Nothing once they've checked in, and nothing when they
// use another maps app or close theirs.
export default function CustomerComingScreen() {
  const bottomInset = useBottomInset();
  const colorScheme = useColorScheme() ?? 'light';
  const themeColors = Colors[colorScheme];
  const styles = React.useMemo(() => makeStyles(themeColors), [colorScheme]);
  const { jobId, name: nameParam, title } = useLocalSearchParams<{ jobId: string; name?: string; title?: string }>();

  const [trip, setTrip] = useState<CustomerTrip | null>(null);
  const [failed, setFailed] = useState(false);
  const [mapError, setMapError] = useState(!MapView);
  const [shown, setShown] = useState<LatLng | null>(null);
  const [road, setRoad] = useState<LatLng[]>([]);
  const mapRef = useRef<any>(null);
  const fittedRef = useRef(false);
  const fromRef = useRef<LatLng | null>(null);
  const toRef = useRef<LatLng | null>(null);
  const startedRef = useRef(0);
  const shownRef = useRef<LatLng | null>(null);
  const roadKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!jobId) return;
    let live = true;
    const load = async () => {
      try {
        const next = await SkoFyApi.jobs.customerTrip(jobId);
        if (!live) return;
        // No trip to make (checked in, done, cancelled — a late "on the way"
        // tap): the job itself, where the next step is, never a map of nothing
        // with a call to a closed job. Its owner, watching, to the business's view.
        if (!next.travelling) {
          live = false;
          if (next.can_contact === false) router.replace({ pathname: '/business-job' as any, params: { jobId } });
          else openServiceRoom(jobId, { replaceCurrent: true });
          return;
        }
        setTrip(next);
        setFailed(false);
        if (next.lat != null && next.lng != null) {
          fromRef.current = shownRef.current ?? { latitude: next.lat, longitude: next.lng };
          toRef.current = { latitude: next.lat, longitude: next.lng };
          startedRef.current = Date.now();
        }
        if (next.route && next.route !== roadKeyRef.current) {
          roadKeyRef.current = next.route;
          setRoad(decodePolyline(next.route));
        }
      } catch (err: any) {
        if (!live) return;
        // Not theirs any more (taken by a teammate, gone): nothing to wait for here.
        if (err?.error_code === 'NOT_FOUND' || err?.error_code === 'FORBIDDEN') {
          live = false;
          if (router.canGoBack()) router.back();
          else router.replace('/(tabs)' as any);
          return;
        }
        setFailed(true);
      }
    };
    void load();
    const timer = setInterval(load, POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [jobId]);

  // Glide between updates instead of jumping every few seconds.
  useEffect(() => {
    const tick = setInterval(() => {
      if (!toRef.current) return;
      const from = fromRef.current ?? toRef.current;
      const p = Math.min(1, (Date.now() - startedRef.current) / POLL_MS);
      // Still: nothing to redraw.
      const now = shownRef.current;
      if (p >= 1 && now && now.latitude === toRef.current.latitude && now.longitude === toRef.current.longitude) return;
      const at = {
        latitude: from.latitude + (toRef.current.latitude - from.latitude) * p,
        longitude: from.longitude + (toRef.current.longitude - from.longitude) * p,
      };
      shownRef.current = at;
      setShown(at);
    }, ANIM_TICK_MS);
    return () => clearInterval(tick);
  }, []);

  const place: LatLng | null = trip?.dest_lat != null && trip?.dest_lng != null
    ? { latitude: trip.dest_lat, longitude: trip.dest_lng } : null;

  // Both in view, once.
  useEffect(() => {
    if (fittedRef.current || !mapRef.current || !shown) return;
    fittedRef.current = true;
    mapRef.current.fitToCoordinates(place ? [shown, place] : [shown], {
      edgePadding: { top: 100, right: 60, bottom: 300, left: 60 }, animated: true,
    });
  }, [shown, place]);

  const who = trip?.customer_name || nameParam || 'Your customer';
  const openChat = (autoCall: boolean) => {
    if (!jobId || (autoCall && !callTapAllowed())) return;
    router.push({
      pathname: '/chat' as any,
      params: { jobId, name: who, jobTitle: title ?? '', ...(autoCall ? { autoCall: 'true' } : {}) },
    });
  };

  const ago = (s: number) => (s < 90 ? 'a minute ago' : `${Math.round(s / 60)} min ago`);
  const status = !trip
    ? (failed ? 'Couldn’t reach Dodorez — trying again…' : 'Checking…')
    : !trip.travelling
      ? 'No trip to your place right now — they’ve checked in, or it isn’t time yet.'
      : trip.arrived
        ? 'They’ve arrived — ask for their check-in code.'
        : trip.sharing
        ? 'Live from their Dodorez directions.'
        : trip.lat != null
          ? `Not sharing right now — last seen ${ago(trip.seconds_ago ?? 0)}.`
          : 'They haven’t opened their directions in Dodorez yet.';
  const live = !!trip?.sharing;

  return (
    <View style={styles.container}>
      <StatusBar translucent backgroundColor="transparent" barStyle="dark-content" />
      {mapError || !shown ? (
        <View style={styles.fallback}>
          <MapPin size={48} color="#9CA3AF" />
          <ThemedText style={styles.fallbackText}>{mapError ? 'Map unavailable on this device.' : status}</ThemedText>
        </View>
      ) : (
        <MapView
          toolbarEnabled={false}
          ref={mapRef}
          style={StyleSheet.absoluteFillObject}
          provider={PROVIDER_GOOGLE}
          initialRegion={{ ...shown, latitudeDelta: 0.05, longitudeDelta: 0.05 }}
          showsUserLocation={false}
          onError={() => setMapError(true)}
        >
          {road.length >= 2 && <Polyline coordinates={road} strokeWidth={5} strokeColor="#4285F4" />}
          <Marker
            coordinate={shown}
            image={require('@/assets/images/provider-marker.png')}
            anchor={{ x: 0.5, y: 0.5 }}
            rotation={trip?.heading ?? 0}
            flat
          />
          {place && (
            <Marker coordinate={place} title="Your place" image={require('@/assets/images/destination-pin.png')} anchor={{ x: 0.5, y: 1.0 }} />
          )}
        </MapView>
      )}

      <TouchableOpacity style={styles.backBtn} onPress={() => router.back()} accessibilityLabel="Back">
        <ChevronLeft size={24} color="#000" />
      </TouchableOpacity>

      <View style={liftBottom(styles.panel, bottomInset)}>
        <View style={styles.etaRow}>
          <View>
            <ThemedText style={styles.label}>{trip?.arrived ? 'At your place' : live ? 'Arriving in' : 'On the way'}</ThemedText>
            <ThemedText style={styles.etaText}>
              {trip?.arrived ? 'Arrived' : trip?.eta_min != null && trip.travelling ? `${trip.eta_min} min${trip.eta_min === 1 ? '' : 's'}` : '—'}
            </ThemedText>
          </View>
          <View style={styles.badge}>
            <ThemedText style={styles.badgeText}>
              {trip?.distance_mi != null && trip.travelling ? `${Number(trip.distance_mi).toFixed(1)} mi` : '—'}
            </ThemedText>
          </View>
        </View>
        <View style={styles.statusRow}>
          <Radio size={14} color={live ? '#16A34A' : '#9CA3AF'} />
          <ThemedText style={styles.statusText}>{status}</ThemedText>
        </View>
        <View style={styles.contactRow}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <ThemedText style={styles.contactLabel}>Customer</ThemedText>
            <ThemedText style={styles.contactName} numberOfLines={1}>{who}</ThemedText>
          </View>
          {/* The job's chat and calls are its two people's: not a business's owner watching. */}
          {trip?.can_contact !== false && (
            <>
              <TouchableOpacity style={[styles.contactBtn, { backgroundColor: '#DCFCE7' }]} onPress={() => openChat(true)}
                accessibilityRole="button" accessibilityLabel={`Call ${who}`}>
                <Phone size={18} color="#16A34A" />
              </TouchableOpacity>
              <TouchableOpacity style={[styles.contactBtn, { backgroundColor: '#DBEAFE' }]} onPress={() => openChat(false)}
                accessibilityRole="button" accessibilityLabel={`Chat with ${who}`}>
                <MessageSquare size={18} color="#2563EB" />
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>
    </View>
  );
}

function makeStyles(t: typeof Colors.light) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: '#F3F4F6' },
    backBtn: {
      position: 'absolute', top: Platform.OS === 'ios' ? 56 : 44, left: 16, zIndex: 10,
      width: 40, height: 40, borderRadius: 20, backgroundColor: '#fff', justifyContent: 'center', alignItems: 'center',
      shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 6, elevation: 4,
    },
    panel: {
      position: 'absolute', bottom: Platform.OS === 'ios' ? 40 : 24, left: 16, right: 16,
      backgroundColor: t.card, borderRadius: 24, padding: 20,
      shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, elevation: 8,
    },
    etaRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
    label: { fontSize: 13, lineHeight: 17, fontFamily: Fonts.poppins, color: t.textSecondary },
    etaText: { fontSize: 24, lineHeight: 30, fontFamily: Fonts.poppinsBold, color: t.textPrimary, marginTop: 2 },
    badge: { backgroundColor: t.inputFilled, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 14 },
    badgeText: { fontSize: 15, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: t.textPrimary },
    statusRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 14 },
    statusText: { flex: 1, fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppins, color: t.textSecondary },
    contactRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    contactLabel: { fontSize: 12, lineHeight: 16, fontFamily: Fonts.poppins, color: t.textSecondary },
    contactName: { fontSize: 15, lineHeight: 19, fontFamily: Fonts.poppinsSemiBold, color: t.textPrimary },
    contactBtn: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    fallback: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 16, padding: 40 },
    fallbackText: { fontSize: 15, lineHeight: 20, fontFamily: Fonts.poppins, color: '#6B7280', textAlign: 'center' },
  });
}
