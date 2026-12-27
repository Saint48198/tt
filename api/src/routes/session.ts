import { Router, Request, Response } from 'express';
import { sessionService } from '../services/sessionService';
import { authenticateRequest, requestToken } from '../utils/authUtil';
import { requireCaptcha } from '../utils/captcha';

const router = Router();

function authCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    secure: process.env.NODE_ENV === 'production',
  };
}

// POST /api/login - used by the public and admin sign-in forms
router.post('/api/login', requireCaptcha('login'), async (req: Request, res: Response) => {
  const { username, password } = req.body;

  try {
    const result = await sessionService.login({ username, password });

    res.cookie('auth_token', result.token, authCookieOptions());

    return res.status(200).json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Internal Server Error';

    if (message === 'Invalid credentials') {
      return res.status(401).json({ error: message });
    }

    if (message.includes('required')) {
      return res.status(400).json({ error: message });
    }

    return res.status(500).json({ error: 'Login failed' });
  }
});

// POST /api/logout
router.post('/api/logout', async (req: Request, res: Response) => {
  try {
    const token = requestToken(req);
    if (token) await sessionService.logout(token);
    res.clearCookie('auth_token', authCookieOptions());
    return res.status(200).json({ message: 'Logout successful' });
  } catch {
    return res.status(500).json({ error: 'Logout failed' });
  }
});

router.get('/api/session', async (req: Request, res: Response) => {
  const user = await authenticateRequest(req, res);
  if (!user) return;
  return res.status(200).json({ message: 'Session is valid', user });
});

router.post('/api/verify-token', async (req: Request, res: Response) => {
  const token = req.body?.token;
  if (!token) return res.status(400).json({ error: 'Token is missing' });

  const user = await authenticateRequest(req, res, token);
  if (!user) return;
  return res.status(200).json({ valid: true, user });
});

export default router;
