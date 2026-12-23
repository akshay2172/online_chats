// backend/main.ts - FIXED CORS FOR FILE ACCESS & SECURITY HEADERS
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { configureHttpResponses } from './utils/http-error.filter';
import { AppModule } from './app.module';
import { join, extname, basename } from 'path';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import * as cookieParser from 'cookie-parser';
import { getAllowedOrigins } from './utils/allowed-origins';
import { csrfOriginProtection } from './utils/csrf-origin.middleware';
import { initPlatformOwner } from './utils/platform-owner';
import { getModelToken } from '@nestjs/mongoose';
import { User } from './schemas/user.schema';

const INLINE_UPLOAD_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.mp3', '.wav', '.ogg', '.mp4', '.webm', '.mov', '.m4a',
]);

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureHttpResponses(app);
  const allowedOrigins = getAllowedOrigins();

  // Behind a reverse proxy, trust only the configured number of hops so the
  // rate limiter sees the real client address. Leave unset when there is no proxy.
  const trustProxy = process.env.TRUST_PROXY;
  if (trustProxy && trustProxy.trim()) {
    const hops = Number(trustProxy);
    app.set('trust proxy', Number.isInteger(hops) && hops >= 0 ? hops : trustProxy.trim());
  }

  // Bind platform ownership to OWNER_USER_ID when it is configured.
  try {
    await initPlatformOwner(app.get(getModelToken(User.name)));
  } catch {
    console.warn('Platform owner account could not be resolved from OWNER_USER_ID.');
  }
  const isProduction = process.env.NODE_ENV === 'production';

  // Security headers with Helmet. Scripts are self-only; inline script use is
  // not needed by the API. Network/image origins are restricted to the
  // configured frontend origins and HTTPS in production.
  const connectSources = [
    "'self'",
    ...allowedOrigins,
    ...allowedOrigins.map((origin) => origin.replace(/^http/, 'ws')),
  ];
  const imageSources = ["'self'", 'data:', 'blob:', 'https:', ...(isProduction ? [] : ['http:'])];
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: imageSources,
        connectSrc: connectSources,
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  }));

  // Parse HTTP cookies safely
  const cookieParserFn: any = typeof cookieParser === 'function' ? cookieParser : (cookieParser as any).default || cookieParser;
  app.use(cookieParserFn());

  // Reject cross-site cookie-authenticated mutations (CSRF defense).
  app.use(csrfOriginProtection);

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));

  // Serve static files with safe headers so uploaded content cannot run as
  // active content in the application origin.
  app.useStaticAssets(join(process.cwd(), 'uploads'), {
    prefix: '/uploads/',
    setHeaders: (res, filePath) => {
      // Uploaded files are not open to arbitrary cross-origin scripts.
      res.set('Cross-Origin-Resource-Policy', 'same-site');
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Content-Security-Policy', "default-src 'none'; sandbox");
      const extension = extname(filePath).toLowerCase();
      if (!INLINE_UPLOAD_EXTENSIONS.has(extension)) {
        const safeName = basename(filePath).replace(/["\\\r\n]/g, '_');
        res.set('Content-Disposition', `attachment; filename="${safeName}"`);
      }
    },
  });

  // Enhanced CORS configuration for cookies
  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept'],
    exposedHeaders: ['Content-Disposition'],
  });

  await app.listen(process.env.PORT || 3001, '0.0.0.0');
  console.log(`✅ Server running on port ${process.env.PORT || 3001} with httpOnly cookies & Helmet enabled - main.ts:54`);
}
bootstrap();
