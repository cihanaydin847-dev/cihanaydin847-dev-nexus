import { Stack, router, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { FlatList, KeyboardAvoidingView, Platform, StyleSheet, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { CHAT_MESSAGE_MAX, type ChatChannelDto, type ChatInfoDto, type ChatMessageDto } from '@hanedan/shared'
import { MessageBubble, OnlineDot } from '@/components/Chat'
import { Banner, Button, ErrorState, Icon, Loading, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { newIdempotencyKey } from '@/lib/confirm'
import { useRealtime, useRealtimeEvent } from '@/lib/realtime'
import { useSession } from '@/lib/session'
import { colors, fonts, radius, space } from '@/theme'

function merge(list: ChatMessageDto[], add: ChatMessageDto[]) {
  const m = new Map(list.map((x) => [x.id, x]))
  for (const a of add) m.set(a.id, a)
  return [...m.values()].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1))
}

export default function ChatScreen() {
  const { key } = useLocalSearchParams<{ key: string }>()
  const rt = useRealtime()
  const { profile } = useSession()
  // Genel sohbet yayını herkese tek seferde gider; "benim mi" bilgisi istemcide oyuncu kimliğiyle hesaplanır
  const own = useCallback((list: ChatMessageDto[]) => list.map((m) => ({ ...m, mine: m.sender.id === profile?.id })), [profile?.id])
  const [channel, setChannel] = useState<ChatChannelDto | null>(null)
  const [messages, setMessages] = useState<ChatMessageDto[]>([])
  const [blocked, setBlocked] = useState<string[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [olderBusy, setOlderBusy] = useState(false)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const lastRead = useRef<string | null>(null)
  const wasOnline = useRef(rt.status === 'online')
  const path = `/chat/${key}`

  const markRead = useCallback(
    (list: ChatMessageDto[]) => {
      const last = list[list.length - 1]
      if (!last || last.id === lastRead.current) return
      lastRead.current = last.id
      void api
        .post(`${path}/read`, { lastId: last.id })
        .then(() => rt.refreshCounts())
        .catch(() => {})
    },
    [path, rt],
  )

  const load = useCallback(async () => {
    setError(null)
    try {
      const r = await api.get<ChatInfoDto>(`${path}/messages`)
      setChannel(r.channel)
      setBlocked(r.blocked)
      setHasMore(r.hasMore)
      setMessages(own(r.messages))
      markRead(r.messages)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setLoading(false)
    }
  }, [path, markRead, own])

  useEffect(() => {
    void load()
  }, [load])

  // Yeniden bağlanınca kaçırılan mesajları getir
  useEffect(() => {
    if (rt.status === 'online' && !wasOnline.current && messages.length) {
      const last = messages[messages.length - 1]!
      void api
        .get<ChatInfoDto>(`${path}/messages?after=${last.id}&limit=100`)
        .then((r) => setMessages((m) => {
          const next = merge(m, own(r.messages))
          markRead(next)
          return next
        }))
        .catch(() => {})
    }
    wasOnline.current = rt.status === 'online'
  }, [rt.status, messages, path, markRead, own])

  useRealtimeEvent('chat:new_message', (p) => {
    if (p.message.channel !== key || blocked.includes(p.message.sender.id)) return
    setMessages((m) => {
      const next = merge(m, own([p.message]))
      markRead(next)
      return next
    })
  })
  useRealtimeEvent('chat:message_hidden', (p) => {
    if (p.channel === key) setMessages((m) => m.map((x) => (x.id === p.id ? { ...x, hidden: p.reason, body: '' } : x)))
  })

  async function older() {
    const first = messages[0]
    if (!first || olderBusy) return
    setOlderBusy(true)
    try {
      const r = await api.get<ChatInfoDto>(`${path}/messages?before=${first.id}`)
      setMessages((m) => merge(m, own(r.messages)))
      setHasMore(r.hasMore)
    } catch {
      // Sessizce geç: kullanıcı tekrar kaydırınca denenir
    } finally {
      setOlderBusy(false)
    }
  }

  const clientId = useRef(newIdempotencyKey())
  async function send() {
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    setSendError(null)
    try {
      const m = await api.post<ChatMessageDto>(`${path}/messages`, { body, clientId: clientId.current })
      clientId.current = newIdempotencyKey()
      setText('')
      setMessages((list) => merge(list, own([m])))
      lastRead.current = m.id
    } catch (e) {
      // Aynı clientId ile tekrar denenirse mesaj iki kez kaydedilmez
      setSendError(errorMessage(e))
    } finally {
      setSending(false)
    }
  }

  const hide = (id: string, reason: 'DELETED' | 'REPORTED') => setMessages((m) => m.map((x) => (x.id === id ? { ...x, hidden: reason, body: '' } : x)))
  const reversed = [...messages].reverse()

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['bottom']} testID="chat-screen">
      <Stack.Screen options={{ title: channel?.title ?? 'Sohbet' }} />
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
          <View style={s.head}>
            {channel?.peer ? <OnlineDot online={channel.peer.online} /> : null}
            <T variant="caption" style={{ flex: 1 }} numberOfLines={1} testID="chat-subtitle">
              {channel?.peer ? `${channel.peer.online ? 'Çevrimiçi' : 'Çevrimdışı'} · ${channel.subtitle}` : channel?.subtitle}
            </T>
            {channel?.peer ? <Button title="Profil" variant="ghost" onPress={() => router.push(`/oyuncu/${channel.peer!.id}`)} /> : null}
          </View>
          <FlatList
            data={reversed}
            inverted
            keyExtractor={(m) => m.id}
            renderItem={({ item }) => <MessageBubble m={item} onHidden={hide} />}
            onEndReached={() => hasMore && void older()}
            onEndReachedThreshold={0.3}
            contentContainerStyle={{ paddingVertical: space.sm, flexGrow: 1 }}
            ListEmptyComponent={
              <View style={{ transform: [{ scaleY: -1 }], alignItems: 'center', padding: space.xl, gap: space.sm }}>
                <Icon name="message-text-outline" size={32} color={colors.textMuted} />
                <T variant="caption">Henüz mesaj yok. İlk mesajı sen yaz.</T>
              </View>
            }
            testID="chat-list"
          />
          {sendError ? <Banner text={sendError} testID="chat-error" /> : null}
          {channel?.canPost === false ? (
            <View style={s.inputBar}>
              <T variant="caption" testID="chat-readonly">{channel.subtitle}</T>
            </View>
          ) : (
            <View style={s.inputBar}>
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder="Mesaj yaz…"
                placeholderTextColor={colors.textMuted}
                maxLength={CHAT_MESSAGE_MAX}
                multiline
                style={s.input}
                testID="chat-input"
                onSubmitEditing={send}
              />
              <Button title="Gönder" icon="send" onPress={send} loading={sending} disabled={!text.trim()} testID="chat-send" />
            </View>
          )}
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  )
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: colors.border },
  inputBar: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm, padding: space.md, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface },
  input: { flex: 1, maxHeight: 120, minHeight: 44, color: colors.text, fontFamily: fonts.regular, fontSize: 15, paddingHorizontal: space.md, paddingVertical: 10, borderRadius: radius.md, backgroundColor: colors.surfaceHigh },
})
