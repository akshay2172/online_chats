import { Controller, Post, Body, Res, Req, UseGuards, Get, Patch, Delete } from '@nestjs/common';
import { Response, Request } from 'express';
import { AuthService } from './auth.service';
import { SignupDto } from './dto/signup.dto';
import { LoginDto } from './dto/login.dto';
import { JwtAuthGuard } from './jwt-auth.guard';

const configuredSameSite = process.env.AUTH_COOKIE_SAME_SITE?.toLowerCase();
const cookieSameSite: 'lax' | 'strict' | 'none' =
  configuredSameSite === 'strict' || configuredSameSite === 'lax' || configuredSameSite === 'none'
    ? configuredSameSite
    : process.env.NODE_ENV === 'production' ? 'none' : 'lax';
const cookieSecure = process.env.AUTH_COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production' || cookieSameSite === 'none';
const cookieDomain = process.env.AUTH_COOKIE_DOMAIN || undefined;
const configuredRefreshDays = Number(process.env.REFRESH_TOKEN_INACTIVITY_DAYS || 7);
const refreshCookieMaxAge = (Number.isFinite(configuredRefreshDays) && configuredRefreshDays >= 1 && configuredRefreshDays <= 90
  ? configuredRefreshDays
  : 7) * 24 * 60 * 60 * 1000;

const COOKIE_OPTIONS = {
  httpOnly: true,
  secure: cookieSecure,
  sameSite: cookieSameSite,
  path: '/',
  ...(cookieDomain ? { domain: cookieDomain } : {}),
};

const ACCESS_TOKEN_COOKIE_OPTIONS = {
  ...COOKIE_OPTIONS,
  maxAge: 15 * 60 * 1000, // 15 mins
};

const REFRESH_TOKEN_COOKIE_OPTIONS = {
  ...COOKIE_OPTIONS,
  maxAge: refreshCookieMaxAge,
};

@Controller('api/auth')
export class AuthController {
  constructor(private authService: AuthService) { }

  @Post('signup')
  async signup(@Body() body: SignupDto) {
    return await this.authService.signup(body);
  }

  @Post('login')
  async login(
    @Body() body: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const data = await this.authService.login(body.email, body.password);
    
    // Set httpOnly cookies
    res.cookie('accessToken', data.accessToken, ACCESS_TOKEN_COOKIE_OPTIONS);
    res.cookie('refreshToken', data.refreshToken, REFRESH_TOKEN_COOKIE_OPTIONS);

    const { refreshToken: _refreshToken, ...safeData } = data;
    return safeData;
  }

  // 🔧 Developer owner login. Disabled unless DEV_LOGIN_ENABLED=true on the server.
  @Post('dev-owner-login')
  async devOwnerLogin(
    @Body() body: { secret?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const data = await this.authService.devOwnerLogin(body?.secret);

    res.cookie('accessToken', data.accessToken, ACCESS_TOKEN_COOKIE_OPTIONS);
    res.cookie('refreshToken', data.refreshToken, REFRESH_TOKEN_COOKIE_OPTIONS);

    const { refreshToken: _refreshToken, ...safeData } = data;
    return safeData;
  }

  @Post('refresh')
  async refreshAccessToken(
    @Req() req: Request,
    @Body() body: { refreshToken?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const refreshToken = req.cookies?.refreshToken || body?.refreshToken;
    const data = await this.authService.refreshAccessToken(refreshToken);

    // Parallel tabs can refresh the same old token during the grace period.
    // Only the winning request sets the new refresh cookie.
    res.cookie('accessToken', data.accessToken, ACCESS_TOKEN_COOKIE_OPTIONS);
    if (data.refreshToken) res.cookie('refreshToken', data.refreshToken, REFRESH_TOKEN_COOKIE_OPTIONS);

    const { refreshToken: _refreshToken, ...safeData } = data;
    return safeData;
  }

  @Post('logout')
  async logout(
    @Req() req: Request,
    @Body() _body: { userId?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.logout(req.cookies?.accessToken, req.cookies?.refreshToken);
    
    res.clearCookie('accessToken', COOKIE_OPTIONS);
    res.clearCookie('refreshToken', COOKIE_OPTIONS);

    return { message: 'Logged out successfully' };
  }

  @Post('change-password')
  @UseGuards(JwtAuthGuard)
  async changePassword(
    @Req() req: any,
    @Body() body: { oldPassword?: string; currentPassword?: string; newPassword: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const userId = req.user.userId;
    const oldPass = body.oldPassword || body.currentPassword || '';
    const result = await this.authService.changePassword(userId, oldPass, body.newPassword);

    // Clear cookies after password change so user re-authenticates
    res.clearCookie('accessToken', COOKIE_OPTIONS);
    res.clearCookie('refreshToken', COOKIE_OPTIONS);

    return result;
  }

  @Get('account')
  @UseGuards(JwtAuthGuard)
  async getAccount(@Req() req: any) {
    return await this.authService.getAccountDetails(req.user.userId);
  }

  @Patch('account')
  @UseGuards(JwtAuthGuard)
  async updateAccount(
    @Req() req: any,
    @Body() body: { displayName?: string; username?: string; email?: string; currentPassword?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const account = await this.authService.updateAccount(req.user.userId, body);
    if (account.username !== req.user.username) {
      const accessToken = this.authService.generateAccessToken(
        req.user.userId,
        account.username,
        req.user.isOwner,
        req.user.sessionId,
      );
      res.cookie('accessToken', accessToken, ACCESS_TOKEN_COOKIE_OPTIONS);
    }
    return account;
  }

  @Get('privacy')
  @UseGuards(JwtAuthGuard)
  async getPrivacySettings(@Req() req: any) {
    return await this.authService.getPrivacySettings(req.user.userId);
  }

  @Patch('privacy')
  @UseGuards(JwtAuthGuard)
  async updatePrivacySettings(
    @Req() req: any,
    @Body() body: {
      lastSeenVisibility?: 'everyone' | 'nobody';
      showOnlineStatus?: boolean;
      dmPrivacy?: 'everyone' | 'friends' | 'nobody';
      roomInvitePrivacy?: 'everyone' | 'friends';
    },
  ) {
    return await this.authService.updatePrivacySettings(req.user.userId, body);
  }

  @Get('notification-settings')
  @UseGuards(JwtAuthGuard)
  async getNotificationSettings(@Req() req: any) {
    return await this.authService.getNotificationSettings(req.user.userId);
  }

  @Patch('notification-settings')
  @UseGuards(JwtAuthGuard)
  async updateNotificationSettings(
    @Req() req: any,
    @Body() body: { notificationMode?: 'all' | 'mentions_and_dms' | 'nothing' },
  ) {
    return await this.authService.updateNotificationSettings(req.user.userId, body);
  }

  @Get('language-region')
  @UseGuards(JwtAuthGuard)
  async getLanguageRegionSettings(@Req() req: any) {
    return await this.authService.getLanguageRegionSettings(req.user.userId);
  }

  @Patch('language-region')
  @UseGuards(JwtAuthGuard)
  async updateLanguageRegionSettings(
    @Req() req: any,
    @Body() body: {
      language?: 'en' | 'es' | 'fr' | 'de' | 'hi' | 'ar' | 'zh' | 'ja';
      dateFormat?: 'DD/MM/YYYY' | 'MM/DD/YYYY';
      timeFormat?: '12h' | '24h';
      timeZoneMode?: 'automatic' | 'manual';
      manualTimeZone?: string;
    },
  ) {
    return await this.authService.updateLanguageRegionSettings(req.user.userId, body);
  }

  @Delete('account')
  @UseGuards(JwtAuthGuard)
  async deleteAccount(
    @Req() req: any,
    @Body() body: { password?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.deleteAccount(req.user.userId, body.password || '');
    res.clearCookie('accessToken', COOKIE_OPTIONS);
    res.clearCookie('refreshToken', COOKIE_OPTIONS);
    return result;
  }

  // --- 📧 EMAIL OTP ENDPOINTS ---
  
  @Post('send-otp')
  async sendOtp(@Body() body: { userId: string }) {
    return await this.authService.generateAndSendOtp(body.userId);
  }

  @Post('verify-otp')
  async verifyOtp(@Body() body: { userId: string; otp: string }) {
    return await this.authService.verifyOtp(body.userId, body.otp);
  }

  @Post('resend-otp')
  async resendOtp(@Body() body: { userId: string }) {
    return await this.authService.resendOtp(body.userId);
  }

  @Post('forgot-password')
  async requestPasswordReset(@Body() body: { email: string }) {
    return await this.authService.requestPasswordReset(body.email);
  }

  @Post('reset-password')
  async resetPasswordWithOtp(@Body() body: { email: string; otp: string; newPassword: string }) {
    return await this.authService.resetPasswordWithOtp(body.email, body.otp, body.newPassword);
  }

  @Get('email-verification/status')
  @UseGuards(JwtAuthGuard)
  async getEmailVerificationStatus(@Req() req: any) {
    return await this.authService.getEmailVerificationStatus(req.user.userId);
  }

  @Post('email-verification/send-otp')
  @UseGuards(JwtAuthGuard)
  async sendAuthenticatedOtp(@Req() req: any) {
    return await this.authService.generateAndSendOtp(req.user.userId);
  }

  @Post('email-verification/resend-otp')
  @UseGuards(JwtAuthGuard)
  async resendAuthenticatedOtp(@Req() req: any) {
    return await this.authService.resendOtp(req.user.userId);
  }

  @Post('email-verification/verify-otp')
  @UseGuards(JwtAuthGuard)
  async verifyAuthenticatedOtp(
    @Req() req: any,
    @Body() body: { otp: string },
  ) {
    return await this.authService.verifyOtp(req.user.userId, body.otp);
  }
}
