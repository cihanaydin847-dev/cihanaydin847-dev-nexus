import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import type { PlayerProfileDto } from '@hanedan/shared'
import { ProfileCard } from '@/components/ProfileCard'
import { Banner, Button, ErrorState, Loading, Screen } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { useRealtimeEvent } from '@/lib/realtime'
import { useSession } from '@/lib/session'
import { useApi } from '@/lib/useApi'
import { space } from '@/theme'

export default function PlayerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { data, setData, error, loading, refreshing, reload } = useApi<PlayerProfileDto>(id ? `/players/${encodeURIComponent(id)}` : null)
  const { profile: me } = useSession()
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  // Çevrimiçi durumu canlı güncellenir
  useRealtimeEvent('player:online', (p) => p.playerId === id && setData((d) => (d ? { ...d, online: true } : d)))
  useRealtimeEvent('player:offline', (p) => p.playerId === id && setData((d) => (d ? { ...d, online: false } : d)))
  if (loading && !data) return <Screen edges={['bottom']} scroll={false}><Loading /></Screen>
  if (error && !data) return <Screen edges={['bottom']} scroll={false}><ErrorState message={error} onRetry={reload} /></Screen>
  if (!data) return null
  return (
    <Screen edges={['bottom']} refreshing={refreshing} onRefresh={reload} testID="player-screen">
      <ProfileCard p={data} />
      {me && me.id !== data.id ? (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}>
            <Button title="Mesaj gönder" icon="message-text-outline" onPress={() => router.push(`/sohbet/dm:${data.id}`)} testID="send-message" />
          </View>
          <View style={{ flex: 1 }}>
            <Button title="Engelle" variant="outline" icon="account-cancel-outline" loading={busy} testID="block-player" onPress={async () => {
              if (!(await confirm('Oyuncuyu engelle', `${data.username} sana özel mesaj gönderemeyecek ve mesajlarını görmeyeceksin.`, 'Engelle'))) return
              setBusy(true)
              try {
                await api.post('/chat/blocks', { username: data.username })
                setMsg({ ok: true, text: `${data.username} engellendi. Engellenenler listesinden kaldırabilirsin.` })
              } catch (e) {
                setMsg({ ok: false, text: errorMessage(e) })
              } finally {
                setBusy(false)
              }
            }} />
          </View>
        </View>
      ) : null}
      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID="block-result" /> : null}
    </Screen>
  )
}
