import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common'
import { ThrottlerException } from '@nestjs/throttler'
import type { Response } from 'express'
import type { ApiErrorBody } from '@hanedan/shared'
import { SystemEventsService } from '../core/system-events.service.js'
import type { AppRequest } from './request.js'

const DEFAULT_MESSAGES: Record<number, [string, string]> = {
  400: ['BAD_REQUEST', 'İstek geçersiz.'],
  401: ['UNAUTHORIZED', 'Oturumunuz geçersiz veya süresi dolmuş. Lütfen yeniden giriş yapın.'],
  403: ['FORBIDDEN', 'Bu işlem için yetkiniz yok.'],
  404: ['NOT_FOUND', 'Aradığınız kayıt veya adres bulunamadı.'],
  409: ['CONFLICT', 'Bu kayıt zaten var.'],
  413: ['PAYLOAD_TOO_LARGE', 'Gönderilen veri çok büyük.'],
  429: ['RATE_LIMITED', 'Çok fazla istek gönderildi. Lütfen biraz bekleyip tekrar deneyin.'],
}

/** Tüm hataları tek biçime çevirir: { error: { code, message, fields? } } */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger('Hata')
  constructor(private readonly systemEvents: SystemEventsService) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp()
    const res = ctx.getResponse<Response>()
    const req = ctx.getRequest<AppRequest>()
    let status = HttpStatus.INTERNAL_SERVER_ERROR
    let body: ApiErrorBody = { error: { code: 'INTERNAL', message: 'Sunucuda beklenmeyen bir hata oluştu. Lütfen daha sonra tekrar deneyin.' } }

    if (exception instanceof ThrottlerException) {
      status = HttpStatus.TOO_MANY_REQUESTS
      body = { error: { code: 'RATE_LIMITED', message: DEFAULT_MESSAGES[429]![1] } }
    } else if (exception instanceof HttpException) {
      status = exception.getStatus()
      const r = exception.getResponse() as string | { code?: string; message?: unknown; fields?: Record<string, string> }
      const [defCode, defMsg] = DEFAULT_MESSAGES[status] ?? ['ERROR', 'İstek işlenemedi.']
      if (typeof r === 'object' && r && typeof r.code === 'string' && typeof r.message === 'string') {
        body = { error: { code: r.code, message: r.message, ...(r.fields ? { fields: r.fields } : {}) } }
      } else if (status === 400 && typeof r === 'object' && r && /JSON/i.test(String(r.message))) {
        body = { error: { code: 'BAD_JSON', message: 'İstek gövdesi geçerli bir JSON değil.' } }
      } else {
        body = { error: { code: defCode, message: defMsg } }
      }
    } else {
      const err = exception as Error
      this.log.error(`${req.method} ${req.originalUrl} [${req.requestId}] ${err?.stack ?? String(exception)}`)
      void this.systemEvents.record('error', 'http', err?.message ?? String(exception), req.requestId, {
        method: req.method,
        path: req.originalUrl?.slice(0, 200),
        userId: req.auth?.userId,
      })
    }
    if (status >= 500 && exception instanceof HttpException) {
      void this.systemEvents.record('error', 'http', exception.message, req.requestId, { path: req.originalUrl?.slice(0, 200) })
    }
    res.status(status).json(body)
  }
}
