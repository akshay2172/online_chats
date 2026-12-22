// backend/src/auth/email.service.ts
import { Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';

@Injectable()
export class EmailService {
  private transporter: nodemailer.Transporter;
  private readonly logger = new Logger(EmailService.name);

  constructor() {
    // TLS certificates are verified by default. A self-signed local test SMTP
    // server (MailHog in CI) can opt out only with an explicit test flag.
    const allowInsecureTls = process.env.SMTP_ALLOW_INSECURE_TLS === 'true';
    if (allowInsecureTls && process.env.NODE_ENV === 'production') {
      throw new Error('SMTP_ALLOW_INSECURE_TLS must not be enabled in production.');
    }
    this.transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: Number(process.env.SMTP_PORT) || 587,
      secure: false, // true for 465, false for other ports
      requireTLS: !allowInsecureTls,
      // Local test SMTP servers (MailHog) do not require authentication.
      // Only enable SMTP AUTH when both credentials are explicitly configured.
      ...(process.env.SMTP_USER && process.env.SMTP_PASS
        ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } }
        : {}),
      ...(allowInsecureTls ? { tls: { rejectUnauthorized: false } } : {}),
    });
  }

  async sendOtpEmail(to: string, otp: string): Promise<boolean> {
    try {
      const mailOptions = {
        from: process.env.SMTP_FROM || '"Global Chat" <noreply@globalchat.com>',
        to,
        subject: 'Your Global Chat Verification Code',
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e0e0e0; border-radius: 10px;">
            <h2 style="color: #6366f1; text-align: center;">Welcome to Global Chat!</h2>
            <p style="font-size: 16px; color: #333;">Please use the following 6-digit code to verify your email address. This code will expire in 10 minutes.</p>
            <div style="background-color: #f3f4f6; padding: 15px; border-radius: 8px; text-align: center; margin: 20px 0;">
              <span style="font-size: 32px; font-weight: bold; letter-spacing: 5px; color: #111827;">${otp}</span>
            </div>
            <p style="font-size: 14px; color: #6b7280; text-align: center;">If you didn't request this code, you can safely ignore this email.</p>
          </div>
        `,
      };

      await this.transporter.sendMail(mailOptions);
      this.logger.log(`OTP email sent to ${to}`);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const stack = error instanceof Error ? error.stack : undefined;
      this.logger.error(`Failed to send OTP email to ${to}: ${message}`, stack);
      return false;
    }
  }

  async sendPasswordResetOtpEmail(to: string, otp: string): Promise<boolean> {
    try {
      await this.transporter.sendMail({
        from: process.env.SMTP_FROM || '"Global Chat" <noreply@globalchat.com>',
        to,
        subject: 'Your Global Chat password reset code',
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e0e0e0; border-radius: 10px;">
            <h2 style="color: #4f46e5;">Reset your password</h2>
            <p style="font-size: 16px; color: #333;">Enter this 6-digit code in Global Chat to choose a new password. It expires in 10 minutes.</p>
            <div style="background-color: #f3f4f6; padding: 15px; border-radius: 8px; text-align: center; margin: 20px 0;">
              <span style="font-size: 32px; font-weight: bold; letter-spacing: 5px; color: #111827;">${otp}</span>
            </div>
            <p style="font-size: 14px; color: #6b7280;">If you didn't request a password reset, you can ignore this email.</p>
          </div>
        `,
      });
      this.logger.log(`Password reset email sent to ${to}`);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const stack = error instanceof Error ? error.stack : undefined;
      this.logger.error(`Failed to send password reset email to ${to}: ${message}`, stack);
      return false;
    }
  }
}
