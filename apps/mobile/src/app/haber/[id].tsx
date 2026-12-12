import { router, useLocalSearchParams } from 'expo-router'
import { useRef, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { ARTICLE_CATEGORY_INFO, ARTICLE_STATUS_INFO, COMMENT_MAX, REACTIONS, REACTION_INFO, type ArticleDto, type CommentDto, type Reaction } from '@hanedan/shared'
import { AppealForm, ReportForm } from '@/components/MediaSports'
import { Badge, Banner, Button, Card, Divider, ErrorState, Field, Icon, Loading, Screen, SectionHeader, T, type IconName } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { formatRelative } from '@/lib/format'
import { useApi, useRefreshOnFocus } from '@/lib/useApi'
import { colors, radius, space } from '@/theme'

export default function ArticleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const a = useApi<ArticleDto>(`/media/articles/${id}`)
  const readable = a.data?.status === 'PUBLISHED' && !a.data.locked
  const comments = useApi<CommentDto[]>(readable ? `/media/articles/${id}/comments` : null)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [reporting, setReporting] = useState(false)
  const [appealing, setAppealing] = useState(false)
  const [rejectNote, setRejectNote] = useState('')
  const [rejecting, setRejecting] = useState(false)
  useRefreshOnFocus(() => Promise.all([a.reload(), comments.reload()]), !!a.data)

  if (a.loading && !a.data) return <Loading />
  if (a.error && !a.data) return <ErrorState message={a.error} onRetry={a.reload} />
  const d = a.data!
  const v = d.viewer

  async function act(name: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(name)
    setMsg(null)
    try {
      const r = await fn()
      if (r && typeof r === 'object' && 'viewer' in r) a.setData(r as ArticleDto)
      else await a.reload()
      if (ok) setMsg({ ok: true, text: ok })
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(null)
    }
  }

  async function react(r: Reaction) {
    try {
      const res = await api.post<{ reactions: ArticleDto['reactions']; myReaction: Reaction | null }>(`/media/articles/${id}/react`, { reaction: d.myReaction === r ? null : r })
      a.setData((x) => (x ? { ...x, reactions: res.reactions, myReaction: res.myReaction } : x))
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    }
  }

  const editorial = v.canPublish && ['SUBMITTED', 'PUBLISHED', 'DRAFT', 'REJECTED'].includes(d.status)

  return (
    <Screen edges={['bottom']} testID="article-screen" refreshing={a.refreshing} onRefresh={() => void Promise.all([a.reload(), comments.reload()])}>
      <View style={{ flexDirection: 'row', gap: space.xs, flexWrap: 'wrap' }}>
        {d.headline ? <Badge text="Manşet" tone="crimson" /> : null}
        <Badge text={ARTICLE_CATEGORY_INFO[d.category]} tone="muted" />
        {d.subscribersOnly ? <Badge text="Abonelere özel" /> : null}
        {d.status !== 'PUBLISHED' ? <Badge text={ARTICLE_STATUS_INFO[d.status]} tone={d.status === 'HIDDEN' || d.status === 'REJECTED' ? 'crimson' : 'muted'} /> : null}
      </View>
      <T variant="title" testID="article-heading">
        {d.title}
      </T>
      <Pressable onPress={() => router.push(`/medya/${d.outlet.id}`)} accessibilityRole="link">
        <T variant="caption">
          <T variant="caption" style={{ color: colors.gold }}>{d.outlet.name}</T> · {d.author.username} · {d.publishedAt ? formatRelative(d.publishedAt) : `taslak ${formatRelative(d.createdAt)}`} · {d.reads} okunma
        </T>
      </Pressable>

      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID={msg.ok ? 'article-ok' : 'article-action-error'} /> : null}
      {d.status === 'REJECTED' && d.rejectNote ? <Banner tone="info" text={`Editör notu: ${d.rejectNote}`} /> : null}
      {d.status === 'HIDDEN' ? (
        <Banner text={d.hiddenReason === 'MODERATOR' ? 'Bu haber moderatör kararıyla gizlendi.' : 'Bu haber okur şikâyetleri nedeniyle moderatör kararına kadar gizlendi.'} testID="article-hidden" />
      ) : null}
      {d.appeal ? <Banner tone="info" text={`İtiraz: ${d.appeal.status === 'PENDING' ? 'inceleniyor' : d.appeal.status === 'ACCEPTED' ? 'kabul edildi' : 'reddedildi'} — “${d.appeal.note}”`} testID="article-appeal-status" /> : null}

      {d.summary ? (
        <T variant="body" style={{ fontWeight: '600' }}>
          {d.summary}
        </T>
      ) : null}
      <Card>
        {d.locked ? (
          <View style={{ gap: space.sm }} testID="article-locked">
            <Icon name="lock-outline" color={colors.gold} />
            <T variant="body">Bu haber yalnızca abonelere açık.</T>
            <Button title="Kuruluşa git ve abone ol" variant="outline" onPress={() => router.push(`/medya/${d.outlet.id}`)} testID="article-go-subscribe" />
          </View>
        ) : (
          <T variant="body" testID="article-body-text">
            {d.body}
          </T>
        )}
      </Card>

      {d.ads.length ? (
        <Card testID="article-ads">
          <T variant="caption">Reklam</T>
          {d.ads.map((ad) => (
            <T key={ad.id} variant="body">
              “{ad.text}” — {ad.buyer.name}
            </T>
          ))}
        </Card>
      ) : null}

      {d.status === 'PUBLISHED' ? (
        <View style={s.reactions} testID="reactions">
          {REACTIONS.map((r) => (
            <Pressable key={r} onPress={() => void react(r)} disabled={d.locked} style={[s.reaction, d.myReaction === r && s.reactionOn]} accessibilityRole="button" accessibilityLabel={REACTION_INFO[r].name} testID={`react-${r}`}>
              <Icon name={REACTION_INFO[r].icon as IconName} size={18} color={d.myReaction === r ? colors.goldBright : colors.textSecondary} />
              <T variant="label" testID={`react-count-${r}`}>
                {String(d.reactions[r])}
              </T>
            </Pressable>
          ))}
        </View>
      ) : null}

      {v.canEdit || editorial ? (
        <Card testID="article-actions">
          {v.canEdit ? (
            <>
              <Button title="Düzenle" variant="outline" onPress={() => router.push({ pathname: '/haber-yaz', params: { articleId: id } })} testID="article-edit" />
              {!v.canPublish ? <Button title="Editör onayına gönder" onPress={() => act('submit', () => api.post<ArticleDto>(`/media/articles/${id}/submit`), 'Onaya gönderildi.')} loading={busy === 'submit'} testID="article-submit" /> : null}
              <Button
                title="Taslağı sil"
                variant="ghost"
                onPress={async () => {
                  if (!(await confirm('Taslağı sil', 'Taslak kalıcı olarak silinecek.', 'Sil'))) return
                  setBusy('del')
                  try {
                    await api.del(`/media/articles/${id}`)
                    router.back()
                  } catch (e) {
                    setMsg({ ok: false, text: errorMessage(e) })
                  } finally {
                    setBusy(null)
                  }
                }}
                loading={busy === 'del'}
                testID="article-delete"
              />
            </>
          ) : null}
          {v.canPublish && (d.status === 'SUBMITTED' || (v.canEdit && ['DRAFT', 'REJECTED'].includes(d.status))) ? (
            <Button title="Yayımla" onPress={() => act('pub', () => api.post<ArticleDto>(`/media/articles/${id}/publish`), 'Haber yayında.')} loading={busy === 'pub'} testID="article-publish" />
          ) : null}
          {v.canPublish && d.status === 'SUBMITTED' ? (
            rejecting ? (
              <View style={{ gap: space.sm }}>
                <Field label="Yazara not" value={rejectNote} onChangeText={setRejectNote} maxLength={280} testID="reject-note" />
                <Button title="Geri çevir" variant="danger" onPress={() => act('rej', () => api.post<ArticleDto>(`/media/articles/${id}/reject`, { note: rejectNote }), 'Geri çevrildi.')} loading={busy === 'rej'} testID="reject-submit" />
              </View>
            ) : (
              <Button title="Geri çevir…" variant="outline" onPress={() => setRejecting(true)} testID="article-reject" />
            )
          ) : null}
          {v.canPublish && d.status === 'PUBLISHED' ? (
            <>
              <Button
                title={d.headline ? 'Manşetten indir' : 'Manşete çıkar'}
                variant="outline"
                onPress={() => act('head', () => (d.headline ? api.del<ArticleDto>(`/media/articles/${id}/headline`) : api.post<ArticleDto>(`/media/articles/${id}/headline`)), d.headline ? 'Manşetten indi.' : 'Manşette.')}
                loading={busy === 'head'}
                testID="article-headline"
              />
              <Button
                title="Yayından kaldır"
                variant="danger"
                onPress={async () => {
                  if (await confirm('Yayından kaldır', 'Haber akıştan kalkar.', 'Kaldır')) await act('ret', () => api.post<ArticleDto>(`/media/articles/${id}/retract`), 'Yayından kaldırıldı.')
                }}
                loading={busy === 'ret'}
                testID="article-retract"
              />
            </>
          ) : null}
        </Card>
      ) : null}

      {v.canAppeal ? (
        appealing ? (
          <AppealForm
            path={`/media/articles/${id}/appeal`}
            testIDPrefix="article"
            onDone={() => {
              setAppealing(false)
              setMsg({ ok: true, text: 'İtirazın moderatöre iletildi.' })
              void a.reload()
            }}
          />
        ) : (
          <Button title="Gizlemeye itiraz et" variant="outline" onPress={() => setAppealing(true)} testID="article-appeal" />
        )
      ) : null}

      {v.canReport ? (
        v.reported ? (
          <T variant="caption">Bu haberi şikâyet ettin.</T>
        ) : reporting ? (
          <ReportForm
            path={`/media/articles/${id}/report`}
            testIDPrefix="article"
            onDone={(hidden) => {
              setReporting(false)
              setMsg({ ok: true, text: hidden ? 'Şikâyetin alındı; haber incelemeye kadar gizlendi.' : 'Şikâyetin alındı.' })
              void a.reload()
            }}
          />
        ) : (
          <Button title="Haberi şikâyet et" variant="ghost" icon="flag-outline" onPress={() => setReporting(true)} testID="article-report" />
        )
      ) : null}

      {readable ? <Comments articleId={id} list={comments.data ?? []} loading={comments.loading} onChange={(x) => comments.setData(x)} reload={comments.reload} /> : null}
    </Screen>
  )
}

function Comments({ articleId, list, loading, onChange, reload }: { articleId: string; list: CommentDto[]; loading: boolean; onChange: (c: CommentDto[]) => void; reload: () => Promise<void> }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<{ id: string; mode: 'report' | 'appeal' } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const clientId = useRef(newIdempotencyKey())

  async function send() {
    setBusy(true)
    setError(null)
    try {
      const r = await api.post<CommentDto[]>(`/media/articles/${articleId}/comments`, { body: text, clientId: clientId.current })
      onChange(r)
      setText('')
      clientId.current = newIdempotencyKey()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <SectionHeader title={`Yorumlar (${list.filter((c) => !c.hidden).length})`} />
      <Card testID="comments">
        {loading && !list.length ? <Loading /> : null}
        {list.map((c, i) => (
          <View key={c.id} style={{ gap: 4 }} testID="comment-row">
            {i > 0 ? <Divider /> : null}
            <T variant="label">
              {c.author.username} · <T variant="caption">{formatRelative(c.createdAt)}</T>
            </T>
            <T variant="body" style={c.hidden ? { color: colors.textMuted } : undefined}>
              {c.body}
            </T>
            {c.hidden ? <T variant="caption">Gizlendi (yalnızca sen görüyorsun){c.appealStatus ? ` · itiraz: ${c.appealStatus === 'PENDING' ? 'inceleniyor' : c.appealStatus === 'ACCEPTED' ? 'kabul edildi' : 'reddedildi'}` : ''}</T> : null}
            <View style={{ flexDirection: 'row', gap: space.md }}>
              {c.mine && !c.hidden ? (
                <Pressable
                  onPress={async () => {
                    if (!(await confirm('Yorumu sil', 'Yorumun silinecek.', 'Sil'))) return
                    try {
                      await api.del(`/media/comments/${c.id}`)
                      await reload()
                    } catch (e) {
                      setError(errorMessage(e))
                    }
                  }}
                  testID="comment-delete"
                >
                  <T variant="caption" style={{ color: colors.danger }}>Sil</T>
                </Pressable>
              ) : null}
              {!c.mine ? (
                <Pressable onPress={() => setOpen(open?.id === c.id ? null : { id: c.id, mode: 'report' })} testID="comment-report">
                  <T variant="caption">Şikâyet et</T>
                </Pressable>
              ) : null}
              {c.canAppeal ? (
                <Pressable onPress={() => setOpen({ id: c.id, mode: 'appeal' })} testID="comment-appeal">
                  <T variant="caption" style={{ color: colors.gold }}>İtiraz et</T>
                </Pressable>
              ) : null}
            </View>
            {open?.id === c.id && open.mode === 'report' ? (
              <ReportForm
                path={`/media/comments/${c.id}/report`}
                testIDPrefix="comment"
                onDone={(hidden) => {
                  setOpen(null)
                  setNote(hidden ? 'Şikâyetin alındı; yorum gizlendi.' : 'Şikâyetin alındı.')
                  void reload()
                }}
              />
            ) : null}
            {open?.id === c.id && open.mode === 'appeal' ? (
              <AppealForm
                path={`/media/comments/${c.id}/appeal`}
                testIDPrefix="comment"
                onDone={() => {
                  setOpen(null)
                  setNote('İtirazın moderatöre iletildi.')
                  void reload()
                }}
              />
            ) : null}
          </View>
        ))}
        {!loading && !list.length ? <T variant="caption">İlk yorumu sen yaz.</T> : null}
        {note ? <Banner tone="success" text={note} testID="comment-note" /> : null}
        <Divider />
        <Field label="Yorum yaz" value={text} onChangeText={setText} maxLength={COMMENT_MAX} multiline testID="comment-input" />
        {error ? <Banner text={error} testID="comment-error" /> : null}
        <Button title="Gönder" variant="outline" onPress={send} loading={busy} disabled={!text.trim()} testID="comment-send" />
      </Card>
    </>
  )
}

const s = StyleSheet.create({
  reactions: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  reaction: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  reactionOn: { borderColor: colors.gold, backgroundColor: colors.goldDim },
})
