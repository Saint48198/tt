import bcrypt from 'bcrypt';
import { db } from '../db';

interface User {
  id: number;
  username: string;
  email: string;
  profile_icon?: string;
  instagram?: string;
  portfolio_url?: string;
  roles?: string;
}

interface ListUsersOptions {
  page?: number;
  limit?: number;
  all?: boolean;
  sortBy?: string;
  sortOrder?: string;
  includeDisabled?: boolean;
}

export class DuplicateUserError extends Error {
  public readonly code = 'DUPLICATE_USER';
  constructor(field: 'username' | 'email') {
    super(`That ${field} is already in use.`);
    this.name = 'DuplicateUserError';
  }
}

class UserService {
  private static instance: UserService;
  private constructor() {}
  public static getInstance(): UserService {
    if (!UserService.instance) {
      UserService.instance = new UserService();
    }
    return UserService.instance;
  }

  /**
   * Get all users or paginated users with sorting
   */
  public async getUsers(
    options: ListUsersOptions
  ): Promise<{ total: number; users: User[]; page?: number; limit?: number }> {
    const {
      page = 1,
      limit = 10,
      all = false,
      sortBy = 'username',
      sortOrder = 'asc',
      includeDisabled = false,
    } = options;
    const sortByStr = sortBy.toString();
    const sortOrderStr = sortOrder.toString().toLowerCase();
    const validColumns = ['username', 'email', 'id'];
    if (!validColumns.includes(sortByStr)) throw new Error('Invalid sort column.');
    if (!['asc', 'desc'].includes(sortOrderStr)) throw new Error('Invalid sort order.');

    const disabledFilter = includeDisabled ? '' : 'WHERE u.disabled_date IS NULL';

    const baseSelect = `
      SELECT u.id, u.username, u.email,
             u.profile_icon, u.instagram, u.portfolio_url, STRING_AGG(r.name, ',') as roles
      FROM users u
      LEFT JOIN user_roles ur ON u.id = ur.user_id
      LEFT JOIN roles r ON ur.role_id = r.id
      ${disabledFilter}
      GROUP BY u.id`;

    if (all) {
      const users = await db.all<User>(
        `${baseSelect} ORDER BY ${sortByStr} ${sortOrderStr.toUpperCase()}, u.id`
      );
      return { total: users.length, users };
    }

    const offset = (page - 1) * limit;
    const countFilter = includeDisabled ? '' : 'WHERE disabled_date IS NULL';
    const totalRow = await db.get<{ count: string }>(
      `SELECT COUNT(*) AS count FROM users ${countFilter}`
    );
    const users = await db.all<User>(
      `${baseSelect} ORDER BY ${sortByStr} ${sortOrderStr.toUpperCase()}, u.id LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    return { total: Number(totalRow?.count ?? 0), users, page, limit };
  }

  /**
   * Get a user by ID
   */
  public async getUserById(id: number | string): Promise<User | undefined> {
    return db.get<User>(
      `SELECT u.id, u.username, u.email,
              u.profile_icon, u.instagram, u.portfolio_url, STRING_AGG(r.name, ',') as roles
       FROM users u
       LEFT JOIN user_roles ur ON u.id = ur.user_id
       LEFT JOIN roles r ON ur.role_id = r.id
       WHERE u.id = $1 AND u.disabled_date IS NULL
       GROUP BY u.id`,
      [id]
    );
  }

  /**
   * Create a user. Throws DuplicateUserError when the username or email is taken, including by
   * a deactivated account, because both columns are unique.
   */
  public async createUser(data: {
    username: string;
    email: string;
    password: string;
    instagram?: string | null;
    portfolio_url?: string | null;
  }): Promise<{ id: number }> {
    const { username, email, password, instagram, portfolio_url } = data;
    // Usernames appear in URLs and are looked up without regard to case.
    const existing = await db.get<{ same_username: boolean }>(
      `SELECT LOWER(username) = LOWER($1) AS same_username FROM users
       WHERE LOWER(username) = LOWER($1) OR LOWER(email) = LOWER($2)
       ORDER BY same_username DESC LIMIT 1`,
      [username, email]
    );
    if (existing) throw new DuplicateUserError(existing.same_username ? 'username' : 'email');

    const passwordHash = await bcrypt.hash(password, 10);
    try {
      const result = await db.run(
        `INSERT INTO users (username, email, password_hash, instagram, portfolio_url)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [username, email, passwordHash, instagram || null, portfolio_url || null]
      );
      return { id: result.rows[0].id };
    } catch (error) {
      const { code, constraint } = error as { code?: string; constraint?: string };
      if (code === '23505') {
        throw new DuplicateUserError(constraint?.includes('email') ? 'email' : 'username');
      }
      throw error;
    }
  }

  /**
   * Update a user. The profile fields change only when their key is present, so that an empty
   * value clears them.
   */
  public async updateUser(
    id: number | string,
    updates: {
      username?: string;
      email?: string;
      profile_icon?: string | null;
      instagram?: string | null;
      portfolio_url?: string | null;
    }
  ): Promise<{ success: boolean; changes: number }> {
    const { username, email } = updates;
    const result = await db.run(
      `UPDATE users SET username = COALESCE($1, username), email = COALESCE($2, email),
       profile_icon = CASE WHEN $3::boolean THEN $4 ELSE profile_icon END,
       instagram = CASE WHEN $5::boolean THEN $6 ELSE instagram END,
       portfolio_url = CASE WHEN $7::boolean THEN $8 ELSE portfolio_url END
       WHERE id = $9`,
      [
        username,
        email,
        updates.profile_icon !== undefined,
        updates.profile_icon || null,
        updates.instagram !== undefined,
        updates.instagram || null,
        updates.portfolio_url !== undefined,
        updates.portfolio_url || null,
        id,
      ]
    );
    return { success: result.rowCount > 0, changes: result.rowCount };
  }

  /**
   * Delete a user
   */
  public async deleteUser(id: number | string): Promise<{ success: boolean; changes: number }> {
    const result = await db.run(
      'UPDATE users SET disabled_date = NOW() WHERE id = $1 AND disabled_date IS NULL',
      [id]
    );
    return { success: result.rowCount > 0, changes: result.rowCount };
  }

  /**
   * Get user password hash
   */
  public async getUserPasswordHash(id: number | string): Promise<string | undefined> {
    const user = await db.get<{ id: number; password_hash: string }>(
      'SELECT id, password_hash FROM users WHERE id = $1',
      [id]
    );
    return user?.password_hash;
  }

  /**
   * Update a user's password and sign out their sessions, except the one in keepToken.
   */
  public async updateUserPassword(
    id: number | string,
    newPassword: string,
    keepToken?: string
  ): Promise<void> {
    const newPasswordHash = await bcrypt.hash(newPassword, 10);
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('UPDATE users SET password_hash = $1 WHERE id = $2', [
        newPasswordHash,
        id,
      ]);
      await client.query(
        'DELETE FROM user_tokens WHERE user_id = $1 AND token IS DISTINCT FROM $2',
        [id, keepToken ?? null]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Verify password
   */
  public async verifyPassword(currentPassword: string, passwordHash: string): Promise<boolean> {
    return bcrypt.compare(currentPassword, passwordHash);
  }

  /**
   * Clear profile icon for a user
   */
  public async clearProfileIcon(id: number | string): Promise<void> {
    await db.run('UPDATE users SET profile_icon = NULL WHERE id = $1', [id]);
  }

  /**
   * Assign a role to a user
   */
  public async assignRoleToUser(userId: string, roleId: string): Promise<{ success: boolean }> {
    await db.run('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [userId, roleId]);
    return { success: true };
  }

  /**
   * Remove a role from a user
   */
  public async removeRoleFromUser(userId: string, roleId: string): Promise<{ success: boolean }> {
    await db.run('DELETE FROM user_roles WHERE user_id = $1 AND role_id = $2', [userId, roleId]);
    return { success: true };
  }

  /**
   * Change a user's password
   * Verifies current password, updates to the new password and signs out other sessions
   */
  public async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    keepToken?: string
  ): Promise<{ success: boolean }> {
    const user = await db.get<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = $1',
      [userId]
    );
    if (!user) throw new Error('User not found');
    const isMatch = await bcrypt.compare(currentPassword, user.password_hash);
    if (!isMatch) throw new Error('Incorrect current password');
    await this.updateUserPassword(userId, newPassword, keepToken);
    return { success: true };
  }
}

export const userService = UserService.getInstance();
