import { useLocalSearchParams } from 'expo-router'
import type { PlayerProfileDto } from '@hanedan/shared'
import { ProfileCard } from '@/components/ProfileCard'
import { ErrorState, Loading, Screen } from '@/components/ui'
import { useApi } from '@/lib/useApi'

export default function PlayerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { data, error, loading, refreshing, reload } = useApi<PlayerProfileDto>(id ? `/players/${encodeURIComponent(id)}` : null)
  if (loading && !data) return <Screen edges={['bottom']} scroll={false}><Loading /></Screen>
  if (error && !data) return <Screen edges={['bottom']} scroll={false}><ErrorState message={error} onRetry={reload} /></Screen>
  if (!data) return null
  return (
    <Screen edges={['bottom']} refreshing={refreshing} onRefresh={reload} testID="player-screen">
      <ProfileCard p={data} />
    </Screen>
  )
}
