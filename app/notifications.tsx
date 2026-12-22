import { Image } from 'expo-image';
import { useOfflinePage } from '@/components/offline-gate';
import { NoInternetState } from '@/components/no-internet-state';
import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  Bell,
  Briefcase,
  CheckCircle2,
  ChevronLeft,
  DollarSign,
  FileText,
  MessageSquare,
  Phone,
  PauseCircle,
  PlayCircle,
  Bot,
  Star,
  XCircle,
  Zap,
} from 'lucide-react-native';
import { Colors, Fonts } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { ThemedText } from '@/components/themed-text';
import { router, useFocusEffect } from 'expo-router';
import { openDashboardTab, openServiceRoom } from '@/services/service-room';
import Animated, { FadeInUp, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SkoFyApi, errorText } from '@/services/api';
import { openUpdate, updateRoute } from '@/services/callManager';
import { openScreen, useOpenScreen } from '@/services/openScreens';
import { useAppAlert } from '@/components/app-alert';
import { padBottom, useBottomInset } from '@/hooks/use-bottom-inset';

interface NotifItem {
  id: string;
  title: string;
  body: string;
  notif_type: string;
  job_id: string | null;
  is_read: boolean;
  created_at: string;
  image_url: string | null;
  ticket_id?: string | null;
}

function getTypeStyles(type: string) {
  switch (type) {
    case 'new_job':
      return { icon: Briefcase, color: '#FFCE48', bg: '#FFFDE7' };
    case 'agent_pick':
    case 'agent_picks':
    case 'agent_acted':
    case 'agent_quote':
    case 'team_agent_pick':
    case 'team_agent_swap':
      return { icon: Bot, color: '#111827', bg: '#FFF7D6' };
    case 'hired':
      return { icon: CheckCircle2, color: '#10B981', bg: '#ECFDF5' };
    case 'job_cancelled':
      return { icon: XCircle, color: '#EF4444', bg: '#FEF2F2' };
    // Not chosen this time: news, not an error.
    case 'application_closed':
      return { icon: Briefcase, color: '#6B7280', bg: '#F3F4F6' };
    case 'chat_message':
      return { icon: MessageSquare, color: '#8B5CF6', bg: '#F5F3FF' };
    case 'incoming_call':
    case 'call_cancelled':
      return { icon: Phone, color: '#10B981', bg: '#ECFDF5' };
    case 'review':
      return { icon: Star, color: '#F59E0B', bg: '#FFFBEB' };
    case 'skill_verified':
      return { icon: Zap, color: '#3B82F6', bg: '#EFF6FF' };
    case 'invoice_accepted':
    case 'invoice_countered':
    case 'job_cost_paid':
      return { icon: DollarSign, color: '#10B981', bg: '#ECFDF5' };
    case 'terms_updated':
      return { icon: FileText, color: '#111827', bg: '#F3F4F6' };
    case 'provider_paused':
      return { icon: PauseCircle, color: '#B91C1C', bg: '#FEF2F2' };
    case 'pause_lifted':
      return { icon: PlayCircle, color: '#10B981', bg: '#ECFDF5' };
    default:
      return { icon: Bell, color: '#FFCE48', bg: '#FFFBEB' };
  }
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** The newest notification shown — "Clear all" clears up to it, so one that
 * arrives while the user is deciding isn't cleared unseen. */
function newestCreatedAt(list: { created_at: string }[]): string | undefined {
  return list.reduce<string | undefined>((max, n) => (!max || new Date(n.created_at) > new Date(max) ? n.created_at : max), undefined);
}

export default function NotificationsScreen() {
  const bottomInset = useBottomInset();
  // A tapped announcement comes back to this list instead of opening another copy.
  useOpenScreen('/notifications', 'list', {});
  const insets = useSafeAreaInsets();
  const colorScheme = useColorScheme() ?? 'light';
  const themeColors = Colors[colorScheme];
  const styles = React.useMemo(() => makeStyles(themeColors), [colorScheme]);

  const [notifications, setNotifications] = useState<NotifItem[]>([]);
  const appAlert = useAppAlert();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // Offline with nothing loaded: the shared page; reloads when back online.
  const offline = useOfflinePage(notifications.length > 0, () => { void load(); });

  const load = useCallback(async () => {
    try {
      const data = await SkoFyApi.notifications.list();
      setNotifications(data);
      SkoFyApi.notifications.readAll().catch(() => {});
    } catch {
      // keep stale data
    }
  }, []);

  useFocusEffect(useCallback(() => {
    setLoading(true);
    load().finally(() => setLoading(false));
  }, [load]));

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const handlePress = (item: NotifItem) => {
    // A support reply opens that conversation (ticket_id is kept since
    // migration 053; older rows open the list of the user's tickets).
    if (item.notif_type === 'support_ticket') {
      if (item.ticket_id) openScreen('/support-chat', item.ticket_id, { ticketId: item.ticket_id });
      else router.push('/help-support' as any);
      return;
    }
    // A request to join: the list keeps no request id, so Business, where it
    // waits with its View profile (the push itself opens the profile).
    if (item.notif_type === 'business_update' || item.notif_type === 'join_request') {
      router.push('/business' as any);
      return;
    }
    if (item.notif_type === 'terms_updated') {
      router.push('/terms' as any);
      return;
    }
    // Paused, or the pause lifted: the dashboard, with the banner or new jobs.
    // dismissTo, here and below: back to the dashboard that's open under this
    // list — push() built a second whole dashboard over it each tap.
    if (item.notif_type === 'pause_lifted' || item.notif_type === 'provider_paused') {
      router.dismissTo('/(tabs)' as any);
      return;
    }
    // A skill-test reminder: the skills to test, each with its test.
    if (item.notif_type === 'skill_test') {
      openDashboardTab({ pathname: '/(tabs)/profile', params: { section: 'verification' } });
      return;
    }
    // Not about a job (a regular customer's request, a vehicle, a strike, a
    // skill-test result): where its push opens — it used to do nothing.
    if (!item.job_id) {
      const route = updateRoute(item.notif_type);
      if (route) openUpdate(route, null, item.notif_type === 'skill_test_update' ? { section: 'verification' } : {});
      return;
    }
    switch (item.notif_type) {
      // That job, to read and apply (it says so if it's gone since).
      case 'new_job':
      case 'agent_pick':
      case 'agent_acted':
        openScreen('/job-details', item.job_id, { id: item.job_id });
        break;
      // Its quote is in the job's Service Room.
      case 'agent_quote':
        openUpdate('/service-room', item.job_id);
        break;
      case 'team_agent_pick':
      case 'team_agent_swap':
        router.push('/team-agent' as any);
        break;
      case 'agent_picks':
        router.push({ pathname: '/agent', params: { tab: 'picks' } } as any);
        break;
      case 'hired':
      // Invoice negotiation + payment confirmation all happen in the
      // Service Room, not the plain dashboard — a provider tapping
      // "Customer countered $150" or "Payment received" needs to land
      // straight there, not have to go find the job themselves.
      case 'invoice_accepted':
      case 'invoice_countered':
      case 'job_cost_paid':
      case 'care_update_due':
      case 'pickup_code':
      case 'meeting_link':
        openServiceRoom(item.job_id);
        break;
      case 'business_job':
        openScreen('/business-job', item.job_id, { jobId: item.job_id });
        break;
      case 'team_job':
        openScreen('/business-jobs', item.job_id, { jobId: item.job_id });
        break;
      case 'chat_message':
      case 'incoming_call':
        openScreen('/chat', item.job_id, { jobId: item.job_id });
        break;
      default: {
        // Everything else opens where its push opens (services/callManager.ts).
        const route = updateRoute(item.notif_type);
        const extra: Record<string, string> = route === '/(tabs)/profile'
          ? { section: item.notif_type === 'skill_test_update' ? 'verification' : 'earnings' } : {};
        openUpdate(route ?? '/', item.job_id, extra);
      }
    }
  };

  const clearAll = () => {
    if (notifications.length === 0) return;
    appAlert.show('warning', 'Clear all notifications?', "They'll be removed from this list. This can't be undone.", [
      { text: 'Cancel', variant: 'secondary' },
      {
        text: 'Clear all',
        variant: 'destructive',
        onPress: async () => {
          const before = notifications;
          setNotifications([]);
          try {
            await SkoFyApi.notifications.clearAll(newestCreatedAt(before));
          } catch (err) {
            setNotifications(before);
            appAlert.show('error', 'Could not clear', errorText(err, 'Please check your connection and try again.'));
          }
        },
      },
    ]);
  };

  return (
    <View style={[styles.container, { backgroundColor: themeColors.surface }]}>
      <StatusBar barStyle="dark-content" />
      <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <ChevronLeft size={24} color="#111827" />
        </TouchableOpacity>
        <ThemedText style={styles.headerTitle}>Notifications</ThemedText>
        <TouchableOpacity
          onPress={clearAll}
          style={[styles.clearBtn, notifications.length === 0 && { opacity: 0 }]}
          disabled={notifications.length === 0}
        >
          <ThemedText style={styles.clearText}>Clear All</ThemedText>
        </TouchableOpacity>
      </View>

      {offline ? (
        <NoInternetState onRetry={() => { void load(); }} />
      ) : loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#FFCE48" />
        </View>
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled"
          contentContainerStyle={padBottom(styles.scrollContent, bottomInset)}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#FFCE48']} tintColor="#FFCE48" />
          }
        >
          {notifications.length > 0 ? (
            notifications.map((item, index) => {
              const { icon: Icon, color, bg } = getTypeStyles(item.notif_type);
              return (
                <Animated.View
                  key={item.id}
                  entering={FadeInUp.delay(index * 80)}
                  layout={LinearTransition}
                >
                  <TouchableOpacity
                    style={[styles.notificationCard, !item.is_read && styles.unreadCard]}
                    onPress={() => handlePress(item)}
                  >
                    <View style={[styles.iconBox, { backgroundColor: bg }]}>
                      <Icon size={20} color={color} />
                    </View>
                    <View style={styles.contentBox}>
                      <View style={styles.titleRow}>
                        <ThemedText style={[styles.notifTitle, !item.is_read && styles.unreadTitle]}>
                          {item.title}
                        </ThemedText>
                        {!item.is_read && <View style={styles.unreadDot} />}
                      </View>
                      <ThemedText style={styles.notifMessage} numberOfLines={2}>{item.body}</ThemedText>
                      {item.image_url && (
                        <Image source={{ uri: item.image_url }} style={styles.bannerImage} contentFit="cover" />
                      )}
                      <ThemedText style={styles.timeText}>{timeAgo(item.created_at)}</ThemedText>
                    </View>
                  </TouchableOpacity>
                </Animated.View>
              );
            })
          ) : (
            <View style={styles.emptyState}>
              <View style={styles.emptyIconCircle}>
                <Bell size={40} color="#D1D5DB" />
              </View>
              <ThemedText style={styles.emptyTitle}>All caught up!</ThemedText>
              <ThemedText style={styles.emptySubtitle}>
                When you receive new updates, they&apos;ll appear here.
              </ThemedText>
            </View>
          )}
        </ScrollView>
      )}
      {appAlert.element}
    </View>
  );
}

function makeStyles(t: typeof Colors.light) {
  return StyleSheet.create({
    container: { flex: 1 },
    header: {
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
      paddingHorizontal: 16, paddingBottom: 16,
      backgroundColor: t.card, borderBottomWidth: 1, borderBottomColor: t.borderSubtle,
    },
    backBtn: { padding: 4 },
    headerTitle: { fontSize: 18, lineHeight: 22, fontFamily: Fonts.poppinsBold, color: t.textPrimary },
    clearBtn: { paddingVertical: 4, paddingHorizontal: 8 },
    clearText: { fontSize: 12, lineHeight: 16, fontFamily: Fonts.poppinsMedium, color: '#EF4444' },
    loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
    scrollContent: { padding: 16, paddingBottom: 40 },
    notificationCard: {
      flexDirection: 'row', alignItems: 'center', backgroundColor: t.card,
      padding: 16, borderRadius: 16, marginBottom: 12,
      shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.05, shadowRadius: 8, elevation: 2,
      borderWidth: 1, borderColor: 'transparent',
    },
    unreadCard: { backgroundColor: '#FFFBEB', borderColor: '#FFCE48' },
    iconBox: {
      width: 48, height: 48, borderRadius: 12,
      justifyContent: 'center', alignItems: 'center', marginRight: 12,
    },
    contentBox: { flex: 1 },
    titleRow: {
      flexDirection: 'row', alignItems: 'center',
      justifyContent: 'space-between', marginBottom: 4,
    },
    notifTitle: { fontSize: 14, lineHeight: 18, fontFamily: Fonts.poppinsSemiBold, color: t.textSecondary, flex: 1 },
    unreadTitle: { color: t.textPrimary },
    unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#FFCE48', marginLeft: 8 },
    notifMessage: { fontSize: 13, fontFamily: Fonts.poppins, color: t.textSecondary, lineHeight: 18, marginBottom: 6 },
    bannerImage: {
      width: '100%', height: 140, borderRadius: 12, marginBottom: 8, backgroundColor: t.inputFilled,
    },
    timeText: { fontSize: 11, lineHeight: 15, fontFamily: Fonts.poppins, color: t.textMuted },
    emptyState: { alignItems: 'center', justifyContent: 'center', marginTop: 100 },
    emptyIconCircle: {
      width: 80, height: 80, borderRadius: 40,
      backgroundColor: t.inputFilled, justifyContent: 'center', alignItems: 'center', marginBottom: 20,
    },
    emptyTitle: { fontSize: 18, lineHeight: 22, fontFamily: Fonts.poppinsBold, color: t.textSecondary, marginBottom: 8 },
    emptySubtitle: { fontSize: 14, lineHeight: 18, fontFamily: Fonts.poppins, color: t.textMuted, textAlign: 'center', paddingHorizontal: 40 },
  });
}
