import { router } from 'expo-router'
import { StyleSheet, View } from 'react-native'
import { GAME_NAME, GAME_SLOGAN } from '@hanedan/shared'
import { Banner, Button, Icon, Screen, T } from '@/components/ui'
import { useSession } from '@/lib/session'
import { colors, fonts, space } from '@/theme'

const VALUES = ['Güç', 'Nüfuz', 'Sadakat', 'İtibar']

export default function Welcome() {
  const { bootError, retryBoot } = useSession()
  return (
    <Screen edges={['top', 'bottom']} testID="welcome">
      <View style={s.hero}>
        <View style={s.crest}>
          <Icon name="crown" size={44} color={colors.goldBright} />
        </View>
        <T variant="display" style={s.title}>
          {GAME_NAME}
        </T>
        <View style={s.rule} />
        <T variant="body" style={s.slogan}>
          {GAME_SLOGAN}
        </T>
        <View style={s.values}>
          {VALUES.map((v, i) => (
            <T key={v} variant="label" style={s.value}>
              {i > 0 ? '·  ' : ''}
              {v}
            </T>
          ))}
        </View>
      </View>
      {bootError ? (
        <View style={{ gap: space.sm }}>
          <Banner text={bootError} />
          <Button title="Yeniden bağlan" variant="ghost" icon="refresh" onPress={retryBoot} />
        </View>
      ) : null}
      <View style={s.actions}>
        <Button title="Vatandaş ol" icon="account-plus-outline" onPress={() => router.push('/kayit')} testID="go-register" />
        <Button title="Giriş yap" variant="outline" onPress={() => router.push('/giris')} testID="go-login" />
        <T variant="caption" style={{ textAlign: 'center' }}>
          Herkes eşit şartlarda, sıradan bir vatandaş olarak başlar. Hanedan, şirket ve makamlar gerçek oyuncuların elindedir.
        </T>
      </View>
    </Screen>
  )
}

const s = StyleSheet.create({
  hero: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.lg, paddingVertical: space.xxl, minHeight: 380 },
  crest: {
    width: 96,
    height: 96,
    borderRadius: 30,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: '#17140D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { textAlign: 'center', fontSize: 32, color: colors.goldBright },
  rule: { width: 56, height: 2, backgroundColor: colors.gold, borderRadius: 2, opacity: 0.7 },
  slogan: { textAlign: 'center', color: colors.textSecondary, fontSize: 16, lineHeight: 24, maxWidth: 320 },
  values: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
  value: { fontFamily: fonts.displaySemi, color: colors.gold, letterSpacing: 1, marginHorizontal: 4 },
  actions: { gap: space.md, paddingBottom: space.lg },
})
