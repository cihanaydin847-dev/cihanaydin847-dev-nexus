import { router, useLocalSearchParams } from 'expo-router'
import { useRef, useState } from 'react'
import { View } from 'react-native'
import { formatAkce, sellOrderSchema, shareTransferSchema, sharePercent, type MarketCompanyDto, type ShareOrderDto } from '@hanedan/shared'
import { SectorIcon, sectorName } from '@/components/Companies'
import { Badge, Banner, Button, Card, Divider, EmptyState, ErrorState, Field, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { formatRelative, parseAmount } from '@/lib/format'
import { useSession } from '@/lib/session'
import { useApi } from '@/lib/useApi'
import { space } from '@/theme'

type Msg = { ok: boolean; text: string } | null

export default function ShareScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const m = useApi<MarketCompanyDto>(`/market/${id}`)
  const { reload: reloadSession } = useSession()
  if (m.loading && !m.data) return <Loading />
  if (m.error && !m.data) return <ErrorState message={m.error} onRetry={m.reload} />
  const d = m.data!
  const c = d.company
  const taxPct = d.tax.transferTaxBps / 100
  const update = (v: MarketCompanyDto) => {
    m.setData(v)
    void reloadSession()
  }
  const free = d.myShares - d.myListed

  return (
    <Screen edges={['bottom']} testID="share-screen" refreshing={m.refreshing} onRefresh={m.reload}>
      <Card gold>
        <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
          <SectorIcon sector={c.sector} size={48} />
          <View style={{ flex: 1 }}>
            <T variant="title" testID="share-company">{c.name}</T>
            <T variant="caption">{sectorName(c.sector)} · {c.totalShares} hisse</T>
          </View>
        </View>
        <Divider />
        <Row label="Son işlem fiyatı" value={c.lastPrice ? formatAkce(c.lastPrice) : '—'} />
        <Row label="Piyasa değeri" value={c.marketCap ? formatAkce(c.marketCap) : '—'} />
        <Row label="Hissem" value={`${d.myShares} (${sharePercent(d.myShares, c.totalShares)})`} testID="my-shares" />
        {d.myListed ? <Row label="Satışa çıkardığım" value={`${d.myListed}`} /> : null}
        <Button title="Şirket sayfası" variant="ghost" icon="domain" onPress={() => router.push(`/sirket/${c.id}`)} />
      </Card>

      {c.status === 'DISSOLVED' ? <Banner tone="info" text="Şirket tasfiye edildi; hisse işlemi yapılamaz." /> : null}

      <SectionHeader title="Satış emirleri" />
      <Card testID="order-book">
        {d.orders.length ? (
          d.orders.map((o, i) => (
            <View key={o.id}>
              {i > 0 ? <Divider /> : null}
              <OrderRow o={o} taxPct={taxPct} onDone={update} />
            </View>
          ))
        ) : (
          <EmptyState icon="tag-off-outline" title="Satışta hisse yok" />
        )}
      </Card>

      {c.status === 'ACTIVE' && free > 0 ? <SellForm companyId={c.id} free={free} onDone={update} /> : null}
      {c.status === 'ACTIVE' && free > 0 ? <TransferForm companyId={c.id} free={free} onDone={() => void m.reload()} /> : null}

      <SectionHeader title="Son işlemler" />
      <Card testID="share-trades">
        {d.trades.length ? (
          d.trades.map((t, i) => (
            <View key={t.id}>
              {i > 0 ? <Divider /> : null}
              <Row label={`${t.seller} → ${t.buyer}`} value={t.pricePerShare === '0' ? `${t.shares} hisse (devir)` : `${t.shares} × ${formatAkce(t.pricePerShare)}`} />
              <T variant="caption">{formatRelative(t.createdAt)}</T>
            </View>
          ))
        ) : (
          <T variant="caption">Henüz işlem yok.</T>
        )}
      </Card>
    </Screen>
  )
}

function OrderRow({ o, taxPct, onDone }: { o: ShareOrderDto; taxPct: number; onDone: (v: MarketCompanyDto) => void }) {
  const [qty, setQty] = useState(String(o.shares))
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<Msg>(null)
  const key = useRef(newIdempotencyKey())

  async function buy() {
    const n = Number(qty)
    if (!Number.isInteger(n) || n < 1 || n > o.shares) return setMsg({ ok: false, text: `1 ile ${o.shares} arasında bir adet girin` })
    const total = Number(o.pricePerShare) * n
    if (!(await confirm('Hisse al', `${o.seller.username} adlı oyuncudan ${n} hisse × ${formatAkce(o.pricePerShare)} = ${formatAkce(String(total))}. Üstüne %${taxPct} işlem vergisi eklenir.`, 'Satın al', false))) return
    setBusy(true)
    setMsg(null)
    try {
      onDone(await api.post<MarketCompanyDto>(`/market/orders/${o.id}/buy`, { shares: n, idempotencyKey: key.current }))
      key.current = newIdempotencyKey()
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(false)
    }
  }
  async function cancel() {
    if (!(await confirm('Satış emrini iptal et', 'Hisseler satıştan çekilir.', 'İptal et'))) return
    setBusy(true)
    try {
      onDone(await api.del<MarketCompanyDto>(`/market/orders/${o.id}`))
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={{ gap: space.sm, paddingVertical: 4 }} testID="order-row">
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <View>
          <T variant="heading">{o.shares} hisse × {formatAkce(o.pricePerShare)}</T>
          <T variant="caption">Satıcı {o.seller.username} · {formatRelative(o.createdAt)}</T>
        </View>
        {o.mine ? <Badge text="Benim" /> : null}
      </View>
      {o.mine ? (
        <Button title="Satıştan çek" variant="outline" onPress={cancel} loading={busy} testID="order-cancel" />
      ) : (
        <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-end' }}>
          <View style={{ flex: 1 }}>
            <Field label="Adet" value={qty} onChangeText={(v) => setQty(v.replace(/\D/g, ''))} keyboardType="number-pad" testID="order-qty" />
          </View>
          <Button title="Satın al" onPress={buy} loading={busy} testID="order-buy" />
        </View>
      )}
      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID="order-error" /> : null}
    </View>
  )
}

function SellForm({ companyId, free, onDone }: { companyId: string; free: number; onDone: (v: MarketCompanyDto) => void }) {
  const [shares, setShares] = useState('')
  const [price, setPrice] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<Msg>(null)
  const [busy, setBusy] = useState(false)

  async function submit() {
    const r = sellOrderSchema.safeParse({ companyId, shares: Number(shares) || 0, pricePerShare: parseAmount(price) ?? 0 })
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])))
    setErrors({})
    setBusy(true)
    setMsg(null)
    try {
      onDone(await api.post<MarketCompanyDto>('/market/orders', r.data))
      setShares('')
      setPrice('')
      setMsg({ ok: true, text: 'Hisseler satışa çıkarıldı.' })
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card testID="sell-form">
      <View style={{ gap: space.sm }}>
        <T variant="heading">Hisse sat</T>
        <T variant="caption">Satılabilir {free} hisse. Satış emri alınana ya da sen çekene kadar açık kalır.</T>
        <Field label="Adet" value={shares} onChangeText={(v) => setShares(v.replace(/\D/g, ''))} keyboardType="number-pad" error={errors.shares} testID="sell-shares" />
        <Field label="Hisse başı fiyat (ak)" value={price} onChangeText={(v) => setPrice(v.replace(/[^\d.]/g, ''))} keyboardType="number-pad" error={errors.pricePerShare} testID="sell-price" />
        {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID={msg.ok ? 'sell-ok' : 'sell-error'} /> : null}
        <Button title="Satışa çıkar" onPress={submit} loading={busy} testID="sell-submit" />
      </View>
    </Card>
  )
}

function TransferForm({ companyId, free, onDone }: { companyId: string; free: number; onDone: () => void }) {
  const [show, setShow] = useState(false)
  const [to, setTo] = useState('')
  const [shares, setShares] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<Msg>(null)
  const [busy, setBusy] = useState(false)
  if (!show) return <Button title="Hisse devret (ücretsiz)" variant="ghost" icon="gift-outline" onPress={() => setShow(true)} testID="transfer-open" />

  async function submit() {
    const r = shareTransferSchema.safeParse({ to, shares: Number(shares) || 0 })
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])))
    setErrors({})
    if (!(await confirm('Hisse devri', `${r.data.shares} hisse karşılıksız olarak ${r.data.to} adlı oyuncuya geçecek. Geri alınamaz.`, 'Devret'))) return
    setBusy(true)
    setMsg(null)
    try {
      await api.post(`/companies/${companyId}/shares/transfer`, r.data)
      setMsg({ ok: true, text: `${r.data.shares} hisse ${r.data.to} adlı oyuncuya devredildi.` })
      setShares('')
      onDone()
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card testID="transfer-form">
      <View style={{ gap: space.sm }}>
        <T variant="heading">Hisse devret</T>
        <T variant="caption">Ortak almak için hisseni karşılıksız devredebilirsin (devredilebilir {free}).</T>
        <Field label="Oyuncu adı" value={to} onChangeText={setTo} autoCapitalize="none" error={errors.to} testID="transfer-to" />
        <Field label="Adet" value={shares} onChangeText={(v) => setShares(v.replace(/\D/g, ''))} keyboardType="number-pad" error={errors.shares} testID="transfer-shares" />
        {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID={msg.ok ? 'transfer-ok' : 'transfer-error'} /> : null}
        <Button title="Devret" variant="danger" onPress={submit} loading={busy} testID="transfer-submit" />
      </View>
    </Card>
  )
}
