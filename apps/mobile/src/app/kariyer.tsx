import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { REVIEW_MIN_CONTRACT_HOURS, SALARY_PERIOD_HOURS, MAX_MISSED_PAYMENTS, type ContractDto, type MyCareerDto } from '@hanedan/shared'
import { ContractSummary, MyApplicationCard } from '@/components/Career'
import { Choice, NavRow } from '@/components/Dynasty'
import { Banner, Button, Card, Divider, EmptyState, ErrorState, Field, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { formatRelative } from '@/lib/format'
import { useSession } from '@/lib/session'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { colors, space } from '@/theme'

export default function CareerHub() {
  const { data, error, loading, refreshing, reload } = useApi<MyCareerDto>('/careers/me')
  const { reload: reloadSession } = useSession()
  const [actionError, setActionError] = useState<string | null>(null)
  const [resigning, setResigning] = useState(false)
  useRefreshOnFocus(reload, !!data)

  if (loading && !data) return <Loading />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null
  const refresh = () => {
    void reload()
    void reloadSession()
  }

  async function resign(c: ContractDto) {
    const ok = await confirm('İstifa et', `${c.employer.name} ile sözleşmen sona erecek. İçinde bulunduğun dönemin geçen süresine ait maaş orantılı olarak ödenir.`, 'İstifa et')
    if (!ok) return
    setResigning(true)
    setActionError(null)
    try {
      await api.post(`/careers/contracts/${c.id}/resign`, {})
      refresh()
    } catch (e) {
      setActionError(errorMessage(e))
    } finally {
      setResigning(false)
    }
  }

  const openApps = data.applications.filter((a) => a.status === 'PENDING' || a.status === 'OFFERED')
  const pastApps = data.applications.filter((a) => a.status !== 'PENDING' && a.status !== 'OFFERED').slice(0, 5)
  const reviewable = data.history.filter((c) => c.canReview)

  return (
    <Screen edges={['bottom']} testID="career-screen" refreshing={refreshing} onRefresh={refresh}>
      {actionError ? <Banner text={actionError} /> : null}
      {data.contract ? (
        <Card gold testID="current-job">
          <T variant="label">Şu anki işin</T>
          <ContractSummary c={data.contract} />
          {data.contract.missedPayments > 0 ? (
            <Banner text={`İşveren son ${data.contract.missedPayments} dönem maaşını ödeyemedi. Art arda ${MAX_MISSED_PAYMENTS} dönem ödenmezse sözleşme kendiliğinden sona erer.`} />
          ) : null}
          {data.contract.canReview ? <ReviewForm contract={data.contract} onDone={refresh} /> : null}
          <Button title="İstifa et" variant="danger" onPress={() => resign(data.contract!)} loading={resigning} testID="resign" />
        </Card>
      ) : (
        <Card testID="no-job">
          <EmptyState icon="briefcase-search-outline" title="Şu an bir işin yok" text="Oyuncuların ve hanedanların açtığı iş ilanlarına başvur; teklif alırsan kabul ettiğin anda sözleşmen başlar." />
          <Button title="İş ilanlarına göz at" onPress={() => router.push('/is-ilanlari')} testID="go-listings" />
        </Card>
      )}
      <T variant="caption">
        Maaş her {SALARY_PERIOD_HOURS} saatte bir işverenin hesabından senin hesabına çift taraflı defterle ödenir. İşverenin bakiyesi yetmezse ödeme yapılmaz, alacak olarak kaydedilir; para yoktan yaratılmaz.
      </T>

      <Card>
        <NavRow icon="briefcase-search-outline" title="İş ilanları" text="Açık pozisyonlar, maaşlar ve işveren puanları" onPress={() => router.push('/is-ilanlari')} testID="nav-listings" />
        <Divider />
        <NavRow icon="account-tie-outline" title="İşveren paneli" text="İlan aç, başvuruları değerlendir, çalışanlarını yönet" onPress={() => router.push('/isveren')} testID="nav-employer" />
      </Card>

      {data.events.length ? (
        <>
          <SectionHeader title="Sözleşme hareketleri" />
          <Card testID="career-events">
            {data.events.map((e, i) => (
              <View key={e.id}>
                {i > 0 ? <Divider /> : null}
                <T variant="body" style={{ fontSize: 14 }}>
                  {e.text}
                </T>
                <T variant="caption">{formatRelative(e.createdAt)}</T>
              </View>
            ))}
          </Card>
        </>
      ) : null}

      <SectionHeader title="Başvurularım" />
      {openApps.length ? (
        <Card>
          {openApps.map((a) => (
            <MyApplicationCard key={a.id} a={a} onDone={refresh} />
          ))}
        </Card>
      ) : (
        <T variant="caption">Açık başvurun yok.</T>
      )}
      {pastApps.length ? (
        <Card>
          {pastApps.map((a) => (
            <MyApplicationCard key={a.id} a={a} onDone={refresh} />
          ))}
        </Card>
      ) : null}

      {reviewable.length ? (
        <>
          <SectionHeader title="Eski işverenlerini değerlendir" />
          {reviewable.map((c) => (
            <Card key={c.id}>
              <T variant="heading">
                {c.title} · {c.employer.name}
              </T>
              <ReviewForm contract={c} onDone={refresh} />
            </Card>
          ))}
        </>
      ) : null}

      <SectionHeader title="Kariyer geçmişi" />
      {data.history.length ? (
        data.history.map((c) => (
          <Card key={c.id} testID="history-contract">
            <ContractSummary c={c} />
          </Card>
        ))
      ) : (
        <T variant="caption">Henüz tamamlanmış bir sözleşmen yok.</T>
      )}
    </Screen>
  )
}

const RATING_OPTIONS = ['1', '2', '3', '4', '5'].map((v) => ({ value: v, label: '★'.repeat(Number(v)) }))

function ReviewForm({ contract, onDone }: { contract: ContractDto; onDone: () => void }) {
  const [rating, setRating] = useState('5')
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit() {
    setBusy(true)
    setError(null)
    try {
      await api.post(`/careers/contracts/${contract.id}/review`, { rating: Number(rating), comment: comment.trim() })
      onDone()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <View style={{ gap: space.sm }} testID="review-form">
      <T variant="label" style={{ color: colors.textSecondary }}>
        İşvereni değerlendir (en az {REVIEW_MIN_CONTRACT_HOURS} saat çalıştıktan sonra, sözleşme başına bir kez)
      </T>
      <Choice options={RATING_OPTIONS} value={rating} onChange={setRating} testIDPrefix="rating" />
      <Field label="Yorum (isteğe bağlı)" value={comment} onChangeText={setComment} maxLength={280} testID="review-comment" />
      {error ? <Banner text={error} /> : null}
      <Button title="Değerlendirmeyi gönder" variant="outline" onPress={submit} loading={busy} testID="review-submit" />
    </View>
  )
}
