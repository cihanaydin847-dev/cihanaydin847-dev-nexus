// Oyuncu adı benzersizlik anahtarı: Türkçe küçük harf + benzer görünen harflerin birleştirilmesi
// (ör. "Ilgaz", "ılgaz" ve "ilgaz" aynı anahtara düşer; taklit hesapları zorlaştırır).
export function usernameKey(username: string) {
  return username.trim().toLocaleLowerCase('tr-TR').replace(/ı/g, 'i')
}

const RESERVED = [
  'admin', 'yonetici', 'yönetici', 'moderator', 'moderatör', 'sistem', 'system', 'hazine', 'devlet', 'hanedan',
  'hanedanonline', 'destek', 'support', 'resmi', 'official', 'merkezbankasi', 'vali', 'meclis', 'hukumet', 'hükümet',
]
const RESERVED_KEYS = new Set(RESERVED.map(usernameKey))

export function isReservedUsername(username: string) {
  const key = usernameKey(username).replace(/_/g, '')
  return RESERVED_KEYS.has(key)
}
