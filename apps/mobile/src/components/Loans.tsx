// Kredi ekranlarında ortak bileşenler.
import { router } from 'expo-router'
import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { LOAN_STATUS_INFO, formatAkce, formatRate, type LoanDto, type LoanOfferDto, type LoanRequestDto } from '@hanedan/shared'
import { Emblem } from './Emblem'
import { Badge, Banner, Button, Icon, T } from './ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { formatRelative, formatRemaining } from '@/lib/format'
import { colors, radius, space } from '@/theme'

const tone = (s: LoanDto['status']) => (s === 'ACTIVE' ? 'gold' : s === 'DEFAULTED' ? 'crimson' : s === 'REPAID' ? 'success' : 'muted') as 'gold' | 'crimson' | 'success' | 'muted'

export function LoanRow({ l }: { l: LoanDto }) {
  const other = l.role === 'BORROWER' ? l.lender : l.borrower
  const pct = Number((BigInt(l.repaid) * 100n) / BigInt(l.totalDue))
  return (
    <Pressable onPress={() => router.push(`/kredi/${l.id}`)} style={s.row} accessibilityRole="button" testID={`loan-row-${l.role}`}>
      <Emblem index={other.avatar} size={36} />
      <View style={{ flex: 1, gap: 4 }}>
        <T variant="heading" numberOfLines={1}>
          {l.role === 'BORROWER' ? `${other.username} → sen` : `sen → ${other.username}`}
        </T>
        <T variant="caption">
          {formatAkce(l.principal)} · faiz {formatRate(l.rateBps)} · {l.termDays} gün
        </T>
        <View style={s.bar}>
          <View style={[s.barFill, { width: `${pct}%` }]} />
        </View>
        <T variant="caption">
          Ödenen {formatAkce(l.repaid)} / {formatAkce(l.totalDue)}
          {l.overdue !== '0' ? ` · gecikme ${formatAkce(l.overdue)}` : ''}
        </T>
      </View>
      <Badge text={LOAN_STATUS_INFO[l.status]} tone={tone(l.status)} />
    </Pressable>
  )
}

/** Gelen (borçlu) ya da giden (alacaklı) kredi teklifi. */
export function OfferCard({ o, mode, onDone }: { o: LoanOfferDto; mode: 'incoming' | 'outgoing'; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  async function act(kind: 'accept' | 'decline' | 'withdraw') {
    if (kind === 'accept') {
      const ok = await confirm('Krediyi kabul et', `${formatAkce(o.principal)} hesabına geçecek. ${o.termDays} gün boyunca her gün ${formatAkce(o.installment)} otomatik tahsil edilecek; toplam geri ödeme ${formatAkce(o.totalDue)}. Ödenmezse itibarın düşer.`, 'Kabul et', false)
      if (!ok) return
    }
    setBusy(kind)
    setError(null)
    try {
      if (kind === 'withdraw') await api.del(`/loans/offers/${o.id}`)
      else {
        const r = await api.post<{ id?: string }>(`/loans/offers/${o.id}/${kind}`, {})
        if (kind === 'accept' && r?.id) router.push(`/kredi/${r.id}`)
      }
      onDone()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  const who = mode === 'incoming' ? o.lender : o.borrower
  return (
    <View style={s.box} testID={`offer-${mode}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <Emblem index={who.avatar} size={32} />
        <View style={{ flex: 1 }}>
          <T variant="heading">{mode === 'incoming' ? `${who.username} kredi teklif ediyor` : `${who.username} için teklifin`}</T>
          <T variant="caption">İtibar {who.reputation} · {formatRelative(o.createdAt)}</T>
        </View>
      </View>
      <T variant="body" style={{ fontSize: 14 }}>
        {formatAkce(o.principal)} anapara · faiz {formatRate(o.rateBps)} · {o.termDays} gün
      </T>
      <T variant="caption">
        Toplam geri ödeme {formatAkce(o.totalDue)} · günlük taksit {formatAkce(o.installment)} · geçerlilik {formatRemaining(new Date(o.expiresAt).getTime() - Date.now())}
      </T>
      {o.note ? <T variant="body" style={{ fontSize: 14, color: colors.textSecondary }}>“{o.note}”</T> : null}
      {error ? <Banner text={error} /> : null}
      {mode === 'incoming' ? (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button title="Kabul et" onPress={() => act('accept')} loading={busy === 'accept'} style={{ flex: 1 }} testID="loan-offer-accept" />
          <Button title="Reddet" variant="ghost" onPress={() => act('decline')} loading={busy === 'decline'} style={{ flex: 1 }} testID="loan-offer-decline" />
        </View>
      ) : (
        <Button title="Teklifi geri çek" variant="ghost" onPress={() => act('withdraw')} loading={busy === 'withdraw'} testID="loan-offer-withdraw" />
      )}
    </View>
  )
}

export function RequestRow({ r, onOffer }: { r: LoanRequestDto; onOffer?: () => void }) {
  return (
    <View style={s.box} testID="loan-request">
      <Pressable onPress={() => router.push(`/oyuncu/${r.borrower.id}`)} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }} accessibilityRole="link">
        <Emblem index={r.borrower.avatar} size={32} />
        <View style={{ flex: 1 }}>
          <T variant="heading">{r.borrower.username}</T>
          <T variant="caption">
            İtibar {r.borrower.reputation} · {r.borrower.activeLoans} açık kredi{r.borrower.defaults ? ` · ${r.borrower.defaults} temerrüt` : ''}
          </T>
        </View>
        {r.borrower.defaults ? <Icon name="alert-octagon-outline" color={colors.danger} /> : null}
      </Pressable>
      <T variant="body" style={{ fontSize: 14 }}>
        {formatAkce(r.amount)} · en fazla faiz {formatRate(r.maxRateBps)} · {r.termDays} gün
      </T>
      <T variant="caption">“{r.purpose}” · {formatRelative(r.createdAt)} · {r.offers} teklif</T>
      {onOffer ? <Button title="Teklif ver" variant="outline" onPress={onOffer} testID="request-offer" /> : null}
    </View>
  )
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8 },
  box: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space.md, gap: space.sm, backgroundColor: colors.surfaceHigh },
  bar: { height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.06)', overflow: 'hidden' },
  barFill: { height: 6, backgroundColor: colors.gold },
})
