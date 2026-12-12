import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { MAX_ACTIVE_EMPLOYEES_PER_EMPLOYER, MAX_OPEN_LISTINGS_PER_EMPLOYER, formatAkce, salarySchema, type ContractDto, type EmployerDashboardDto } from '@hanedan/shared'
import { ListingRow, occName } from '@/components/Career'
import { Emblem } from '@/components/Emblem'
import { Banner, Button, Card, Divider, EmptyState, ErrorState, Field, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { formatDate, formatRemaining } from '@/lib/format'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { colors, space } from '@/theme'

export default function EmployerPanel() {
  const { data, error, loading, refreshing, reload } = useApi<EmployerDashboardDto>('/careers/employer')
  useRefreshOnFocus(reload, !!data)
  if (loading && !data) return <Loading />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null

  return (
    <Screen edges={['bottom']} testID="employer-screen" refreshing={refreshing} onRefresh={reload}>
      <Card gold>
        <T variant="heading">İşveren olarak</T>
        {data.employers.map((e) => (
          <T key={e.id} variant="body" style={{ fontSize: 14 }}>
            • {e.name}
            {e.type === 'DYNASTY' ? ' (hanedan kasasından maaş öder)' : ' (kendi hesabından maaş öder)'}
          </T>
        ))}
        <T variant="caption">
          Maaşlar her gün işverenin hesabından otomatik ödenir. Bakiye yetmezse borç birikir ve art arda 3 dönem ödenemezse sözleşme sona erer. İşveren başına en fazla {MAX_OPEN_LISTINGS_PER_EMPLOYER} açık ilan ve {MAX_ACTIVE_EMPLOYEES_PER_EMPLOYER} çalışan.
        </T>
        <Button title="Yeni iş ilanı aç" icon="plus" onPress={() => router.push('/ilan-olustur')} testID="new-listing" />
      </Card>

      <SectionHeader title="İlanlarım" />
      <Card>
        {data.listings.length ? (
          data.listings.map((l, i) => (
            <View key={l.id}>
              {i > 0 ? <Divider /> : null}
              <ListingRow l={l} onPress={() => router.push(`/ilan-yonet/${l.id}`)} />
            </View>
          ))
        ) : (
          <EmptyState icon="file-document-outline" title="Henüz ilan açmadın" text="Bir ilan aç; başvuran oyuncuları değerlendirip iş teklif edebilirsin." />
        )}
      </Card>

      <SectionHeader title={`Çalışanlar (${data.employees.length})`} />
      {data.employees.length ? (
        data.employees.map((c) => <EmployeeCard key={c.id} c={c} onDone={reload} />)
      ) : (
        <T variant="caption">Şu an çalışanın yok.</T>
      )}
    </Screen>
  )
}

function EmployeeCard({ c, onDone }: { c: ContractDto; onDone: () => void }) {
  const [mode, setMode] = useState<'none' | 'promote' | 'fire'>('none')
  const [title, setTitle] = useState(c.title)
  const [salary, setSalary] = useState(c.dailySalary)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function promote() {
    const s = salarySchema.safeParse(Number(salary))
    if (!s.success) return setError(s.error.issues[0]?.message ?? 'Geçersiz maaş')
    setBusy(true)
    setError(null)
    try {
      const body: Record<string, unknown> = {}
      if (title.trim() !== c.title) body.title = title.trim()
      if (String(s.data) !== c.dailySalary) body.dailySalary = s.data
      await api.post(`/careers/contracts/${c.id}/promote`, body)
      setMode('none')
      onDone()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  async function fire() {
    if (reason.trim().length < 3) return setError('Gerekçe en az 3 karakter olmalı')
    const ok = await confirm('İşten çıkar', `${c.employee.username} işten çıkarılacak. İçinde bulunulan dönemin geçen süresine ait maaş ve birikmiş borç hesabından ödenir.`, 'İşten çıkar')
    if (!ok) return
    setBusy(true)
    setError(null)
    try {
      await api.post(`/careers/contracts/${c.id}/fire`, { reason: reason.trim() })
      onDone()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card testID="employee-card">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <Emblem index={c.employee.avatar} size={36} />
        <View style={{ flex: 1 }}>
          <T variant="heading">{c.employee.username}</T>
          <T variant="caption">
            {c.title} · {occName(c.occupation)} · {c.employer.name}
          </T>
        </View>
      </View>
      <Row label="Günlük maaş" value={formatAkce(c.dailySalary)} />
      <Row label="İşe başlama" value={formatDate(c.startedAt)} />
      {c.nextPayAt ? <Row label="Sonraki ödeme" value={formatRemaining(new Date(c.nextPayAt).getTime() - Date.now())} /> : null}
      {c.owed !== '0' ? <Row label="Ödenmemiş maaş borcu" value={<T variant="body" style={{ color: colors.danger }}>{formatAkce(c.owed)}</T>} /> : null}
      {error ? <Banner text={error} /> : null}
      {c.canManage ? (
        mode === 'promote' ? (
          <>
            <Field label="Pozisyon" value={title} onChangeText={setTitle} maxLength={60} testID="promote-title" />
            <Field label="Günlük maaş (ak) — yalnızca artırılabilir" value={salary} onChangeText={(v) => setSalary(v.replace(/\D/g, ''))} keyboardType="number-pad" testID="promote-salary" />
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button title="Kaydet" onPress={promote} loading={busy} style={{ flex: 1 }} testID="promote-submit" />
              <Button title="Vazgeç" variant="ghost" onPress={() => setMode('none')} style={{ flex: 1 }} />
            </View>
          </>
        ) : mode === 'fire' ? (
          <>
            <Field label="Gerekçe" value={reason} onChangeText={setReason} maxLength={280} placeholder="ör. Görevini yerine getirmedi" testID="fire-reason" />
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button title="İşten çıkar" variant="danger" onPress={fire} loading={busy} style={{ flex: 1 }} testID="fire-submit" />
              <Button title="Vazgeç" variant="ghost" onPress={() => setMode('none')} style={{ flex: 1 }} />
            </View>
          </>
        ) : (
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button title="Terfi / zam" variant="outline" onPress={() => setMode('promote')} style={{ flex: 1 }} testID="promote" />
            <Button title="İşten çıkar" variant="ghost" onPress={() => setMode('fire')} style={{ flex: 1 }} testID="fire" />
          </View>
        )
      ) : null}
    </Card>
  )
}
