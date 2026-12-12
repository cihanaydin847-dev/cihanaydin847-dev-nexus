import { router } from 'expo-router'
import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { CHAT_KIND_INFO, REPORT_REASONS, REPORT_REASON_INFO, type ChatChannelDto, type ChatMessageDto, type ReportReason } from '@hanedan/shared'
import { Emblem } from './Emblem'
import { Choice } from './Dynasty'
import { Badge, Banner, Button, Icon, T, type IconName } from './ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { formatRelative } from '@/lib/format'
import { colors, radius, space } from '@/theme'

export function OnlineDot({ online, size = 10 }: { online: boolean; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: online ? colors.success : colors.textMuted }} accessibilityLabel={online ? 'Çevrimiçi' : 'Çevrimdışı'} />
}

export function ChannelRow({ c }: { c: ChatChannelDto }) {
  return (
    <Pressable onPress={() => router.push(`/sohbet/${c.key}`)} style={s.row} accessibilityRole="button" testID={`channel-${c.kind}`}>
      {c.peer ? (
        <View>
          <Emblem index={c.peer.avatar} size={40} />
          <View style={s.dot}>
            <OnlineDot online={c.peer.online} />
          </View>
        </View>
      ) : (
        <View style={s.icon}>
          <Icon name={CHAT_KIND_INFO[c.kind].icon as IconName} size={20} color={colors.gold} />
        </View>
      )}
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="heading" numberOfLines={1}>
          {c.title}
        </T>
        <T variant="caption" numberOfLines={1}>
          {c.lastMessage ? `${c.lastMessage.sender}: ${c.lastMessage.body}` : c.subtitle}
        </T>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 4 }}>
        {c.lastMessage ? <T variant="caption">{formatRelative(c.lastMessage.createdAt)}</T> : null}
        {c.unread ? <Badge text={c.unread >= 99 ? '99+' : String(c.unread)} tone="crimson" /> : null}
      </View>
    </Pressable>
  )
}

/** Mesaj balonu. Dokununca işlemler açılır: kendi mesajında sil, başkasınınkinde şikâyet et / profili gör. */
export function MessageBubble({ m, onHidden }: { m: ChatMessageDto; onHidden: (id: string, reason: 'DELETED' | 'REPORTED') => void }) {
  const [open, setOpen] = useState(false)
  const [reporting, setReporting] = useState(false)
  const [reason, setReason] = useState<ReportReason>('ABUSE')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  async function remove() {
    if (!(await confirm('Mesajı sil', 'Mesaj herkes için "silindi" olarak görünecek.', 'Sil'))) return
    setBusy(true)
    try {
      await api.del(`/chat/messages/${m.id}`)
      onHidden(m.id, 'DELETED')
      setOpen(false)
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(false)
    }
  }
  async function report() {
    setBusy(true)
    try {
      const r = await api.post<{ hidden: boolean }>(`/chat/messages/${m.id}/report`, { reason })
      if (r.hidden) onHidden(m.id, 'REPORTED')
      setMsg({ ok: true, text: 'Şikâyetiniz kaydedildi.' })
      setReporting(false)
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(false)
    }
  }

  const hidden = m.hidden
  return (
    <View style={[s.msgWrap, m.mine ? { alignItems: 'flex-end' } : { alignItems: 'flex-start' }]} testID="chat-message">
      {!m.mine ? (
        <T variant="caption" style={{ marginLeft: 4 }}>
          {m.sender.username}
        </T>
      ) : null}
      <Pressable onPress={() => !hidden && setOpen((o) => !o)} style={[s.bubble, m.mine ? s.mine : s.theirs]} accessibilityRole="button" testID={m.mine ? 'my-message' : 'their-message'}>
        {hidden ? (
          <T variant="caption" style={{ fontStyle: 'italic' }}>
            {hidden === 'DELETED' ? 'Bu mesaj silindi.' : 'Bu mesaj şikâyetler nedeniyle gizlendi.'}
          </T>
        ) : (
          <T variant="body" testID="message-body">
            {m.body}
          </T>
        )}
        <T variant="caption" style={{ fontSize: 10, alignSelf: 'flex-end' }}>
          {new Date(m.createdAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}
        </T>
      </Pressable>
      {open ? (
        <View style={s.actions}>
          {m.mine ? (
            <Button title="Sil" variant="ghost" icon="delete-outline" onPress={remove} loading={busy} testID="message-delete" />
          ) : (
            <>
              <Button title="Profili gör" variant="ghost" icon="account-outline" onPress={() => router.push(`/oyuncu/${m.sender.id}`)} />
              <Button title="Şikâyet et" variant="ghost" icon="flag-outline" onPress={() => setReporting((r) => !r)} testID="message-report" />
            </>
          )}
        </View>
      ) : null}
      {reporting ? (
        <View style={s.report} testID="report-form">
          <Choice options={REPORT_REASONS.map((r) => ({ value: r, label: REPORT_REASON_INFO[r] }))} value={reason} onChange={setReason} testIDPrefix="report-reason" />
          <T variant="caption">Şikâyetler kaydedilir; birden çok oyuncu şikâyet ederse mesaj otomatik gizlenir. Yönetici incelemesi ve itiraz yönetim panelinde (Aşama 12).</T>
          <Button title="Şikâyeti gönder" variant="danger" onPress={report} loading={busy} testID="report-submit" />
        </View>
      ) : null}
      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID={msg.ok ? 'report-ok' : 'message-error'} /> : null}
    </View>
  )
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8 },
  icon: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.goldDim },
  dot: { position: 'absolute', right: -1, bottom: -1, padding: 2, borderRadius: 8, backgroundColor: colors.bg },
  msgWrap: { gap: 2, paddingHorizontal: space.md, paddingVertical: 3 },
  bubble: { maxWidth: '82%', paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md, gap: 2 },
  mine: { backgroundColor: colors.goldDim, borderBottomRightRadius: 4 },
  theirs: { backgroundColor: colors.surfaceHigh, borderBottomLeftRadius: 4 },
  actions: { flexDirection: 'row', gap: space.xs },
  report: { gap: space.sm, alignSelf: 'stretch', padding: space.md, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
})
