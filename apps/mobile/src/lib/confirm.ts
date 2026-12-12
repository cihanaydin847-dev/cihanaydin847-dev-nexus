import { Alert, Platform } from 'react-native'

/** Onay penceresi: iOS/Android'de yerel uyarı, web'de tarayıcı onayı. */
export function confirm(title: string, message: string, okText = 'Onayla', destructive = true): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(globalThis.confirm?.(`${title}\n\n${message}`) ?? true)
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: 'Vazgeç', style: 'cancel', onPress: () => resolve(false) },
      { text: okText, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
    ]),
  )
}

/** Çift dokunuşta aynı para işleminin iki kez yapılmaması için tekil işlem anahtarı. */
export function newIdempotencyKey() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`
}
