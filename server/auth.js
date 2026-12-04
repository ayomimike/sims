const path = require('node:path');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const db = require('./db');
const { recordUserAudit } = require('./user-audit');
const { hasPage, publicUser } = require('./role-access');
const router = express.Router();

const TOKEN_LIFETIME = '8h';
const MIN_PASSWORD_LENGTH = 8;

function getJwtSecret() {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET is not configured in server/.env');
  }
  return process.env.JWT_SECRET;
}

// Verify the token and load the current user so deactivated accounts lose access.
function requireAuth(req, res, next) {
  const authorization = req.get('authorization') || '';
  const [scheme, token] = authorization.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'Sign in to continue.' });
  }

  let payload;
  try {
    payload = jwt.verify(token, getJwtSecret());
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({ error: 'Your session is invalid or has expired. Sign in again.' });
    }
    return next(error);
  }

  if (typeof payload !== 'object' || !Number.isInteger(payload.user_id)) {
    return res.status(401).json({ error: 'Your session is invalid. Sign in again.' });
  }

  const user = db.prepare(
    `SELECT u.user_id, u.name, u.email, u.role, u.custom_role_id,
            r.name AS custom_role_name, r.permissions AS custom_role_permissions
     FROM users u
     LEFT JOIN custom_roles r ON r.custom_role_id = u.custom_role_id
     WHERE user_id = ? AND active = 1`,
  ).get(payload.user_id);

  if (!user) {
    return res.status(401).json({ error: 'This account is inactive or no longer exists.' });
  }

  req.user = publicUser(user);
  return next();
}

// Login returns a short-lived JWT and only safe user details.
router.post('/auth/login', (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || !email.trim()
      || typeof password !== 'string' || !password) {
      return res.status(400).json({ error: 'Enter your email and password.' });
    }

    const user = db.prepare(
      `SELECT u.user_id, u.name, u.email, u.password_hash, u.role, u.custom_role_id,
              r.name AS custom_role_name, r.permissions AS custom_role_permissions
       FROM users u
       LEFT JOIN custom_roles r ON r.custom_role_id = u.custom_role_id
       WHERE u.email = ? AND u.active = 1`,
    ).get(email.trim().toLowerCase());

    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
      return res.status(401).json({ error: 'Wrong email or password.' });
    }

    const token = jwt.sign(
      { user_id: user.user_id, role: user.role },
      getJwtSecret(),
      { expiresIn: TOKEN_LIFETIME },
    );

    db.prepare(
      "UPDATE users SET last_login_at = datetime('now') WHERE user_id = ? AND active = 1",
    ).run(user.user_id);
    return res.json({ token, user: publicUser(user) });
  } catch (error) {
    return next(error);
  }
});

// Return the signed-in user's current account details.
router.get('/auth/me', requireAuth, (req, res) => {
  return res.json({ user: publicUser(req.user) });
});

// Change a password only after confirming the current password.
router.post('/auth/change-password', requireAuth, (req, res, next) => {
  if (!hasPage(req.user, 'settings')) {
    return res.status(403).json({ error: 'You do not have permission to change your password here.' });
  }
  try {
    const { current, next: newPassword } = req.body || {};
    if (typeof current !== 'string' || !current
      || typeof newPassword !== 'string' || !newPassword) {
      return res.status(400).json({ error: 'Enter your current password and a new password.' });
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({
        error: `Your new password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
      });
    }

    const user = db.prepare(
      'SELECT password_hash FROM users WHERE user_id = ? AND active = 1',
    ).get(req.user.user_id);

    if (!user || !bcrypt.compareSync(current, user.password_hash)) {
      return res.status(400).json({ error: 'Your current password is incorrect.' });
    }
    if (current === newPassword) {
      return res.status(400).json({ error: 'Choose a new password different from your current one.' });
    }

    const passwordHash = bcrypt.hashSync(newPassword, 12);
    const changePassword = db.transaction(() => {
      db.prepare(
        'UPDATE users SET password_hash = ? WHERE user_id = ? AND active = 1',
      ).run(passwordHash, req.user.user_id);
      recordUserAudit(db, {
        target: req.user,
        actor: req.user,
        action: 'password_changed',
        changedFields: ['password'],
      });
    });
    changePassword();

    return res.json({ message: 'Password changed successfully.' });
  } catch (error) {
    return next(error);
  }
});

module.exports = { router, requireAuth };
