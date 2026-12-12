import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { KeyboardAvoidingView, Platform, View } from 'react-native'
import { amountSchema, formatAkce, type LedgerLineDto, type MyDynastyDto } from '@hanedan/shared'
import { Choice } from '@/components/Dynasty'
import { TransactionRow } from '@/components/Lists'
import { Banner, Button, Card, Divider, EmptyState, ErrorState, Field, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { newIdempotencyKey } from '@/lib/confirm'
import { useApi } from '@/lib/useApi'
import { useSession } from '@/lib/session'
import { colors, space } from '@/theme'

type Treasury = { accountNumber: string; balance: string; lines: LedgerLineDto[] }

function parseAmount(v: string) {
  const n = Number(v.replace(/\./g, '').trim())
  const r = amountSchema.safeParse(n)
  return r.success ? { ok: true as const, value: r.data } : { ok: false as const, error: v.trim() ? r.error.issues[0]?.message : 'Tutar gerekli' }
}

export default function TreasuryScreen() {
  const mine = useApi<MyDynastyDto>('/dynasties/mine')
  const did = mine.data?.dynasty?.id
  const t = useApi<Treasury>(did ? `/dynasties/${did}/treasury?limit=20` : null)
  const { profile, reload: reloadSession } = useSession()

  if ((mine.loading && !mine.data) || (did && t.loading && !t.data)) return <Loading />
  if (mine.error && !mine.data) return <ErrorState message={mine.error} onRetry={mine.reload} />
  if (!mine.data?.dynasty || !mine.data.membership) {
    return (
      <Screen edges={['bottom']}>
        <Banner tone="info" text="Bir hanedanın üyesi değilsin." />
        <Button title="Geri dön" variant="ghost" onPress={() => router.back()} />
      </Screen>
    )
  }
  if (t.error && !t.data) return <ErrorState message={t.error} onRetry={t.reload} />
  const { dynasty, membership } = mine.data
  const canPay = membership.permissions.includes('TREASURY_PAYOUT')
  const refresh = () => {
    void t.reload()
    void mine.reload()
    void reloadSession()
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['bottom']} testID="treasury-screen" refreshing={t.refreshing} onRefresh={refresh}>
        <Card gold>
          <T variant="label">{dynasty.name} — Hanedan Kasası</T>
          <T variant="display" style={{ color: colors.goldBright, fontSize: 30 }} testID="treasury-screen-balance">
            {formatAkce(t.data?.balance ?? membership.treasury.balance)}
          </T>
          <T variant="caption">Hesap {membership.treasury.accountNumber} · Tüm hareketler çift taraflı defterle kayıt altında</T>
        </Card>

        <DepositForm dynastyId={dynasty.id} onDone={refresh} />
        {canPay ? (
          <PayoutForm
            dynastyId={dynasty.id}
            members={dynasty.members.filter((m) => membership.role === 'HEAD' || m.profileId !== profile?.id).map((m) => ({ value: m.profileId, label: m.username }))}
            allowance={membership.payoutAllowanceLeft}
            onDone={refresh}
          />
        ) : (
          <T variant="caption">Kasadan ödeme yalnızca Reis, Konsül ve Ekonomi Bakanı tarafından yapılabilir.</T>
        )}

        <SectionHeader title="Kasa dökümü" />
        <Card>
          {t.data?.lines.length ? (
            t.data.lines.map((l, i) => (
              <View key={l.id}>
                {i > 0 ? <Divider /> : null}
                <TransactionRow tx={l} />
              </View>
            ))
          ) : (
            <EmptyState icon="safe" title="Henüz kasa hareketi yok" text="Üyelerin bağışları ve kasadan yapılan ödemeler burada görünür." />
          )}
        </Card>
      </Screen>
    </KeyboardAvoidingView>
  )
}

function DepositForm({ dynastyId, onDone }: { dynastyId: string; onDone: () => void }) {
  const [amount, setAmount] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Aynı form gönderimi için aynı anahtar: ağ tekrarında para iki kez çekilmez
  const key = useRef(newIdempotencyKey())

  async function submit() {
    const a = parseAmount(amount)
    if (!a.ok) return setError(a.error ?? 'Geçersiz tutar')
    setBusy(true)
    setError(null)
    setOk(null)
    try {
      await api.post(`/dynasties/${dynastyId}/treasury/deposit`, { amount: a.value, idempotencyKey: key.current })
      key.current = newIdempotencyKey()
      setAmount('')
      setOk(`${formatAkce(a.value)} kasaya bağışlandı.`)
      onDone()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <T variant="heading">Kasaya bağış yap</T>
      {ok ? <Banner tone="success" text={ok} testID="deposit-ok" /> : null}
      {error ? <Banner text={error} testID="deposit-error" /> : null}
      <Field label="Tutar (ak)" value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d.]/g, ''))} keyboardType="number-pad" placeholder="ör. 1000" testID="deposit-amount" />
      <Button title="Bağışla" onPress={submit} loading={busy} testID="deposit-submit" />
    </Card>
  )
}

function PayoutForm({ dynastyId, members, allowance, onDone }: { dynastyId: string; members: Array<{ value: string; label: string }>; allowance: string | null; onDone: () => void }) {
  const [to, setTo] = useState(members[0]?.value ?? '')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const key = useRef(newIdempotencyKey())

  async function submit() {
    const a = parseAmount(amount)
    if (!a.ok) return setError(a.error ?? 'Geçersiz tutar')
    if (reason.trim().length < 3) return setError('Açıklama en az 3 karakter olmalı')
    if (!to) return setError('Üye seçin')
    setBusy(true)
    setError(null)
    setOk(null)
    try {
      await api.post(`/dynasties/${dynastyId}/treasury/payout`, { profileId: to, amount: a.value, reason: reason.trim(), idempotencyKey: key.current })
      key.current = newIdempotencyKey()
      setOk(`${members.find((m) => m.value === to)?.label ?? 'Üye'} adlı üyeye ${formatAkce(a.value)} ödendi.`)
      setAmount('')
      setReason('')
      onDone()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card testID="payout-card">
      <T variant="heading">Üyeye ödeme yap</T>
      {allowance !== null ? <Row label="Son 24 saatte kalan hakkın" value={formatAkce(allowance)} /> : <T variant="caption">Reis olarak ödeme sınırın yok.</T>}
      {ok ? <Banner tone="success" text={ok} testID="payout-ok" /> : null}
      {error ? <Banner text={error} testID="payout-error" /> : null}
      {members.length ? (
        <View style={{ gap: space.sm }}>
          <T variant="label">Alıcı</T>
          <Choice options={members} value={to} onChange={setTo} testIDPrefix="payee" />
        </View>
      ) : (
        <T variant="caption">Ödeme yapılabilecek başka üye yok.</T>
      )}
      <Field label="Tutar (ak)" value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d.]/g, ''))} keyboardType="number-pad" placeholder="ör. 500" testID="payout-amount" />
      <Field label="Açıklama" value={reason} onChangeText={setReason} maxLength={120} placeholder="ör. Haftalık maaş" testID="payout-reason" />
      <Button title="Öde" variant="outline" onPress={submit} loading={busy} disabled={!members.length} testID="payout-submit" />
    </Card>
  )
}
