// backend/upload/upload.service.ts
import { BadRequestException, Injectable, UnsupportedMediaTypeException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as path from 'path';
import * as fs from 'fs';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';

interface FileRule {
  kind: 'image' | 'file' | 'audio' | 'video';
  extensions: string[];
  declaredMimes: string[];
}

const FILE_RULES: Record<string, FileRule> = {
  'image/jpeg': { kind: 'image', extensions: ['jpg', 'jpeg'], declaredMimes: ['image/jpeg', 'image/jpg', 'image/pjpeg'] },
  'image/png': { kind: 'image', extensions: ['png'], declaredMimes: ['image/png'] },
  'image/gif': { kind: 'image', extensions: ['gif'], declaredMimes: ['image/gif'] },
  'image/webp': { kind: 'image', extensions: ['webp'], declaredMimes: ['image/webp'] },
  'application/pdf': { kind: 'file', extensions: ['pdf'], declaredMimes: ['application/pdf'] },
  'application/msword': { kind: 'file', extensions: ['doc'], declaredMimes: ['application/msword'] },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    kind: 'file',
    extensions: ['docx'],
    declaredMimes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  },
  'application/zip': {
    kind: 'file',
    extensions: ['zip'],
    declaredMimes: ['application/zip', 'application/x-zip-compressed', 'application/x-zip'],
  },
  'application/x-cfb': { kind: 'file', extensions: ['doc'], declaredMimes: ['application/msword'] },
  'audio/mpeg': { kind: 'audio', extensions: ['mp3'], declaredMimes: ['audio/mpeg', 'audio/mp3'] },
  'audio/wav': { kind: 'audio', extensions: ['wav'], declaredMimes: ['audio/wav', 'audio/x-wav', 'audio/wave'] },
  'audio/ogg': { kind: 'audio', extensions: ['ogg', 'oga', 'opus'], declaredMimes: ['audio/ogg', 'application/ogg'] },
  'audio/mp4': { kind: 'audio', extensions: ['m4a', 'mp4'], declaredMimes: ['audio/mp4', 'audio/x-m4a'] },
  'audio/webm': { kind: 'audio', extensions: ['webm'], declaredMimes: ['audio/webm'] },
  'video/mp4': { kind: 'video', extensions: ['mp4', 'm4v'], declaredMimes: ['video/mp4'] },
  'video/webm': { kind: 'video', extensions: ['webm'], declaredMimes: ['video/webm'] },
  'video/ogg': { kind: 'video', extensions: ['ogv', 'ogg'], declaredMimes: ['video/ogg'] },
  'video/quicktime': { kind: 'video', extensions: ['mov'], declaredMimes: ['video/quicktime'] },
};

const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
const MAX_IMAGE_DIMENSION = 5000;
const MAX_IMAGE_PIXELS = 25_000_000;
const MAX_ANIMATION_FRAMES = 100;
const MAX_ANIMATED_PIXELS = 100_000_000;

@Injectable()
export class UploadService {
    private readonly MAX_FILE_SIZE = 30 * 1024 * 1024; // 30MB

    private get uploadDir(): string {
        return path.join(process.cwd(), 'uploads');
    }

    private get avatarDir(): string {
        return path.join(this.uploadDir, 'avatars');
    }

    private declaredMime(file: Express.Multer.File): string {
        return String(file.mimetype || '').split(';')[0].trim().toLowerCase();
    }

    private originalExtension(file: Express.Multer.File): string {
        const base = path.basename(String(file.originalname || ''));
        return path.extname(base).replace(/^\./, '').toLowerCase();
    }

    private validateDeclaredMetadata(
        file: Express.Multer.File,
        detectedMime: string,
        rule: FileRule,
        options: { enforceDeclaredMime: boolean },
    ): void {
        const extension = this.originalExtension(file);
        if (extension && !rule.extensions.includes(extension)) {
            throw new UnsupportedMediaTypeException('File extension does not match the file content');
        }
        if (!options.enforceDeclaredMime) return;
        const declared = this.declaredMime(file);
        // application/octet-stream is a generic fallback some browsers send for
        // known files; the detected content type still decides acceptance.
        if (declared && declared !== 'application/octet-stream' && !rule.declaredMimes.includes(declared)) {
            throw new UnsupportedMediaTypeException('Declared file type does not match the file content');
        }
        // Confirm the table entry is reachable for the detected type.
        if (!FILE_RULES[detectedMime]) {
            throw new UnsupportedMediaTypeException('Unsupported file format');
        }
    }

    private async processImage(buffer: Buffer, mime: string): Promise<Buffer> {
        let metadata;
        try {
            metadata = await sharp(buffer, { animated: mime === 'image/gif' || mime === 'image/webp', limitInputPixels: MAX_IMAGE_PIXELS }).metadata();
        } catch {
            throw new BadRequestException('Invalid or corrupted image file');
        }
        if (!metadata.width || !metadata.height) {
            throw new BadRequestException('Invalid or corrupted image file');
        }
        if (metadata.width > MAX_IMAGE_DIMENSION || metadata.height > MAX_IMAGE_DIMENSION) {
            throw new BadRequestException('Image dimensions exceed limits');
        }
        if (metadata.width * metadata.height > MAX_IMAGE_PIXELS) {
            throw new BadRequestException('Image dimensions exceed limits');
        }
        // Animated images decode every frame, so cap the frame count and the
        // total number of decoded pixels.
        const frameCount = typeof (metadata as any).pages === 'number' && (metadata as any).pages > 0
            ? (metadata as any).pages
            : 1;
        if (frameCount > MAX_ANIMATION_FRAMES) {
            throw new BadRequestException('Image has too many frames');
        }
        if (metadata.width * metadata.height * frameCount > MAX_ANIMATED_PIXELS) {
            throw new BadRequestException('Image dimensions exceed limits');
        }
        try {
            const format = mime === 'image/jpeg' ? 'jpeg' : mime === 'image/png' ? 'png' : mime === 'image/gif' ? 'gif' : 'webp';
            return await sharp(buffer, {
                animated: format === 'gif' || format === 'webp',
                limitInputPixels: MAX_IMAGE_PIXELS,
            })
                .rotate()
                .toFormat(format as any)
                .toBuffer();
        } catch {
            throw new BadRequestException('Invalid or corrupted image file');
        }
    }

    private async writeStoredFile(directory: string, extension: string, buffer: Buffer): Promise<string> {
        await fs.promises.mkdir(directory, { recursive: true });
        const safeExtension = extension.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
        const secureFilename = `${Date.now()}-${crypto.randomBytes(16).toString('hex')}.${safeExtension}`;
        const filePath = path.join(directory, secureFilename);
        try {
            await fs.promises.writeFile(filePath, buffer, { mode: 0o600 });
        } catch (error) {
            await fs.promises.unlink(filePath).catch(() => undefined);
            throw error;
        }
        return secureFilename;
    }

    async validateAndUploadFile(file: Express.Multer.File): Promise<{
        url: string;
        filename: string;
        originalName: string;
        mimetype: string;
        size: number;
    }> {
        if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
            throw new BadRequestException('No file uploaded');
        }
        if (file.size > this.MAX_FILE_SIZE || file.buffer.length > this.MAX_FILE_SIZE) {
            throw new BadRequestException('File size exceeds limit (30MB)');
        }

        const detected = await fileTypeFromBuffer(file.buffer);
        if (!detected) {
            throw new UnsupportedMediaTypeException('Unsupported file format');
        }
        const rule = FILE_RULES[detected.mime];
        if (!rule || !rule.extensions.includes(detected.ext.toLowerCase())) {
            throw new UnsupportedMediaTypeException('File type not allowed');
        }
        this.validateDeclaredMetadata(file, detected.mime, rule, { enforceDeclaredMime: true });

        const storedBuffer = rule.kind === 'image'
            ? await this.processImage(file.buffer, detected.mime)
            : file.buffer;
        if (storedBuffer.length > this.MAX_FILE_SIZE) {
            throw new BadRequestException('File size exceeds limit (30MB)');
        }

        const filename = await this.writeStoredFile(this.uploadDir, detected.ext, storedBuffer);
        return {
            url: `/uploads/${filename}`,
            filename,
            originalName: path.basename(String(file.originalname || filename)),
            mimetype: detected.mime,
            size: storedBuffer.length,
        };
    }

    async validateAndUploadAvatar(file: Express.Multer.File): Promise<string> {
        if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
            throw new BadRequestException('No avatar uploaded');
        }
        if (file.size > 5 * 1024 * 1024 || file.buffer.length > 5 * 1024 * 1024) {
            throw new BadRequestException('Avatar size exceeds limit (5MB)');
        }

        const detected = await fileTypeFromBuffer(file.buffer);
        if (!detected || !IMAGE_MIMES.has(detected.mime)) {
            throw new UnsupportedMediaTypeException('Avatar must be an image (JPEG, PNG, GIF, or WebP)');
        }
        const rule = FILE_RULES[detected.mime];
        // Base64 socket uploads carry a generic filename/mimetype, so content
        // detection and re-encoding are the authoritative checks here.
        this.validateDeclaredMetadata(file, detected.mime, rule, { enforceDeclaredMime: false });

        const storedBuffer = await this.processImage(file.buffer, detected.mime);
        if (storedBuffer.length > 5 * 1024 * 1024) {
            throw new BadRequestException('Avatar size exceeds limit (5MB)');
        }
        const filename = await this.writeStoredFile(this.avatarDir, detected.ext, storedBuffer);
        return `/uploads/avatars/${filename}`;
    }

    // Delete old files (cleanup job)
    async cleanupOldFiles(daysOld: number = 30): Promise<void> {
        const files = await fs.promises.readdir(this.uploadDir);
        const now = Date.now();
        const maxAge = daysOld * 24 * 60 * 60 * 1000;

        for (const file of files) {
            // Skip the avatars directory — profile pictures should persist permanently
            if (file === 'avatars') continue;

            const filePath = path.join(this.uploadDir, file);
            const stats = await fs.promises.stat(filePath);

            // Skip directories
            if (stats.isDirectory()) continue;

            if (now - stats.mtime.getTime() > maxAge) {
                await fs.promises.unlink(filePath);
                console.log(`Deleted old file: ${file} - upload.service.ts:131`);
            }
        }
    }
}
