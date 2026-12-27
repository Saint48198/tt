import { Router, Request, Response } from 'express';
import { captchaSettings } from '../utils/captcha';

const router = Router();

// GET /api/captcha - the public site key, or null when the captcha is off
router.get('/api/captcha', (_req: Request, res: Response) => {
  const settings = captchaSettings();
  res.set('Cache-Control', 'no-store');
  if (settings.status === 'incomplete') {
    return res.status(503).json({ error: 'The captcha is not set up correctly' });
  }
  return res.status(200).json({ siteKey: settings.status === 'on' ? settings.siteKey : null });
});

export default router;
