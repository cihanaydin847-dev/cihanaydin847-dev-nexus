import { router } from 'expo-router'
import type { LoanRequestDto } from '@hanedan/shared'
import { RequestRow } from '@/components/Loans'
import { Card, EmptyState, ErrorState, Loading, Screen } from '@/components/ui'
import { useSession } from '@/lib/session'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'

export default function LoanRequests() {
  const { data, error, loading, refreshing, reload } = useApi<LoanRequestDto[]>('/loans/requests?limit=50')
  const { profile } = useSession()
  useRefreshOnFocus(reload, !!data)
  if (loading && !data) return <Loading />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />
  return (
    <Screen edges={['bottom']} testID="loan-requests-screen" refreshing={refreshing} onRefresh={reload}>
      {data?.length ? (
        <Card>
          {data.map((r) => (
            <RequestRow key={r.id} r={r} onOffer={r.borrower.id === profile?.id ? undefined : () => router.push(`/kredi-teklif?requestId=${r.id}`)} />
          ))}
        </Card>
      ) : (
        <EmptyState icon="clipboard-text-off-outline" title="Açık kredi talebi yok" text="Kredi talepleri yalnızca gerçek oyuncular tarafından açılır." />
      )}
    </Screen>
  )
}
