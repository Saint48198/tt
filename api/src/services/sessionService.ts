import { generateToken } from '../utils/jwt';
import { db } from '../db';
import { verifyUser } from '../utils/verifyUser';
import { Role } from '@shared/types';

interface LoginRequest {
  username: string;
  password: string;
}

interface LoginResponse {
  message: string;
  token: string;
}

class SessionService {
  private static instance: SessionService;

  private constructor() {
    // Private constructor prevents direct instantiation
  }

  public static getInstance(): SessionService {
    if (!SessionService.instance) {
      SessionService.instance = new SessionService();
    }
    return SessionService.instance;
  }

  /**
   * Authenticate user and generate JWT token
   */
  public async login(request: LoginRequest): Promise<LoginResponse> {
    const { username, password } = request;

    if (!username || !password) {
      throw new Error('Username and password are required');
    }

    const { user, error } = await verifyUser(username, password);

    if (error) {
      throw new Error(
        error === 'Internal Server Error' ? 'Internal Server Error' : 'Invalid credentials'
      );
    }

    if (!user) {
      throw new Error('Invalid credentials');
    }

    const roles = (
      await db.all<Role>(
        `SELECT roles.name
         FROM roles
         INNER JOIN user_roles ON roles.id = user_roles.role_id
         WHERE user_roles.user_id = $1`,
        [user.id]
      )
    ).map((role: { name: string }) => role.name);

    const payload = { id: user.id, username: user.username, email: user.email, roles };
    const token = generateToken(payload);

    await db.run('INSERT INTO user_tokens (user_id, token) VALUES ($1, $2)', [user.id, token]);

    return { message: 'Login successful', token };
  }

  /**
   * Logout user by revoking token
   */
  public async logout(token: string): Promise<void> {
    // Retrying after a lost response is safe even if the session is already gone.
    await db.run('DELETE FROM user_tokens WHERE token = $1', [token]);
  }
}

export const sessionService = SessionService.getInstance();
