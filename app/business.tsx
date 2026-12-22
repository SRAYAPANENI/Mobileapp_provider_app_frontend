import { useAppAlert } from '@/components/app-alert';
import { usePhotoPicker } from '@/components/photo-picker';
import { CloseBusiness } from '@/components/business/close-business';
import { BusinessDocumentForm } from '@/components/business/business-document-form';
import { BusinessInvites } from '@/components/business/business-invites';
import { BusinessProfileForm } from '@/components/business/business-profile-form';
import { EmployerBenefits } from '@/components/business/employer-benefits';
import { MyHours } from '@/components/business/my-hours';
import { SetupChecklist } from '@/components/business/setup-checklist';
import { TeamSection } from '@/components/business/team-section';
import { BusinessTabs } from '@/components/business/business-tabs';
import { usePhotoViewer } from '@/components/photo-viewer';
import { openDocument } from '@/services/open-document';
import { Badge, Button, C, Monogram, Progress, Row, Section, Toggle, Tone, u } from '@/components/business/ui';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Fonts } from '@/constants/theme';
import { padBottom, useBottomInset } from '@/hooks/use-bottom-inset';
import { useMyBusiness } from '@/hooks/use-my-business';
import {
  BusinessDocument, BusinessDocumentKind, BusinessEarnings, BusinessInvite, MemberRole, newTeamJobCount, SkoFyApi, Team,
  TeamMember, WorkHours,
} from '@/services/api';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { AlertTriangle, BadgeCheck, Briefcase, Building2, ChevronLeft, FileText, Landmark, LogOut, Map as MapIcon, Pencil, Plus, Radar, ShieldCheck, Trash2, Users, Camera } from 'lucide-react-native';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Share, StatusBar, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import { PRO_APP_DOWNLOAD_URL } from '@/services/api-config';
import { Asset } from 'expo-asset';
import * as LegacyFS from 'expo-file-system/legacy';
import RNShare from 'react-native-share';
import { KeyboardAwareScrollView, type KeyboardAwareScrollViewRef } from 'react-native-keyboard-controller';
import { usePullRefresh } from '@/hooks/use-pull-refresh';

const STATUS_BADGE: Record<string, { label: string; tone: Tone }> = {
  DRAFT: { label: 'Setting up', tone: 'neutral' },
  PENDING_REVIEW: { label: 'In review', tone: 'info' },
  APPROVED: { label: 'Verified', tone: 'ok' },
  REJECTED: { label: 'Needs changes', tone: 'bad' },
};
const ENTITY: Record<string, string> = { LLC: 'LLC', CORPORATION: 'Corporation', PARTNERSHIP: 'Partnership', SOLE_PROPRIETOR: 'Sole proprietor' };
const DOC_NAMES: Record<string, string> = { GENERAL_LIABILITY: 'General liability', WORKERS_COMP: "Workers' comp", LICENCE: 'Trade licence' };
const DOC_STATUS: Record<string, { label: string; tone: Tone }> = {
  PENDING_REVIEW: { label: 'In review', tone: 'info' },
  APPROVED: { label: 'Approved', tone: 'ok' },
  REJECTED: { label: 'Not accepted', tone: 'bad' },
  EXPIRED: { label: 'Expired', tone: 'bad' },
};
const usd = (n: number) => `$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const date = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

// A business account (docs/BUSINESS_PROVIDERS_DESIGN.md): a company that
// provides through its team. The owner sets it up here — company details,
// insurance and licences, payouts with Stripe as a company — and sends it for
// review, then runs the team from it. Tax ID, owners and bank account are
// collected by Stripe, never here.
export default function BusinessScreen() {
  const bottomInset = useBottomInset();
  const appAlert = useAppAlert();
  // Certificates and licences open in the app (a photo full screen, a PDF on its own screen).
  const photoViewer = usePhotoViewer();
  // Camera or gallery, in the app's own popup (components/photo-picker.tsx).
  const photoPicker = usePhotoPicker();
  const scroll = useRef<KeyboardAwareScrollViewRef>(null);
  const { data, invites, board, canDispatch, joinRequests, refresh } = useMyBusiness();
  const [team, setTeam] = useState<Team | null>(null);
  const [earnings, setEarnings] = useState<BusinessEarnings | null>(null);
  const [editing, setEditing] = useState(false);
  const [addingDoc, setAddingDoc] = useState<BusinessDocumentKind | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const role = data?.role;
  const business = data?.business;
  const owner = role === 'OWNER';

  // The team and money, for those who see them, each time the business
  // reloads; the rest comes from useMyBusiness.
  useEffect(() => {
    const has = !!data?.enabled && !!data.business;
    if (has && (data!.role === 'OWNER' || data!.role === 'DISPATCHER')) SkoFyApi.business.team().then(setTeam).catch(() => setTeam(null));
    else setTeam(null);
    if (has && data!.role === 'OWNER') SkoFyApi.business.earnings().then(setEarnings).catch(() => setEarnings(null));
    else setEarnings(null);
  }, [data]);
  const reload = refresh;
  const refreshControl = usePullRefresh(refresh);

  // The logo: a photo or a picture from the gallery, square, sent as an
  // image — or removed, once there is one. Customers see it on the
  // business's applications and jobs.
  const changeLogo = async () => {
    const [logo] = await photoPicker.pickPhotos({
      title: 'Business Logo', size: 'avatar', crop: [1, 1], base64: true,
      extra: business?.logo_url
        ? { label: 'Remove Logo', kind: 'remove', onPress: () => { run('logo', () => SkoFyApi.business.setLogo(null), 'Logo removed.'); } }
        : undefined,
    });
    if (!logo?.base64) return;
    await run('logo', () => SkoFyApi.business.setLogo(`data:${logo.mimeType};base64,${logo.base64}`), 'Logo updated.');
  };

  // An invite to someone not on Dodorez, sent from the owner's phone.
  // Sent from the owner's own phone (WhatsApp, a text…): the invite card
  // (marketing/flyers/team-invite.html) with the message as its caption.
  // Resolves true once handed to an app, false if the owner backed out.
  const shareInvite = async (phone: string, r: MemberRole): Promise<boolean> => {
    const as = r === 'DISPATCHER' ? 'a dispatcher' : 'a team member';
    const message = `🎉 Big news! ${business?.name ?? 'Our team'} wants you on the team as ${as} on Dodorez!

`
      + `✅ Jobs come straight to you
✅ Your schedule in one app
✅ Get paid for every job

`
      + `👉 Get the Dodorez Pro app: ${PRO_APP_DOWNLOAD_URL}
`
      + `Sign up with this number (${phone}) and your invite will be waiting for you. See you on the team! 🚀`;
    try {
      const [card] = await Asset.loadAsync(require('@/assets/images/team-invite.jpg'));
      if (!card.localUri) throw new Error('no card');
      // In a release build the card's localUri is a bundled resource name
      // (assets_images_teaminvite), not a file — copy it to a real file first
      // or WhatsApp gets the name as text instead of the image.
      const file = `${LegacyFS.cacheDirectory}team-invite.jpg`;
      await LegacyFS.copyAsync({ from: card.localUri, to: file });
      const res = await RNShare.open({ message, url: file, type: 'image/jpeg', failOnCancel: false });
      return !(res as any)?.dismissedAction && (res as any)?.success !== false;
    } catch {
      // The card couldn't be attached: the message alone still goes.
      try {
        const res = await Share.share({ message });
        return res.action !== Share.dismissedAction;
      } catch {
        return false;
      }
    }
  };

  // Not sent after all: the invite comes off the list, so it isn't left
  // waiting for someone who was never told.
  const withdrawInvite = async (memberId: string | undefined) => {
    if (!memberId) {
      reload();
      appAlert.show('error', 'Not done', "Couldn't find that invite — cancel it from your team list.");
      return;
    }
    try {
      setTeam(await SkoFyApi.business.removeMember(memberId));
      appAlert.show('info', 'Invite not sent', "Nothing went to them, so it's off your team list. Invite them again whenever you're ready.");
    } catch (err: any) {
      reload();
      appAlert.show('error', 'Not cancelled', err?.message ?? "The invite is still on your team list — cancel it from there.");
    }
  };

  // Opens the share sheet for an invite that's on the list. Backing out
  // doesn't delete it on its own: Android can report "closed" even after
  // WhatsApp was picked (the pick arrives late while the app is in the
  // background), and deleting an invite that did go out would leave them
  // signing up to nothing — so the owner says which it was.
  const sendInvite = async (phone: string, r: MemberRole, memberId: string | undefined) => {
    if (await shareInvite(phone, r)) {
      appAlert.show('success', 'Invite sent', 'It’s waiting for their number when they sign up.');
      return;
    }
    appAlert.show('warning', 'Invite not sent?', "It looks like you closed it without sending. If nothing went to them, cancel the invite so it's off your list.", [
      { text: 'I sent it', variant: 'secondary' },
      { text: 'Cancel invite', variant: 'destructive', onPress: () => { withdrawInvite(memberId); } },
    ]);
  };

  const run = async (key: string, action: () => Promise<unknown>, success?: string) => {
    setBusy(key);
    try {
      await action();
      reload();
      if (success) appAlert.show('success', 'Done', success);
      return true;
    } catch (err: any) {
      appAlert.show('error', 'Not done', err?.message ?? 'Please try again.');
      return false;
    } finally {
      setBusy(null);
    }
  };

  const setUpPayouts = () => run('payouts', async () => {
    const { url } = await SkoFyApi.business.payoutsLink();
    // Same return URL as an individual's payout setup (STRIPE_CONNECT_RETURN_URL).
    await WebBrowser.openAuthSessionAsync(url, 'skofyserviceproviderapp://connect-return');
    await SkoFyApi.business.payoutsStatus();
  });
  const managePayouts = () => run('payouts', async () => {
    const { url } = await SkoFyApi.business.payoutsDashboard();
    await WebBrowser.openBrowserAsync(url);
  });

  // Accepting the hours offered joins; other hours send the invite back.
  const answerInvite = async (invite: BusinessInvite, accept: boolean, acknowledged: boolean, authorizedCheck: boolean,
    hours?: WorkHours) => {
    try {
      const { message } = await SkoFyApi.business.answerInvite(invite.id, accept, acknowledged, authorizedCheck, hours);
      appAlert.show('success', !accept ? (invite.waiting_on === 'BUSINESS' ? 'Withdrawn' : 'Declined')
        : hours ? 'Your hours are sent' : 'Welcome to the team', message);
      reload();
    } catch (err: any) {
      appAlert.show('error', 'Not done', err?.message ?? 'Please try again.');
    }
  };

  const teamAction = (key: string, action: () => Promise<Team>) => run(key, async () => { setTeam(await action()); });
  const removeMember = (m: TeamMember) => {
    const requested = m.status === 'INVITED' && m.requested_by === 'MEMBER';
    appAlert.show('warning', m.status !== 'INVITED' ? 'Remove from the team?' : requested ? 'Decline this request?' : 'Cancel this invite?',
      m.name ?? m.phone ?? '', [
        { text: 'Keep', variant: 'secondary' },
        { text: m.status !== 'INVITED' ? 'Remove' : requested ? 'Decline' : 'Cancel invite', variant: 'destructive',
          onPress: () => teamAction(m.id, () => SkoFyApi.business.removeMember(m.id)) },
      ]);
  };
  // Leaving is on notice: they ask, and go a week later — sooner if the
  // owner releases them. The owner can't keep them.
  const leaveTeam = () => appAlert.show('warning', 'Ask to leave?',
    `You'll leave ${business?.name ?? 'the team'} in 7 days — sooner if they release you. Finish or hand back your team jobs before then.`, [
    { text: 'Stay', variant: 'secondary' },
    { text: 'Ask to leave', variant: 'destructive', onPress: () => run('leave', async () => {
      // The server says when, and which team jobs fall after that.
      const { message } = await SkoFyApi.business.leave();
      appAlert.show('success', 'You asked to leave', message);
    }) },
  ]);
  const stayOnTeam = () => run('leave', () => SkoFyApi.business.cancelLeave(), "You're staying on the team.");
  // A member's hours: the server words what happened, so its message is shown.
  const hoursAction = (key: string, action: () => Promise<{ message: string }>) => run(key, async () => {
    const { message } = await action();
    appAlert.show('success', 'Done', message);
  });
  const removeDoc = (doc: BusinessDocument) => appAlert.show('warning', 'Remove this document?', DOC_NAMES[doc.kind], [
    { text: 'Keep', variant: 'secondary' },
    { text: 'Remove', variant: 'destructive', onPress: () => run(doc.id, () => SkoFyApi.business.removeDocument(doc.id)) },
  ]);
  const startUpload = (kind: BusinessDocumentKind) => {
    setAddingDoc(kind);
    scroll.current?.scrollTo({ y: 0, animated: true });
  };

  const canEdit = owner && business?.status !== 'PENDING_REVIEW';
  const approved = business?.status === 'APPROVED';
  const payoutsDone = business?.connect_onboarding_status === 'COMPLETE';
  // Not on Stripe, yet not missing either: demo payouts (recorded, not sent).
  const demoPayouts = !!business && !payoutsDone && !business.missing.some((m) => m.startsWith('Payouts'));
  const openJobs = newTeamJobCount(board);

  return (
    <ThemedView style={s.container}>
      <StatusBar barStyle="dark-content" />
      <View style={s.header}>
        <TouchableOpacity style={s.back} onPress={() => router.back()}>
          <ChevronLeft size={22} color={C.ink} />
        </TouchableOpacity>
        <ThemedText style={s.headerTitle}>Business</ThemedText>
      </View>
      {canDispatch && <BusinessTabs current="business" badges={{ business: joinRequests.length }} style={s.tabs} />}

      {!data ? <ActivityIndicator style={{ marginTop: 40 }} color={C.ink} /> : !data.enabled ? (
        <View style={s.body}>
          <Section><ThemedText style={u.body}>Business accounts are coming soon.</ThemedText></Section>
        </View>
      ) : (
        <KeyboardAwareScrollView refreshControl={refreshControl} bottomOffset={24} ref={scroll} contentContainerStyle={padBottom([s.body, { paddingBottom: 40 }], bottomInset)} keyboardShouldPersistTaps="handled">
          <BusinessInvites invites={invites} onAnswer={answerInvite} />

          {!business ? (
            <>
              {/* Working alone today: what an employer offers, and how to join one. */}
              {invites.length === 0 && <EmployerBenefits />}
              <View style={s.intro}>
                <View style={s.introIcon}><Building2 size={28} color={C.brandInk} /></View>
                <ThemedText style={s.introTitle}>Run your business on Dodorez</ThemedText>
                <ThemedText style={[u.body, { textAlign: 'center' }]}>
                  For a registered company with its own insurance — an LLC, corporation, partnership or sole proprietor.
                </ThemedText>
              </View>
              <Section flush>
                <Row icon={<Users size={18} color={C.ink} />} title="One account for your team" detail="Apply for jobs and choose who does each one" />
                <Row icon={<BadgeCheck size={18} color={C.ink} />} title="A verified business" detail="Customers see your company name" />
                <Row last icon={<Landmark size={18} color={C.ink} />} title="Paid to the company" detail="Straight to your business bank account" />
              </Section>
              <Section title="Business details">
                <BusinessProfileForm submitLabel="Create business"
                  onSubmit={async (input) => { await run('create', () => SkoFyApi.business.create(input), 'Business created.'); }} />
              </Section>
            </>
          ) : (
            <>
              {/* Who the business is */}
              <View style={[u.card, s.hero]}>
                {/* The logo customers see on its applications; the owner taps to change it. */}
                <TouchableOpacity disabled={!owner || busy === 'logo'} onPress={changeLogo} accessibilityLabel="Business logo">
                  {business.logo_url
                    ? <Image source={{ uri: business.logo_url }} style={s.logo} contentFit="cover" />
                    : <Monogram name={business.name} size={56} />}
                  {owner && (
                    <View style={s.logoEdit}>
                      {busy === 'logo' ? <ActivityIndicator size="small" color={C.ink} /> : <Camera size={12} color={C.ink} />}
                    </View>
                  )}
                </TouchableOpacity>
                <View style={{ flex: 1, gap: 4 }}>
                  <ThemedText style={s.heroName} numberOfLines={2}>{business.name}</ThemedText>
                  <ThemedText style={u.muted} numberOfLines={1}>
                    {business.legal_name} · {ENTITY[business.entity_type]} · {business.state}
                  </ThemedText>
                  <View style={{ flexDirection: 'row', gap: 6, marginTop: 2 }}>
                    <Badge {...STATUS_BADGE[business.status]} icon={approved ? <BadgeCheck size={12} color={C.ok} /> : undefined} />
                    {!owner && role && <Badge label={role === 'DISPATCHER' ? 'Dispatcher' : 'Worker'} tone="brand" />}
                  </View>
                </View>
                {canEdit && !editing && (
                  <TouchableOpacity style={s.iconButton} onPress={() => setEditing(true)} hitSlop={8}>
                    <Pencil size={17} color={C.ink} />
                  </TouchableOpacity>
                )}
              </View>

              {/* Providers browsing "Businesses near you" see every approved
                  business — this just badges yours as actively looking
                  (docs/BUSINESS_DISCOVERY_DESIGN.md). It never stops anyone
                  from asking either way. */}
              {owner && approved && (
                <Section flush>
                  <Row last icon={<Radar size={18} color={C.ink} />} title="Open to join requests"
                    detail={business.open_to_join_requests
                      ? 'Nearby providers see you’re actively looking'
                      : 'Nearby providers can still ask — this just isn’t flagged'}
                    right={<Toggle value={business.open_to_join_requests} disabled={busy === 'discoverable'}
                      onChange={(v) => run('discoverable', () => SkoFyApi.business.setDiscoverable(v))} />} />
                </Section>
              )}

              {editing && (
                <Section title="Edit details">
                  {approved && <ThemedText style={[u.muted, { color: C.warn }]}>Changing the legal name, type or state sends it back for review.</ThemedText>}
                  <BusinessProfileForm initial={business} submitLabel="Save" onCancel={() => setEditing(false)}
                    onSubmit={async (input) => { if (await run('edit', () => SkoFyApi.business.update(input))) setEditing(false); }} />
                </Section>
              )}

              {addingDoc && (
                <Section title="Add a document">
                  <BusinessDocumentForm key={addingDoc} minLiability={data.min_liability} initialKind={addingDoc} onCancel={() => setAddingDoc(null)}
                    onSubmit={async (doc) => {
                      if (await run('doc', () => SkoFyApi.business.addDocument(doc), "Uploaded — we'll review it.")) setAddingDoc(null);
                    }} />
                </Section>
              )}

              {owner && !approved && (
                <SetupChecklist business={business} minLiability={data.min_liability} canAct={canEdit} busy={busy}
                  onUpload={startUpload} onPayouts={setUpPayouts}
                  onSubmit={() => run('submit', SkoFyApi.business.submit, "Sent for review — we'll let you know.")} />
              )}

              {approved && !business.ready_for_on_site_work && (
                <Section title="Needs attention">
                  <ThemedText style={u.body}>Your team can’t be hired until this is fixed:</ThemedText>
                  {business.missing.map((m) => (
                    <View key={m} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
                      <AlertTriangle size={16} color={C.warn} style={{ marginTop: 2 }} />
                      <ThemedText style={[u.body, { flex: 1 }]}>{m}</ThemedText>
                    </View>
                  ))}
                  {owner && business.missing.some((m) => m.startsWith('Payouts')) && (
                    <Button label="Set up payouts" busy={busy === 'payouts'} onPress={setUpPayouts} />
                  )}
                  {owner && business.missing.some((m) => !m.startsWith('Payouts')) && (
                    <Button kind="secondary" label="Upload a document" onPress={() => startUpload(
                      business.missing.some((m) => m.startsWith('A trade licence')) ? 'LICENCE' : 'GENERAL_LIABILITY')} />
                  )}
                </Section>
              )}

              {canDispatch && (
                <View style={s.tiles}>
                  <Tile icon={<Briefcase size={20} color={C.ink} />} title="Team jobs" onPress={() => router.push('/business-jobs' as any)}
                    detail={openJobs ? `${openJobs} open for your team` : 'Apply and assign'} hot={openJobs > 0} />
                  <Tile icon={<MapIcon size={20} color={C.ink} />} title="Team map" onPress={() => router.push('/business-map' as any)}
                    detail={board?.active.length ? `${board.active.length} under way` : 'Where everyone is'} />
                </View>
              )}

              {!owner && (
                <>
                {data.hours && (
                  <MyHours key={`${data.hours.agreed_label}-${data.hours.offer?.from ?? ''}-${data.hours.offer?.label ?? ''}`}
                    businessName={business.name} hours={data.hours}
                    busy={busy === 'answer-yes' || busy === 'answer-no' || busy === 'offer' || busy === 'withdraw' ? busy : null}
                    onAnswer={(accept) => { hoursAction(accept ? 'answer-yes' : 'answer-no', () => SkoFyApi.business.answerMyHours(accept)); }}
                    onOffer={(h) => hoursAction('offer', () => SkoFyApi.business.offerMyHours(h))}
                    onWithdraw={() => { hoursAction('withdraw', () => SkoFyApi.business.withdrawMyHours()); }} />
                )}
                <Section title="Your membership" flush>
                  <Row icon={<Briefcase size={18} color={C.ink} />} title={`In your hours, jobs come through ${business.name}`}
                    detail="They show under Ongoing once you're given one. Outside your hours, your feed is your own." />
                  <Row icon={<ShieldCheck size={18} color={C.ink} />} title="Your location"
                    detail={`${business.name} can see it only while you're on its jobs`} />
                  {data.leave_at ? (
                    <Row last icon={<LogOut size={18} color={C.warn} />} tone="warn"
                      title={`Leaving on ${new Date(data.leave_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`}
                      detail={`Sooner if ${business.name} releases you. Finish or hand back your team jobs first.`}
                      right={<Button small kind="secondary" label="Stay" busy={busy === 'leave'} onPress={stayOnTeam} />} />
                  ) : (
                    <Row last icon={<LogOut size={18} color={C.bad} />} tone="bad" onPress={leaveTeam}
                      title={<ThemedText style={[u.label, { color: C.bad }]}>Ask to leave the team</ThemedText>}
                      detail="You go after 7 days’ notice — sooner if they release you" />
                  )}
                </Section>
                </>
              )}

              {team && (
                <TeamSection team={team} canManage={owner}
                  onOfferHours={(m, h) => teamAction(`hours-${m.id}`, () => SkoFyApi.business.offerMemberHours(m.id, h))}
                  onAnswerHours={(m, accept) => {
                    if (accept) { teamAction(`hours-${m.id}`, () => SkoFyApi.business.answerMemberHours(m.id, true)); return; }
                    const requested = m.status === 'INVITED' && m.requested_by === 'MEMBER';
                    appAlert.show('warning', m.status !== 'INVITED' ? 'Decline their hours?' : requested ? 'Decline this request?' : 'Withdraw this invite?',
                      m.status !== 'INVITED' ? 'Their hours stay as they are now.'
                        : requested ? 'Their request comes off your team list. They can ask again.'
                        : 'Their invite comes off your team list. You can invite them again.', [
                        { text: 'Keep', variant: 'secondary' },
                        { text: m.status !== 'INVITED' ? 'Decline' : requested ? 'Decline' : 'Withdraw invite', variant: 'destructive',
                          onPress: () => { teamAction(`hours-${m.id}`, () => SkoFyApi.business.answerMemberHours(m.id, false)); } },
                      ]);
                  }}
                  onInvite={async (phone, r: MemberRole, hours: WorkHours) => {
                    try {
                      const before = new Set(team.members.map((m) => m.id));
                      const result = await SkoFyApi.business.invite(phone, r, hours);
                      setTeam(result);
                      if (result.invited_on_dodorez === false) {
                        // Not on Dodorez: nothing reaches them from us. Sent from the
                        // owner's own phone (WhatsApp, a text…) — it comes from someone
                        // they know, and the invite is waiting for this number. Cancel here
                        // withdraws it; backing out of the share sheet asks (sendInvite).
                        const digits = phone.replace(/\D/g, '').slice(-10);
                        const fresh = result.members.filter((m) => m.status === 'INVITED' && !before.has(m.id));
                        const newId = (fresh.find((m) => (m.phone ?? '').replace(/\D/g, '').endsWith(digits)) ?? fresh[0])?.id;
                        appAlert.show('success', 'Invite ready', "They're not on Dodorez yet. Send them the invite yourself — by WhatsApp, a text or anything else.", [
                          { text: 'Cancel', variant: 'secondary', onPress: () => { withdrawInvite(newId); } },
                          { text: 'Send invite', variant: 'primary', onPress: () => { sendInvite(phone, r, newId); } },
                          // Must be answered: a tap outside would leave an invite
                          // that's neither sent nor withdrawn.
                        ], undefined, { dismissable: false });
                      } else {
                        appAlert.show('success', 'Invite sent', 'They can answer it in the Dodorez Pro app, under Business.');
                      }
                    } catch (err: any) {
                      appAlert.show('error', 'Not sent', err?.message ?? 'Please try again.');
                      throw err;
                    }
                  }}
                  onChangeRole={(m, r) => teamAction(m.id, () => SkoFyApi.business.changeRole(m.id, r))}
                  onRemove={removeMember}
                  onRezDue={reload}
                  onStopRez={(m) => teamAction(`rez-${m.id}`, async () => {
                    await SkoFyApi.teamAgent.stopHiring(m.id);
                    return SkoFyApi.business.team();
                  })}
                  onResend={(m) => { if (m.phone) sendInvite(m.phone, m.role, m.id); }}
                  onViewRequest={(m) => router.push({ pathname: '/join-request', params: { memberId: m.id } } as any)}
                  onRelease={(m) => appAlert.show('warning', `Release ${m.name ?? 'them'} now?`,
                    'They leave the team today instead of at the end of their notice.', [
                      { text: 'Keep notice', variant: 'secondary' },
                      { text: 'Release now', variant: 'destructive', onPress: () => teamAction(m.id, () => SkoFyApi.business.releaseMember(m.id)) },
                    ])} />
              )}

              {owner && earnings && approved && (
                <Section title="Money">
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <Stat label="Paid out" value={usd(earnings.total_earned)} />
                    <Stat label="Held for jobs" value={usd(earnings.pending)} />
                  </View>
                  <View style={{ gap: 6 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <ThemedText style={u.label}>Fees this month</ThemedText>
                      <ThemedText style={u.muted}>{usd(earnings.fees.fees_paid)} of {usd(earnings.fees.monthly_cap)} cap</ThemedText>
                    </View>
                    <Progress value={earnings.fees.monthly_cap ? earnings.fees.fees_paid / earnings.fees.monthly_cap : 0} />
                    <ThemedText style={[u.muted, { fontSize: 12 }]}>
                      Each member who earns has their own {usd(earnings.fees.monthly_cap / Math.max(earnings.fees.cap_seats ?? 1, 1))} cap
                      {(earnings.fees.cap_seats ?? 1) > 1 ? ` (${earnings.fees.cap_seats} so far)` : ''} — past it, {earnings.fees.rules?.after_cap_percent ?? 2}% on their work for the rest of the month.
                    </ThemedText>
                  </View>
                  {earnings.owed_to_dodorez > 0 && (
                    <ThemedText style={[u.muted, { color: C.warn }]}>{usd(earnings.owed_to_dodorez)} comes out of your next payouts.</ThemedText>
                  )}
                  {earnings.payouts.length > 0 && (
                    <View>
                      {earnings.payouts.slice(0, 5).map((p, i, all) => (
                        <Row key={`${p.job_id}-${p.purpose}`} last={i === all.length - 1} title={p.job_title}
                          detail={[p.worker_name, new Date(p.released_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })].filter(Boolean).join(' · ')}
                          right={<ThemedText style={u.label}>{usd(p.provider_amount)}</ThemedText>} />
                      ))}
                    </View>
                  )}
                </Section>
              )}

              <Section title="Insurance & licences" flush
                action={owner && !addingDoc ? (
                  <Button small kind="ghost" label="Add" icon={<Plus size={16} color={C.info} />} onPress={() => startUpload('GENERAL_LIABILITY')} />
                ) : undefined}>
                {business.documents.length === 0 ? (
                  <Row last icon={<FileText size={18} color={C.muted} />} title="Nothing uploaded yet"
                    detail={`General liability (${usd(data.min_liability)}+) and your trade licences`} />
                ) : business.documents.map((doc, i) => (
                  <Row key={doc.id} last={i === business.documents.length - 1} onPress={() => openDocument(doc.file_url, `${DOC_NAMES[doc.kind]}${doc.trade ? ` · ${doc.trade}` : ''}`, photoViewer.open)}
                    icon={<FileText size={18} color={C.ink} />} tone={DOC_STATUS[doc.status].tone}
                    title={`${DOC_NAMES[doc.kind]}${doc.trade ? ` · ${doc.trade}` : ''}`}
                    detail={
                      <View style={{ gap: 4 }}>
                        <ThemedText style={u.muted} numberOfLines={1}>
                          {[doc.issuer, doc.coverage_limit ? usd(doc.coverage_limit) : null, doc.expires_on ? `ends ${date(doc.expires_on)}` : null]
                            .filter(Boolean).join(' · ') || 'Tap to view'}
                        </ThemedText>
                        {doc.review_note && doc.status === 'REJECTED' && <ThemedText style={[u.muted, { color: C.bad }]}>Not accepted: {doc.review_note}</ThemedText>}
                        <Badge {...DOC_STATUS[doc.status]} />
                      </View>
                    }
                    right={owner && doc.status !== 'APPROVED' ? (
                      <TouchableOpacity onPress={() => removeDoc(doc)} disabled={busy === doc.id} hitSlop={10}>
                        <Trash2 size={18} color={C.faint} />
                      </TouchableOpacity>
                    ) : undefined} />
                ))}
              </Section>

              {owner && (approved || payoutsDone) && (
                <Section title="Payouts" flush>
                  <Row last icon={<Landmark size={18} color={C.ink} />} tone={payoutsDone ? 'ok' : demoPayouts ? 'info' : 'warn'}
                    title={payoutsDone ? 'Paid to your company' : demoPayouts ? 'Test mode' : 'Set up payouts'}
                    detail={payoutsDone ? 'Through Stripe, to the business bank account'
                      : demoPayouts ? 'Payouts are recorded, not sent, until Stripe is set up'
                      : 'Stripe checks the company and takes the bank account'}
                    right={<Button small kind="secondary" label={payoutsDone ? 'Manage' : 'Set up'} busy={busy === 'payouts'}
                      onPress={payoutsDone ? managePayouts : setUpPayouts} />} />
                </Section>
              )}

              {owner && (
                <CloseBusiness businessName={business.name}
                  onClosed={(message) => { appAlert.show('success', 'Business closed', message); reload(); }}
                  onError={(message) => appAlert.show('error', 'Not closed', message)} />
              )}

              {(business.email || business.phone) && (
                <ThemedText style={[u.muted, { textAlign: 'center' }]}>{[business.email, business.phone].filter(Boolean).join('  ·  ')}</ThemedText>
              )}
            </>
          )}
        </KeyboardAwareScrollView>
      )}
      {appAlert.element}
      {photoViewer.element}
      {photoPicker.element}
    </ThemedView>
  );
}

function Tile({ icon, title, detail, onPress, hot }: { icon: React.ReactNode; title: string; detail: string; onPress: () => void; hot?: boolean }) {
  return (
    <TouchableOpacity style={[u.card, s.tile, hot && s.tileHot]} activeOpacity={0.8} onPress={onPress}>
      <View style={[s.tileIcon, hot && { backgroundColor: C.brand }]}>{icon}</View>
      <ThemedText style={s.tileTitle}>{title}</ThemedText>
      <ThemedText style={u.muted} numberOfLines={1}>{detail}</ThemedText>
    </TouchableOpacity>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.stat}>
      <ThemedText style={u.muted}>{label}</ThemedText>
      <ThemedText style={s.statValue}>{value}</ThemedText>
    </View>
  );
}

const s = StyleSheet.create({
  logo: { width: 56, height: 56, borderRadius: 16, backgroundColor: '#F1F5F9' },
  logoEdit: {
    position: 'absolute', right: -4, bottom: -4, width: 22, height: 22, borderRadius: 11,
    backgroundColor: '#FFCE48', borderWidth: 2, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center',
  },
  container: { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 56, paddingHorizontal: 16, paddingBottom: 12 },
  back: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  headerTitle: { fontSize: 22, lineHeight: 30, fontFamily: Fonts.poppinsBold, color: C.ink },
  body: { paddingHorizontal: 16, gap: 20 },
  tabs: { marginHorizontal: 16, marginBottom: 12 },
  hero: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  heroName: { fontSize: 19, lineHeight: 25, fontFamily: Fonts.poppinsBold, color: C.ink },
  iconButton: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg, alignSelf: 'flex-start' },
  intro: { alignItems: 'center', gap: 8, paddingTop: 8, paddingHorizontal: 8 },
  introIcon: { width: 64, height: 64, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: C.brandSoft, marginBottom: 4 },
  introTitle: { fontSize: 21, lineHeight: 28, fontFamily: Fonts.poppinsBold, color: C.ink, textAlign: 'center' },
  tiles: { flexDirection: 'row', gap: 12 },
  tile: { flex: 1, gap: 4 },
  tileHot: { borderColor: '#F7DC8B', backgroundColor: '#FFFDF5' },
  tileIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: C.brandSoft, marginBottom: 6 },
  tileTitle: { fontSize: 15, lineHeight: 21, fontFamily: Fonts.poppinsBold, color: C.ink },
  stat: { flex: 1, padding: 12, borderRadius: 14, backgroundColor: C.bg, gap: 2 },
  statValue: { fontSize: 19, lineHeight: 26, fontFamily: Fonts.poppinsBold, color: C.ink },
});
