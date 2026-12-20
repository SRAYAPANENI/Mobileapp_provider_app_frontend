import { useAppAlert } from '@/components/app-alert';
import { MemberPicker } from '@/components/business/member-picker';
import { CancelJobSheet } from '@/components/service-room/cancel-job-sheet';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Fonts } from '@/constants/theme';
import { padBottom, useBottomInset } from '@/hooks/use-bottom-inset';
import { BusinessBoard, listedTeamJobs, needsSomeoneElse, SkoFyApi, Team, TeamActiveJob, TeamOpenJob } from '@/services/api';
import { BusinessTabs } from '@/components/business/business-tabs';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Briefcase, Check, ChevronLeft, Clock, Inbox, PauseCircle } from 'lucide-react-native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StatusBar, StyleSheet, TouchableOpacity, View } from 'react-native';
import { TextInput } from '@/components/scaled-text';
import { isOnlineNow } from '@/services/connection';
import { KeyboardAwareScrollView, KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { Badge, Button, C, jobStage, Monogram, Row, Section, u } from '@/components/business/ui';
import { usePullRefresh } from '@/hooks/use-pull-refresh';

import { Popup, PopupCard } from '@/components/popup';
const when = (iso: string | null) => iso
  ? new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  : 'As soon as possible';

// The business's jobs, for its owner and dispatchers (docs/BUSINESS_PROVIDERS_DESIGN.md
// §3): open jobs that reached anyone on the team — apply as the business,
// naming who'd do it — and jobs under way, which can go to another member
// until someone sets off. Each job then runs in the assigned member's app.
// Opened with a jobId (job details' "Apply as", a team-job alert), it goes
// straight to choosing who'd do that job.
/** When a team job's work happens: its start, or when it was posted (an
 * urgent job's time is its deadline, not its start). */
function workTimeOf(job: { scheduled_at: string | null; created_at?: string; by_deadline?: boolean } | null): Date | null {
  const iso = (job?.by_deadline ? null : job?.scheduled_at) ?? job?.created_at;
  return iso ? new Date(iso) : null;
}

export default function BusinessJobsScreen() {
  const { jobId } = useLocalSearchParams<{ jobId?: string }>();
  const bottomInset = useBottomInset();
  const appAlert = useAppAlert();
  const [board, setBoard] = useState<BusinessBoard | null>(null);
  const [team, setTeam] = useState<Team | null>(null);
  const [applying, setApplying] = useState<TeamOpenJob | null>(null);
  const [assigning, setAssigning] = useState<TeamActiveJob | null>(null);
  const [givingUp, setGivingUp] = useState<TeamActiveJob | null>(null);
  // A waiting application, to name someone else on.
  const [changing, setChanging] = useState<TeamOpenJob | null>(null);
  const choosing = applying ?? changing ?? assigning;
  const [workerId, setWorkerId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [busyIds, setBusyIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [b, t] = await Promise.all([SkoFyApi.business.board(), SkoFyApi.business.team()]);
      setBoard(b);
      setTeam(t);
    } catch (err: any) {
      // Offline: the banner already says so — no alert on top of it.
      if (isOnlineNow()) appAlert.show('error', 'Could not load', err?.message ?? 'Please try again.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const refreshControl = usePullRefresh(load);

  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!board || !jobId || opened.current === jobId) return;
    opened.current = jobId;
    const job = board.open.find((j) => j.job_id === jobId);
    const paused = !!board.paused_until && new Date(board.paused_until).getTime() > Date.now();
    if (job && !job.applied && !job.withdrawn && !job.rejected && paused) return;   // said at the top
    if (job && !job.applied && !job.withdrawn && !job.rejected) setApplying(job);
    // Whoever we named is booked now: straight to choosing someone else.
    else if (job?.applied && needsSomeoneElse(job)) setChanging(job);
    else if (!board.active.some((j) => j.job_id === jobId)) {
      // A stale alert: applied, withdrawn, or the job closed or was taken since it was sent.
      appAlert.show('info',
        job?.applied ? 'Already applied' : job?.rejected ? 'Not selected' : job?.withdrawn ? 'Already withdrawn' : 'No longer open',
        job?.applied ? 'Your business has applied for this job — the customer chooses next.'
          : job?.rejected ? 'The customer didn’t choose your business for this job.'
          : job?.withdrawn ? 'Your business withdrew from this job. It can apply again if the time changes.'
          : "This job isn't open for your team any more.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, jobId]);

  // Who's already booked at this job's time, as it opens. Unknown (offline):
  // nobody marked — the server refuses a clash anyway.
  const choosingFor = choosing?.job_id;
  useEffect(() => {
    setBusyIds([]);
    if (!choosingFor) return;
    let cancelled = false;
    SkoFyApi.business.busyFor(choosingFor).then((ids) => {
      if (cancelled) return;
      setBusyIds(ids);
      setWorkerId((w) => (w && ids.includes(w) ? null : w));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [choosingFor]);

  const close = () => { setApplying(null); setChanging(null); setAssigning(null); setWorkerId(null); setMessage(''); };

  const submit = async () => {
    if (!workerId) return;
    setBusy(true);
    try {
      const result = applying
        ? await SkoFyApi.business.applyForJob(applying.job_id, workerId, message.trim() || undefined)
        : changing ? await SkoFyApi.business.changePerson(changing.job_id, workerId)
        : await SkoFyApi.business.assignJob(assigning!.job_id, workerId);
      appAlert.show('success', applying ? 'Applied' : 'Done', applying ? 'The customer sees your business and who would do it.' : result.message);
      close();
      load();
    } catch (err: any) {
      appAlert.show('error', 'Not done', err?.message ?? 'Please try again.');
      load();          // e.g. hired or booked this instant: shown as it is now
    } finally {
      setBusy(false);
    }
  };

  const setOff = (j: TeamActiveJob) => !!(j.navigation_started_at || j.arrived_at || j.checked_in_at);
  // Withdrawn or turned down: not listed, not counted.
  const open = listedTeamJobs(board);
  const pausedUntil = board?.paused_until && new Date(board.paused_until).getTime() > Date.now() ? board.paused_until : null;

  const nameOf = (id?: string | null) => team?.members.find((m) => m.provider_id === id)?.name ?? null;

  // Taking back the business's application: it can come back only if the time changes.
  const withdraw = (j: TeamOpenJob) => appAlert.show('warning', 'Withdraw your business’s application?',
    'The customer won’t see it any more. Your business can apply again only if the job’s time changes.', [
      { text: 'Keep it', variant: 'secondary' },
      { text: 'Withdraw', variant: 'destructive', onPress: async () => {
        try {
          const { message } = await SkoFyApi.business.withdrawApplication(j.job_id);
          appAlert.show('success', 'Withdrawn', message);
          load();
        } catch (err: any) {
          appAlert.show('error', 'Not withdrawn', err?.message ?? 'Please try again.');
          // e.g. hired that same instant: it now shows under way.
          load();
        }
      } },
    ]);

  return (
    <ThemedView style={s.container}>
      <StatusBar barStyle="dark-content" />
      <View style={s.header}>
        <TouchableOpacity style={s.back} onPress={() => router.back()}>
          <ChevronLeft size={22} color={C.ink} />
        </TouchableOpacity>
        <ThemedText style={[s.headerTitle, { flex: 1 }]}>Team jobs</ThemedText>
      </View>
      {/* No requests count here: this page is a dispatcher's too, and only the owner answers them. */}
      <BusinessTabs current="jobs" style={s.tabs} />
      {!board || !team ? <ActivityIndicator style={{ marginTop: 40 }} color={C.ink} /> : (
        <KeyboardAwareScrollView bottomOffset={24} contentContainerStyle={padBottom([s.body, { paddingBottom: 40 }], bottomInset)} keyboardShouldPersistTaps="handled"
          refreshControl={refreshControl}>

          {!!pausedUntil && (
            <View style={s.paused} accessibilityRole="alert">
              <PauseCircle size={20} color="#B91C1C" />
              <View style={{ flex: 1 }}>
                <ThemedText style={s.pausedTitle}>Paused from new jobs until {when(pausedUntil)}</ThemedText>
                <ThemedText style={s.pausedText}>
                  {board.given_up?.length ?? 0} jobs given up or missed by your team close together. Jobs you already have carry on.
                </ThemedText>
                <TouchableOpacity onPress={() => router.push('/help-support' as any)} hitSlop={8}>
                  <ThemedText style={s.pausedLink}>Think this is wrong? Contact support</ThemedText>
                </TouchableOpacity>
              </View>
            </View>
          )}

          <Section title={`Open for your team · ${open.length}`} flush>
            {open.length === 0 && (
              <Row last icon={<Inbox size={18} color={C.muted} />} title="Nothing new right now" detail="Jobs that reach anyone on your team show here" />
            )}
            {open.map((j, i) => (
              <View key={j.job_id} style={[s.job, i < open.length - 1 && s.jobLine]}>
                <TouchableOpacity activeOpacity={0.7} onPress={() => router.push({ pathname: '/job-details', params: { id: j.job_id } } as any)} style={{ gap: 4 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <ThemedText style={[s.jobTitle, { flex: 1 }]} numberOfLines={1}>{j.title}</ThemedText>
                    {(j.urgency === 'EMERGENCY' || j.urgency === 'HIGH') && <Badge label={j.urgency === 'EMERGENCY' ? 'Emergency' : 'Urgent'} tone="bad" />}
                  </View>
                  <ThemedText style={u.muted} numberOfLines={2}>{j.description}</ThemedText>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Clock size={13} color={C.muted} /><ThemedText style={u.muted}>{when(j.scheduled_at)}</ThemedText>
                    {j.reached_member_ids.length > 0 && <ThemedText style={u.muted}>· {j.reached_member_ids.length} matched on your team</ThemedText>}
                  </View>
                </TouchableOpacity>
                {j.applied ? (
                  <View style={{ gap: 8 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <Badge label="Applied" tone="ok" icon={<Check size={12} color={C.ok} />} />
                      {!!nameOf(j.applied_worker_id) && <ThemedText style={u.muted}>{nameOf(j.applied_worker_id)} would do it</ThemedText>}
                      {needsSomeoneElse(j) && <Badge label={j.applied_worker_left ? 'Left your team' : 'Booked since'} tone="warn" />}
                    </View>
                    {needsSomeoneElse(j) && (
                      <ThemedText style={u.muted}>{j.applied_worker_left ? 'They’ve left your team' : 'They’re on another job at that time now'}, so the customer can’t hire you. Choose someone else.</ThemedText>
                    )}
                    <View style={{ flexDirection: 'row', gap: 10 }}>
                      <Button small kind={needsSomeoneElse(j) ? undefined : 'secondary'} label="Change person"
                        disabled={!needsSomeoneElse(j) && j.person_changes_left === 0} onPress={() => { close(); setChanging(j); }} />
                      <Button small kind="secondary" label="Withdraw" onPress={() => withdraw(j)} />
                    </View>
                    {!needsSomeoneElse(j) && j.person_changes_left != null && (
                      <ThemedText style={u.muted}>
                        {j.person_changes_left > 0 ? `${j.person_changes_left} change${j.person_changes_left === 1 ? '' : 's'} of person left`
                          : 'No changes left, unless they get booked or leave your team'}
                      </ThemedText>
                    )}
                  </View>
                ) : (
                  <Button small label="Apply as the business" disabled={!!pausedUntil} style={{ alignSelf: 'flex-start' }}
                    onPress={() => { close(); setApplying(j); }} />
                )}
              </View>
            ))}
          </Section>

          <Section title={`Under way · ${board.active.length}`} flush>
            {board.active.length === 0 && (
              <Row last icon={<Briefcase size={18} color={C.muted} />} title="No jobs under way" detail="Jobs a customer hires your team for show here" />
            )}
            {board.active.map((j, i) => {
              const canMove = j.status === 'ACCEPTED' && !setOff(j);
              const canGiveUp = ['ACCEPTED', 'INSPECTING', 'INVOICE_PENDING'].includes(j.status);
              const lastOne = i === board.active.length - 1;
              return (
                <View key={j.job_id} style={!lastOne && s.jobLine}>
                  <Row last chevron onPress={() => router.push({ pathname: '/business-job', params: { jobId: j.job_id } } as any)}
                    icon={<Monogram name={j.worker_name ?? '?'} size={38} tone={j.worker_name ? 'brand' : 'neutral'} />}
                    title={j.title}
                    detail={
                      <View style={{ gap: 4 }}>
                        <ThemedText style={u.muted} numberOfLines={1}>
                          {j.worker_name ?? 'Unassigned'} · {j.customer_name ?? 'Customer'} · {when(j.scheduled_at)}
                        </ThemedText>
                        <Badge {...jobStage(j.status, setOff(j))} />
                      </View>
                    } />
                  {(canMove || canGiveUp) && (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingLeft: 50, paddingBottom: 12 }}>
                      {canMove && (
                        <Button small kind="secondary" label="Give to someone else" onPress={() => { close(); setAssigning(j); }} />
                      )}
                      {canGiveUp && <Button small kind="secondary" label="Give up" onPress={() => { close(); setGivingUp(j); }} />}
                    </View>
                  )}
                </View>
              );
            })}
          </Section>
        </KeyboardAwareScrollView>
      )}

      {givingUp && (
        <CancelJobSheet jobId={givingUp.job_id} visible title="Give up this job"
          subtitle="The customer is told why and gets their money back where it’s due. It counts for your business, not for you or your team member."
          recordNote="Too many in 30 days pause your business from new jobs."
          onClose={() => setGivingUp(null)}
          onCancelled={() => {
            setGivingUp(null);
            appAlert.show('success', 'Job given up', 'The customer and your team member have been told.');
            load();
          }} />
      )}

      {/* Apply / reassign — a popup from the bottom rather than an inline
          form, so tapping "Apply as the business" (or "Give to someone
          else") doesn't depend on the list having scrolled back to the top
          to see it. */}
      <Popup closeOn={busy ? 'none' : 'back'} visible={!!choosing} transparent animationType="slide" onClose={close}>
        <KeyboardAvoidingView style={s.sheetOverlay} behavior="padding">
          <PopupCard style={s.sheet}>
            <View style={s.sheetHandle} />
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={padBottom(s.sheetContent, bottomInset)}>
              <ThemedText style={u.sectionTitle}>{applying ? 'Apply as your business' : changing ? 'Change person' : 'Give to someone else'}</ThemedText>
              <ThemedText style={s.focusTitle}>{choosing?.title}</ThemedText>
              <ThemedText style={u.muted}>{applying ? 'Who would do it? The customer sees your business and them.'
                : changing ? `The customer is told and sees the new person at once. Your price stays the same. ${needsSomeoneElse(changing)
                  ? 'This change isn’t counted.' : `You can change the person ${changing.person_changes_left ?? 0} more time${changing.person_changes_left === 1 ? '' : 's'}.`}` : "Only until someone sets off — then it's theirs to finish."}</ThemedText>
              <MemberPicker members={team?.members ?? []} selectedId={workerId} onSelect={(m) => setWorkerId(m.provider_id)}
                preferredIds={(applying ?? changing)?.reached_member_ids} excludeId={changing?.applied_worker_id ?? assigning?.worker_id}
                workTime={workTimeOf(choosing)} busyIds={busyIds} />
              {applying && (
                <TextInput style={[u.input, { minHeight: 72, textAlignVertical: 'top' }]} value={message} onChangeText={setMessage} multiline maxLength={1000}
                  placeholder="A note for the customer (optional)" placeholderTextColor={C.faint} />
              )}
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Button kind="secondary" label="Cancel" onPress={close} disabled={busy} style={{ flex: 1 }} />
                <Button label={applying ? 'Apply' : changing ? 'Change' : 'Give it to them'} onPress={submit} busy={busy} disabled={!workerId} style={{ flex: 1 }} />
              </View>
            </ScrollView>
          </PopupCard>
        </KeyboardAvoidingView>
      </Popup>

      {appAlert.element}
    </ThemedView>
  );
}

const s = StyleSheet.create({
  paused: { flexDirection: 'row', gap: 10, backgroundColor: '#FEF2F2', borderRadius: 14, borderWidth: 1, borderColor: '#FECACA', padding: 14 },
  pausedTitle: { fontFamily: Fonts.poppinsBold, fontSize: 13.5, lineHeight: 19, color: '#7F1D1D' },
  pausedText: { fontFamily: Fonts.poppins, fontSize: 12.5, lineHeight: 18, color: '#991B1B', marginTop: 2 },
  pausedLink: { fontFamily: Fonts.poppinsBold, fontSize: 12.5, lineHeight: 18, color: '#B91C1C', marginTop: 4 },
  container: { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 56, paddingHorizontal: 16, paddingBottom: 12 },
  back: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  headerTitle: { fontSize: 22, lineHeight: 30, fontFamily: Fonts.poppinsBold, color: C.ink },
  body: { paddingHorizontal: 16, gap: 20 },
  tabs: { marginHorizontal: 16, marginBottom: 12 },
  focusTitle: { fontSize: 16, lineHeight: 22, fontFamily: Fonts.poppinsBold, color: C.ink },
  job: { paddingVertical: 14, gap: 10 },
  jobLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#E2E8F0' },
  jobTitle: { fontSize: 15, lineHeight: 21, fontFamily: Fonts.poppinsBold, color: C.ink },
  sheetOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet: { backgroundColor: C.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '85%' },
  sheetHandle: { width: 40, height: 5, borderRadius: 3, backgroundColor: C.line, alignSelf: 'center', marginTop: 10, marginBottom: 4 },
  sheetContent: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 16, gap: 12 },
});
