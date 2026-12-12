import { useRef, useState } from 'react'
import { View } from 'react-native'
import { formatAkce, type BankOverviewDto } from '@hanedan/shared'
import { StatementList, useStatement } from '@/components/Statement'
import { Choice } from '@/components/Dynasty'
import { Banner, Button, Card, EmptyState, ErrorState, Field, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { newIdempotencyKey } from '@/lib/confirm'
import { parseAmount } from '@/lib/format'
import { useApi } from '@/lib/useApi'
import { colors, space } from '@/theme'

export default function SavingsScreen() {
  const bank = useApi<BankOverviewDto>('/bank/overview')
  const [dir, setDir] = useState<'deposit' | 'withdraw'>('deposit')
  const [amount, setAmount] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const key = useRef(newIdempotencyKey())

  if (bank.loading && !bank.data) return <Loading />
  if (bank.error && !bank.data) return <ErrorState message={bank.error} onRetry={bank.reload} />
  const b = bank.data!

  async function open() {
    setBusy(true)
    setError(null)
    try {
      bank.setData(await api.post<BankOverviewDto>('/bank/savings', {}))
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  async function move() {
    const n = parseAmount(amount)
    if (!n) return setError('Geçerli bir tutar girin')
    setBusy(true)
    setError(null)
    setOk(null)
    try {
      bank.setData(await api.post<BankOverviewDto>(`/bank/savings/${dir}`, { amount: n, idempotencyKey: key.current }))
      key.current = newIdempotencyKey()
      setAmount('')
      setOk(dir === 'deposit' ? `${formatAkce(n)} birikim hesabına yatırıldı.` : `${formatAkce(n)} ana hesaba çekildi.`)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen edges={['bottom']} testID="savings-screen" refreshing={bank.refreshing} onRefresh={bank.reload}>
      {!b.savings ? (
        <Card>
          <EmptyState icon="piggy-bank-outline" title="Birikim hesabın yok" text="Parayı ana hesabından ayırıp birikimde tutabilirsin. Birikime faiz işlemez: oyunda para yoktan yaratılmaz. Kredi taksitleri ana hesap yetmezse birikimden de tahsil edilir." />
          {error ? <Banner text={error} /> : null}
          <Button title="Birikim hesabı aç" onPress={open} loading={busy} testID="open-savings" />
        </Card>
      ) : (
        <>
          <Card gold>
            <Row label="Birikim hesabı" value={<T variant="heading" style={{ color: colors.goldBright }} testID="savings-screen-balance">{formatAkce(b.savings.balance)}</T>} />
            <Row label="Ana hesap" value={formatAkce(b.main.balance)} testID="savings-main-balance" />
            <T variant="caption">Hesap {b.savings.number}</T>
          </Card>
          <Card>
            <View style={{ gap: space.md }}>
              <Choice options={[{ value: 'deposit' as const, label: 'Para yatır' }, { value: 'withdraw' as const, label: 'Para çek' }]} value={dir} onChange={setDir} testIDPrefix="savings-dir" />
              <Field label="Tutar (ak)" value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d.]/g, ''))} keyboardType="number-pad" testID="savings-amount" />
              {ok ? <Banner tone="success" text={ok} testID="savings-ok" /> : null}
              {error ? <Banner text={error} testID="savings-error" /> : null}
              <Button title={dir === 'deposit' ? 'Birikime yatır' : 'Ana hesaba çek'} onPress={move} loading={busy} testID="savings-submit" />
            </View>
          </Card>
          <SectionHeader title="Birikim hareketleri" />
          <SavingsStatement key={b.savings.balance} />
        </>
      )}
    </Screen>
  )
}

function SavingsStatement() {
  const st = useStatement(20, { kind: 'savings' })
  return <StatementList st={st} />
}
