import { router } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { KeyboardAvoidingView, Platform, View } from 'react-native'
import { DAILY_TRANSFER_LIMIT, REFUND_WINDOW_DAYS, formatAkce, formatRate, taxOf, type BankOverviewDto, type RecipientDto, type TransferResultDto } from '@hanedan/shared'
import { Emblem } from '@/components/Emblem'
import { Banner, Button, Card, Divider, ErrorState, Field, Loading, Row, Screen, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { parseAmount } from '@/lib/format'
import { useSession } from '@/lib/session'
import { useApi } from '@/lib/useApi'
import { colors, space } from '@/theme'

export default function TransferScreen() {
  const bank = useApi<BankOverviewDto>('/bank/overview')
  const { reload: reloadSession } = useSession()
  const [to, setTo] = useState('')
  const [recipient, setRecipient] = useState<RecipientDto | null>(null)
  const [lookupError, setLookupError] = useState<string | null>(null)
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<TransferResultDto | null>(null)
  // Aynı form gönderimi için aynı anahtar: ağ tekrarında para iki kez çekilmez
  const key = useRef(newIdempotencyKey())

  // Alıcıyı yazarken sunucudan doğrula (yanlış kişiye para gitmesin)
  useEffect(() => {
    setRecipient(null)
    setLookupError(null)
    const q = to.trim()
    if (q.length < 3) return
    let alive = true
    const t = setTimeout(() => {
      api
        .get<RecipientDto>(`/bank/recipient?to=${encodeURIComponent(q)}`)
        .then((r) => alive && setRecipient(r))
        .catch((e) => alive && setLookupError(errorMessage(e)))
    }, 350)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [to])

  if (bank.loading && !bank.data) return <Loading />
  if (bank.error && !bank.data) return <ErrorState message={bank.error} onRetry={bank.reload} />
  const b = bank.data!
  const n = parseAmount(amount)
  const tax = n ? taxOf(n, b.tax.transferTaxBps) : 0n
  const total = n ? BigInt(n) + tax : 0n

  async function submit() {
    if (!recipient) return setError(lookupError ?? 'Geçerli bir alıcı girin')
    if (!n || n < 1) return setError('Geçerli bir tutar girin')
    const ok = await confirm('Transferi onayla', `${recipient.username} adlı oyuncuya ${formatAkce(n)} gönderilecek. Vergi ${formatAkce(tax)}, hesabından çekilecek toplam ${formatAkce(total)}.`, 'Gönder', false)
    if (!ok) return
    setBusy(true)
    setError(null)
    try {
      const r = await api.post<TransferResultDto>('/bank/transfers', { to: recipient.accountNumber, amount: n, description: description.trim(), idempotencyKey: key.current })
      key.current = newIdempotencyKey()
      setDone(r)
      void bank.reload()
      void reloadSession()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <Screen edges={['bottom']} testID="transfer-done">
        <Card gold>
          <T variant="heading">Transfer tamamlandı</T>
          <Row label="Alıcı" value={done.to.username} />
          <Row label="Gönderilen" value={formatAkce(done.amount)} testID="done-amount" />
          <Row label="Vergi" value={formatAkce(done.tax)} />
          <Row label="Toplam çekilen" value={formatAkce(done.total)} />
          <Divider />
          <Row label="Yeni bakiye" value={formatAkce(done.balance)} testID="done-balance" />
        </Card>
        <Button title="İşlem ayrıntısı" variant="outline" onPress={() => router.replace(`/islem/${done.transactionId}`)} />
        <Button
          title="Yeni transfer"
          variant="ghost"
          onPress={() => {
            setDone(null)
            setAmount('')
            setDescription('')
          }}
        />
      </Screen>
    )
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['bottom']} testID="transfer-screen">
        <Card>
          <Row label="Ana hesap bakiyesi" value={formatAkce(b.main.balance)} />
          <Row label="Bugün kalan transfer hakkı" value={formatAkce(b.dailyTransferLeft)} testID="daily-left" />
        </Card>
        <Card>
          <View style={{ gap: space.md }}>
            <Field label="Alıcı (oyuncu adı veya HN hesap no.)" value={to} onChangeText={setTo} autoCapitalize="none" maxLength={32} placeholder="ör. Ahmet_Bey" testID="transfer-to" />
            {recipient ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }} testID="recipient-preview">
                <Emblem index={recipient.avatar} size={32} />
                <View>
                  <T variant="heading">{recipient.username}</T>
                  <T variant="caption">{recipient.accountNumber}</T>
                </View>
              </View>
            ) : lookupError ? (
              <T variant="caption" style={{ color: colors.danger }} testID="recipient-error">
                {lookupError}
              </T>
            ) : null}
            <Field label="Tutar (ak)" value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d.]/g, ''))} keyboardType="number-pad" placeholder="ör. 1000" testID="transfer-amount" />
            <Field label="Açıklama (isteğe bağlı)" value={description} onChangeText={setDescription} maxLength={120} placeholder="ör. Kira" testID="transfer-description" />
          </View>
        </Card>
        {n ? (
          <Card testID="transfer-summary">
            <Row label="Alıcıya geçecek" value={formatAkce(n)} />
            <Row label={`Transfer vergisi (${formatRate(b.tax.transferTaxBps)})`} value={formatAkce(tax)} testID="transfer-tax" />
            <Divider />
            <Row label="Hesabından çekilecek" value={formatAkce(total)} testID="transfer-total" />
          </Card>
        ) : null}
        {error ? <Banner text={error} testID="transfer-error" /> : null}
        <Button title="Gönder" icon="send" onPress={submit} loading={busy} disabled={!recipient || !n} testID="transfer-submit" />
        <T variant="caption">
          Günlük transfer sınırı {formatAkce(DAILY_TRANSFER_LIMIT)} (vergi dahil). Alıcı, gelen transferi {REFUND_WINDOW_DAYS} gün içinde iade edebilir; kesilen vergi iade edilmez.
        </T>
      </Screen>
    </KeyboardAvoidingView>
  )
}
