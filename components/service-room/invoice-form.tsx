import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput, TouchableOpacity, View } from 'react-native';
import { Timer } from 'lucide-react-native';
import { AgentOrb } from '@/components/agent/agent-orb';
import { Countdown } from '@/components/agent/countdown';
import { Fonts } from '@/constants/theme';
import { showDialog } from '@/components/alert-host';
import { KeepPreview } from '@/components/keep-preview';
import { LabourHelper } from '@/components/labour-helper';
import { ThemedText } from '@/components/themed-text';
import { AgentQuoteDraft, SkoFyApi } from '@/services/api';
import { onRezQuote } from '@/services/service-room';
import { roomStyles as s } from './styles';

// The provider's invoice to the customer: the parts or items, the amount, what
// part is paid when work starts, and a note. One form for the three moments a
// job is invoiced — it was written out three times, and the copies had drifted.
//
//  - 'remote':    an online job, invoiced when ready (no visit to check).
//  - 'inspected': after the on-site inspection.
//  - 'pickup':    a quoted pickup, once collected. Buying for the customer,
//                 the items come back from their held money, so only the
//                 delivery charge is asked — no item lines.
//
// Its state is its own: typing here redraws only this form.

export type InvoiceKind = 'remote' | 'inspected' | 'pickup';

type Line = { name: string; quantity: string; unit_cost: string };

// Waiting for Rez's quote after the report: every 5 s for the first minute.
const QUOTE_WAIT_MS = 5_000;
const QUOTE_WAIT_TRIES = 12;

const WORDS: Record<InvoiceKind, { line: string; add: string; notes: string }> = {
  remote: { line: 'Material', add: '+ Add Material', notes: 'What did you do? (optional)' },
  // The inspection report already says what was found: here, the price.
  inspected: { line: 'Material', add: '+ Add Material', notes: 'What does this price cover? (optional)' },
  pickup: { line: 'Item', add: '+ Add Item', notes: 'What did you do? (optional)' },
};

export function InvoiceForm({ jobId, kind, buyingForCustomer = false, onSent }: {
  jobId: string;
  kind: InvoiceKind;
  buyingForCustomer?: boolean;
  /** Sent: the room reads the job again (it's INVOICE_PENDING now). */
  onSent: () => void;
}) {
  const [lines, setLines] = useState<Line[]>([]);
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [depositPercent, setDepositPercent] = useState(0);
  const [sending, setSending] = useState(false);
  const [rez, setRez] = useState<AgentQuoteDraft | null>(null);
  const [stopping, setStopping] = useState(false);
  const words = WORDS[kind];

  // After the inspection Rez may have priced it (docs/AI_PROVIDER_AGENT_DESIGN.md §8):
  // the form starts from its quote — theirs to change. Sending their own
  // marks Rez's as used, so it's never sent twice.
  // What the form held once Rez's quote filled it: any change from it stops a
  // queued send ("unless you change or stop it") — theirs to send now.
  const filled = useRef<string | null>(null);
  const autoStopped = useRef(false);
  const snapshot = () => JSON.stringify([amount, notes, lines]);
  // It's written a few seconds after the report is sent, usually with this form
  // already open: read again when its push comes, and — in case the push is
  // late or the app was just reopened — every few seconds for the first minute.
  const hasRez = rez != null;
  useEffect(() => {
    if (kind !== 'inspected') return;
    let live = true;
    const read = () => SkoFyApi.agent.quoteFor(jobId).then((q) => {
      if (!live || !q) return;
      setRez(q);
      setAmount((a) => a || String(q.amount));
      setNotes((n) => n || q.notes || '');
      setLines((l) => (l.length ? l : q.materials.map((m) => ({ name: m.name, quantity: String(m.quantity), unit_cost: String(m.unit_cost) }))));
    }).catch(() => {});
    void read();
    const off = onRezQuote((id) => { if (id === jobId) void read(); });
    let tries = 0;
    const poll = hasRez ? null : setInterval(() => {
      tries += 1;
      if (tries > QUOTE_WAIT_TRIES) { if (poll) clearInterval(poll); return; }
      void read();
    }, QUOTE_WAIT_MS);
    return () => { live = false; off(); if (poll) clearInterval(poll); };
  }, [jobId, kind, hasRez]);

  useEffect(() => {
    if (rez?.status !== 'QUEUED') { filled.current = null; return; }
    if (filled.current === null) { filled.current = snapshot(); return; }
    // Tried once: if it's already gone out, one message — not one per keystroke.
    if (snapshot() !== filled.current && !stopping && !autoStopped.current) {
      autoStopped.current = true;
      stopRez(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amount, notes, lines, rez?.status]);

  // Once its time passes Rez sends it (checked each minute): the room moves on.
  useEffect(() => {
    if (rez?.status !== 'QUEUED' || !rez.send_at) return;
    const wait = Math.max(0, new Date(rez.send_at).getTime() - Date.now()) + 75_000;
    const t = setTimeout(() => {
      SkoFyApi.agent.quoteFor(jobId).then((q) => {
        if (!q) { setRez(null); onSent(); } else setRez(q);
      }).catch(() => {});
    }, wait);
    return () => clearTimeout(t);
  }, [jobId, rez?.status, rez?.send_at, onSent]);

  const stopRez = async (byEditing = false) => {
    setStopping(true);
    try {
      await SkoFyApi.agent.stopQuote(jobId);
      setRez((q) => (q ? { ...q, status: 'STOPPED', send_at: null,
        asked_why: byEditing ? `You changed it, so ${q.name ?? 'Rez'} won’t send it.` : q.asked_why } : q));
    } catch (err: any) {
      showDialog('Too late to stop', err?.message ?? 'Please check the job.', undefined, { type: 'error' });
    } finally {
      setStopping(false);
    }
  };
  const withLines = !(kind === 'pickup' && buyingForCustomer);
  // What the listed parts cost — a small quote can have them paid when work starts.
  const partsTotal = lines.reduce((sum, m) => sum + (parseFloat(m.quantity) || 0) * (parseFloat(m.unit_cost) || 0), 0);
  const setLine = (idx: number, key: keyof Line, value: string) =>
    setLines((prev) => prev.map((m, i) => (i === idx ? { ...m, [key]: value } : m)));

  const send = async () => {
    const value = parseFloat(amount);
    if (!amount.trim() || isNaN(value) || value <= 0) {
      showDialog('Invalid Amount', 'Enter a valid invoice amount greater than 0.', undefined, { type: 'error' });
      return;
    }
    setSending(true);
    try {
      const materialLines = (withLines ? lines : [])
        .filter((m) => m.name.trim())
        .map((m) => ({ name: m.name.trim(), quantity: parseFloat(m.quantity) || 1, unit_cost: parseFloat(m.unit_cost) || 0 }));
      await SkoFyApi.jobs.raiseInvoice(jobId, value, materialLines, notes.trim() || undefined, depositPercent);
      setLines([]); setAmount(''); setNotes(''); setDepositPercent(0);
      onSent();
    } catch (err: any) {
      showDialog('Failed to Send Invoice', err?.message ?? 'Please try again.', undefined, { type: 'error' });
    } finally {
      setSending(false);
    }
  };

  return (
    <View>
      {rez && (
        <View style={r.box}>
          <View style={r.head}>
            <AgentOrb size={20} rings={false} name={rez.name ?? 'Rez'} mood={rez.status === 'QUEUED' ? 'working' : 'idle'} />
            <ThemedText style={r.title}>{rez.name ?? 'Rez'} priced it at ${rez.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</ThemedText>
          </View>
          <ThemedText style={r.why}>{rez.why}</ThemedText>
          {rez.range_low != null && rez.range_high != null && (
            <ThemedText style={r.small}>Jobs like this nearby: ${Math.round(rez.range_low)} – ${Math.round(rez.range_high)}</ThemedText>
          )}
          {rez.status === 'QUEUED' && rez.send_at ? (
            <View style={r.queued}>
              <Timer size={15} color="#111827" />
              <ThemedText style={[r.queuedText, { flex: 1 }]}>Sends in <Countdown at={rez.send_at} style={r.queuedText} /></ThemedText>
              <TouchableOpacity style={r.stop} onPress={() => stopRez()} disabled={stopping} accessibilityRole="button">
                <ThemedText style={r.stopText}>{stopping ? '…' : 'Stop'}</ThemedText>
              </TouchableOpacity>
            </View>
          ) : (
            <ThemedText style={r.small}>
              {rez.asked_why ? `${rez.asked_why} ` : ''}It&apos;s filled in below — change anything, then send.
            </ThemedText>
          )}
        </View>
      )}
      {withLines && lines.map((m, idx) => (
        <View key={idx} style={s.row}>
          <TextInput
            style={[s.input, { flex: 2 }]}
            placeholder={words.line}
            placeholderTextColor="#9CA3AF"
            value={m.name}
            onChangeText={(v) => setLine(idx, 'name', v)}
          />
          <TextInput
            style={[s.input, { flex: 1 }]}
            placeholder="Qty"
            placeholderTextColor="#9CA3AF"
            keyboardType="numeric"
            value={m.quantity}
            onChangeText={(v) => setLine(idx, 'quantity', v)}
          />
          <TextInput
            style={[s.input, { flex: 1 }]}
            placeholder="$/ea"
            placeholderTextColor="#9CA3AF"
            keyboardType="numeric"
            value={m.unit_cost}
            onChangeText={(v) => setLine(idx, 'unit_cost', v)}
          />
        </View>
      ))}
      {withLines && (
        <TouchableOpacity style={s.addRowBtn} onPress={() => setLines((prev) => [...prev, { name: '', quantity: '', unit_cost: '' }])}>
          <ThemedText style={s.addRowBtnText}>{words.add}</ThemedText>
        </TouchableOpacity>
      )}
      {/* Labour by the hour — for work, not a trip's delivery charge. */}
      {kind !== 'pickup' && <LabourHelper partsTotal={partsTotal} onUse={setAmount} />}
      <TextInput
        style={[s.input, s.inputBig]}
        placeholder={buyingForCustomer ? 'Delivery charge ($)' : 'Invoice amount ($)'}
        placeholderTextColor="#9CA3AF"
        keyboardType="numeric"
        value={amount}
        onChangeText={setAmount}
      />
      <KeepPreview
        jobId={jobId}
        amount={parseFloat(amount) || 0}
        partsTotal={partsTotal}
        depositPercent={depositPercent}
        onDepositChange={setDepositPercent}
      />
      <TextInput
        style={s.input}
        placeholder={words.notes}
        placeholderTextColor="#9CA3AF"
        value={notes}
        onChangeText={setNotes}
      />
      <TouchableOpacity style={[s.primaryBtn, sending && { opacity: 0.7 }]} onPress={send} disabled={sending}>
        <ThemedText style={s.primaryBtnText}>{sending ? 'Sending…' : 'Send Invoice'}</ThemedText>
      </TouchableOpacity>
    </View>
  );
}

const r = StyleSheet.create({
  box: { padding: 12, borderRadius: 14, backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', gap: 6, marginBottom: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { flex: 1, fontSize: 14, lineHeight: 19, fontFamily: Fonts.poppinsBold, color: '#111827' },
  why: { fontSize: 12.5, lineHeight: 18, fontFamily: Fonts.poppinsMedium, color: '#78350F' },
  small: { fontSize: 11.5, lineHeight: 16, fontFamily: Fonts.poppins, color: '#6B7280' },
  queued: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, borderRadius: 10, backgroundColor: '#FFF7D6' },
  queuedText: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsBold, color: '#111827' },
  stop: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 10, backgroundColor: '#111827' },
  stopText: { fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.poppinsBold, color: '#FFFFFF' },
});
