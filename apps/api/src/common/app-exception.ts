import { HttpException, HttpStatus } from '@nestjs/common'

/** Kullanıcıya gösterilecek Türkçe mesaj ve makine tarafından okunacak kod taşıyan hata. */
export class AppException extends HttpException {
  constructor(
    status: HttpStatus,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super({ code, message, fields }, status)
  }
}

export const Errors = {
  unauthorized: (message = 'Oturumunuz geçersiz veya süresi dolmuş. Lütfen yeniden giriş yapın.') =>
    new AppException(HttpStatus.UNAUTHORIZED, 'UNAUTHORIZED', message),
  forbidden: (message = 'Bu işlem için yetkiniz yok.') => new AppException(HttpStatus.FORBIDDEN, 'FORBIDDEN', message),
  notFound: (message = 'Kayıt bulunamadı.') => new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', message),
  conflict: (code: string, message: string) => new AppException(HttpStatus.CONFLICT, code, message),
  unprocessable: (code: string, message: string) => new AppException(HttpStatus.UNPROCESSABLE_ENTITY, code, message),
  badRequest: (code: string, message: string, fields?: Record<string, string>) =>
    new AppException(HttpStatus.BAD_REQUEST, code, message, fields),
  tooMany: (message = 'Çok fazla istek gönderildi. Lütfen biraz bekleyip tekrar deneyin.') =>
    new AppException(HttpStatus.TOO_MANY_REQUESTS, 'RATE_LIMITED', message),
}
