import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { rateLimit } from 'express-rate-limit';
import { LinkPreviewController } from './link-preview.controller';
import { LinkPreviewService } from './link-preview.service';

@Module({
    controllers: [LinkPreviewController],
    providers: [LinkPreviewService],
    exports: [LinkPreviewService],
})
export class LinkPreviewModule implements NestModule {
    configure(consumer: MiddlewareConsumer) {
        consumer
            .apply(rateLimit({
                windowMs: 60 * 1000,
                limit: 30,
                standardHeaders: true,
                legacyHeaders: false,
                statusCode: 429,
                handler: (_request, response) => {
                    response.status(429).json({
                        success: false,
                        message: 'Too many preview requests, please try again later.',
                    });
                },
            }))
            .forRoutes(LinkPreviewController);
    }
}
