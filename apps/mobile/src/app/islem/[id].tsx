import { useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { type TransactionDetailDto } from '@hanedan/shared'
import { Badge, Banner, Button, Card, Divider, ErrorState, Field, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { formatAkce, formatDateTime, signedAkce } from '@/lib/format'
import { useSession } from '@/lib/session'
import { useApi } from '@/lib/useApi'
import { colors } from '@/theme'

const TYPE: Record<string, string> = {
  TRANSFER: 'Transfer', REVERSAL: 'İade', SALARY: 'Maaş', LOAN_DISBURSEMENT: 'Kredi', LOAN_REPAYMENT: 'Kredi geri ödemesi', COMPANY_FOUNDING: 'Şirket kuruluşu', COMPANY_DEPOSIT: 'Şirkete sermaye', SHARE_TRADE: 'Hisse alım satımı', DIVIDEND: 'Kâr payı', COMPANY_SALE: 'Ürün / hizmet satışı', TRADE_PAYMENT: 'Sözleşme ödemesi', COMPANY_LIQUIDATION: 'Tasfiye payı', SAVINGS_DEPOSIT: 'Birikime yatırma',
  SAVINGS_WITHDRAWAL: 'Birikimden çekme', STARTING_GRANT: 'Başlangıç sermayesi', DYNASTY_FOUNDING_FEE: 'Hanedan kuruluş harcı', DYNASTY_DEPOSIT: 'Hanedan kasasına bağış',
  DYNASTY_PAYOUT: 'Hanedan kasasından ödeme', DYNASTY_BONUS: 'Hanedan katılım primi', DYNASTY_DISSOLUTION: 'Hanedan dağılışı', ADMIN_ADJUSTMENT: 'Yönetici düzeltmesi',
}

export default function TransactionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { data: t, error, loading, setData, reload } = useApi<TransactionDetailDto>(`/bank/transactions/${id}`)
  const { reload: reloadSession } = useSession()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (loading && !t) return <Loading />
  if (error && !t) return <ErrorState message={error} onRetry={reload} />
  if (!t) return null

  async function refund() {
    const ok = await confirm('Transferi iade et', `${formatAkce(t!.myAmount)} gönderene geri dönecek. Bu işlem geri alınamaz.`, 'İade et')
    if (!ok) return
    setBusy(true)
    setErr(null)
    try {
      setData(await api.post<TransactionDetailDto>(`/bank/transactions/${t!.id}/refund`, { reason: reason.trim() }))
      void reloadSession()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const incoming = !t.myAmount.startsWith('-')
  return (
    <Screen edges={['bottom']} testID="tx-screen">
      <Card gold>
        <T variant="label">{TYPE[t.type] ?? t.type}</T>
        <T variant="display" style={{ fontSize: 28, color: incoming ? colors.success : colors.danger }} testID="tx-amount">
          {signedAkce(t.myAmount, formatAkce)}
        </T>
        <T variant="body" style={{ fontSize: 14 }}>{t.description}</T>
        <T variant="caption">{formatDateTime(t.createdAt)}</T>
        {t.reversedBy ? <Badge text="İade edildi" tone="muted" /> : null}
        {t.reverses ? <Badge text="Bu bir iade işlemidir" tone="muted" /> : null}
      </Card>
      <SectionHeader title="Defter kayıtları" />
      <Card testID="tx-lines">
        {t.lines.map((l, i) => (
          <View key={`${l.accountNumber}-${i}`}>
            {i > 0 ? <Divider /> : null}
            <Row label={`${l.owner}${l.accountNumber !== '—' ? ` · ${l.accountNumber}` : ''}`} value={signedAkce(l.amount, formatAkce)} />
          </View>
        ))}
        <T variant="caption">Satırların toplamı her zaman sıfırdır (çift taraflı muhasebe).</T>
      </Card>
      {t.canRefund ? (
        <Card testID="refund-card">
          <T variant="heading">Transferi iade et</T>
          <T variant="caption">Yanlışlıkla gelen ya da istemediğin transferi gönderene geri yollayabilirsin{t.refundableUntil ? ` (son gün ${formatDateTime(t.refundableUntil)})` : ''}. Kesilen vergi iade edilmez.</T>
          <Field label="Açıklama (isteğe bağlı)" value={reason} onChangeText={setReason} maxLength={120} testID="refund-reason" />
          {err ? <Banner text={err} /> : null}
          <Button title="İade et" variant="danger" onPress={refund} loading={busy} testID="refund-submit" />
        </Card>
      ) : null}
    </Screen>
  )
}
