import { PayWayChip, isPayUnit, payWayHint } from '@/components/pay-way';
import { CareSheetCard } from '@/components/care-sheet-card';
import { OfflineScreen, useOfflinePage } from '@/components/offline-gate';
import { AppAlert } from '@/components/app-alert';
import { showDialog } from '@/components/alert-host';
import { AgentJobView } from '@/components/agent/agent-job-view';
import { purchaseSummary } from '@/services/pickupDelivery';
import { severalSkillsRule } from '@/services/several-skills';
import React, { useCallback, useState, useEffect, useRef } from 'react';
import { StyleSheet, View, ScrollView, TouchableOpacity, SafeAreaView, Platform, Dimensions, ActivityIndicator, Pressable, LayoutChangeEvent } from 'react-native';
import { Text } from '@/components/scaled-text';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { openDashboardTab, openServiceRoom } from '@/services/service-room';
import { ChevronLeft, MapPin, Clock, ShieldCheck, Play, Navigation, Lock, Zap, XCircle, CheckCircle2, Home, Users, Package, Flag, Receipt, Route as RouteIcon, ListChecks, Maximize2, X } from 'lucide-react-native';
import { Image } from 'expo-image';
import { Video, ResizeMode } from 'expo-av';
import Svg, { Circle, LinearGradient, Stop, Defs } from 'react-native-svg';
import { Colors, Fonts } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import MapView, { Marker, PROVIDER_GOOGLE, Polyline } from 'react-native-maps';
import { useRoadRoute } from '@/hooks/use-road-route';
import { estimate, type Progress } from '@/services/route';
import * as Location from 'expo-location';
import { checkFeasibility, FeasibilityResult, FIT_LABEL, fitText, calculateDistance, estimateDriveMinutes, formatDriveTime } from '@/services/schedulingEngine';
import { resolveApplyGate } from '@/services/applyErrorGate';
import { SkoFyApi, errorText } from '@/services/api';
import Animated, { FadeInUp, FadeInRight } from 'react-native-reanimated';
import { getJobById, JOBS_LIST } from '@/data/jobsData';
import { useBottomInset } from '@/hooks/use-bottom-inset';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMyBusiness } from '@/hooks/use-my-business';
import { inHours } from '@/components/business/work-hours';
import { usePullRefresh } from '@/hooks/use-pull-refresh';

import { Popup } from '@/components/popup';
const { width } = Dimensions.get('window');

type MapRegion = { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number };

// Equirectangular approximation — accurate enough at the street-level zoom this
// map preview sits at — turns a lat/lng into a pixel offset within the map box.
function projectToScreen(lat: number, lng: number, region: MapRegion, boxWidth: number, boxHeight: number) {
  const x = ((lng - (region.longitude - region.longitudeDelta / 2)) / region.longitudeDelta) * boxWidth;
  const y = ((region.latitude + region.latitudeDelta / 2 - lat) / region.latitudeDelta) * boxHeight;
  return { x, y };
}




/** One fact on the page: an icon, what it is, and its value. */
const FactRow = ({ icon, label, value, styles }: { icon: React.ReactNode; label: string; value: string; styles: any }) => (
  <View style={styles.factRow}>
    <View style={styles.factIcon}>{icon}</View>
    <View style={{ flex: 1 }}>
      <Text style={styles.summaryStatLabel}>{label}</Text>
      <Text style={styles.summaryStatValue}>{value}</Text>
    </View>
  </View>
);

const SkillMatchCircle = ({ percentage, caption, styles }: { percentage: number; caption: string; styles: any }) => {
  const size = 110;
  const strokeWidth = 10;
  const center = size / 2;
  const radius = (size - strokeWidth) / 2;
  const circumference = radius * 2 * Math.PI;
  const offset = circumference - (percentage / 100) * circumference;

  return (
    <View style={styles.skillMatchContainer}>
      <Svg width={size} height={size}>
        <Defs>
          <LinearGradient id="grad" x1="0%" y1="0%" x2="100%" y2="0%">
            <Stop offset="0%" stopColor="#FFCE48" />
            <Stop offset="50%" stopColor="#10B981" />
            <Stop offset="100%" stopColor="#3B82F6" />
          </LinearGradient>
        </Defs>
        {/* Background Circle */}
        <Circle
          cx={center}
          cy={center}
          r={radius}
          stroke="#F3F4F6"
          strokeWidth={strokeWidth}
          fill="none"
        />
        {/* Progress Circle */}
        <Circle
          cx={center}
          cy={center}
          r={radius}
          stroke="url(#grad)"
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          fill="none"
          transform={`rotate(-90, ${center}, ${center})`}
        />
      </Svg>
      {/* The label in the app's own text, centred on the ring: SVG text
          ignores Poppins on Android and split "100" from "%". */}
      <View style={[styles.skillMatchLabel, { width: size, height: size }]} pointerEvents="none">
        <Text style={styles.skillMatchCaption}>Skill match</Text>
        <Text style={styles.skillMatchValue} numberOfLines={1} adjustsFontSizeToFit>{`${Math.round(percentage)}%`}</Text>
      </View>
      <Text style={styles.skillMeterText}>
        {caption}
      </Text>
    </View>
  );
};

// What a delivery takes to carry (skofy-backend app/domain/trip_fare.py).
const ITEM_SIZE_WORDS: Record<string, string> = {
  SMALL: 'Fits in a bag', MEDIUM: 'A box', LARGE: 'Fills a car trunk', BULKY: 'Needs a van or pickup truck',
};

const UNIT_WORD: Record<string, string> = { HOUR: 'hour', DAY: 'day', NIGHT: 'night', VISIT: 'visit', TRIP: 'trip' };

/** A job priced up front, as this provider sees it: their total, or what's
 * missing to apply. null for a job priced by a quote. */
function upfrontPricing(j: any): { myPrice: any; unitWord: string; rate: string; duration: string } | null {
  if (!(j.steps ?? []).includes('PAY_UPFRONT')) return null;
  const unitWord = UNIT_WORD[j.shape?.pricing_unit] ?? 'unit';
  const myPrice = j.my_price ?? j.upfront_price ?? null;
  if (!myPrice) return { myPrice: null, unitWord, rate: 'Your price', duration: `per ${unitWord}` };
  const qty = Number(myPrice.quantity);
  return {
    myPrice, unitWord,
    rate: `$${Number(myPrice.total).toFixed(2)}`,
    // A trip's fare already says its miles ("… 4.2 mi × $1.50 = $12.30").
    duration: j.shape?.pricing_unit === 'TRIP' ? 'this trip' : `${qty} ${unitWord}${qty === 1 ? '' : 's'}`,
  };
}

/** A moment in the job's own time zone: "Tue, Nov 18, 3:00 PM". */
function whenText(iso: string | null | undefined, timeZone?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  try {
    return d.toLocaleString('en-US', timeZone ? { ...opts, timeZone } : opts);
  } catch {
    return d.toLocaleString('en-US', opts);   // a zone this phone doesn't know
  }
}

const HIDDEN_UNTIL_HIRED = 'Exact address shown once you’re hired';

const WEEKDAY: Record<string, string> = { MO: 'Mon', TU: 'Tue', WE: 'Wed', TH: 'Thu', FR: 'Fri', SA: 'Sat', SU: 'Sun' };

/** When the work is: its start (or as soon as possible), its end for a
 * window or a stay, and how it repeats. */
function scheduleText(j: any): string {
  const tz = j.timezone ?? null;
  const start = whenText(j.scheduled_at, tz);
  const end = whenText(j.shape?.ends_at, tz);
  const rec = j.shape?.recurrence;
  const parts = [start ?? 'As soon as possible'];
  if (end) parts.push(`until ${end}`);
  if (rec?.freq) {
    const days = Array.isArray(rec.days) && rec.days.length ? ` on ${rec.days.map((d: string) => WEEKDAY[d] ?? d).join(', ')}` : '';
    parts.push(`repeats ${String(rec.freq).toLowerCase()}${days}`);
  }
  return parts.join(' · ');
}

type MapPoint = { latitude: number; longitude: number };

/**
 * The job's map: where the job is (the pickup, for a delivery), the drop-off,
 * the roads between them and from you, and you. Used twice on this screen —
 * the small preview and the full-screen view — so both always show the same.
 * It never sends anyone out to Google Maps (no toolbar).
 *
 * Your own dot is a plain view laid over the map, projected from the map's
 * live viewport, not Marker children: on Android react-native-maps turns a
 * Marker's children into a bitmap, and that crops custom views unreliably,
 * worst on one that re-renders on every GPS update (same fix as
 * business-map.tsx and the customer app's provider-map.tsx).
 */
function JobMap({ job, userLocation, toJob, tripRoad, styles, full = false }: {
  job: any;
  userLocation: MapPoint | null;
  toJob: Progress | null;
  tripRoad: Progress | null;
  styles: ReturnType<typeof makeStyles>;
  /** Full screen: fits the job, the drop-off and you in view. */
  full?: boolean;
}) {
  const mapRef = useRef<MapView>(null);
  const start: MapRegion = {
    latitude: job.coordinates.latitude,
    longitude: job.coordinates.longitude,
    latitudeDelta: 0.05,
    longitudeDelta: 0.05,
  };
  // Seeded with the initial region, so your dot shows before the first gesture.
  const [region, setRegion] = useState<MapRegion>(start);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const approximate = job.locationApproximate && !job.isOngoing;

  const fitAll = () => {
    if (!full) return;
    const points: MapPoint[] = [job.coordinates];
    if (job.jobKind === 'PICKUP_DROPOFF' && job.dropoffCoordinates) points.push(job.dropoffCoordinates);
    if (userLocation) points.push(userLocation);
    if (points.length < 2) return;
    // Room at the top for the close button; the details card sits below the map.
    mapRef.current?.fitToCoordinates(points, { edgePadding: { top: 110, right: 60, bottom: 60, left: 60 }, animated: false });
  };

  // Your location often comes after the map is ready (a slow GPS fix): fit
  // once more when it first arrives, so you're in view too.
  const fittedWithYou = useRef(false);
  const mapReady = useRef(false);
  useEffect(() => {
    if (full && mapReady.current && userLocation && !fittedWithYou.current) {
      fittedWithYou.current = true;
      fitAll();
    }
    // Only your location's arrival matters; `full` never changes for a map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userLocation]);

  return (
    <>
      <MapView
        ref={mapRef}
        // No Google toolbar: tapping a pin must not send people out to Google Maps.
        toolbarEnabled={false}
        provider={PROVIDER_GOOGLE}
        style={styles.map}
        initialRegion={start}
        scrollEnabled
        // Never turned or tilted: your dot is laid over the map north-up and flat.
        rotateEnabled={false}
        pitchEnabled={false}
        onMapReady={() => { mapReady.current = true; fittedWithYou.current = !!userLocation; fitAll(); }}
        onLayout={(e: LayoutChangeEvent) => setSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
        // Gesture end only, not every frame of a pan: this sits on a heavy
        // screen, and your dot moves mainly from GPS, not from panning.
        onRegionChangeComplete={setRegion}
      >
        {/* You to the job, along the roads (none drawn without a road route). */}
        {toJob && <Polyline coordinates={toJob.coords} strokeColor="#FFCE48" strokeWidth={4} />}

        {/* The job — the pickup point for a delivery. */}
        <Marker coordinate={job.coordinates} title={`${job.jobKind === 'PICKUP_DROPOFF' ? 'Pickup' : 'Job'}${approximate ? ' area (approximate)' : ' location'}`}>
          <View style={styles.customerMarkerContainer}>
            <View style={styles.customerMarkerInner}>
              <Home size={18} color="#fff" fill="#fff" />
            </View>
            <View style={styles.markerPointer} />
          </View>
        </Marker>

        {/* A delivery's drop-off, and the road from the pickup to it. */}
        {job.jobKind === 'PICKUP_DROPOFF' && job.dropoffCoordinates && (
          <>
            <Marker coordinate={job.dropoffCoordinates} title={job.locationApproximate ? 'Drop-off area (approximate)' : 'Drop-off location'} pinColor="#0EA5E9" />
            {tripRoad && <Polyline coordinates={tripRoad.coords} strokeColor="#0EA5E9" strokeWidth={4} />}
          </>
        )}
      </MapView>

      {/* You: the logo in a round dot with a white edge, in a soft halo. */}
      {userLocation && size.width > 0 && (() => {
        const pos = projectToScreen(userLocation.latitude, userLocation.longitude, region, size.width, size.height);
        return (
          <View pointerEvents="none" style={[styles.skofyMarkerContainer, { position: 'absolute', left: pos.x - 22, top: pos.y - 22 }]}>
            <View style={styles.skofyMarkerDot}>
              <Image source={require('@/assets/images/icon-mark.png')} style={styles.skofyMarkerIcon} contentFit="cover" />
            </View>
          </View>
        );
      })()}

      {/* How far you are — along the road, or the same estimate as the live maps. */}
      {userLocation && !full && (
        <View style={styles.mapDistanceOverlay}>
          <Navigation size={12} color="#FFCE48" fill="#FFCE48" />
          <Text style={styles.mapDistanceText}>
            {(toJob ? toJob.distanceMi : estimate(userLocation, job.coordinates).distanceMi).toFixed(1)} mi
          </Text>
        </View>
      )}
    </>
  );
}

export default function JobDetailsScreen() {
  const bottomInset = useBottomInset();
  const topInset = useSafeAreaInsets().top;
  const { id, autoApply } = useLocalSearchParams<{ id: string; autoApply?: string }>();
  const router = useRouter();
  const colorScheme = useColorScheme() ?? 'light';
  const themeColors = Colors[colorScheme];
  const styles = React.useMemo(() => makeStyles(themeColors), [colorScheme]);
  // An owner or dispatcher sees a job their team can take: apply as the
  // business (docs/BUSINESS_PROVIDERS_DESIGN.md §3) or for themselves.
  const myBusiness = useMyBusiness();
  const [job, setJob] = useState<any>(null);
  const teamJob = job && !job.isOngoing && !job.isClosed && myBusiness.canDispatch ? myBusiness.teamJob(job.id) : undefined;
  // The business's application is over: said in a line, not as a button that
  // does nothing beside the person's own.
  const teamOver = !!teamJob && !teamJob.applied && (!!teamJob.withdrawn || !!teamJob.rejected);
  const businessName = myBusiness.data?.business?.name ?? 'your business';
  // A dispatcher's own hours cover this job: it's the business's, not theirs
  // to apply for themselves. Unknown on the phone: the button shows, and the
  // server's answer counts.
  const myHours = myBusiness.data?.hours?.agreed;
  const inMyEmployerHours = !!(job?.workTime && myHours && inHours(myHours, new Date(job.workTime)) === true);
  const [isLoading, setIsLoading] = useState(true);
  // Set when the job fetch fails permanently (404/403) — a stale notification
  // tap (direct request, new job nearby) landing here after the job expired,
  // got reassigned, or was deleted. Without this, isLoading just goes false
  // with job still null, and the render guard below shows "Fetching Job
  // Details..." forever since it can't tell "still loading" from "never will".
  const [loadError, setLoadError] = useState<string | null>(null);
  const [userLocation, setUserLocation] = useState<{ latitude: number, longitude: number } | null>(null);
  const [mapFull, setMapFull] = useState(false);
  const [feasibility, setFeasibility] = useState<FeasibilityResult | null>(null);
  const [selectedMedia, setSelectedMedia] = useState<{
    type: 'image' | 'video',
    url: string,
    thumbnail?: string,
    title?: string
  } | null>(null);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [hiredSuccess, setHiredSuccess] = useState(false);
  // Applying is one tap — nothing to fill in (submitApplication).
  const [isApplying, setIsApplying] = useState(false);
  // App-styled replacement for the two gate Alert.alert()s below (skill test
  // / identity verification required) — a plain OS dialog looked completely
  // out of place next to the rest of this screen's branded modals.
  const [gateModal, setGateModal] = useState<{
    title: string; message: string; actionLabel: string; onAction: () => void;
  } | null>(null);

  useEffect(() => {
    let locationSubscription: Location.LocationSubscription | null = null;

    const startWatching = async () => {
      let { status } = await Location.requestForegroundPermissionsAsync();
      if (status === 'granted') {
        locationSubscription = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            distanceInterval: 10,
          },
          (loc) => {
            setUserLocation({
              latitude: loc.coords.latitude,
              longitude: loc.coords.longitude,
            });
          }
        );
      }
    };

    startWatching();

    return () => {
      if (locationSubscription) {
        locationSubscription.remove();
      }
    };
  }, []);

  // Quiet: a pull-down reload keeps the job on screen while it reloads.
  const fetchJobAndLocation = useCallback(async (quiet = false) => {
      if (!quiet) { setIsLoading(true); setLoadError(null); }   // a reload starts clean
      try {
        // Getting a GPS fix can take many seconds (cold start, indoors, etc.)
        // — it's only needed for the map/distance, not the job details
        // themselves, so it shouldn't block showing the job at all. Used to
        // be awaited before the job fetch even started, making the whole
        // screen feel like it was "fetching too late" when really it was
        // just stuck waiting on location first.
        Location.requestForegroundPermissionsAsync()
          .then(({ status }) => status === 'granted' ? Location.getCurrentPositionAsync({}) : null)
          .then((loc) => {
            if (loc) setUserLocation({ latitude: loc.coords.latitude, longitude: loc.coords.longitude });
          })
          .catch((err) => console.error('Failed to get current location:', err));

        // Fetch job details — try API first, fall back to local mock data.
        // getActive() feeds the feasibility/conflict check below (this
        // provider's other booked jobs to check the new one against) — it's
        // chained with its own .catch so a failure here can't be mistaken
        // for the job fetch itself failing and trigger the mock-data fallback.
        let jobData: any;
        let activeJobsRaw: any[] = [];
        try {
          const [raw, activeRes] = await Promise.all([
            SkoFyApi.jobs.get(id || ''),
            SkoFyApi.jobs.getActive().catch(() => []),
          ]);
          activeJobsRaw = Array.isArray(activeRes) ? activeRes : [];
          const j = raw as any;
          // Checking job.status alone here was a real bug: if a DIFFERENT
          // provider got hired (job moves to ACCEPTED/IN_PROGRESS), every
          // other provider who'd applied — or even just opened this job's
          // details — would also see "Enter Service Room" as if it were
          // their own active job, since nothing checked that THEY were the
          // one actually assigned. my_application_status === 'HIRED' is the
          // one signal that's actually about this specific viewer.
          // Bidding is retired — a hired provider now passes through
          // INSPECTING/INVOICE_PENDING before IN_PROGRESS too; without these
          // here, a provider mid-inspection on their OWN job would fall
          // through to a generic "Apply" state instead of "Enter Service Room".
          const isOngoing = ['ACCEPTED', 'INSPECTING', 'INVOICE_PENDING', 'IN_PROGRESS'].includes(j.status) && j.my_application_status === 'HIRED';
          // Job has moved past open bidding and it wasn't this provider who
          // got it — they can no longer apply, whether they tried or not.
          const isLockedByOther = ['ACCEPTED', 'INSPECTING', 'INVOICE_PENDING', 'IN_PROGRESS', 'COMPLETED'].includes(j.status) && j.my_application_status !== 'HIRED';
          // Distinct from isLockedByOther — the job just died (customer
          // cancelled, expired unhired, or is under dispute) rather than
          // someone else winning it. Without this, a stale direct-request
          // notification tap on a since-cancelled/expired job showed a
          // fully-tappable "Accept & Apply" button that only failed with a
          // generic "Job is not accepting bids" error after the tap.
          const isClosed = ['CANCELLED', 'DISPUTED', 'EXPIRED'].includes(j.status);
          // A quoted job has no budget (posting doesn't ask for one): the
          // visit is paid, and the work is quoted after it.
          const visitFee = Number(j.inspection_fee) > 0 ? `$${Number(j.inspection_fee)}` : null;
          const scheduledMs = j.scheduled_at ? new Date(j.scheduled_at).getTime() : null;
          const startsMs = j.by_deadline ? null : scheduledMs;
          // Priced up front (docs/JOB_SHAPE_DESIGN.md phase 4): your own
          // price for these dates, from Rates & hosting — no quoting.
          const upfront = upfrontPricing(j);
          const requiredSkills: { skill_id?: string; name: string; is_verified_by_provider: boolean }[] = j.required_skills ?? [];
          const matchedCount = requiredSkills.filter(s => s.is_verified_by_provider).length;
          const skillMatchPct = requiredSkills.length > 0
            ? Math.round((matchedCount / requiredSkills.length) * 100)
            : 0;
          jobData = {
            id: j.id?.toString() ?? id,
            title: j.title ?? 'Job',
            businessName: j.business_name ?? null,
            description: j.description ?? '',
            jobType: ['HIGH', 'EMERGENCY'].includes(j.urgency) ? 'Urgent' : j.urgency === 'LOW' ? 'Book Slot' : 'Normal',
            status: j.status,
            isOngoing,
            latitude: j.lat ?? null,
            longitude: j.lng ?? null,
            coordinates: { latitude: j.lat ?? null, longitude: j.lng ?? null },
            jobKind: j.job_type ?? 'STANDARD',
            dropoffCoordinates: (j.dropoff_lat != null && j.dropoff_lng != null)
              ? { latitude: j.dropoff_lat, longitude: j.dropoff_lng }
              : null,
            serviceMode: j.service_mode ?? 'ON_SITE',
            // Until you're hired, a home is its area (city, state, ZIP) and the
            // pin is in the neighbourhood (the server's
            // app/domain/customer_privacy.py); a store a delivery is collected
            // from is exact. Never the customer's saved address for a
            // delivery: that can be the very home being kept back.
            location: (j.job_type === 'PICKUP_DROPOFF' ? j.pickup_address : j.full_address) ?? HIDDEN_UNTIL_HIRED,
            dropoffAddress: j.job_type === 'PICKUP_DROPOFF'
              ? (j.dropoff_address ?? (j.dropoff_lat != null ? HIDDEN_UNTIL_HIRED : null))
              : null,
            dropoffNotes: j.job_type === 'PICKUP_DROPOFF' ? (j.dropoff_notes ?? null) : null,
            // When the work is (in the job's own time zone), and where.
            when: scheduleText(j),
            venue: j.shape?.venue ?? null,
            // Sent only to a business's member working at its owner's place.
            atBusiness: !!j.host_address || j.host_lat != null,
            // How their price is made up ("$6 + 4.2 mi × $1.50").
            priceText: (j.my_price ?? j.upfront_price)?.text ?? null,
            // Several skills: how they add up (services/several-skills.ts).
            pricingRule: severalSkillsRule(j.all_skills_priced, requiredSkills.length, j.shape?.pricing_unit),
            // How it's paid (components/pay-way.tsx).
            payUnit: j.shape?.pricing_unit ?? null,
            // What the customer needs the provider to have ("fenced yard", "has a van").
            needs: (j.shape?.requirements ?? []) as string[],
            applicantCount: j.applicant_count ?? 0,
            // Pickup & Delivery: what it takes to carry it (bag, box, car trunk, van).
            itemSize: j.job_type === 'PICKUP_DROPOFF' ? (j.item_size ?? 'SMALL') : null,
            // Urgent's time is its deadline: the work is now, not then.
            startTime: startsMs ?? Date.now() + 3600000,
            endTime: startsMs ? startsMs + 7200000 : Date.now() + 7200000,
            // When the work happens — its start, or when it was posted: in a
            // team member's work hours that makes it the business's job
            // (docs/EMPLOYER_PARTNERS_DESIGN.md).
            workTime: startsMs ?? new Date(j.created_at).getTime(),
            // No visit fee (online, at your place, or a free visit): just the quote.
            rate: upfront ? `${upfront.rate} / ${upfront.duration}` : visitFee ? `${visitFee} visit` : 'To quote',
            upfront,
            fee: upfront ? null
              : visitFee ? `${visitFee} for the visit — then you quote for the work` : 'You quote for the work',
            // Where it is: the area and a pin in the neighbourhood until you're
            // hired (the server's app/domain/customer_privacy.py).
            locationApproximate: !!j.location_approximate,
            tripMiles: j.trip_miles != null ? Number(j.trip_miles) : null,
            skills: requiredSkills.map(s => s.name),
            requiredSkills,
            // Pickup & Drop: from a person (the item and its worth) or a store
            // (already paid / buy for me) — known before applying.
            requirements: [purchaseSummary(j), j.notes].filter((r): r is string => !!r),
            skillMatch: skillMatchPct,
            // What's left with the provider: each pet's needs, or the item.
            custody: j.shape?.custody ?? null,
            careSheet: j.care_sheet ?? null,
            customerNotes: j.shape?.details ?? null,
            hasMedia: Array.isArray(j.images) && j.images.length > 0,
            // `images` is just bare URL strings with no type metadata — this
            // was previously hardcoded to 'image' for every entry, so a
            // video would try to render through the Image component (a
            // broken-image icon) instead of the Video player this screen
            // already has wired up for it.
            media: (j.images ?? []).map((url: string) => ({
              type: /\.(mp4|mov|m4v|webm)(\?|$)/i.test(url) ? 'video' : 'image',
              url,
              thumbnail: url,
            })),
            employer: { name: 'Customer', image: null, rating: 4.5, jobsCompleted: j.applicant_count ?? 0 },
            notes: j.notes ?? '',
            address: 'See map below',
            customerAvgPaymentRating: j.customer_avg_payment_rating ?? null,
            customerAvgBehaviourRating: j.customer_avg_behaviour_rating ?? null,
            customerReviewCount: j.customer_review_count ?? 0,
            myApplicationId: j.my_application_id ?? null,
            myApplicationStatus: j.my_application_status ?? null,
            isLockedByOther,
            isClosed,
            isDirectRequest: j.is_direct_request ?? false,
          };
        } catch (fetchErr: any) {
          // Backend doesn't know about mock job IDs — fall back to local data,
          // but only for that dev/demo case. A real backend job ID that's
          // genuinely gone (404) or no longer accessible (403 — reassigned to
          // someone else, distribution revoked) should say so, not silently
          // fall through to the generic catch below and leave the screen
          // stuck on "Fetching Job Details..." forever.
          const local = getJobById(id || '1');
          if (!local) {
            if (fetchErr?.error_code === 'NOT_FOUND' || fetchErr?.error_code === 'FORBIDDEN') {
              setLoadError("This job is no longer available — it may have expired, been reassigned, or already closed out.");
            } else if (!quiet) {
              setLoadError('Could not load this job. Check your connection and try again.');
            }
            return;
          }
          const existingJobs = (JOBS_LIST as any[])
            .filter((j: any) => j.id !== local.id && (j.isOngoing || j.status === 'Booked'))
            .map((j: any) => ({ id: j.id, startTime: j.startTime || 0, endTime: j.endTime || 0, location: { latitude: j.latitude || 0, longitude: j.longitude || 0 } }));
          const feas = local.isOngoing
            ? { feasible: true, score: 0, status: 'SAFE', reason: 'Active Job', travelTime: 0 }
            : checkFeasibility({ startTime: local.startTime || 0, endTime: local.endTime || 0, location: (local as any).coordinates ?? { latitude: local.latitude || 0, longitude: local.longitude || 0 } }, existingJobs);
          setFeasibility(feas as any);
          jobData = {
            ...local,
            coordinates: (local as any).coordinates ?? { latitude: local.latitude || 0, longitude: local.longitude || 0 },
            rate: local.fee ?? 'Negotiable',
            duration: 'project',
            requirements: (local as any).requirements || [],
            skillMatch: 85,
            employer: { name: 'Customer', image: null, rating: 4.5, jobsCompleted: 0 },
            address: local.location ?? 'See map below',
          };
          setJob(jobData);
          return;
        }
        setJob(jobData);

        // Other confirmed jobs to check this one against — same shape/fields
        // as (tabs)/index.tsx's mapActive, filtered to ones with a real
        // location (a job with no lat/lng can't have a travel-time conflict
        // computed against it and would otherwise skew the Haversine calc).
        const existingJobs = activeJobsRaw
          .filter((aj: any) => aj.job_id?.toString() !== jobData.id && aj.lat != null && aj.lng != null)
          .map((aj: any) => ({
            id: String(aj.job_id ?? aj.id),
            startTime: aj.scheduled_at && !aj.by_deadline ? new Date(aj.scheduled_at).getTime() : Date.now(),
            endTime: aj.scheduled_at && !aj.by_deadline ? new Date(aj.scheduled_at).getTime() + 7200000 : Date.now() + 7200000,
            location: { latitude: aj.lat, longitude: aj.lng },
          }));
        const result = jobData.isOngoing || jobData.latitude == null || jobData.longitude == null
          ? { feasible: true, score: 0, status: 'SAFE', reason: 'Active Job', travelTime: 0 }
          : checkFeasibility(
            { startTime: jobData.startTime, endTime: jobData.endTime, location: jobData.coordinates },
            existingJobs
          );
        setFeasibility(result as any);
      } catch (error) {
        console.error(error);
        // A failed pull-down keeps the job on screen.
        if (!quiet) setLoadError('Something went wrong loading this job. Please go back and try again.');
      } finally {
        setIsLoading(false);
      }
  }, [id]);
  useEffect(() => { fetchJobAndLocation(); }, [fetchJobAndLocation]);
  const refreshControl = usePullRefresh(() => fetchJobAndLocation(true));

  const handleApply = () => {
    if (feasibility?.status === 'NOT_FEASIBLE') {
      showDialog('Conflict Detected', 'This job overlaps with your existing bookings.');
      return;
    }
    // Accepting a direct request already IS the customer's hire decision —
    // they picked this one provider off the map before ever sending it, so
    // a fee-negotiation step here would just be friction. Skip straight to
    // hiring instead of opening the bid modal.
    if (job?.isDirectRequest) {
      handleDirectAccept();
      return;
    }
    // A job priced up front needs their own price for it first: that's what
    // the customer sees and pays (the server refuses without one).
    if (job?.upfront && !job.upfront.myPrice) {
      setGateModal({
        title: 'Set your price first',
        message: job.upfront.unitWord === 'trip'
          ? 'Add your base fare and price per mile for Pickup & Delivery in Rates & hosting, then apply.'
          : `Add your price per ${job.upfront.unitWord} for ${(job.requiredSkills?.length ?? 0) > 1 ? 'every skill this job needs' : 'this skill'} in Rates & hosting, then apply.`,
        actionLabel: 'Set my price',
        // Straight to this job's skills, opened to their prices. A trip's
        // fare is one price for all trips: the whole page, at Pickup & Delivery.
        onAction: () => {
          setGateModal(null);
          const ids = (job.requiredSkills ?? []).map((sk: any) => sk.skill_id).filter(Boolean);
          router.push((job.upfront?.unitWord !== 'trip' && ids.length
            ? { pathname: '/rates-and-hosting', params: { skills: ids.join(','), job: job.title ?? '' } }
            : '/rates-and-hosting') as any);
        },
      });
      return;
    }
    // Applying sends straight away, as Apply Job on the feed card does:
    // nothing to fill in (no fee to propose, no message — the customer
    // chooses from the profile, price and rating).
    submitApplication();
  };

  const [isAcceptingDirect, setIsAcceptingDirect] = useState(false);
  const handleDirectAccept = async () => {
    if (isAcceptingDirect || !job) return;
    setIsAcceptingDirect(true);
    try {
      const result: any = await SkoFyApi.jobs.bid(job.id);
      setHiredSuccess(!!result?.hired);
      setShowSuccessModal(true);
      setTimeout(() => {
        setShowSuccessModal(false);
        setHiredSuccess(false);
        if (result?.hired) {
          openServiceRoom(job.id);
        } else {
          router.back();
        }
      }, 2500);
    } catch (err: any) {
      const msg = err?.message ?? '';
      const gate = resolveApplyGate(err);
      if (gate) {
        setGateModal({
          title: gate.title,
          message: gate.message,
          actionLabel: gate.actionLabel,
          onAction: () => { setGateModal(null); openDashboardTab({ pathname: '/(tabs)/profile', params: { section: 'verification' } }); },
        });
      } else {
        showDialog('Failed', msg || 'Could not accept this request. Please try again.');
      }
    } finally {
      setIsAcceptingDirect(false);
    }
  };

  // Tapping "Accept" on the direct-request notification already signals
  // intent — landing here and making them hunt for the Apply Now button
  // themselves was an unnecessary extra step. Accepts automatically once
  // the job's finished loading, exactly once.
  const autoAppliedRef = React.useRef(false);
  useEffect(() => {
    if (autoApply === '1' && !isLoading && job && !autoAppliedRef.current) {
      autoAppliedRef.current = true;
      handleApply();
    }
  }, [autoApply, isLoading, job]);

  const submitApplication = async () => {
    if (isApplying || !job) return;
    setIsApplying(true);
    try {
      await SkoFyApi.jobs.bid(job.id);
      setShowSuccessModal(true);
      setTimeout(() => {
        setShowSuccessModal(false);
        router.back();
      }, 2500);
    } catch (err: any) {
      const msg = err?.message ?? '';
      if (msg.toLowerCase().includes('already') || err?.error_code === 'ALREADY_BID') {
        showDialog('Already Applied', 'You have already applied for this job.');
        return;
      }
      const gate = resolveApplyGate(err);
      if (gate) {
        setGateModal({
          title: gate.title,
          message: gate.message,
          actionLabel: gate.actionLabel,
          onAction: () => { setGateModal(null); openDashboardTab({ pathname: '/(tabs)/profile', params: { section: 'verification' } }); },
        });
      } else {
        showDialog('Failed', msg || 'Could not apply for this job. Please try again.');
      }
    } finally {
      setIsApplying(false);
    }
  };

  const getFeasibilityColor = (status: string) => {
    switch (status) {
      case 'SAFE': return '#10B981';
      case 'TIGHT': return '#F59E0B';
      case 'RISKY': return '#EF4444';
      case 'NOT_FEASIBLE': return '#7F1D1D';
      default: return '#9CA3AF';
    }
  };

  // The roads on the map — you to the job, and a delivery's pickup to its
  // drop-off. Drawn only as roads, never a straight line (hooks/use-road-route.ts).
  const jobPoint = job?.coordinates?.latitude != null && job?.coordinates?.longitude != null ? job.coordinates : null;
  const toJob = useRoadRoute(userLocation, jobPoint);
  const tripRoad = useRoadRoute(job?.jobKind === 'PICKUP_DROPOFF' ? jobPoint : null, job?.dropoffCoordinates ?? null);

  // Offline with nothing loaded: the shared page; reloads when back online.
  const offline = useOfflinePage(!!job, () => { void fetchJobAndLocation(); });
  if (offline) return <OfflineScreen onRetry={() => { void fetchJobAndLocation(); }} />;

  if (loadError) {
    return (
      <View style={[styles.loadingContainer, { backgroundColor: themeColors.background, paddingHorizontal: 32, gap: 16 }]}>
        <Text style={[styles.loadingText, { textAlign: 'center' }]}>{loadError}</Text>
        <TouchableOpacity
          style={{ backgroundColor: '#FFCE48', paddingHorizontal: 24, paddingVertical: 12, borderRadius: 24 }}
          onPress={() => router.back()}
        >
          <Text style={{ fontWeight: '700', color: '#111827' }}>Go Back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (isLoading || !job) {
    return (
      <View style={[styles.loadingContainer, { backgroundColor: themeColors.background }]}>
        <ActivityIndicator size="large" color="#FFCE48" />
        <Text style={styles.loadingText}>Fetching Job Details...</Text>
      </View>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: themeColors.background }]}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.headerButton}>
          <ChevronLeft size={24} color={themeColors.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Job Details</Text>
        {/* Same width as the back button, so the title stays centred. */}
        <View style={styles.headerButton} />
      </View>

      <ScrollView refreshControl={refreshControl} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        {/* Their agent's view on this job, and its note to apply with (AI_PROVIDER_AGENT_DESIGN.md). */}
        <AgentJobView jobId={job.id} title={job.title}
          canApply={!job.isOngoing && !job.isClosed && !job.isLockedByOther && !job.myApplicationId}
          onApplied={() => fetchJobAndLocation(true)} />
        {/* Main Job Info Card */}
        <Animated.View entering={FadeInUp.delay(100)} style={styles.mainCard}>
          {/* Badges row — mirrors dashboard card */}
          <View style={styles.detailBadgesRow}>
            {job.isDirectRequest && (
              <View style={[styles.feasibilityBadge, { backgroundColor: '#FFCE48' }]}>
                <Text style={[styles.feasibilityText, { color: '#111827' }]}>⚡ Direct Request</Text>
              </View>
            )}
            {!job.isOngoing && feasibility && jobPoint && (
              <View style={[styles.feasibilityBadge, { backgroundColor: getFeasibilityColor(feasibility.status) }]}>
                <Text style={styles.feasibilityText}>{FIT_LABEL[feasibility.status as keyof typeof FIT_LABEL] ?? feasibility.status}</Text>
              </View>
            )}
            {job.jobType && (
              <View style={[
                styles.jobTypeBadge,
                {
                  backgroundColor:
                    job.jobType === 'Urgent' ? '#EF4444' :
                      job.jobType === 'Book Slot' ? '#10B981' : '#F59E0B'
                }
              ]}>
                <Text style={styles.jobTypeBadgeText}>{job.jobType}</Text>
              </View>
            )}
          </View>

          {!job.isOngoing && feasibility && jobPoint && (
            <View style={[styles.feasibilityInfoRowTop, { backgroundColor: getFeasibilityColor(feasibility.status) + '15' }]}>
              <Zap size={12} color={getFeasibilityColor(feasibility.status)} />
              <Text style={[styles.feasibilityDetailTextSmall, { color: getFeasibilityColor(feasibility.status) }]}>
                {/* Travel is from where the provider is now \u2014 feasibility.travelTime
                    is measured from their nearest OTHER job (0 when they have none). */}
                {/* Google's time along the road when there is one; else the
                    scheduling estimate the clash check uses. */}
                {toJob
                  ? `~${formatDriveTime(toJob.durationMins)} drive`
                  : userLocation && job.coordinates
                  ? `~${formatDriveTime(estimateDriveMinutes(calculateDistance(userLocation, job.coordinates)))} drive`
                  : `${feasibility.travelTime} min travel`} {'\u2022'} {fitText(feasibility)}
              </Text>
            </View>
          )}

          <View style={styles.titleSection}>
            <View style={{ flex: 1 }}>
              <Text style={styles.jobTitle}>{job.title}</Text>
              {!!job.businessName && <Text style={styles.locationText}>For {job.businessName}</Text>}
              <PayWayChip unit={job.payUnit} venue={job.venue} style={{ marginTop: 6 }} />
              {isPayUnit(job.payUnit) && (
                <Text style={styles.payHint}>{payWayHint(job.payUnit, job.venue)}</Text>
              )}
              <View style={styles.locationLink}>
                <MapPin size={16} color="#6B7280" />
                <Text style={styles.locationText}>{job.jobKind === 'PICKUP_DROPOFF' ? `Pickup: ${job.location}` : job.location}</Text>
              </View>
              {job.locationApproximate && (
                <Text style={styles.approxNote}>Area only — the exact address is shown once you’re hired</Text>
              )}
              {!!job.dropoffAddress && (
                <View style={styles.locationLink}>
                  <Flag size={16} color="#0EA5E9" />
                  <Text style={styles.locationText}>Drop-off: {job.dropoffAddress}</Text>
                </View>
              )}
              {!!job.itemSize && (
                <View style={styles.locationLink}>
                  <Package size={16} color="#6B7280" />
                  <Text style={styles.locationText}>{ITEM_SIZE_WORDS[job.itemSize] ?? 'Fits in a bag'}</Text>
                </View>
              )}
            </View>
            <View style={styles.rateBadge}>
              <Text style={styles.rateText}>{job.rate}</Text>
            </View>
          </View>

          {/* Map Preview — job.coordinates.latitude/longitude are `number | null`
              (a remote/no-location job has no coordinates at all); render a
              placeholder instead of a MapView centered on (0,0). */}
          {job.coordinates.latitude != null && job.coordinates.longitude != null ? (
            <View style={styles.mapContainer}>
              <JobMap job={job} userLocation={userLocation} toJob={toJob} tripRoad={tripRoad} styles={styles} />
              {/* Opens the same map full screen, inside the app, with the trip's details. */}
              <TouchableOpacity
                style={styles.mapExpandButton}
                onPress={() => setMapFull(true)}
                accessibilityRole="button"
                accessibilityLabel="Show the map full screen"
                hitSlop={8}
              >
                <Maximize2 size={16} color="#111827" />
              </TouchableOpacity>
            </View>
          ) : (
            <View style={[styles.mapContainer, styles.remoteJobPlaceholder]}>
              <Zap size={20} color="#6B7280" />
              <Text style={styles.remoteJobPlaceholderText}>Remote job — no location to display</Text>
            </View>
          )}
        </Animated.View>

        {/* What to decide on: when, the trip, how the price is made up, the
            visiting fee, where — the price itself is already at the top. */}
        <Animated.View entering={FadeInUp.delay(200)} style={styles.factsCard}>
          <FactRow icon={<Clock size={18} color="#D97706" />} label="When" value={job.when} styles={styles} />
          {job.jobKind === 'PICKUP_DROPOFF' && jobPoint && job.dropoffCoordinates && (
            <FactRow
              icon={<RouteIcon size={18} color="#0EA5E9" />}
              label="Trip"
              // The server's miles, measured from the real places when it was
              // posted; the map's pins can be only the neighbourhood until hired.
              value={job.tripMiles != null
                ? `${job.tripMiles.toFixed(1)} mi pickup to drop-off`
                : `${(tripRoad ? tripRoad.distanceMi : estimate(jobPoint, job.dropoffCoordinates).distanceMi).toFixed(1)} mi pickup to drop-off (about)`}
              styles={styles}
            />
          )}
          {!!job.priceText && (
            <FactRow icon={<Receipt size={18} color="#16A34A" />} label="Your price" value={job.priceText} styles={styles} />
          )}
          {!!job.pricingRule && (
            <FactRow icon={<ListChecks size={18} color="#16A34A" />} label="Several skills" value={job.pricingRule} styles={styles} />
          )}
          {!job.upfront && !!job.fee && (
            <FactRow icon={<Receipt size={18} color="#16A34A" />} label="How it’s paid" value={job.fee} styles={styles} />
          )}
          {job.venue === 'PROVIDER_PLACE' && (
            <FactRow icon={<Home size={18} color="#7C3AED" />} label="Where" value={job.atBusiness ? 'At the business’s place — the customer comes there' : 'At your place — the customer comes to you'} styles={styles} />
          )}
          {job.venue === 'ONLINE' && (
            <FactRow icon={<Zap size={18} color="#7C3AED" />} label="Where" value="Online" styles={styles} />
          )}
          {!job.isOngoing && (
            <FactRow
              icon={<Users size={18} color="#6B7280" />}
              label="Applied so far"
              value={job.applicantCount === 0 ? 'No one yet' : `${job.applicantCount} provider${job.applicantCount === 1 ? '' : 's'}`}
              styles={styles}
            />
          )}
        </Animated.View>

        {/* Description & Requirements Section */}
        <Animated.View entering={FadeInUp.delay(300)} style={styles.descriptionSection}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>Job Description & Requirements</Text>
          </View>

          {(job.requiredSkills?.length ?? 0) > 0 && (
            <View style={styles.matchSpacingBox}>
              <SkillMatchCircle
                percentage={job.skillMatch}
                caption={`${job.requiredSkills.filter((s: any) => s.is_verified_by_provider).length} of ${job.requiredSkills.length} skills it needs are verified on your profile`}
                styles={styles}
              />
            </View>
          )}

          <View style={styles.bulletsContainerDetailed}>
            {/* What to do or collect — the item, its worth, what to buy —
                stands out: it's what the job is. */}
            {(job.requirements.length > 0 || job.needs?.length > 0 || !!job.dropoffNotes) && (
              <View style={styles.keyFacts}>
                {job.requirements.map((req: string, index: number) => (
                  <View key={index} style={styles.keyFactRow}>
                    <Package size={16} color="#1D4ED8" style={{ marginTop: 2 }} />
                    <Text style={styles.keyFactText}>{req}</Text>
                  </View>
                ))}
                {!!job.dropoffNotes && (
                  <View style={styles.keyFactRow}>
                    <Flag size={16} color="#1D4ED8" style={{ marginTop: 2 }} />
                    <Text style={styles.keyFactText}>At the drop-off: {job.dropoffNotes}</Text>
                  </View>
                )}
                {(job.needs ?? []).map((need: string, index: number) => (
                  <View key={`need-${index}`} style={styles.keyFactRow}>
                    <ListChecks size={16} color="#1D4ED8" style={{ marginTop: 2 }} />
                    <Text style={styles.keyFactText}>Needs: {need}</Text>
                  </View>
                ))}
              </View>
            )}
            {/* The customer's own words, labelled as theirs. */}
            {!!job.description?.trim() && (
              <View style={styles.customerNote}>
                <Text style={styles.customerNoteLabel}>From the customer</Text>
                <Text style={styles.customerNoteText}>{job.description}</Text>
              </View>
            )}
          </View>
        </Animated.View>

        <View style={{ marginBottom: 16 }}>
          <CareSheetCard custody={job.custody} sheet={job.careSheet} details={job.customerNotes} />
        </View>

        {/* Specific Details from Customer (Attachments, etc) */}
        {job.hasMedia && (
          <Animated.View entering={FadeInUp.delay(400)} style={styles.customerDetailsSection}>
            <Text style={styles.sectionTitle}>Customer Attachments</Text>
            <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} style={styles.mediaScroll}>
              {job.media.map((item: any, index: number) => (
                <TouchableOpacity
                  key={index}
                  style={styles.mediaItem}
                  onPress={() => setSelectedMedia({
                    type: item.type,
                    url: item.url,
                    thumbnail: item.thumbnail,
                    title: job.title
                  })}
                >
                  <Image source={{ uri: item.thumbnail || item.url }} style={styles.mediaImage} />
                  {item.type === 'video' && (
                    <View style={styles.playOverlay}>
                      <Play size={20} color="#fff" fill="#fff" />
                    </View>
                  )}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </Animated.View>
        )}

        {/* Job Card Details (Timer and Skills from Dashboard) */}
        <Animated.View entering={FadeInUp.delay(500)} style={styles.dashboardDetailsSection}>
          <Text style={styles.sectionTitle}>About this job</Text>

          {/* Customer Meter — reverse of the Skill-O-Meter customers see
              about providers, sourced from past providers' reviews of this
              customer. Hidden entirely until they have at least one review. */}
          {job.customerReviewCount > 0 && (
            <View style={{ marginTop: 16 }}>
              <Text style={styles.sectionTitle}>Customer Meter</Text>
              <Text style={{ fontSize: 12, color: '#9CA3AF', marginBottom: 10 }}>
                Based on past providers&apos; feedback
              </Text>
              <View style={styles.skillsTagsRow}>
                {job.customerAvgPaymentRating != null && (
                  <View style={[styles.skillTag, { backgroundColor: job.customerAvgPaymentRating >= 4.0 ? '#FFFBEB' : '#F9FAFB', borderColor: job.customerAvgPaymentRating >= 4.0 ? '#D97706' : '#E5E7EB', borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 4 }]}>
                    <CheckCircle2 size={12} color={job.customerAvgPaymentRating >= 4.0 ? '#D97706' : '#9CA3AF'} />
                    <Text style={[styles.skillTagText, { color: job.customerAvgPaymentRating >= 4.0 ? '#92400E' : '#6B7280' }]}>
                      Pays on Time {job.customerAvgPaymentRating.toFixed(1)}★
                    </Text>
                  </View>
                )}
                {job.customerAvgBehaviourRating != null && (
                  <View style={[styles.skillTag, { backgroundColor: job.customerAvgBehaviourRating >= 4.0 ? '#F0FDF4' : '#F9FAFB', borderColor: job.customerAvgBehaviourRating >= 4.0 ? '#16A34A' : '#E5E7EB', borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 4 }]}>
                    <CheckCircle2 size={12} color={job.customerAvgBehaviourRating >= 4.0 ? '#16A34A' : '#9CA3AF'} />
                    <Text style={[styles.skillTagText, { color: job.customerAvgBehaviourRating >= 4.0 ? '#166534' : '#6B7280' }]}>
                      Good Behaviour {job.customerAvgBehaviourRating.toFixed(1)}★
                    </Text>
                  </View>
                )}
              </View>
            </View>
          )}



          <Text style={[styles.summaryStatLabel, job.customerReviewCount > 0 && { marginTop: 16 }]}>Skills it needs</Text>
          <View style={styles.skillsTagsRow}>
            {(job.requiredSkills && job.requiredSkills.length > 0
              ? job.requiredSkills
              : job.skills.map((name: string) => ({ name, is_verified_by_provider: undefined }))
            ).map((skill: { name: string; is_verified_by_provider?: boolean }, idx: number) => (
              <View
                key={idx}
                style={[
                  styles.skillTag,
                  skill.is_verified_by_provider === true && { backgroundColor: '#F0FDF4', borderColor: '#16A34A', borderWidth: 1 },
                  skill.is_verified_by_provider === false && { backgroundColor: '#FEF2F2', borderColor: '#DC2626', borderWidth: 1 },
                ]}
              >
                <Text
                  style={[
                    styles.skillTagText,
                    skill.is_verified_by_provider === true && { color: '#16A34A' },
                    skill.is_verified_by_provider === false && { color: '#DC2626' },
                  ]}
                >
                  {skill.name}{skill.is_verified_by_provider === true ? ' ✓' : ''}
                </Text>
              </View>
            ))}
          </View>
          {/* For support: which job this is. */}
          <Text style={[styles.summaryStatLabel, { marginTop: 16 }]}>Job ID #SFY-{job.id.slice(0, 8).toUpperCase()}</Text>
        </Animated.View>

        <View style={{ height: 120 + bottomInset }} />
      </ScrollView>

      {/* Persistent Footer Actions */}
      <View style={[styles.footer, { paddingBottom: Math.max(bottomInset + 8, 16) }, teamJob && styles.footerStacked]}>
        {teamJob && teamOver && (
          <Text style={[styles.summaryStatLabel, styles.footerItem, { textAlign: 'center' }]}>
            {teamJob.rejected ? `The customer didn’t choose ${businessName}.` : `${businessName} withdrew its application.`}
          </Text>
        )}
        {teamJob && !teamOver && (
          <TouchableOpacity
            style={[styles.applyButtonFull, styles.footerItem, teamJob.applied && styles.appliedButton]}
            disabled={teamJob.applied}
            onPress={() => router.push({ pathname: '/business-jobs', params: { jobId: job.id } } as any)}
          >
            {teamJob.applied ? <CheckCircle2 size={20} color="#16A34A" /> : <Users size={20} color="#111827" />}
            <Text style={[styles.applyButtonText, teamJob.applied && styles.appliedButtonText, { flexShrink: 1 }]} numberOfLines={1}>
              {teamJob.applied ? `Applied as ${businessName} ✓` : `Apply as ${businessName}`}
            </Text>
          </TouchableOpacity>
        )}
        {!(teamJob && (teamJob.applied || inMyEmployerHours)) && (() => {
          // Precedence matters here: isOngoing (I'm the hired provider) >
          // isClosed (job died — cancelled/expired/disputed, nobody won it)
          // > isLockedByOther (job moved on, someone else got it — true
          // final state, overrides "Applied" even if I did apply) >
          // myApplicationId (still open, I'm waiting on my own pending bid)
          // > feasibility conflict > default "Apply Now".
          // An application that's over — withdrawn (by them, or a business
          // naming them) or turned down — is final, not "Applied".
          const stillOpen = !job.isOngoing && !job.isClosed && !job.isLockedByOther && !!job.myApplicationId;
          const isWithdrawn = stillOpen && job.myApplicationStatus === 'WITHDRAWN';
          const isRejected = stillOpen && job.myApplicationStatus === 'REJECTED';
          const isApplied = stillOpen && !isWithdrawn && !isRejected && job.status !== 'COMPLETED';
          const isLocked = !job.isOngoing && !job.isClosed && job.isLockedByOther;
          const isConflictLocked = !job.isOngoing && !job.isClosed && !job.isLockedByOther && !job.myApplicationId && feasibility?.status === 'NOT_FEASIBLE';
          const isDone = job.status === 'COMPLETED' && job.myApplicationStatus === 'HIRED';
          const isFinal = isWithdrawn || isRejected || isDone;
          const busy = isAcceptingDirect || isApplying;
          const disabled = job.isOngoing ? false : (isApplied || isFinal || isLocked || isConflictLocked || job.isClosed || busy);
          return (
            <View style={[styles.footerRow, teamJob && styles.footerItem]}>
              {/* Applied and waiting: they can take it back (for example before
                  agreeing work hours with a business that cover it). */}
              {isApplied && (!teamJob || teamOver) && (
                <TouchableOpacity
                  style={styles.declineBtn}
                  onPress={() => {
                    showDialog('Withdraw your application?', 'The customer won’t see it any more. You can apply again only if the job’s time changes.', [
                      { text: 'Keep it', style: 'cancel' },
                      {
                        text: 'Withdraw',
                        style: 'destructive',
                        onPress: async () => {
                          try {
                            await SkoFyApi.jobs.withdrawApplication(job.id);
                            fetchJobAndLocation(true);
                          } catch (err: any) {
                            showDialog('Not withdrawn', err?.message ?? 'Please try again.');
                          }
                        },
                      },
                    ]);
                  }}
                >
                  <XCircle size={18} color="#EF4444" />
                  <Text style={styles.declineBtnText}>Withdraw</Text>
                </TouchableOpacity>
              )}
              {job.isDirectRequest && !job.isOngoing && !isApplied && !isFinal && !isLocked && !job.isClosed && (
                <TouchableOpacity
                  style={styles.declineBtn}
                  disabled={isAcceptingDirect}
                  onPress={() => {
                    showDialog(
                      'Decline Direct Request',
                      'The customer will be notified and can choose to broadcast to all providers.',
                      [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Decline',
                          style: 'destructive',
                          onPress: async () => {
                            try {
                              await SkoFyApi.jobs.declineDirectRequest(job.id);
                              router.back();
                            } catch (err) {
                              showDialog('Error', errorText(err, 'Could not decline. Please try again.'));
                            }
                          },
                        },
                      ]
                    );
                  }}
                >
                  <XCircle size={18} color="#EF4444" />
                  <Text style={styles.declineBtnText}>Decline</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={[
                  (job.isDirectRequest && !job.isOngoing && !isApplied && !isFinal && !isLocked) || (isApplied && (!teamJob || teamOver))
                    ? styles.applyButtonFlex : styles.applyButtonFull,
                  job.isOngoing && styles.ongoingButton,
                  isApplied && styles.appliedButton,
                  (isLocked || isConflictLocked || isFinal) && styles.conflictButton,
                  teamJob && !teamOver && !isApplied && !isFinal && !isLocked && !isConflictLocked && styles.secondaryApplyButton,
                ]}
                onPress={() => {
                  if (job.isOngoing) {
                    openServiceRoom(job.id);
                  } else if (!disabled) {
                    handleApply();
                  }
                }}
                disabled={disabled}
              >
                {busy ? (
                  <ActivityIndicator size="small" color="#111827" />
                ) : job.isOngoing ? (
                  <ShieldCheck size={20} color="#111827" />
                ) : isApplied ? (
                  <CheckCircle2 size={20} color="#16A34A" />
                ) : (isLocked || isConflictLocked || isFinal || job.isClosed) ? (
                  <Lock size={20} color="#9CA3AF" />
                ) : (
                  <ShieldCheck size={20} color="#111827" />
                )}
                <Text style={[
                  styles.applyButtonText,
                  job.isOngoing && styles.ongoingButtonText,
                  isApplied && styles.appliedButtonText,
                  (isLocked || isConflictLocked || isFinal || job.isClosed) && styles.conflictButtonText,
                ]}>
                  {isAcceptingDirect ? 'Accepting…' :
                    isApplying ? 'Applying…' :
                    job.isOngoing ? 'Enter Service Room' :
                    isDone ? 'Completed' :
                    isApplied ? 'Applied ✓' :
                    isWithdrawn ? (teamJob ? 'You withdrew' : 'Withdrawn') :
                    isRejected ? (teamJob ? 'You weren’t selected' : 'Not Selected') :
                    job.isClosed ? 'No Longer Available' :
                    isLocked ? 'Locked — Not Selected' :
                    isConflictLocked ? 'Conflict Locked' :
                    job.isDirectRequest ? 'Accept & Apply' :
                    teamJob ? 'Apply for myself' : 'Apply Now'}
                </Text>
              </TouchableOpacity>
            </View>
          );
        })()}
      </View>

      {/* The map, full screen — still inside the app, with what the trip is. */}
      {job.coordinates.latitude != null && job.coordinates.longitude != null && (
        <Popup closeOn="back" visible={mapFull} animationType="slide" onClose={() => setMapFull(false)} statusBarTranslucent navigationBarTranslucent>
          <View style={[styles.mapFullScreen, { backgroundColor: themeColors.background }]}>
            {/* The map fills what the card leaves — the card never covers it
                (nor Google's logo in its corner). */}
            <View style={styles.mapFullArea}>
              <JobMap job={job} userLocation={userLocation} toJob={toJob} tripRoad={tripRoad} styles={styles} full />

              <TouchableOpacity
                style={[styles.mapFullClose, { top: topInset + 12 }]}
                onPress={() => setMapFull(false)}
                accessibilityRole="button"
                accessibilityLabel="Close the map"
                hitSlop={8}
              >
                <X size={22} color="#111827" />
              </TouchableOpacity>
            </View>

            <View style={[styles.mapFullCard, { paddingBottom: bottomInset + 16 }]}>
              <Text style={styles.mapFullTitle} numberOfLines={2}>{job.title}</Text>
              <View style={styles.locationLink}>
                <MapPin size={16} color="#EF4444" />
                <Text style={styles.locationText}>{job.jobKind === 'PICKUP_DROPOFF' ? `Pickup: ${job.location}` : job.location}</Text>
              </View>
              {!!job.dropoffAddress && (
                <View style={styles.locationLink}>
                  <Flag size={16} color="#0EA5E9" />
                  <Text style={styles.locationText}>Drop-off: {job.dropoffAddress}</Text>
                </View>
              )}
              {job.locationApproximate && !job.isOngoing && (
                <Text style={styles.approxNote}>Area only — the exact address is shown once you’re hired</Text>
              )}

              <View style={styles.mapFullStats}>
                {userLocation && (
                  <View style={styles.mapFullStat}>
                    <Navigation size={14} color="#D97706" />
                    <Text style={styles.mapFullStatText}>
                      {(toJob ? toJob.distanceMi : estimate(userLocation, job.coordinates).distanceMi).toFixed(1)} mi from you
                      {' · ~'}{formatDriveTime(toJob ? toJob.durationMins : estimateDriveMinutes(calculateDistance(userLocation, job.coordinates)))}
                    </Text>
                  </View>
                )}
                {job.jobKind === 'PICKUP_DROPOFF' && job.dropoffCoordinates && (
                  <View style={styles.mapFullStat}>
                    <RouteIcon size={14} color="#0EA5E9" />
                    <Text style={styles.mapFullStatText}>
                      {job.tripMiles != null
                        ? `${job.tripMiles.toFixed(1)} mi trip`
                        : `${(tripRoad ? tripRoad.distanceMi : estimate(job.coordinates, job.dropoffCoordinates).distanceMi).toFixed(1)} mi trip (about)`}
                    </Text>
                  </View>
                )}
                <View style={styles.mapFullStat}>
                  <Clock size={14} color="#D97706" />
                  <Text style={styles.mapFullStatText}>{job.when}</Text>
                </View>
              </View>

              <View style={styles.mapFullFooter}>
                <Text style={styles.mapFullRate}>{job.rate}</Text>
                <View style={styles.mapFullLegend}>
                  <View style={[styles.mapFullSwatch, { backgroundColor: '#FFCE48' }]} />
                  <Text style={styles.mapFullLegendText}>Your way there</Text>
                  {job.jobKind === 'PICKUP_DROPOFF' && (
                    <>
                      <View style={[styles.mapFullSwatch, { backgroundColor: '#0EA5E9' }]} />
                      <Text style={styles.mapFullLegendText}>The trip</Text>
                    </>
                  )}
                </View>
              </View>
            </View>
          </View>
        </Popup>
      )}

      {/* Media Viewer Modal */}
      <Popup closeOn={selectedMedia?.type === 'video' ? 'back' : 'outside'}
        visible={!!selectedMedia}
        transparent
        animationType="fade"
        onClose={() => setSelectedMedia(null)}
      >
        <View style={styles.viewerOverlay}>
          <View style={styles.viewerContent}>
            <View style={[styles.viewerModalHeader, { paddingTop: topInset + 16 }]}>
              <View>
                <Text style={styles.viewerModalTitle}>{selectedMedia?.title}</Text>
                <Text style={styles.viewerModalType}>
                  {selectedMedia?.type === 'video' ? 'Video Attachment' : 'Image Attachment'}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.viewerModalClose}
                onPress={() => setSelectedMedia(null)}
              >
                <XCircle size={32} color="#fff" />
              </TouchableOpacity>
            </View>

            <View style={styles.viewerMediaArea}>
              {selectedMedia?.type === 'video' ? (
                <Video
                  source={{ uri: selectedMedia.url }}
                  posterSource={{ uri: selectedMedia.thumbnail }}
                  usePoster={true}
                  style={styles.fullVideo}
                  useNativeControls
                  resizeMode={ResizeMode.CONTAIN}
                  shouldPlay
                  isLooping
                />
              ) : (
                <Image
                  source={{ uri: selectedMedia?.url }}
                  style={styles.fullImage}
                  contentFit="contain"
                />
              )}
            </View>
          </View>
        </View>
      </Popup>

      {/* Applied or hired: the shared dialog. It closes itself and moves on
          (the timers in handleDirectAccept / submitApplication); OK just closes it sooner. */}
      <AppAlert
        visible={showSuccessModal}
        type="success"
        title={hiredSuccess ? "You're Hired!" : 'Application Submitted!'}
        message={hiredSuccess
          ? (job?.serviceMode === 'REMOTE'
            // Online: nowhere to head to — the meeting link is the next thing.
            ? 'The customer has been notified. Open the job to add your meeting link and send your price.'
            : "Head to the job when you're ready — the customer has been notified.")
          : "The customer will review your profile. You'll be notified once you're hired."}
        onDismiss={() => setShowSuccessModal(false)}
      />

      {/* Gate — a skill test or identity verification is needed before
          applying: the shared dialog, with the way to get it done. */}
      <AppAlert
        visible={!!gateModal}
        type="info"
        title={gateModal?.title ?? ''}
        message={gateModal?.message ?? ''}
        onDismiss={() => setGateModal(null)}
        buttons={[
          { text: 'Not now', variant: 'secondary' },
          { text: gateModal?.actionLabel ?? 'Continue', onPress: gateModal?.onAction },
        ]}
      />
    </SafeAreaView>
  );
}

function makeStyles(t: typeof Colors.light) { return StyleSheet.create({
  container: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 10,
    fontFamily: Fonts.poppins,
    color: t.textSecondary,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    height: Platform.OS === 'ios' ? 50 : 60,
    marginTop: Platform.OS === 'android' ? 30 : 0,
    borderBottomWidth: 1,
    borderBottomColor: t.inputFilled,
  },
  headerTitle: {
    fontSize: 18,
    lineHeight: 24,
    fontFamily: Fonts.poppinsBold,
    color: t.textPrimary,
  },
  headerButton: {
    width: 40,
    height: 40,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 20,
  },
  scrollContent: {
    padding: 16,
  },
  mainCard: {
    backgroundColor: t.card,
    borderRadius: 20,
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 3,
    marginBottom: 16,
    marginTop: 10,
  },
  titleSection: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  jobTitle: {
    fontSize: 22,
    lineHeight: 28,
    fontFamily: Fonts.poppinsBold,
    color: t.textPrimary,
    marginBottom: 6,
  },
  locationLink: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  payHint: { fontSize: 12, lineHeight: 17, fontFamily: Fonts.poppins, color: t.textSecondary, marginTop: 4 },
  locationText: {
    fontSize: 13,
    lineHeight: 19,
    fontFamily: Fonts.poppins,
    color: t.textSecondary,
    marginLeft: 4,
  },
  rateBadge: {
    backgroundColor: '#FFFBEB',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: '#FEF3C7',
  },
  rateText: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: Fonts.poppinsBold,
    color: '#B45309',
  },
  mapContainer: {
    height: 180,
    borderRadius: 16,
    overflow: 'hidden',
    position: 'relative',
  },
  map: {
    flex: 1,
  },
  remoteJobPlaceholder: {
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  remoteJobPlaceholderText: {
    fontSize: 13,
    lineHeight: 19,
    fontFamily: Fonts.poppinsSemiBold,
    color: '#6B7280',
  },
  categoryBadge: {
    position: 'absolute',
    top: 12,
    left: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 2,
  },
  categoryLabel: {
    fontSize: 11,
    lineHeight: 17,
    fontFamily: Fonts.poppinsSemiBold,
    color: '#B45309',
  },
  mapOverlay: {
    position: 'absolute',
    bottom: 12,
    right: 12,
    backgroundColor: '#111827',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
  },
  navigateText: {
    color: '#fff',
    fontSize: 12,
    lineHeight: 18,
    marginLeft: 6,
    fontFamily: Fonts.poppinsMedium,
  },
  markerContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  markerDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#EF4444',
    borderWidth: 2,
    borderColor: '#fff',
  },
  markerPulse: {
    position: 'absolute',
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(239, 68, 68, 0.3)',
  },
  providerMarkerContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  providerMarkerPulse: {
    position: 'absolute',
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(59, 130, 246, 0.3)',
  },
  employerImage: {
    width: 50,
    height: 50,
    borderRadius: 25,
    marginRight: 12,
  },
  employerDetails: {
    flex: 1,
  },
  employerStats: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  employerArrow: {
    padding: 4,
  },
  descriptionSection: {
    backgroundColor: t.card,
    borderRadius: 20,
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 5,
    elevation: 2,
    marginBottom: 16,
  },
  sectionTitle: {
    fontSize: 16,
    lineHeight: 22,
    fontFamily: Fonts.poppinsBold,
    color: t.textPrimary,
    marginBottom: 12,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  contentAndMatchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  matchSpacingBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 20,
    borderBottomWidth: 1,
    borderBottomColor: t.inputFilled,
    marginBottom: 20,
  },
  bulletsContainerDetailed: {
    flex: 1,
  },
  bulletsContainer: {
    flex: 1,
    paddingRight: 12,
  },
  feasibilityBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  feasibilityText: {
    color: '#fff',
    fontSize: 10,
    lineHeight: 16,
    fontFamily: Fonts.poppinsBold,
  },
  skillMatchContainer: {
    alignItems: 'center',
    width: 120,
  },
  // The job's key facts — same look as the service room's job box.
  approxNote: {
    fontSize: 11,
    lineHeight: 16,
    fontFamily: Fonts.poppins,
    color: t.textMuted,
    marginLeft: 22,
    marginTop: 2,
  },
  factsCard: {
    backgroundColor: t.card,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 5,
    elevation: 2,
    marginBottom: 16,
  },
  factRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 10,
  },
  factIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: t.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyFacts: {
    backgroundColor: '#EFF6FF',
    borderRadius: 14,
    padding: 14,
    gap: 8,
  },
  keyFactRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  keyFactText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    fontFamily: Fonts.poppinsSemiBold,
    color: '#1E3A8A',
  },
  customerNote: {
    marginTop: 12,
    borderLeftWidth: 3,
    borderLeftColor: '#FFCE48',
    backgroundColor: '#FFFBEB',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  customerNoteLabel: {
    fontSize: 11,
    lineHeight: 15,
    fontFamily: Fonts.poppinsSemiBold,
    color: '#92400E',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  customerNoteText: {
    marginTop: 2,
    fontSize: 14,
    lineHeight: 20,
    fontFamily: Fonts.poppins,
    color: '#111827',
  },
  skillMatchLabel: {
    position: 'absolute',
    top: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skillMatchCaption: {
    fontSize: 10,
    lineHeight: 14,
    fontFamily: Fonts.poppins,
    color: t.textSecondary,
  },
  skillMatchValue: {
    fontSize: 22,
    lineHeight: 28,
    fontFamily: Fonts.poppinsBold,
    color: t.textPrimary,
    paddingHorizontal: 14,
  },
  skillMeterText: {
    fontSize: 9,
    lineHeight: 15,
    fontFamily: Fonts.poppins,
    color: t.textMuted,
    textAlign: 'center',
    marginTop: 8,
  },
  customerDetailsSection: {
    backgroundColor: t.card,
    borderRadius: 20,
    padding: 16,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 5,
    elevation: 2,
    marginBottom: 16,
  },
  mediaScroll: {
    marginTop: 8,
  },
  mediaItem: {
    width: 100,
    height: 100,
    borderRadius: 12,
    marginRight: 10,
    overflow: 'hidden',
    position: 'relative',
  },
  mediaImage: {
    width: '100%',
    height: '100%',
  },
  playOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.3)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  dashboardDetailsSection: {
    backgroundColor: t.card,
    borderRadius: 20,
    padding: 16,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 5,
    elevation: 2,
    marginBottom: 30,
  },
  summaryStatLabel: {
    fontSize: 11,
    lineHeight: 17,
    fontFamily: Fonts.poppins,
    color: t.textSecondary,
  },
  summaryStatValue: {
    fontSize: 14,
    lineHeight: 20,
    fontFamily: Fonts.poppinsBold,
    color: t.textPrimary,
  },
  feasibilityInfoRowDetailed: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    marginTop: 16,
    gap: 10,
  },
  feasibilityDetailTextLarge: {
    fontSize: 13,
    lineHeight: 19,
    fontFamily: Fonts.poppinsSemiBold,
    flex: 1,
  },
  skillsTagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  skillTag: {
    backgroundColor: t.inputFilled,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    marginRight: 8,
    marginBottom: 8,
  },
  skillTagText: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: Fonts.poppinsMedium,
    color: t.textSecondary,
  },
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: t.card,
    padding: 16,
    paddingBottom: Platform.OS === 'ios' ? 34 : 16,
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: t.inputFilled,
    gap: 12,
  },
  // Two rows when the job can also go to their team.
  footerStacked: {
    flexDirection: 'column',
  },
  footerItem: {
    flex: 0,
    alignSelf: 'stretch',
  },
  secondaryApplyButton: {
    backgroundColor: t.inputFilled,
    shadowColor: 'transparent',
    elevation: 0,
  },
  footerRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  declineBtn: {
    height: 54,
    paddingHorizontal: 18,
    borderRadius: 16,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#EF4444',
    backgroundColor: '#FEF2F2',
    gap: 6,
  },
  declineBtnText: {
    fontSize: 15,
    lineHeight: 21,
    fontFamily: Fonts.poppinsSemiBold,
    color: '#EF4444',
  },
  applyButtonFlex: {
    flex: 1,
    backgroundColor: '#FFCE48',
    height: 54,
    borderRadius: 16,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#FFCE48',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 5,
  },
  applyButtonFull: {
    flex: 1,
    backgroundColor: '#FFCE48',
    height: 54,
    borderRadius: 16,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#FFCE48',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 5,
  },
  ongoingButton: {
    backgroundColor: '#FFCE48',
    shadowColor: '#FFCE48',
  },
  conflictButton: {
    backgroundColor: t.inputFilled,
    shadowColor: 'transparent',
    elevation: 0,
    borderWidth: 1,
    borderColor: t.border,
  },
  appliedButton: {
    backgroundColor: '#F0FDF4',
    shadowColor: 'transparent',
    elevation: 0,
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  appliedButtonText: {
    color: '#16A34A',
  },
  applyButtonText: {
    fontSize: 16,
    lineHeight: 22,
    fontFamily: Fonts.poppinsBold,
    color: t.textPrimary,
    marginLeft: 8,
  },
  ongoingButtonText: {
    color: t.textPrimary,
  },
  conflictButtonText: {
    color: t.textMuted,
  },
  viewerOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.95)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  // A bottom sheet's backdrop: dimmed, the sheet at the bottom.
  sheetOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  viewerContent: {
    width: '100%',
    height: '100%',
  },
  viewerModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: Platform.OS === 'ios' ? 60 : 40,
    paddingBottom: 20,
  },
  viewerModalTitle: {
    fontSize: 18,
    lineHeight: 24,
    fontFamily: Fonts.poppinsBold,
    color: '#fff',
  },
  viewerModalType: {
    fontSize: 14,
    lineHeight: 20,
    fontFamily: Fonts.poppins,
    color: 'rgba(255,255,255,0.7)',
  },
  viewerModalClose: {
    padding: 5,
  },
  viewerMediaArea: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  fullImage: {
    width: width,
    height: width * 1.2,
  },
  fullVideo: {
    width: width,
    height: width * (9 / 16) * 2, // Approximating 16:9 box
  },
  successOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  successCardPopup: {
    backgroundColor: t.card,
    borderRadius: 24,
    padding: 30,
    alignItems: 'center',
    width: '100%',
    maxWidth: 340,
  },
  successIconBadge: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#ECFDF5',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
  },
  successHeading: {
    fontSize: 20,
    lineHeight: 26,
    fontFamily: Fonts.poppinsBold,
    color: t.textPrimary,
    textAlign: 'center',
    marginBottom: 10,
  },
  successSubheading: {
    fontSize: 14,
    fontFamily: Fonts.poppins,
    color: t.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
  },
  gateActions: { flexDirection: 'row', gap: 12, marginTop: 22, width: '100%' },
  gateCancelBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: t.border,
    alignItems: 'center',
  },
  gateCancelText: { fontSize: 14, fontFamily: Fonts.poppinsSemiBold, color: t.textSecondary },
  gateActionBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 14,
    backgroundColor: '#FFCE48',
    alignItems: 'center',
  },
  gateActionText: { fontSize: 14, fontFamily: Fonts.poppinsBold, color: t.textPrimary },
  // The halo around "you are here".
  skofyMarkerContainer: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 206, 72, 0.28)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  skofyMarkerDot: {
    width: 30,
    height: 30,
    borderRadius: 15,
    overflow: 'hidden',
    borderWidth: 2.5,
    borderColor: '#fff',
    backgroundColor: '#FFCE48',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
    elevation: 4,
  },
  skofyMarkerIcon: {
    width: '100%',
    height: '100%',
  },
  customerMarkerContainer: {
    alignItems: 'center',
  },
  customerMarkerInner: {
    width: 36,
    height: 36,
    backgroundColor: '#EF4444',
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: '#fff',
  },
  markerPointer: {
    width: 0,
    height: 0,
    backgroundColor: 'transparent',
    borderStyle: 'solid',
    borderLeftWidth: 6,
    borderRightWidth: 6,
    borderTopWidth: 8,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: '#EF4444',
    marginTop: -2,
  },
  mapExpandButton: {
    // Top-left: the bottom-left corner is Google's logo, which must stay visible.
    position: 'absolute',
    top: 10,
    left: 10,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.15,
    shadowRadius: 3,
    elevation: 3,
  },
  mapFullScreen: {
    flex: 1,
  },
  mapFullArea: {
    flex: 1,
    overflow: 'hidden',
  },
  mapFullClose: {
    position: 'absolute',
    left: 16,
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
    elevation: 4,
  },
  mapFullCard: {
    // Square top: it sits below the map, so rounded corners would show gaps.
    backgroundColor: t.background,
    paddingHorizontal: 20,
    paddingTop: 18,
    gap: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.12,
    shadowRadius: 8,
    elevation: 10,
  },
  mapFullTitle: {
    fontSize: 18,
    lineHeight: 24,
    fontFamily: Fonts.poppinsBold,
    color: t.textPrimary,
    marginBottom: 2,
  },
  mapFullStats: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  mapFullStat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 206, 72, 0.14)',
  },
  mapFullStatText: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: Fonts.poppinsSemiBold,
    color: t.textPrimary,
  },
  mapFullFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
  },
  mapFullRate: {
    fontSize: 16,
    lineHeight: 22,
    fontFamily: Fonts.poppinsBold,
    color: '#B45309',
  },
  mapFullLegend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  mapFullSwatch: {
    width: 14,
    height: 4,
    borderRadius: 2,
  },
  mapFullLegendText: {
    fontSize: 11,
    lineHeight: 16,
    fontFamily: Fonts.poppins,
    color: t.textSecondary,
  },
  mapDistanceOverlay: {
    position: 'absolute',
    top: 10,
    right: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.9)',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
    gap: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  mapDistanceText: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: Fonts.poppinsBold,
    color: t.textPrimary,
  },
  detailBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  jobTypeBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  jobTypeBadgeText: {
    fontSize: 11,
    lineHeight: 17,
    fontFamily: Fonts.poppinsBold,
    color: '#fff',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  feasibilityInfoRowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    marginBottom: 12,
  },
  feasibilityDetailTextSmall: {
    fontSize: 11,
    lineHeight: 17,
    fontFamily: Fonts.poppinsSemiBold,
    flex: 1,
  },
}); }