import type { INestApplication } from '@nestjs/common';
import { ArgumentsHost, Catch, HttpException, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';

@Catch(HttpException)
export class HttpErrorFilter extends BaseExceptionFilter<HttpException> {
  private readonly errorLog = new Logger(HttpErrorFilter.name);

  catch(error: HttpException, host: ArgumentsHost) {
    const status = error.getStatus();
    if (host.getType() !== 'http' || status < 500) {
      return super.catch(error, host);
    }

    // Keep the HTTP status for retry logic without publishing exception details.
    this.errorLog.error(`HTTP ${status} (${error.constructor.name})`);
    const message = status === 503
      ? 'Service temporarily unavailable. Please try again later.'
      : 'Could not complete the request. Please try again later.';
    return super.catch(new HttpException({ statusCode: status, message }, status), host);
  }
}

export function configureHttpResponses(app: INestApplication) {
  app.useGlobalFilters(new HttpErrorFilter(app.getHttpAdapter()));
  // Dynamic API responses can contain account and conversation data.
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
}
