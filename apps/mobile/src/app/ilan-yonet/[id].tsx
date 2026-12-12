import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { LISTING_STATUS_INFO, formatAkce, type JobApplicationDto, type JobListingDto } from '@hanedan/shared'
import { ApplicantCard, occName } from '@/components/Career'
import { Badge, Banner, Button, Card, EmptyState, ErrorState, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'

export default function ManageListing() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const listing = useApi<JobListingDto>(`/careers/listings/${id}`)
  const apps = useApi<JobApplicationDto[]>(`/careers/listings/${id}/applications`)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reload = () => {
    void listing.reload()
    void apps.reload()
  }
  useRefreshOnFocus(reload, !!listing.data)

  if ((listing.loading && !listing.data) || (apps.loading && !apps.data)) return <Loading />
  if (listing.error && !listing.data) return <ErrorState message={listing.error} onRetry={reload} />
  if (apps.error && !apps.data) return <ErrorState message={apps.error} onRetry={reload} />
  const l = listing.data!
  const pending = apps.data!.filter((a) => a.status === 'PENDING' || a.status === 'OFFERED')
  const past = apps.data!.filter((a) => a.status !== 'PENDING' && a.status !== 'OFFERED')

  async function close() {
    const ok = await confirm('İlanı kapat', 'İlan yayından kalkacak; bekleyen başvurular ve verilen teklifler düşecek.', 'Kapat')
    if (!ok) return
    setBusy(true)
    setError(null)
    try {
      await api.post(`/careers/listings/${l.id}/close`, {})
      reload()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen edges={['bottom']} testID="manage-listing-screen" refreshing={listing.refreshing || apps.refreshing} onRefresh={reload}>
      <Card gold>
        <T variant="title">{l.title}</T>
        <Badge text={LISTING_STATUS_INFO[l.status]} tone={l.status === 'OPEN' ? 'success' : 'muted'} />
        <Row label="İşveren" value={l.employer.name} />
        <Row label="Meslek" value={occName(l.occupation)} />
        <Row label="Günlük maaş" value={formatAkce(l.dailySalary)} />
        <Row label="Kadro" value={`${l.filled}/${l.openings}`} testID="manage-filled" />
        <Row label="Süre" value={l.durationDays ? `${l.durationDays} gün` : 'Süresiz'} />
        <Button title="İlanı herkesin gördüğü gibi gör" variant="ghost" onPress={() => router.push(`/is-ilani/${l.id}`)} />
      </Card>
      {error ? <Banner text={error} /> : null}

      <SectionHeader title={`Bekleyen başvurular (${pending.length})`} />
      {pending.length ? (
        <Card>
          {pending.map((a) => (
            <ApplicantCard key={a.id} a={a} onDone={reload} />
          ))}
        </Card>
      ) : (
        <EmptyState icon="inbox-outline" title="Bekleyen başvuru yok" text={l.status === 'OPEN' ? 'Oyuncular başvurdukça burada görünür; bildirim de alırsın.' : undefined} />
      )}

      {past.length ? (
        <>
          <SectionHeader title="Sonuçlanan başvurular" />
          <Card>
            {past.map((a) => (
              <ApplicantCard key={a.id} a={a} onDone={reload} />
            ))}
          </Card>
        </>
      ) : null}

      {l.status === 'OPEN' ? <Button title="İlanı kapat" variant="danger" onPress={close} loading={busy} testID="close-listing" /> : null}
    </Screen>
  )
}
