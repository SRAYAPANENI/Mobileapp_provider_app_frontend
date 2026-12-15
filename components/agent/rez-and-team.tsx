import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { Building2, ChevronDown, ChevronUp, Handshake, Inbox, UserRound } from 'lucide-react-native';
import React, { useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';

// Who acts on which job when a provider also works for an employer
// (docs/EMPLOYER_PARTNERS_DESIGN.md, AI_PROVIDER_AGENT_DESIGN.md §10): the
// job's own time picks the side — inside the member's agreed hours it goes
// through the business (its Team Rez may name them), at any other time it's
// theirs (their own Rez may act). A request sent to them by name is always
// theirs. Said the same way on both screens so the two never seem to fight.

type Line = { icon: React.ReactNode; title: string; text: string };

function Explainer({ title, summary, lines }: { title: string; summary: string; lines: Line[] }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={s.card}>
      <TouchableOpacity style={s.head} onPress={() => setOpen((o) => !o)} activeOpacity={0.7}
        accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={title}>
        <View style={s.headIcon}><Building2 size={16} color="#111827" /></View>
        <View style={{ flex: 1 }}>
          <ThemedText style={s.title}>{title}</ThemedText>
          <ThemedText style={s.summary} numberOfLines={open ? undefined : 2}>{summary}</ThemedText>
        </View>
        {open ? <ChevronUp size={18} color="#6B7280" /> : <ChevronDown size={18} color="#6B7280" />}
      </TouchableOpacity>
      {open && lines.map((l, i) => (
        <View key={i} style={s.line}>
          <View style={s.lineIcon}>{l.icon}</View>
          <View style={{ flex: 1, gap: 2 }}>
            <ThemedText style={s.lineTitle}>{l.title}</ThemedText>
            <ThemedText style={s.lineText}>{l.text}</ThemedText>
          </View>
        </View>
      ))}
    </View>
  );
}

/** On their own Rez's screen, for a member with agreed hours at a business. */
export function YourRezAndTeam({ agentName, business, hours }: { agentName: string; business: string; hours: string }) {
  return (
    <Explainer
      title={`${agentName} and ${business}`}
      summary={`Jobs in your hours with ${business} (${hours}) go through them. Jobs at any other time are yours, and ${agentName} handles those.`}
      lines={[
        {
          icon: <Building2 size={15} color="#92400E" />,
          title: `In your hours · ${hours}`,
          text: `These jobs come through ${business}. Their Team Rez may pick you for one, and they give it to you. ${agentName} leaves these alone.`,
        },
        {
          icon: <UserRound size={15} color="#92400E" />,
          title: 'Any other time',
          text: `You work for yourself. ${agentName} finds jobs for you, and acts for you if you've turned on hands-off. ${business} can't give you jobs then.`,
        },
        {
          icon: <Inbox size={15} color="#92400E" />,
          title: 'Requests sent to you by name',
          text: `Always yours to answer — they only come for times outside your hours. ${business}'s Team Rez never touches them.`,
        },
        {
          icon: <Handshake size={15} color="#92400E" />,
          title: `Customers you served for ${business}`,
          text: `They stay ${business}'s for a year, so ${agentName} won't pick their jobs for you.`,
        },
      ]}
    />
  );
}

/** On their own Rez's screen, for an owner whose Team Rez is on. */
export function OwnerRezAndTeam({ agentName, business }: { agentName: string; business: string }) {
  return (
    <Explainer
      title={`${agentName} and Team Rez`}
      summary={`Team Rez handles the jobs that reach you, for ${business} — it may name you. ${agentName} handles requests sent to you by name.`}
      lines={[
        {
          icon: <Building2 size={15} color="#92400E" />,
          title: 'Jobs that reach you',
          text: `Team Rez looks at them for ${business} and names whoever on the team should do it — you included. One agent per job, so you never compete with your own business.`,
        },
        {
          icon: <Inbox size={15} color="#92400E" />,
          title: 'Requests sent to you by name',
          text: `Yours. ${agentName} handles these; Team Rez never touches them.`,
        },
        {
          icon: <UserRound size={15} color="#92400E" />,
          title: 'Applying as yourself',
          text: `You still can, by hand, on any job. Turn Team Rez off and ${agentName} watches every job for you again.`,
        },
      ]}
    />
  );
}

/** On Team Rez's screen, for the owner and dispatchers. */
export function TeamRezAndMembers() {
  return (
    <Explainer
      title="Team Rez and your members"
      summary="Team Rez shares the team's jobs fairly among members, inside the hours they've agreed with you. At other times they work for themselves."
      lines={[
        {
          icon: <Handshake size={15} color="#92400E" />,
          title: 'Sharing the work',
          text: 'It names whoever has had the fewest of the team’s jobs lately, unless they’re much further away. If that person can’t be named when it applies, it names the next one.',
        },
        {
          icon: <UserRound size={15} color="#92400E" />,
          title: 'You, the owner',
          text: 'Team Rez may name you too. While it’s on, your own Rez leaves the jobs reaching you to it, and handles requests sent to you by name.',
        },
        {
          icon: <Building2 size={15} color="#92400E" />,
          title: 'Inside their hours with you',
          text: 'Team Rez can apply for the team and name them. Their own Rez stays out of those jobs.',
        },
        {
          icon: <UserRound size={15} color="#92400E" />,
          title: 'Outside their hours',
          text: 'They work for themselves, and their own Rez may act for them. Team Rez won’t name them then.',
        },
        {
          icon: <Inbox size={15} color="#92400E" />,
          title: 'Requests sent to a member by name',
          text: 'Always theirs to answer — customers can only send them for times outside their hours with you. Team Rez never acts on them.',
        },
      ]}
    />
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#FFFFFF', borderRadius: 18, borderWidth: 1, borderColor: '#F3F4F6', padding: 14, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headIcon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFCE48' },
  title: { fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppinsBold, color: '#111827' },
  summary: { fontSize: 12.5, lineHeight: 18, fontFamily: Fonts.poppins, color: '#4B5563' },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#F3F4F6' },
  lineIcon: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFBEB' },
  lineTitle: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsSemiBold, color: '#111827' },
  lineText: { fontSize: 12.5, lineHeight: 18, fontFamily: Fonts.poppins, color: '#4B5563' },
});
