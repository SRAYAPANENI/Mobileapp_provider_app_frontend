import React, { useState, useCallback } from 'react';
import { OfflineScreen, useOfflinePage } from '@/components/offline-gate';
import { View, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, Platform } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { usePullRefresh } from '@/hooks/use-pull-refresh';
import { useRefreshOnFocus } from '@/hooks/use-refresh-on-focus';
import { qk } from '@/services/queries/keys';
import { useActiveJobs, useJobHistory, useMarkComplete, usePendingRatings } from '@/services/queries/jobs';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Colors, Fonts } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { router } from 'expo-router';
import { openServiceRoom } from '@/services/service-room';
import { CustomerRatingSheet } from '@/components/customer-rating-sheet';
import { CareRecordSheet } from '@/components/care-record';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useAppAlert } from '@/components/app-alert';
import { ReportIssueModal } from '@/components/report-issue-modal';
import { RateCustomerButton } from '@/components/rate-customer-button';
import { isOrderCollected } from '@/services/pickupDelivery';
import {
  Briefcase,
  CheckCircle2,
  Play,
  DollarSign,
  Calendar,
  AlertTriangle,
  Camera,
} from 'lucide-react-native';
import { padBottom, useBottomInset } from '@/hooks/use-bottom-inset';
import { FAB_CLEARANCE } from '@/components/rates/rates-fab';

interface ProviderJob {
  // Pickup & Drop: a collected order is disputed, not cancelled (isOrderCollected).
  job_type?: string;
  pickup_confirmed_at?: string | null;
  job_id: string;
  title: string;
  description: string;
  urgency: string;
  job_status: string;
  budget_min: number | null;
  budget_max: number | null;
  inspection_fee: number;
  final_amount: number | null;
  scheduled_at: string | null;
  application_id: string | null;
  app_status: string | null;
  proposed_fee: number | null;
  message: string | null;
  created_at: string;
  cancellation_reason?: string | null;
  // The job's steps (docs/JOB_SHAPE_DESIGN.md): HANDOVER_PHOTOS → it has a care record.
  steps?: string[];
}

/** Done, with something left in your care: the hand-over photos and updates stay viewable. */
const hasPhotos = (job: ProviderJob) =>
  (job.job_status === 'COMPLETED' || job.job_status === 'DISPUTED') && (job.steps ?? []).includes('HANDOVER_PHOTOS');

function urgencyColor(u: string): string {
  if (u === 'EMERGENCY') return '#DC2626';
  if (u === 'HIGH') return '#EF4444';
  if (u === 'MEDIUM') return '#F59E0B';
  return '#6B7280';
}

function statusInfo(s: string): { label: string; color: string } {
  switch (s) {
    case 'ACCEPTED':    return { label: 'Hired', color: '#3B82F6' };
    case 'INSPECTING':      return { label: 'Inspecting', color: '#8B5CF6' };
    case 'INVOICE_PENDING': return { label: 'Invoice Sent', color: '#F59E0B' };
    case 'IN_PROGRESS': return { label: 'In Progress', color: '#6366F1' };
    case 'COMPLETED':   return { label: 'Completed', color: '#10B981' };
    case 'CANCELLED':   return { label: 'Cancelled', color: '#EF4444' };
    case 'DISPUTED':    return { label: 'Disputed', color: '#DC2626' };
    case 'EXPIRED':     return { label: 'Deadline Passed', color: '#9CA3AF' };
    default:            return { label: s, color: '#9CA3AF' };
  }
}

function formatBudget(job: ProviderJob): string {
  // Bidding is retired — proposed_fee is only ever a leftover from a
  // pre-migration application. The real, settled price is final_amount,
  // set once a post-inspection invoice (or its counter) is paid.
  if (job.final_amount) return `$${job.final_amount}`;
  if (job.proposed_fee) return `$${job.proposed_fee} (your quote)`;
  if (job.budget_min && job.budget_max) return `$${job.budget_min} – $${job.budget_max}`;
  if (job.budget_min) return `From $${job.budget_min}`;
  if (job.budget_max) return `Up to $${job.budget_max}`;
  if (job.inspection_fee > 0) return `$${job.inspection_fee} visiting fee`;
  return 'Negotiable';
}

const JobCard = React.memo(function JobCard({
  job,
  index,
  onAction,
  onDispute,
  onRate,
  onPhotos,
}: {
  job: ProviderJob;
  index: number;
  onAction: (jobId: string) => void;
  onDispute: (jobId: string) => void;
  onPhotos: (job: ProviderJob) => void;
  /** Set only for a finished job whose customer the provider hasn't rated. */
  onRate?: (jobId: string) => void;
}) {
  const colorScheme = useColorScheme() ?? 'light';
  const themeColors = Colors[colorScheme];
  const styles = React.useMemo(() => makeStyles(themeColors), [colorScheme]);
  const { label, color } = statusInfo(job.job_status);
  const isAccepted = job.job_status === 'ACCEPTED';
  const isInProgress = job.job_status === 'IN_PROGRESS';
  // INSPECTING/INVOICE_PENDING are active too (bidding is retired — a hired
  // provider now passes through them before IN_PROGRESS) — excluded here so
  // they don't fall into "history" and show a stale bid block. Their actual
  // actions (OTP entry, invoice form, counter-response) live in the Home
  // tab's manage-service modal, not this simpler list card.
  const isMidFlow = job.job_status === 'INSPECTING' || job.job_status === 'INVOICE_PENDING';
  const isHistory = !isAccepted && !isInProgress && !isMidFlow;

  const scheduledDate = job.scheduled_at
    ? new Date(job.scheduled_at).toLocaleDateString('en-US', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <Animated.View
      // Only the first few are staggered: history is read a page at a time,
      // and a card far down used to wait seconds to appear.
      entering={FadeInDown.delay(Math.min(index, 5) * 70)}
      style={[styles.card, { backgroundColor: themeColors.background }]}
    >
      {/* Top badges */}
      <View style={styles.badgeRow}>
        <View style={[styles.urgencyBadge, { backgroundColor: urgencyColor(job.urgency) + '22' }]}>
          <ThemedText style={[styles.urgencyText, { color: urgencyColor(job.urgency) }]}>
            {job.urgency}
          </ThemedText>
        </View>
        <View style={[styles.statusBadge, { backgroundColor: color + '22' }]}>
          <ThemedText style={[styles.statusText, { color }]}>{label}</ThemedText>
        </View>
      </View>

      {/* Title + description */}
      <ThemedText style={styles.cardTitle} numberOfLines={1}>{job.title}</ThemedText>
      <ThemedText style={styles.cardDesc} numberOfLines={2}>{job.description}</ThemedText>

      {job.job_status === 'CANCELLED' && job.cancellation_reason && (
        <View style={{ backgroundColor: '#FEF2F2', borderRadius: 8, padding: 8, marginTop: 6 }}>
          <ThemedText style={{ fontSize: 12, color: '#B91C1C', fontFamily: Fonts.poppins }}>
            {job.cancellation_reason}
          </ThemedText>
        </View>
      )}

      {/* Meta row */}
      <View style={styles.metaRow}>
        <View style={styles.metaItem}>
          <DollarSign size={13} color="#059669" />
          <ThemedText style={styles.budgetText}>{formatBudget(job)}</ThemedText>
        </View>
        {scheduledDate && (
          <View style={styles.metaItem}>
            <Calendar size={13} color="#9CA3AF" />
            <ThemedText style={styles.dateText}>{scheduledDate}</ThemedText>
          </View>
        )}
      </View>

      {/* History: show your bid amount + message */}
      {isHistory && job.proposed_fee != null && (
        <View style={styles.bidInfo}>
          <ThemedText style={styles.bidInfoLabel}>Your quote: </ThemedText>
          <ThemedText style={styles.bidInfoValue}>${job.proposed_fee}</ThemedText>
          {job.message ? (
            <ThemedText style={styles.bidInfoMsg} numberOfLines={1}> · "{job.message}"</ThemedText>
          ) : null}
        </View>
      )}

      {/* Action buttons for active jobs */}
      {(isAccepted || isInProgress) && (
        <View style={styles.actionRow}>
          {isAccepted && (
            // Starting a job now goes through an on-site inspection gated by
            // an OTP the customer reads aloud — that flow lives in the
            // Service Room, not here. This used to call markStarted()
            // directly, which skipped the inspection fee, the OTP, and the
            // invoice entirely and jumped the job straight to IN_PROGRESS.
            <TouchableOpacity
              style={[styles.actionBtn, { backgroundColor: '#6366F1' }]}
              onPress={() => openServiceRoom(job.job_id.toString())}
              activeOpacity={0.82}
            >
              <Play size={14} color="#fff" fill="#fff" />
              <ThemedText style={styles.actionBtnText}>Enter Service Room</ThemedText>
            </TouchableOpacity>
          )}
          {isInProgress && (job as any).job_type === 'PICKUP_DROPOFF' && !(job as any).delivered_at ? (
            // A delivery is completed after the customer's drop-off code,
            // which is entered in the service room — the server refuses a
            // plain "complete" before it.
            <TouchableOpacity
              style={[styles.actionBtn, { backgroundColor: '#10B981' }]}
              onPress={() => openServiceRoom(job.job_id.toString())}
              activeOpacity={0.82}
            >
              <CheckCircle2 size={14} color="#fff" />
              <ThemedText style={styles.actionBtnText}>Hand Over Order</ThemedText>
            </TouchableOpacity>
          ) : isInProgress && (
            <TouchableOpacity
              style={[styles.actionBtn, { backgroundColor: '#10B981' }]}
              onPress={() => onAction(job.job_id.toString())}
              activeOpacity={0.82}
            >
              <CheckCircle2 size={14} color="#fff" />
              <ThemedText style={styles.actionBtnText}>Mark Complete</ThemedText>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* The server accepts a dispute for IN_PROGRESS, or once a delivery
          order is collected (can_dispute in app/domain/pickup.py). */}
      {(isInProgress || (isOrderCollected(job) && (isAccepted || job.job_status === 'INVOICE_PENDING'))) && (
        <TouchableOpacity style={styles.reportIssueLink} onPress={() => onDispute(job.job_id.toString())}>
          <AlertTriangle size={13} color="#EF4444" />
          <ThemedText style={styles.reportIssueLinkText}>Report an Issue</ThemedText>
        </TouchableOpacity>
      )}
      {onRate && <RateCustomerButton onPress={() => onRate(job.job_id)} />}
      {hasPhotos(job) && (
        <TouchableOpacity style={[styles.historyActionBtn, styles.photosBtn]} onPress={() => onPhotos(job)}
          accessibilityRole="button" accessibilityLabel="See the hand-over photos and updates">
          <Camera size={14} color={themeColors.textPrimary} />
          <ThemedText style={[styles.historyActionBtnText, { color: themeColors.textPrimary }]}>Hand-over photos & updates</ThemedText>
        </TouchableOpacity>
      )}
      {job.job_status === 'COMPLETED' && (
        <View style={styles.historyActionsRow}>
          <TouchableOpacity
            style={styles.historyActionBtn}
            onPress={() => router.push({ pathname: '/support-chat', params: { jobId: job.job_id.toString() } } as any)}
          >
            <ThemedText style={styles.historyActionBtnText}>Get Help</ThemedText>
          </TouchableOpacity>
          <TouchableOpacity style={styles.historyActionBtn} onPress={() => onDispute(job.job_id.toString())}>
            <AlertTriangle size={13} color="#EF4444" />
            <ThemedText style={[styles.historyActionBtnText, { color: '#EF4444' }]}>Report an Issue</ThemedText>
          </TouchableOpacity>
        </View>
      )}
    </Animated.View>
  );
});

function EmptyState({ tab }: { tab: 'active' | 'history' }) {
  const colorScheme = useColorScheme() ?? 'light';
  const themeColors = Colors[colorScheme];
  const styles = React.useMemo(() => makeStyles(themeColors), [colorScheme]);
  return (
    <View style={styles.emptyWrap}>
      <Briefcase size={56} color="#D1D5DB" />
      <ThemedText style={styles.emptyTitle}>
        {tab === 'active' ? 'No active jobs' : 'No job history yet'}
      </ThemedText>
      <ThemedText style={styles.emptySub}>
        {tab === 'active'
          ? "Jobs you've been hired for will appear here. Check the dashboard for new opportunities."
          : 'Completed and cancelled jobs will be listed here.'}
      </ThemedText>
    </View>
  );
}

export default function JobsScreen() {
  const bottomInset = useBottomInset();
  const colorScheme = useColorScheme() ?? 'light';
  const themeColors = Colors[colorScheme];
  const styles = React.useMemo(() => makeStyles(themeColors), [colorScheme]);
  const [tab, setTab] = useState<'active' | 'history'>('active');
  // On the data layer (docs/APP_DATA_ARCHITECTURE.md): shared with other
  // screens, fetched once, refreshed when out of date.
  const active = useActiveJobs<ProviderJob>();
  const history = useJobHistory<ProviderJob>();
  const ratings = usePendingRatings();
  const markComplete = useMarkComplete();
  const queryClient = useQueryClient();
  useRefreshOnFocus(active, history, ratings);
  const refreshControl = usePullRefresh(() => Promise.all([active.refetch(), history.refetch(), ratings.refetch()]));
  const activeJobs = active.data ?? [];
  const historyJobs = history.data ?? [];

  // Dispute modal state
  const [disputeModal, setDisputeModal] = useState(false);
  const [disputeJobId, setDisputeJobId] = useState<string | null>(null);
  const appAlert = useAppAlert();

  // Finished jobs whose customer still needs a rating (job id → customer
  // name). Popups ask once; this is where a provider can always find it.
  const unrated = ratings.data ?? {};
  const [ratingJob, setRatingJob] = useState<{ id: string; customerName: string } | null>(null);
  const openRating = useCallback((jobId: string) => {
    const name = queryClient.getQueryData<Record<string, string>>(qk.jobs.pendingRatings)?.[jobId];
    if (name !== undefined) setRatingJob({ id: jobId, customerName: name });
  }, [queryClient]);

  // Starting a job is handled entirely in the Service Room now (on-site
  // inspection gated by an OTP) — this only ever completes an already
  // IN_PROGRESS job.
  const handleAction = useCallback(
    (jobId: string) => {
      appAlert.show(
        'info',
        'Complete Job',
        'Are you sure you want to complete this job?',
        [
          { text: 'Cancel', variant: 'secondary' },
          {
            text: 'Complete',
            onPress: async () => {
              try {
                await markComplete.mutateAsync(jobId);
              } catch (err: any) {
                appAlert.show('error', 'Action Failed', err?.message ?? 'Failed. Please try again.');
              }
            },
          },
        ]
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const openDispute = useCallback((jobId: string) => {
    setDisputeJobId(jobId);
    setDisputeModal(true);
  }, []);

  // A finished care job's hand-over photos and updates, in a sheet over the list.
  const [photosJob, setPhotosJob] = useState<{ id: string; title: string } | null>(null);
  const openPhotos = useCallback((job: ProviderJob) => setPhotosJob({ id: job.job_id.toString(), title: job.title }), []);

  const displayJobs = tab === 'active' ? activeJobs : historyJobs;

  // Offline with nothing loaded: the shared page; reloads when back online.
  const reloadJobs = () => { active.refetch(); history.refetch(); ratings.refetch(); };
  const offline = useOfflinePage(!!active.data, reloadJobs);
  if (offline) return <OfflineScreen onRetry={reloadJobs} />;

  if (active.isPending) {
    return (
      <ThemedView style={[styles.container, styles.centered]}>
        <ActivityIndicator size="large" color="#FFCE48" />
      </ThemedView>
    );
  }
  // Couldn't load: say so — an empty list would read as "no jobs".
  if (active.isError && !active.data) {
    return (
      <ThemedView style={[styles.container, styles.centered, { gap: 12, padding: 24 }]}>
        <ThemedText style={{ textAlign: 'center' }}>We couldn't load your jobs. Check your connection and try again.</ThemedText>
        <TouchableOpacity onPress={() => { active.refetch(); history.refetch(); ratings.refetch(); }}
          style={{ paddingHorizontal: 24, paddingVertical: 12, borderRadius: 12, backgroundColor: '#FFCE48' }}>
          <ThemedText style={{ fontWeight: '700', color: '#111827' }}>Try again</ThemedText>
        </TouchableOpacity>
      </ThemedView>
    );
  }

  return (
    <ThemedView style={styles.container}>
      {/* Header */}
      <View style={[styles.header, { backgroundColor: themeColors.background }]}>
        <ThemedText style={styles.headerTitle}>My Jobs</ThemedText>

        {/* Tab bar */}
        <View style={styles.tabBar}>
          {(['active', 'history'] as const).map(t => (
            <TouchableOpacity
              key={t}
              style={[styles.tabBtn, tab === t && styles.tabBtnActive]}
              onPress={() => setTab(t)}
              activeOpacity={0.75}
            >
              <ThemedText style={[styles.tabBtnText, tab === t && styles.tabBtnTextActive]}>
                {t === 'active' ? 'Active' : 'History'}
              </ThemedText>
              {t === 'active' && activeJobs.length > 0 && (
                <View style={styles.tabCount}>
                  <ThemedText style={styles.tabCountText}>{activeJobs.length}</ThemedText>
                </View>
              )}
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <FlatList keyboardShouldPersistTaps="handled"
        data={displayJobs}
        keyExtractor={item => item.job_id.toString()}
        renderItem={({ item, index }) => (
          <JobCard
            job={item}
            index={index}
            onAction={handleAction}
            onDispute={openDispute}
            onPhotos={openPhotos}
            onRate={tab === 'history' && unrated[item.job_id] !== undefined ? openRating : undefined}
          />
        )}
        contentContainerStyle={padBottom(styles.listContent, bottomInset + FAB_CLEARANCE)}
        showsVerticalScrollIndicator={false}
        refreshControl={refreshControl}
        ListEmptyComponent={<EmptyState tab={tab} />}
      />

      <CustomerRatingSheet
        jobId={ratingJob?.id ?? null}
        customerName={ratingJob?.customerName}
        onClose={(submitted) => {
          if (submitted && ratingJob) {
            const { id } = ratingJob;
            queryClient.setQueryData<Record<string, string>>(qk.jobs.pendingRatings, (prev) => {
              const next = { ...(prev ?? {}) };
              delete next[id];
              return next;
            });
            appAlert.show('success', 'Thanks!', 'Your rating has been submitted.');
          }
          setRatingJob(null);
        }}
      />

      <ReportIssueModal
        jobId={disputeJobId}
        visible={disputeModal}
        onClose={() => setDisputeModal(false)}
        onFiled={() => { active.refetch(); history.refetch(); }}
      />
      <CareRecordSheet jobId={photosJob?.id ?? null} title={photosJob?.title} onClose={() => setPhotosJob(null)} />
      {appAlert.element}
    </ThemedView>
  );
}

function makeStyles(t: typeof Colors.light) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: t.surface },
    centered: { justifyContent: 'center', alignItems: 'center' },

    header: {
      paddingTop: Platform.OS === 'ios' ? 58 : 44,
      paddingHorizontal: 20,
      paddingBottom: 14,
      shadowColor: '#000',
      shadowOpacity: 0.04,
      shadowRadius: 8,
      elevation: 2,
    },
    headerTitle: {
      fontSize: 22, lineHeight: 28,
      fontFamily: Fonts.poppinsBold,
      color: t.textPrimary,
      marginBottom: 14,
    },
    tabBar: {
      flexDirection: 'row',
      backgroundColor: t.inputFilled,
      borderRadius: 14,
      padding: 4,
      gap: 4,
    },
    tabBtn: {
      flex: 1,
      paddingVertical: 9,
      borderRadius: 10,
      alignItems: 'center',
      flexDirection: 'row',
      justifyContent: 'center',
      gap: 6,
    },
    tabBtnActive: {
      backgroundColor: t.card,
      shadowColor: '#000',
      shadowOpacity: 0.06,
      shadowRadius: 4,
      elevation: 2,
    },
    tabBtnText: { fontSize: 14, lineHeight: 18, fontFamily: Fonts.poppinsSemiBold, color: t.textMuted },
    tabBtnTextActive: { color: t.textPrimary },
    tabCount: {
      backgroundColor: '#FFCE48',
      borderRadius: 10,
      paddingHorizontal: 6,
      paddingVertical: 1,
      minWidth: 20,
      alignItems: 'center',
    },
    tabCountText: { fontSize: 11, lineHeight: 15, fontFamily: Fonts.poppinsBold, color: '#111827' },

    listContent: { padding: 16, paddingBottom: 30 },

    card: {
      borderRadius: 20,
      padding: 18,
      marginBottom: 14,
      shadowColor: '#000',
      shadowOpacity: 0.05,
      shadowRadius: 8,
      elevation: 2,
    },
    badgeRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
    urgencyBadge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 8 },
    urgencyText: { fontSize: 11, lineHeight: 15, fontFamily: Fonts.poppinsSemiBold },
    statusBadge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 8 },
    statusText: { fontSize: 11, lineHeight: 15, fontFamily: Fonts.poppinsSemiBold },
    cardTitle: { fontSize: 16, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: t.textPrimary, marginBottom: 5 },
    cardDesc: { fontSize: 13, fontFamily: Fonts.poppins, color: t.textSecondary, lineHeight: 19 },

    metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 12 },
    metaItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    budgetText: { fontSize: 13, lineHeight: 17, fontFamily: Fonts.poppinsSemiBold, color: '#059669' },
    dateText: { fontSize: 12, lineHeight: 16, fontFamily: Fonts.poppins, color: t.textMuted },

    bidInfo: { flexDirection: 'row', alignItems: 'center', marginTop: 8, flexWrap: 'wrap' },
    bidInfoLabel: { fontSize: 12, lineHeight: 16, fontFamily: Fonts.poppins, color: t.textMuted },
    bidInfoValue: { fontSize: 12, lineHeight: 16, fontFamily: Fonts.poppinsSemiBold, color: t.textSecondary },
    bidInfoMsg: { fontSize: 12, lineHeight: 16, fontFamily: Fonts.poppins, color: t.textSecondary, flex: 1 },

    actionRow: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 14,
      borderTopWidth: 1,
      borderTopColor: t.borderSubtle,
      paddingTop: 14,
    },
    actionBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 11,
      borderRadius: 12,
    },
    actionBtnText: { fontSize: 13, lineHeight: 17, fontFamily: Fonts.poppinsBold, color: '#fff' },

    reportIssueLink: {
      flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
      marginTop: 8, paddingVertical: 8,
    },
    reportIssueLinkText: { fontSize: 12.5, lineHeight: 16, fontFamily: Fonts.poppinsSemiBold, color: '#EF4444' },
    historyActionsRow: {
      flexDirection: 'row', gap: 10, marginTop: 14,
      borderTopWidth: 1, borderTopColor: t.borderSubtle, paddingTop: 14,
    },
    historyActionBtn: {
      flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
      paddingVertical: 10, borderRadius: 12, backgroundColor: t.inputFilled,
    },
    photosBtn: { flex: 0, marginTop: 14 },
    historyActionBtnText: { fontSize: 12.5, lineHeight: 16, fontFamily: Fonts.poppinsSemiBold, color: t.textSecondary },

    emptyWrap: { alignItems: 'center', paddingTop: 80, paddingHorizontal: 32 },
    emptyTitle: { fontSize: 18, lineHeight: 22, fontFamily: Fonts.poppinsBold, color: t.textSecondary, marginTop: 20, textAlign: 'center' },
    emptySub: { fontSize: 13, fontFamily: Fonts.poppins, color: t.textMuted, marginTop: 8, textAlign: 'center', lineHeight: 20 },

  });
}
