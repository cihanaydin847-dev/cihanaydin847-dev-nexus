import { useLocalSearchParams } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { MEDIA_ROLE_INFO, MEDIA_STAFF_ROLES, SUBSCRIPTION_DAYS, formatAkce, type MediaStaffRole, type OutletDto } from '@hanedan/shared'
import { Choice } from '@/components/Dynasty'
import { Banner, Button, Card, Divider, ErrorState, Field, Loading, Row, Screen, SectionHeader, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm, newIdempotencyKey } from '@/lib/confirm'
import { parseAmount } from '@/lib/format'
import { useApi } from '@/lib/useApi'
import { space } from '@/theme'

const ROLE_OPTIONS = MEDIA_STAFF_ROLES.map((r) => ({ value: r, label: MEDIA_ROLE_INFO[r] }))

export default function ManageOutlet() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const o = useApi<OutletDto>(`/media/outlets/${id}`)
  const [description, setDescription] = useState('')
  const [subPrice, setSubPrice] = useState('0')
  const [adPrice, setAdPrice] = useState('0')
  const [invitee, setInvitee] = useState('')
  const [role, setRole] = useState<MediaStaffRole>('WRITER')
  const [deposit, setDeposit] = useState('')
  const [payTo, setPayTo] = useState('')
  const [payAmount, setPayAmount] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const depKey = useRef(newIdempotencyKey())
  const payKey = useRef(newIdempotencyKey())
  useEffect(() => {
    if (!o.data) return
    setDescription(o.data.description)
    setSubPrice(o.data.subscriptionPrice)
    setAdPrice(o.data.adPricePerDay)
  }, [o.data?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (o.loading && !o.data) return <Loading />
  if (o.error && !o.data) return <ErrorState message={o.error} onRetry={o.reload} />
  const d = o.data!
  if (!d.viewer.isOwner) return <ErrorState message="Bu sayfayı yalnızca kuruluşun sahibi kullanabilir." onRetry={o.reload} />

  async function run(name: string, fn: () => Promise<unknown>, ok: string) {
    setBusy(name)
    setMsg(null)
    try {
      const r = await fn()
      if (r && typeof r === 'object' && 'viewer' in r) o.setData(r as OutletDto)
      else await o.reload()
      setMsg({ ok: true, text: ok })
      return true
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
      return false
    } finally {
      setBusy(null)
    }
  }

  return (
    <Screen edges={['bottom']} testID="manage-outlet-screen">
      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} text={msg.text} testID={msg.ok ? 'manage-ok' : 'manage-error'} /> : null}

      <SectionHeader title="Yayın ayarları" />
      <Card>
        <View style={{ gap: space.md }}>
          <Field label="Tanıtım" value={description} onChangeText={setDescription} maxLength={500} multiline testID="outlet-edit-description" />
          <Field label={`Abonelik ücreti (${SUBSCRIPTION_DAYS} gün, ak; 0 = ücretsiz takip)`} value={subPrice} onChangeText={(v) => setSubPrice(v.replace(/\D/g, ''))} keyboardType="number-pad" hint="Ücretli kuruluşta 'Abonelere özel' haberleri yalnızca aboneler okur." testID="outlet-sub-price" />
          <Field label="Günlük reklam ücreti (ak; 0 = reklam kabul edilmez)" value={adPrice} onChangeText={(v) => setAdPrice(v.replace(/\D/g, ''))} keyboardType="number-pad" testID="outlet-ad-price" />
          <Button
            title="Kaydet"
            onPress={() => run('save', () => api.patch<OutletDto>(`/media/outlets/${id}`, { description, subscriptionPrice: Number(subPrice || 0), adPricePerDay: Number(adPrice || 0) }), 'Ayarlar kaydedildi.')}
            loading={busy === 'save'}
            testID="outlet-save"
          />
        </View>
      </Card>

      <SectionHeader title="Kadro" />
      <Card testID="manage-staff">
        {d.staff.length ? (
          d.staff.map((s, n) => (
            <View key={s.player.id} style={{ gap: space.xs }}>
              {n > 0 ? <Divider /> : null}
              <Row label={s.player.username} value={`${MEDIA_ROLE_INFO[s.role]}${s.status === 'INVITED' ? ' · davet bekliyor' : ''}`} />
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                {s.status === 'ACTIVE' ? (
                  <Button
                    title={s.role === 'WRITER' ? 'Editör yap' : 'Yazar yap'}
                    variant="outline"
                    style={{ flex: 1 }}
                    onPress={() => run(`role-${s.player.id}`, () => api.patch<OutletDto>(`/media/outlets/${id}/staff/${s.player.id}`, { role: s.role === 'WRITER' ? 'EDITOR' : 'WRITER' }), 'Görev değişti.')}
                    loading={busy === `role-${s.player.id}`}
                    testID="staff-role"
                  />
                ) : null}
                <Button
                  title={s.status === 'INVITED' ? 'Daveti geri al' : 'Kadrodan çıkar'}
                  variant="danger"
                  style={{ flex: 1 }}
                  onPress={async () => {
                    if (await confirm('Kadrodan çıkar', `${s.player.username} kadrodan çıkarılacak.`, 'Çıkar')) await run(`rm-${s.player.id}`, () => api.del(`/media/outlets/${id}/staff/${s.player.id}`), 'Kadrodan çıkarıldı.')
                  }}
                  loading={busy === `rm-${s.player.id}`}
                  testID="staff-remove"
                />
              </View>
            </View>
          ))
        ) : (
          <T variant="caption">Henüz kadro yok. Yazar ya da editör davet et.</T>
        )}
        <Divider />
        <Field label="Oyuncu adı" value={invitee} onChangeText={setInvitee} autoCapitalize="none" testID="staff-username" />
        <Choice options={ROLE_OPTIONS} value={role} onChange={setRole} testIDPrefix="staff-role-choice" />
        <T variant="caption">Yazar taslak yazar ve onaya gönderir; editör haberleri yayımlar, geri çevirir, manşeti belirler.</T>
        <Button
          title="Davet gönder"
          variant="outline"
          onPress={async () => {
            if (await run('invite', () => api.post<OutletDto>(`/media/outlets/${id}/staff`, { username: invitee.trim(), role }), 'Davet gönderildi.')) setInvitee('')
          }}
          loading={busy === 'invite'}
          disabled={invitee.trim().length < 3}
          testID="staff-invite"
        />
      </Card>

      <SectionHeader title="Kasa" />
      <Card testID="manage-treasury">
        <Row label="Bakiye" value={d.treasury ? formatAkce(d.treasury.balance) : '—'} testID="manage-balance" />
        <Field label="Kasaya para koy (ak)" value={deposit} onChangeText={(v) => setDeposit(v.replace(/\D/g, ''))} keyboardType="number-pad" testID="outlet-deposit-amount" />
        <Button
          title="Kasaya aktar"
          variant="outline"
          disabled={!parseAmount(deposit)}
          onPress={async () => {
            if (await run('dep', () => api.post<OutletDto>(`/media/outlets/${id}/deposit`, { amount: parseAmount(deposit), idempotencyKey: depKey.current }), 'Kasaya aktarıldı.')) {
              depKey.current = newIdempotencyKey()
              setDeposit('')
            }
          }}
          loading={busy === 'dep'}
          testID="outlet-deposit-submit"
        />
        <Divider />
        <T variant="label">Ödeme yap (telif / maaş)</T>
        <T variant="caption">Kasadan yalnızca sana ya da etkin kadroya ödeme yapılabilir; gelir vergisi kesilir.</T>
        <Field label="Alıcı (oyuncu adı)" value={payTo} onChangeText={setPayTo} autoCapitalize="none" testID="payout-to" />
        <Field label="Brüt tutar (ak)" value={payAmount} onChangeText={(v) => setPayAmount(v.replace(/\D/g, ''))} keyboardType="number-pad" testID="payout-amount" />
        <Button
          title="Öde"
          variant="outline"
          disabled={!parseAmount(payAmount) || payTo.trim().length < 3}
          onPress={async () => {
            if (!(await confirm('Ödeme', `${payTo} için ${formatAkce(parseAmount(payAmount) ?? 0)} brüt ödeme yapılacak.`, 'Öde', false))) return
            if (await run('pay', () => api.post<OutletDto>(`/media/outlets/${id}/payout`, { to: payTo.trim(), amount: parseAmount(payAmount), idempotencyKey: payKey.current }), 'Ödeme yapıldı.')) {
              payKey.current = newIdempotencyKey()
              setPayAmount('')
            }
          }}
          loading={busy === 'pay'}
          testID="payout-submit"
        />
      </Card>
      <T variant="caption">Kuruluşu kapatma ve satma henüz geliştirilmedi.</T>
    </Screen>
  )
}
