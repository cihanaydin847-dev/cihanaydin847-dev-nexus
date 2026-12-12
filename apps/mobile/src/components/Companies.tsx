import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import {
  PROPOSAL_KIND_INFO,
  PROPOSAL_STATUS_INFO,
  SECTORS,
  SECTOR_INFO,
  TRADE_CATEGORY_INFO,
  TRADE_STATUS_INFO,
  formatAkce,
  sharePercent,
  type CompanyBriefDto,
  type ProductDto,
  type ProposalDto,
  type PurchaseResultDto,
  type Sector,
  type TradeContractDto,
} from '@hanedan/shared'
import { Badge, Banner, Button, Field, Icon, T, type IconName } from './ui'
import { Choice } from './Dynasty'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { formatRelative } from '@/lib/format'
import { colors, radius, space } from '@/theme'

export const sectorName = (s: Sector) => SECTOR_INFO[s].name
export const SECTOR_OPTIONS = SECTORS.map((s) => ({ value: s, label: SECTOR_INFO[s].name }))

export function SectorIcon({ sector, size = 40 }: { sector: Sector; size?: number }) {
  return (
    <View style={[s.sector, { width: size, height: size, borderRadius: size / 3 }]}>
      <Icon name={SECTOR_INFO[sector].icon as IconName} size={size * 0.5} color={colors.gold} />
    </View>
  )
}

/** Şirket özet satırı (listeler). */
export function CompanyRow({ c, right, testID, href }: { c: CompanyBriefDto; right?: string; testID?: string; href?: string }) {
  return (
    <Pressable onPress={() => router.push((href ?? `/sirket/${c.id}`) as never)} style={s.row} accessibilityRole="button" testID={testID ?? 'company-row'}>
      <SectorIcon sector={c.sector} />
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="heading" numberOfLines={1}>
          {c.name}
        </T>
        <T variant="caption" numberOfLines={1}>
          {sectorName(c.sector)} · {c.employees} çalışan · itibar {c.reputation}
          {c.ceo ? ` · GM ${c.ceo.username}` : ''}
        </T>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        {right ? <Badge text={right} /> : null}
        {c.lastPrice ? <T variant="caption">{formatAkce(c.lastPrice)}/hisse</T> : null}
      </View>
    </Pressable>
  )
}

/** Ürün/hizmet kartı. Satın alan: oyuncunun kendisi ya da yöneticisi olduğu başka bir şirket. */
export function ProductCard({ p, companyName, buyers, canBuy, onBought }: { p: ProductDto; companyName: string; buyers: Array<{ id: string; name: string }>; canBuy: boolean; onBought: (r: PurchaseResultDto) => void }) {
  const [qty, setQty] = useState('1')
  const [buyer, setBuyer] = useState('self')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const key = useRef(newIdempotencyKey())
  const n = Math.max(0, Math.floor(Number(qty) || 0))
  const total = BigInt(p.price) * BigInt(n)

  async function buy() {
    if (!n) return setErr('Geçerli bir miktar girin')
    const as = buyer === 'self' ? 'kendi adına' : `${buyers.find((b) => b.id === buyer)?.name} adına`
    if (!(await confirm('Satın al', `${companyName} şirketinden ${n} ${p.unit} ${p.name} ${as} alınacak: ${formatAkce(total)} + işlem vergisi.`, 'Satın al', false))) return
    setBusy(true)
    setErr(null)
    setOk(null)
    try {
      const r = await api.post<PurchaseResultDto>(`/companies/products/${p.id}/buy`, { quantity: n, ...(buyer !== 'self' ? { asCompanyId: buyer } : {}), idempotencyKey: key.current })
      key.current = newIdempotencyKey()
      setOk(`${r.quantity} ${p.unit} alındı: ${formatAkce(r.total)} + vergi ${formatAkce(r.tax)}. Kalan bakiye ${formatAkce(r.balance)}.`)
      onBought(r)
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={s.box} testID="product-card">
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T variant="heading">{p.name}</T>
          {p.description ? <T variant="caption">{p.description}</T> : null}
          <T variant="caption">
            Son 24 saat {p.soldToday} · toplam {p.totalSold} {p.unit} satıldı
          </T>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <T variant="heading" style={{ color: colors.goldBright }} testID="product-price">
            {formatAkce(p.price)}
          </T>
          <T variant="caption">/ {p.unit}</T>
          {!p.active ? <Badge text="Satışta değil" tone="muted" /> : null}
        </View>
      </View>
      {canBuy && p.active ? (
        <View style={{ gap: space.sm }}>
          {buyers.length ? <Choice options={[{ value: 'self', label: 'Kendi adıma' }, ...buyers.map((b) => ({ value: b.id, label: b.name }))]} value={buyer} onChange={setBuyer} testIDPrefix="buyer" /> : null}
          <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-end' }}>
            <View style={{ flex: 1 }}>
              <Field label="Miktar" value={qty} onChangeText={(v) => setQty(v.replace(/\D/g, ''))} keyboardType="number-pad" testID="buy-qty" />
            </View>
            <Button title={`Al · ${formatAkce(total)}`} onPress={buy} loading={busy} style={{ flex: 1 }} testID="buy-submit" />
          </View>
          {ok ? <Banner tone="success" text={ok} testID="buy-ok" /> : null}
          {err ? <Banner text={err} testID="buy-error" /> : null}
        </View>
      ) : null}
    </View>
  )
}

/** Ortaklar kurulu kararı: oy durumu ve oy verme. */
export function ProposalCard({ p, onChange }: { p: ProposalDto; onChange: (list: ProposalDto[]) => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const yes = sharePercent(p.yesShares, p.totalShares)
  const no = sharePercent(p.noShares, p.totalShares)
  const tone = p.status === 'PASSED' ? 'success' : p.status === 'OPEN' ? 'gold' : 'muted'

  async function vote(approve: boolean) {
    setBusy(approve ? 'yes' : 'no')
    setErr(null)
    try {
      onChange(await api.post<ProposalDto[]>(`/companies/proposals/${p.id}/vote`, { approve }))
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  async function cancel() {
    setBusy('cancel')
    setErr(null)
    try {
      await api.del(`/companies/proposals/${p.id}`)
      onChange([])
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <View style={s.box} testID={`proposal-${p.kind}`}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm }}>
        <T variant="heading" style={{ flex: 1 }}>
          {PROPOSAL_KIND_INFO[p.kind].name}
        </T>
        <Badge text={PROPOSAL_STATUS_INFO[p.status]} tone={tone} />
      </View>
      <T variant="caption">
        {p.kind === 'APPOINT_CEO' && p.target ? `Aday: ${p.target.username}. ` : ''}
        {p.kind === 'DIVIDEND' && p.amount ? `Dağıtılacak: ${formatAkce(p.amount)}. ` : ''}
        Öneren {p.proposer.username} · {formatRelative(p.createdAt)}
        {p.status === 'OPEN' ? ` · son gün ${new Date(p.expiresAt).toLocaleDateString('tr-TR')}` : ''}
      </T>
      {p.note ? <T variant="body" style={{ fontSize: 14 }}>“{p.note}”</T> : null}
      <View style={s.bar}>
        <View style={[s.barYes, { flex: p.yesShares }]} />
        <View style={[s.barNo, { flex: p.noShares }]} />
        <View style={{ flex: Math.max(0, p.totalShares - p.yesShares - p.noShares) }} />
      </View>
      <T variant="caption" testID="proposal-tally">
        Evet {yes} · Hayır {no} · Kabul için %50'den fazla gerekir
        {p.myVote !== null ? ` · Oyun: ${p.myVote ? 'evet' : 'hayır'}` : ''}
      </T>
      {err ? <Banner text={err} /> : null}
      {p.canVote ? (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button title="Evet" icon="check" onPress={() => vote(true)} loading={busy === 'yes'} style={{ flex: 1 }} testID="vote-yes" />
          <Button title="Hayır" icon="close" variant="outline" onPress={() => vote(false)} loading={busy === 'no'} style={{ flex: 1 }} testID="vote-no" />
        </View>
      ) : null}
      {p.canCancel ? <Button title="Öneriyi geri çek" variant="ghost" onPress={cancel} loading={busy === 'cancel'} testID="proposal-cancel" /> : null}
    </View>
  )
}

/** Ticari sözleşme özet satırı. */
export function TradeContractRow({ c }: { c: TradeContractDto }) {
  const tone = c.status === 'ACTIVE' ? 'gold' : c.status === 'COMPLETED' ? 'success' : c.status === 'BREACHED' ? 'crimson' : 'muted'
  return (
    <Pressable onPress={() => router.push(`/sozlesme/${c.id}`)} style={s.row} accessibilityRole="button" testID="trade-row">
      <View style={[s.sector, { width: 36, height: 36, borderRadius: 12 }]}>
        <Icon name="file-sign" size={18} color={colors.gold} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="heading" numberOfLines={1}>
          {c.title}
        </T>
        <T variant="caption" numberOfLines={1}>
          {TRADE_CATEGORY_INFO[c.category]} · {c.payer.name} → {c.payee.name}
        </T>
        <T variant="caption">
          {c.installmentsPaid}/{c.installments} taksit × {formatAkce(c.amountPerInstallment)}
        </T>
      </View>
      <Badge text={TRADE_STATUS_INFO[c.status]} tone={tone} />
    </Pressable>
  )
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8 },
  sector: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.goldDim },
  box: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space.md, gap: space.sm, backgroundColor: colors.surfaceHigh },
  bar: { flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.06)' },
  barYes: { backgroundColor: colors.success },
  barNo: { backgroundColor: colors.danger },
})
