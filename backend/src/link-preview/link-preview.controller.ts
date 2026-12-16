import { Controller, Get, Query, BadRequestException } from '@nestjs/common';
import { LinkPreviewService } from './link-preview.service';
import { validatePreviewUrl } from './safe-url';

@Controller('api/link-preview')
export class LinkPreviewController {
    constructor(private readonly linkPreviewService: LinkPreviewService) { }

    @Get()
    async getPreview(@Query('url') url: string) {
        if (typeof url !== 'string' || !url.trim()) {
            throw new BadRequestException('URL is required');
        }

        if (!validatePreviewUrl(url)) {
            return { success: false };
        }

        const preview = await this.linkPreviewService.getPreview(url);
        if (!preview) {
            return { success: false };
        }

        return { success: true, preview };
    }
}
