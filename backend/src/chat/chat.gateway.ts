import { WebSocketGateway, WsException } from '@nestjs/websockets';
import { ChatService } from './chat.service';
import { ContentModerator } from '../utils/input-sanitizer';
import { SecurityLogger } from '../utils/security-logger';
import { NotificationService } from '../notification/notification.service';
import { UploadService } from '../upload/upload.service';
import { RedisService } from '../redis/redis.service';
import { UsePipes, UseFilters, ValidationPipe } from '@nestjs/common';
import { WsExceptionFilter } from './filters/ws-exception.filter';

import { ChatGatewaySocialHandlers } from './gateway/chat.gateway-social';

@WebSocketGateway({
  cors: {
    origin: process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:3000'],
    credentials: true,
  },
  maxHttpBufferSize: 10 * 1024 * 1024 // 10MB for file uploads
})
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, exceptionFactory: (errors) => new WsException(errors) }))
@UseFilters(WsExceptionFilter)
export class ChatGateway extends ChatGatewaySocialHandlers {
  constructor(
    chatService: ChatService,
    notificationService: NotificationService,
    uploadService: UploadService,
    redisService: RedisService,
  ) {
    super(chatService, notificationService, uploadService, redisService);
  }

}

// Initialize security logger
SecurityLogger.initialize();

// Cleanup tasks
setInterval(() => {
  ContentModerator.clearOldHistory();
}, 5 * 60 * 1000); // Every 5 minutes
