import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput, TouchableOpacity, View } from 'react-native';
import { Timer, X } from 'lucide-react-native';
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

// Every box keeps a label above it: a placeholder alone vanishes once the box is
// filled (by them or by Rez), and "2 · 0.1 · 180" then explains nothing.
const WORDS: Record<InvoiceKind, { section: string; line: string; add: string; notes: string; notesHint: string }> = {
  remote: { section: 'Parts & materials', line: 'e.g. Cable', add: '+ Add a part', notes: 'Note to the customer', notesHint: 'What did you do? (optional)' },
  // The inspection report already says what was found: here, the price.
  inspected: { section: 'Parts & materials', line: 'e.g. Mounting bracket', add: '+ Add a part', notes: 'Note to the customer', notesHint: 'What does this price cover? (optional)' },
  pickup: { section: 'Items', line: 'e.g. Groceries', add: '+ Add an item', notes: 'Note to the customer', notesHint: 'What did you do? (optional)' },
};

const money = (n: number) => `$${n.toFixed(2)}`;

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
      setLines((l) => (l.length ? l : q.materials.map((m) => ({ name: m.name, quantity: String(m.quantity), unit_cost: Number(m.unit_cost).toFixed(2) }))));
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
  const removeLine = (idx: number) => setLines((prev) => prev.filter((_, i) => i !== idx));
  // How the price splits: what's left after the parts is their work.
  const price = parseFloat(amount) || 0;
  const workPart = Math.round((price - partsTotal) * 100) / 100;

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
      {withLines && (
        <>
          <ThemedText style={f.label}>{words.section}</ThemedText>
          {lines.length > 0 && (
            <View style={f.cols}>
              <ThemedText style={[f.col, { flex: 2 }]}>Name</ThemedText>
              <ThemedText style={[f.col, { flex: 0.8, textAlign: 'center', paddingLeft: 0 }]}>Qty</ThemedText>
              <ThemedText style={[f.col, { flex: 1.1 }]}>Price each</ThemedText>
              <View style={f.removeSpace} />
            </View>
          )}
          {lines.map((m, idx) => {
            const each = (parseFloat(m.quantity) || 0) * (parseFloat(m.unit_cost) || 0);
            return (
              <View key={idx} style={f.line}>
                <View style={s.row}>
                  <TextInput
                    style={[s.input, f.cell, { flex: 2 }]}
                    placeholder={words.line}
                    placeholderTextColor="#9CA3AF"
                    value={m.name}
                    onChangeText={(v) => setLine(idx, 'name', v)}
                    accessibilityLabel={`Part ${idx + 1} name`}
                  />
                  <TextInput
                    style={[s.input, f.cell, { flex: 0.8, textAlign: 'center' }]}
                    placeholder="1"
                    placeholderTextColor="#9CA3AF"
                    keyboardType="numeric"
                    value={m.quantity}
                    onChangeText={(v) => setLine(idx, 'quantity', v)}
                    accessibilityLabel={`Part ${idx + 1} quantity`}
                  />
                  <View style={[s.input, f.cell, f.moneyBox, { flex: 1.1 }]}>
                    <ThemedText style={f.dollar}>$</ThemedText>
                    <TextInput
                      style={f.moneyInput}
                      placeholder="0.00"
                      placeholderTextColor="#9CA3AF"
                      keyboardType="decimal-pad"
                      value={m.unit_cost}
                      onChangeText={(v) => setLine(idx, 'unit_cost', v)}
                      accessibilityLabel={`Part ${idx + 1} price each`}
                    />
                  </View>
                  <TouchableOpacity style={f.remove} onPress={() => removeLine(idx)} accessibilityRole="button" accessibilityLabel={`Remove part ${idx + 1}`} hitSlop={8}>
                    <X size={16} color="#9CA3AF" />
                  </TouchableOpacity>
                </View>
                {each > 0 && (
                  <ThemedText style={f.lineTotal}>{m.quantity || 0} × {money(parseFloat(m.unit_cost) || 0)} = {money(each)}</ThemedText>
                )}
              </View>
            );
          })}
          {partsTotal > 0 && (
            <View style={f.partsTotal}>
              <ThemedText style={f.partsTotalLabel}>Parts total</ThemedText>
              <ThemedText style={f.partsTotalValue}>{money(partsTotal)}</ThemedText>
            </View>
          )}
          <TouchableOpacity style={s.addRowBtn} onPress={() => setLines((prev) => [...prev, { name: '', quantity: '', unit_cost: '' }])}>
            <ThemedText style={s.addRowBtnText}>{words.add}</ThemedText>
          </TouchableOpacity>
        </>
      )}
      {/* Labour by the hour — for work, not a trip's delivery charge. */}
      {kind !== 'pickup' && <LabourHelper partsTotal={partsTotal} onUse={setAmount} />}
      <ThemedText style={f.label}>{buyingForCustomer ? 'Your delivery charge' : 'Total price to the customer'}</ThemedText>
      <View style={[s.input, f.moneyBox, f.priceBox]}>
        <ThemedText style={[f.dollar, f.priceDollar]}>$</ThemedText>
        <TextInput
          style={[f.moneyInput, f.priceInput]}
          placeholder="0.00"
          placeholderTextColor="#9CA3AF"
          keyboardType="decimal-pad"
          value={amount}
          onChangeText={setAmount}
          accessibilityLabel={buyingForCustomer ? 'Delivery charge' : 'Total price'}
        />
      </View>
      {withLines && price > 0 && partsTotal > 0 && (
        <ThemedText style={[f.split, workPart < 0 && f.splitWarn]}>
          {workPart >= 0
            ? `Parts ${money(partsTotal)} + your work ${money(workPart)}`
            : `This is less than the parts listed (${money(partsTotal)}).`}
        </ThemedText>
      )}
      <KeepPreview
        jobId={jobId}
        amount={price}
        partsTotal={partsTotal}
        depositPercent={depositPercent}
        onDepositChange={setDepositPercent}
      />
      <ThemedText style={f.label}>{words.notes}</ThemedText>
      <TextInput
        style={[s.input, f.notes]}
        placeholder={words.notesHint}
        placeholderTextColor="#9CA3AF"
        value={notes}
        onChangeText={setNotes}
        multiline
        textAlignVertical="top"
      />
      <TouchableOpacity style={[s.primaryBtn, sending && { opacity: 0.7 }]} onPress={send} disabled={sending}>
        <ThemedText style={s.primaryBtnText}>{sending ? 'Sending…' : 'Send Invoice'}</ThemedText>
      </TouchableOpacity>
    </View>
  );
}

const f = StyleSheet.create({
  label: { fontSize: 11.5, lineHeight: 16, fontFamily: Fonts.poppinsBold, color: '#6B7280', letterSpacing: 0.6, textTransform: 'uppercase', marginBottom: 6, marginTop: 4 },
  // Lined up with the boxes below: the same flex and gap, the text at their padding.
  cols: { flexDirection: 'row', gap: 6, marginBottom: 4 },
  col: { fontSize: 11, lineHeight: 15, fontFamily: Fonts.poppinsSemiBold, color: '#9CA3AF', paddingLeft: 10 },
  removeSpace: { width: 24 },
  line: { marginBottom: 4 },
  cell: { marginBottom: 0, paddingHorizontal: 10 },
  moneyBox: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  dollar: { fontSize: 14, lineHeight: 20, fontFamily: Fonts.poppinsSemiBold, color: '#6B7280' },
  moneyInput: { flex: 1, height: '100%', fontSize: 14, color: '#111827', padding: 0 },
  remove: { width: 24, alignItems: 'center', justifyContent: 'center' },
  lineTotal: { fontSize: 11.5, lineHeight: 16, fontFamily: Fonts.poppins, color: '#6B7280', textAlign: 'right', marginTop: 2, marginRight: 30 },
  partsTotal: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 4, paddingVertical: 6, marginBottom: 8, borderTopWidth: 1, borderTopColor: '#F3F4F6' },
  partsTotalLabel: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsSemiBold, color: '#374151' },
  partsTotalValue: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.poppinsBold, color: '#111827' },
  priceBox: { height: 56, marginBottom: 6 },
  priceDollar: { fontSize: 18, lineHeight: 24, color: '#111827' },
  priceInput: { fontSize: 18, fontFamily: Fonts.poppinsBold },
  split: { fontSize: 12, lineHeight: 17, fontFamily: Fonts.poppinsMedium, color: '#374151', marginBottom: 10, paddingHorizontal: 4 },
  splitWarn: { color: '#B45309' },
  notes: { height: undefined, minHeight: 84, paddingTop: 12, paddingBottom: 12, lineHeight: 20 },
});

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
