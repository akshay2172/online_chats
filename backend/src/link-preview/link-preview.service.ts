import { Injectable, Logger } from '@nestjs/common';
import { JSDOM } from 'jsdom';
import { request as httpRequest } from 'http';
import { request as httpsRequest } from 'https';
import { isIP } from 'net';
import {
    PinnedTarget,
    createPinnedLookup,
    normalizeHostname,
    resolvePinnedTarget,
    validatePreviewUrl,
} from './safe-url';

const MAX_PREVIEW_BYTES = 1024 * 1024; // 1 MiB
const REQUEST_TIMEOUT_MS = 5000;
const MAX_CONCURRENT_REQUESTS = 5;

export interface PreviewFetchOptions {
    maxBytes?: number;
    timeoutMs?: number;
}

@Injectable()
export class LinkPreviewService {
    private readonly logger = new Logger(LinkPreviewService.name);
    private activeRequests = 0;

    /**
     * Fetch an HTML page pinned to a validated IP address. Redirects are never
     * followed. The response body is read as a stream and stopped at maxBytes.
     */
    private fetchHtml(
        parsedUrl: URL,
        target: PinnedTarget,
        options: PreviewFetchOptions = {},
    ): Promise<string | null> {
        const maxBytes = options.maxBytes ?? MAX_PREVIEW_BYTES;
        const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;

        return new Promise((resolve) => {
            let settled = false;
            let req: any = null;
            const finish = (value: string | null) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(value);
            };
            const timer = setTimeout(() => {
                try { req?.destroy(); } catch { /* ignore */ }
                finish(null);
            }, timeoutMs);
            timer.unref?.();

            const isHttps = parsedUrl.protocol === 'https:';
            const host = normalizeHostname(parsedUrl.hostname);
            const requestOptions: any = {
                protocol: parsedUrl.protocol,
                hostname: host,
                port: parsedUrl.port || (isHttps ? 443 : 80),
                path: `${parsedUrl.pathname}${parsedUrl.search}`,
                method: 'GET',
                headers: {
                    Host: parsedUrl.host,
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                    Accept: 'text/html,application/xhtml+xml',
                    'Accept-Encoding': 'identity',
                },
                lookup: createPinnedLookup(target),
                servername: isIP(host) ? undefined : host,
                agent: false,
            };

            try {
                req = (isHttps ? httpsRequest : httpRequest)(requestOptions, (res) => {
                    const status = res.statusCode || 0;
                    if (status < 200 || status >= 300) {
                        res.resume();
                        finish(null);
                        return;
                    }
                    const contentType = String(res.headers['content-type'] || '');
                    if (!/^text\/html\b/i.test(contentType)) {
                        res.resume();
                        finish(null);
                        return;
                    }
                    const declaredLength = Number(res.headers['content-length']);
                    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
                        res.resume();
                        finish(null);
                        return;
                    }

                    const chunks: Buffer[] = [];
                    let total = 0;
                    res.on('data', (chunk: Buffer | string) => {
                        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                        total += buffer.length;
                        if (total > maxBytes) {
                            res.destroy();
                            finish(null);
                            return;
                        }
                        chunks.push(buffer);
                    });
                    res.on('end', () => finish(Buffer.concat(chunks).toString('utf8')));
                    res.on('error', () => finish(null));
                });
            } catch {
                finish(null);
                return;
            }

            req.on('timeout', () => {
                try { req?.destroy(); } catch { /* ignore */ }
                finish(null);
            });
            req.on('error', () => finish(null));
            req.end();
        });
    }

    async getPreview(url: string, options: PreviewFetchOptions = {}) {
        const parsedUrl = validatePreviewUrl(url);
        if (!parsedUrl) return null;

        const target = await resolvePinnedTarget(parsedUrl);
        if (!target) return null;

        if (this.activeRequests >= MAX_CONCURRENT_REQUESTS) {
            return null;
        }
        this.activeRequests += 1;
        try {
            const html = await this.fetchHtml(parsedUrl, target, options);
            if (!html) return null;

            // JSDOM parses metadata only; scripts and external resources are not run.
            const dom = new JSDOM(html);
            const document = dom.window.document;

            const getMeta = (property: string) => {
                const el = document.querySelector(`meta[property="${property}"], meta[name="${property}"]`);
                return el ? el.getAttribute('content') : null;
            };

            const title = getMeta('og:title') || document.title || null;
            const description = getMeta('og:description') || getMeta('description') || null;
            const image = getMeta('og:image') || null;

            let finalImageUrl = image;
            if (image && !image.startsWith('http')) {
                try {
                    finalImageUrl = new URL(image, parsedUrl.href).href;
                } catch {
                    finalImageUrl = null;
                }
            }
            // The preview image must be HTTPS and come from the same host as the
            // page. This stops previews from loading arbitrary third-party images.
            if (finalImageUrl) {
                try {
                    const imageUrl = new URL(finalImageUrl);
                    if (imageUrl.protocol !== 'https:' ||
                        imageUrl.hostname.toLowerCase() !== parsedUrl.hostname.toLowerCase()) {
                        finalImageUrl = null;
                    }
                } catch {
                    finalImageUrl = null;
                }
            }

            if (!title && !description && !image) {
                return null;
            }

            return {
                url,
                title,
                description,
                image: finalImageUrl,
                siteName: getMeta('og:site_name') || parsedUrl.hostname,
            };
        } catch {
            this.logger.warn('Link preview request failed');
            return null;
        } finally {
            this.activeRequests -= 1;
        }
    }
}
