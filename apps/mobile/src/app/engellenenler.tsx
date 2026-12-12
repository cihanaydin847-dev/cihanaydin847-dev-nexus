import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import type { BlockedPlayerDto } from '@hanedan/shared'
import { Emblem } from '@/components/Emblem'
import { Banner, Button, Card, Divider, EmptyState, ErrorState, Field, Loading, Screen, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { space } from '@/theme'

export default function Blocks() {
  const list = useApi<BlockedPlayerDto[]>('/chat/blocks')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  if (list.loading && !list.data) return <Loading />
  if (list.error && !list.data) return <ErrorState message={list.error} onRetry={list.reload} />

  async function block() {
    setBusy('add')
    setErr(null)
    try {
      list.setData(await api.post<BlockedPlayerDto[]>('/chat/blocks', { username: name }))
      setName('')
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  async function unblock(id: string) {
    setBusy(id)
    try {
      list.setData(await api.del<BlockedPlayerDto[]>(`/chat/blocks/${id}`))
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Screen edges={['bottom']} testID="blocks-screen">
      <T variant="caption">Engellediğin oyuncu sana özel mesaj gönderemez; onun genel, hanedan ve şirket sohbetindeki mesajlarını görmezsin.</T>
      <Card>
        <View style={{ gap: space.sm }}>
          <Field label="Oyuncu adı" value={name} onChangeText={setName} autoCapitalize="none" testID="block-username" />
          {err ? <Banner text={err} testID="block-error" /> : null}
          <Button title="Engelle" variant="danger" onPress={block} loading={busy === 'add'} disabled={name.trim().length < 3} testID="block-submit" />
        </View>
      </Card>
      <Card testID="blocked-list">
        {list.data?.length ? (
          list.data.map((b, i) => (
            <View key={b.player.id}>
              {i > 0 ? <Divider /> : null}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 6 }}>
                <Emblem index={b.player.avatar} size={36} />
                <View style={{ flex: 1 }}>
                  <Button title={b.player.username} variant="ghost" onPress={() => router.push(`/oyuncu/${b.player.id}`)} />
                </View>
                <Button title="Kaldır" variant="outline" onPress={() => unblock(b.player.id)} loading={busy === b.player.id} testID="unblock" />
              </View>
            </View>
          ))
        ) : (
          <EmptyState icon="account-cancel-outline" title="Engellediğin kimse yok" />
        )}
      </Card>
    </Screen>
  )
}
