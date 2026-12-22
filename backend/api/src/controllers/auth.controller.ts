import type { Request, Response } from 'express';
import { env } from '../config/env';
import { AppError } from '../middleware/errorHandler';
import {
  getCurrentUser,
  loginUser,
  logoutUser,
  registerPatient,
  rotateRefreshToken,
} from '../services/auth.service';
import { asyncHandler } from '../utils/asyncHandler';

const REFRESH_COOKIE_NAME = 'careloop_refresh_token';
const REFRESH_COOKIE_PATH = '/api/v1/auth';

function getCookieOptions(expires?: Date) {
  return {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: (env.cookieSecure ? 'none' : 'lax') as 'none' | 'lax',
    path: REFRESH_COOKIE_PATH,
    ...(expires ? { expires } : {}),
  };
}

function getRequestMeta(req: Request) {
  return {
    ipAddress: req.ip ?? null,
    userAgent: req.get('user-agent') ?? null,
  };
}

export const register = asyncHandler(async (req: Request, res: Response) => {
  const result = await registerPatient(req.body, getRequestMeta(req));
  res.cookie(
    REFRESH_COOKIE_NAME,
    result.refreshToken,
    getCookieOptions(result.refreshTokenExpiresAt)
  );
  res.status(201).json({
    success: true,
    data: {
      accessToken: result.accessToken,
      user: result.user,
    },
  });
});

export const login = asyncHandler(async (req: Request, res: Response) => {
  const result = await loginUser(req.body, getRequestMeta(req));
  res.cookie(
    REFRESH_COOKIE_NAME,
    result.refreshToken,
    getCookieOptions(result.refreshTokenExpiresAt)
  );
  res.status(200).json({
    success: true,
    data: {
      accessToken: result.accessToken,
      user: result.user,
    },
  });
});

export const refresh = asyncHandler(async (req: Request, res: Response) => {
  const rawToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
  if (!rawToken) {
    throw new AppError(401, 'Refresh token missing', 'INVALID_REFRESH_TOKEN');
  }

  try {
    const result = await rotateRefreshToken(rawToken, getRequestMeta(req));
    res.cookie(
      REFRESH_COOKIE_NAME,
      result.refreshToken,
      getCookieOptions(result.refreshTokenExpiresAt)
    );
    res.status(200).json({
      success: true,
      data: {
        accessToken: result.accessToken,
        user: result.user,
      },
    });
  } catch (err) {
    res.clearCookie(REFRESH_COOKIE_NAME, getCookieOptions());
    throw err;
  }
});

export const logout = asyncHandler(async (req: Request, res: Response) => {
  const rawToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
  await logoutUser(rawToken, req.user, getRequestMeta(req));
  res.clearCookie(REFRESH_COOKIE_NAME, getCookieOptions());
  res.status(200).json({
    success: true,
    data: { message: 'Logged out successfully' },
  });
});

export const me = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError(401, 'Authentication required', 'UNAUTHORIZED');
  }
  const user = await getCurrentUser(req.user.id);
  res.status(200).json({
    success: true,
    data: { user },
  });
});
