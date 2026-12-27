import {
  requestToken,
  requireAdmin,
  requireOwnPassword,
  requireSelfOrAdmin,
} from '../utils/authUtil';
// api/src/routes/users.ts
import { Router, Request, Response } from 'express';
import formidable from 'formidable';
import fs from 'fs';
import path from 'path';
import { DuplicateUserError, userService } from '../services/userService';
import { convertImage, UnreadableImageError } from '../utils/convertImage';
import { handleApiError } from '../utils/errorHandler';

const AVATARS_DIR = path.join(__dirname, '..', '..', 'uploads', 'avatars');

// A profile update must never allow one account to unlink another user's file.
function isOwnAvatar(filename: string | undefined, id: string): filename is string {
  return (
    !!filename && /^avatar-\d+-\d+\.webp$/.test(filename) && filename.startsWith(`avatar-${id}-`)
  );
}

const ADMIN_PASSWORD_PATTERN = /^(?=.*[A-Za-z])(?=.*\d)(?=.*[!@#$%^&*])[A-Za-z\d!@#$%^&*]{12,}$/;

const router = Router();

router.param('id', (_req, res, next, id: string) => {
  if (!/^[1-9]\d*$/.test(id)) return res.sendStatus(404);
  next();
});

// GET /api/users - List all users with pagination and sorting
router.get('/api/users', requireAdmin, async (req: Request, res: Response) => {
  const { page, limit, all, sortBy, sortOrder, includeDisabled } = req.query;

  const pageNum = page !== undefined ? Number(Array.isArray(page) ? page[0] : page) : 1;

  const limitNum = limit !== undefined ? Number(Array.isArray(limit) ? limit[0] : limit) : 10;

  const rawSortBy = Array.isArray(sortBy) ? sortBy?.[0] : sortBy;
  const sortByStr = (rawSortBy ?? 'username').toString();

  const rawSortOrder = Array.isArray(sortOrder) ? sortOrder?.[0] : sortOrder;
  const sortOrderStr = (rawSortOrder ?? 'asc').toString().toLowerCase();

  try {
    const result = await userService.getUsers({
      page: pageNum,
      limit: limitNum,
      all: all === 'true',
      sortBy: sortByStr,
      sortOrder: sortOrderStr,
      includeDisabled: includeDisabled === 'true',
    });

    return res.status(200).json(result);
  } catch (error) {
    console.error('Failed to fetch users:', error);
    const message = error instanceof Error ? error.message : 'Failed to fetch users.';
    return res
      .status(error instanceof Error && message.includes('Invalid') ? 400 : 500)
      .json({ error: message });
  }
});

// POST /api/users - Create a user
router.post('/api/users', requireAdmin, async (req: Request, res: Response) => {
  const body = req.body ?? {};
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const username = text(body.username);
  const email = text(body.email);
  const instagram = text(body.instagram);
  const portfolio_url = text(body.portfolio_url);

  if (!username || !email || !body.password) {
    return res.status(400).json({ error: 'Username, email and password are required.' });
  }
  if (username.length > 255 || email.length > 255 || instagram.length > 255) {
    return res
      .status(400)
      .json({ error: 'Username, email and Instagram must be 255 characters or less.' });
  }
  if (portfolio_url.length > 1000) {
    return res.status(400).json({ error: 'Portfolio URL must be 1000 characters or less.' });
  }
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }
  if (typeof body.password !== 'string' || !ADMIN_PASSWORD_PATTERN.test(body.password)) {
    return res.status(400).json({
      error:
        'Password must be at least 12 characters long and use only letters, numbers and !@#$%^&*, with at least one of each.',
    });
  }

  try {
    const { id } = await userService.createUser({
      username,
      email,
      password: body.password,
      instagram,
      portfolio_url,
    });
    return res.status(201).json({ id, message: 'User created successfully' });
  } catch (error) {
    if (error instanceof DuplicateUserError) {
      return res.status(409).json({ error: error.message, code: error.code });
    }
    console.error('Failed to create user:', error);
    return res.status(500).json({ error: 'Failed to create user' });
  }
});

// GET /api/users/:id
router.get('/api/users/:id', requireSelfOrAdmin, async (req: Request, res: Response) => {
  const { id } = req.params;

  if (!id) {
    return res.status(400).json({ error: 'User ID is required' });
  }

  try {
    const user = await userService.getUserById(id);

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    return res.status(200).json(user);
  } catch (err) {
    console.error('Failed to retrieve user', err);
    return res.status(500).json({ error: 'Failed to retrieve user' });
  }
});

// PUT /api/users/:id
router.put('/api/users/:id', requireSelfOrAdmin, async (req: Request, res: Response) => {
  const { id } = req.params;
  const { email, instagram, portfolio_url } = req.body ?? {};
  // Credentials and avatar filenames must go through their dedicated endpoints.
  if (
    ['passwordHash', 'password_hash', 'profile_icon', 'roles'].some((key) =>
      Object.prototype.hasOwnProperty.call(req.body ?? {}, key)
    )
  ) {
    return res.status(400).json({ error: 'Unsupported profile field' });
  }

  if (!id) {
    return res.status(400).json({ error: 'User ID is required' });
  }

  try {
    const result = await userService.updateUser(id, {
      email,
      instagram,
      portfolio_url,
    });

    if (!result.success) {
      return res.status(404).json({ error: 'User not found or no changes made' });
    }

    return res.status(200).json({ message: 'User updated successfully' });
  } catch (err) {
    console.error('Failed to update user', err);
    return res.status(500).json({ error: 'Failed to update user' });
  }
});

// DELETE /api/users/:id
router.delete('/api/users/:id', requireAdmin, async (req: Request, res: Response) => {
  const { id } = req.params;

  if (!id) {
    return res.status(400).json({ error: 'User ID is required' });
  }

  try {
    const result = await userService.deleteUser(id);

    if (!result.success) {
      return res.status(404).json({ error: 'User not found' });
    }

    // 204 No Content
    return res.status(204).end();
  } catch (err) {
    console.error('Failed to delete user', err);
    return res.status(500).json({ error: 'Failed to delete user' });
  }
});

/**
 * PUT /api/users/:id/password
 */
router.put('/api/users/:id/password', requireSelfOrAdmin, async (req: Request, res: Response) => {
  const { id } = req.params;
  const { currentPassword, newPassword } = req.body ?? {};

  if (!id || !currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  try {
    const passwordHash = await userService.getUserPasswordHash(id);

    if (!passwordHash) {
      return res.status(404).json({ error: 'User not found' });
    }

    const isMatch = await userService.verifyPassword(currentPassword, passwordHash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Current password is incorrect' });
    }

    if (!ADMIN_PASSWORD_PATTERN.test(newPassword)) {
      return res.status(400).json({
        error:
          'New password must be at least 12 characters long, include a number, a letter, and a special character.',
      });
    }

    const isSelf = String(res.locals.actor.id) === id;
    await userService.updateUserPassword(id, newPassword, isSelf ? requestToken(req) : undefined);

    return res.status(200).json({ message: 'Password updated successfully' });
  } catch (err: unknown) {
    return handleApiError(err, res, 'Failed to update password', 500);
  }
});

/**
 * POST /api/users/:id/avatar - Upload a profile icon image
 */
router.post('/api/users/:id/avatar', requireSelfOrAdmin, async (req: Request, res: Response) => {
  const { id } = req.params;

  if (!id) {
    return res.status(400).json({ error: 'User ID is required' });
  }

  // Ensure avatars directory exists
  if (!fs.existsSync(AVATARS_DIR)) {
    fs.mkdirSync(AVATARS_DIR, { recursive: true });
  }

  const form = formidable({
    maxFileSize: 5 * 1024 * 1024, // 5MB
    filter: ({ mimetype }) => !!mimetype && mimetype.startsWith('image/'),
  });

  try {
    form.on('error', (err) => console.error('[avatar] form:error', err));
    form.on('aborted', () => console.error('[avatar] form:aborted (client disconnected)'));
    form.on('file', (name, file) => {
      console.log(
        `[avatar] form:file name=${name} originalFilename=${file.originalFilename} size=${file.size}`
      );
    });
    req.on('aborted', () => console.error('[avatar] req:aborted'));
    req.on('error', (err) => console.error('[avatar] req:error', err));

    const { files } = await new Promise<{ files: unknown }>((resolve, reject) => {
      form.parse(req, (err, _fields, parsedFiles) => {
        if (err) return reject(err);
        return resolve({ files: parsedFiles });
      });
    });

    const filesObj = (files || {}) as Record<string, unknown>;
    const fileField = filesObj['file'];
    const file = Array.isArray(fileField) ? fileField[0] : fileField;

    if (
      !file ||
      typeof file !== 'object' ||
      typeof (file as { filepath?: unknown }).filepath !== 'string'
    ) {
      return res.status(400).json({ error: 'No image file provided' });
    }

    const uploadedFile = file as { filepath: string };

    // Resize and convert to webp
    const filename = `avatar-${id}-${Date.now()}.webp`;
    const outputPath = path.join(AVATARS_DIR, filename);

    try {
      await convertImage(uploadedFile.filepath, (image) =>
        image.resize(256, 256, { fit: 'cover' }).webp({ quality: 85 }).toFile(outputPath)
      );
    } finally {
      // Clean up temp file
      try {
        fs.unlinkSync(uploadedFile.filepath);
      } catch {
        /* ignore */
      }
    }

    // Delete old avatar file if it exists
    const existingUser = await userService.getUserById(id);
    if (existingUser?.profile_icon) {
      const oldFilename = existingUser.profile_icon.split('/').pop();
      if (isOwnAvatar(oldFilename, id)) {
        const oldPath = path.join(AVATARS_DIR, oldFilename);
        try {
          fs.unlinkSync(oldPath);
        } catch {
          /* ignore */
        }
      }
    }

    // Save the path to the database
    const avatarUrl = `/api/uploads/avatars/${filename}`;
    await userService.updateUser(id, { profile_icon: avatarUrl });

    return res.status(200).json({ profile_icon: avatarUrl });
  } catch (uploadErr) {
    console.error('Avatar upload error:', uploadErr);
    if ((uploadErr as { code?: number }).code === 1009) {
      return res.status(400).json({ error: 'File too large. Maximum size is 5MB.' });
    }
    if (uploadErr instanceof UnreadableImageError) {
      return res.status(400).json({ error: uploadErr.message });
    }
    const message =
      uploadErr instanceof Error ? uploadErr.message : 'Failed to process avatar image';
    return res.status(500).json({ error: message });
  }
});

/**
 * DELETE /api/users/:id/avatar - Remove the profile icon
 */
router.delete('/api/users/:id/avatar', requireSelfOrAdmin, async (req: Request, res: Response) => {
  const { id } = req.params;

  if (!id) {
    return res.status(400).json({ error: 'User ID is required' });
  }

  try {
    const existingUser = await userService.getUserById(id);

    if (existingUser?.profile_icon) {
      const oldFilename = existingUser.profile_icon.split('/').pop();
      if (isOwnAvatar(oldFilename, id)) {
        const oldPath = path.join(AVATARS_DIR, oldFilename);
        try {
          fs.unlinkSync(oldPath);
        } catch {
          /* ignore */
        }
      }
    }

    // Clear profile_icon in DB — use a dedicated method to set null
    await userService.clearProfileIcon(id);

    return res.status(200).json({ message: 'Avatar removed successfully' });
  } catch (err) {
    console.error('Failed to remove avatar:', err);
    return res.status(500).json({ error: 'Failed to remove avatar' });
  }
});

// GET, PUT, etc. not allowed on /api/user-roles
router.all('/api/user-roles', requireAdmin, (req: Request, res: Response) => {
  res.setHeader('Allow', 'POST, DELETE');
  return res.status(405).end(`Method ${req.method} Not Allowed`);
});

// POST /api/user/change-password
router.post(
  '/api/user/change-password',
  requireOwnPassword,
  async (req: Request, res: Response) => {
    const { currentPassword, newPassword, confirmNewPassword } = req.body;
    const userId = res.locals.actor.id;

    if (!userId || !currentPassword || !newPassword || !confirmNewPassword) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    if (newPassword !== confirmNewPassword) {
      return res.status(400).json({ error: 'New passwords do not match' });
    }

    // Validate password strength
    const passwordRegex = /^(?=.*[a-zA-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{12,}$/;

    if (!passwordRegex.test(newPassword)) {
      return res.status(400).json({
        error:
          'Password must be at least 12 characters long, alphanumeric, and include at least one special character.',
      });
    }

    try {
      await userService.changePassword(userId, currentPassword, newPassword, requestToken(req));
      return res.status(200).json({ message: 'Password changed successfully' });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Internal server error';

      if (message === 'User not found') {
        return res.status(404).json({ error: message });
      }
      if (message === 'Incorrect current password') {
        return res.status(403).json({ error: message });
      }

      console.error('Error changing password:', error);
      return res.status(500).json({ error: message });
    }
  }
);

export default router;
