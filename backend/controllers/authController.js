const prisma = require('../config/prisma');
const logger = require('../config/logger');
const crypto = require('crypto');
const { generateToken, hashPassword, comparePassword, validatePassword, createDriverSignupToken, readDriverSignupToken } = require('../services/auth');
const { sendPasswordResetEmail, sendDriverSignupEmail } = require('../services/email');
const { generateSecret, matchedTotpCounter, generateRecoveryCodes, encryptTotpSecret, decryptTotpSecret, hashRecoveryCode, localMfaBypass } = require('../services/adminMfa');
const QRCode = require('qrcode');
const { isSeedInviteOnly, isInvitedDriver, assertSeedAccess } = require('../services/seedAccess');

exports.requestDriverInvitation = async (req, res) => {
  const { email } = req.validatedData;
  if (isInvitedDriver(email)) {
    const existing = await prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true },
    });
    if (!existing) {
      const token = await createDriverSignupToken(email);
      try {
        await sendDriverSignupEmail(email, token);
      } catch {
        logger.error('Driver signup invitation delivery failed');
      }
    }
  }
  res.status(202).json({ message: 'If this address is invited and needs an account, you will receive a setup link.' });
};

exports.completeDriverSignup = async (req, res) => {
  const { token, name, password } = req.validatedData;
  const email = await readDriverSignupToken(token);
  const invalid = () => res.status(400).json({ error: 'This setup link is invalid, expired, or already used.' });
  if (!isInvitedDriver(email)) return invalid();
  const existing = await prisma.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true },
  });
  if (existing) return invalid();
  const validation = await validatePassword(password);
  if (!validation.valid) return res.status(400).json({ error: validation.error });
  try {
    await prisma.user.create({ data: { email, name, role: 'driver', password: await hashPassword(password) } });
  } catch (error) {
    if (error.code === 'P2002') return invalid();
    throw error;
  }
  res.status(201).json({ message: 'Your driver account is ready. Sign in to continue.' });
};

exports.register = async (req, res, next) => {
  try {
    if (isSeedInviteOnly()) return res.status(403).json({ error: 'Use your ParknQuik seed invitation to access an existing account' });
    const { name, email, password } = req.validatedData;

    // Async password validation (for breached password check)
    const passwordValidation = await validatePassword(password);
    if (!passwordValidation.valid) {
      return res.status(400).json({ error: passwordValidation.error });
    }

    const existingUser = await prisma.user.findUnique({
      where: { email }
    });

    if (existingUser) {
      return res.status(400).json({ error: 'User already exists' });
    }

    const hashedPassword = await hashPassword(password);

    const user = await prisma.user.create({
      data: {
        name,
        email,
        password: hashedPassword,
        role: 'driver'
      }
    });

    const token = await generateToken(user);

    const response = {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        canHost: user.canHost ?? false
      },
      token
    };

    // Include warnings if any
    if (passwordValidation.warnings) {
      response.warnings = passwordValidation.warnings;
    }

    res.status(201).json(response);
  } catch (error) {
    next(error);
  }
};

exports.changePassword = async (req, res, next) => {
  try {
    const { oldPassword, newPassword } = req.validatedData;
    const userId = req.user.id;

    // Get user
    const user = await prisma.user.findUnique({
      where: { id: userId }
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Verify old password
    const isValidOldPassword = await comparePassword(oldPassword, user.password);
    if (!isValidOldPassword) {
      return res.status(401).json({ error: 'Current password is incorrect' });
    }

    if (await comparePassword(newPassword, user.password)) {
      return res.status(400).json({ error: 'New password must be different from your current password' });
    }

    // Validate new password (for breached password check)
    const passwordValidation = await validatePassword(newPassword);
    if (!passwordValidation.valid) {
      return res.status(400).json({ error: passwordValidation.error });
    }

    // Hash and update
    const hashedPassword = await hashPassword(newPassword);
    await prisma.user.update({
      where: { id: userId },
      data: {
        password: hashedPassword,
        mustChangePassword: false,
        updatedAt: new Date()
      }
    });

    const response = { message: 'Password changed successfully' };

    if (passwordValidation.warnings) {
      response.warnings = passwordValidation.warnings;
    }

    res.json(response);
   } catch (error) {
     next(error);
   }
};

exports.login = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const user = await prisma.user.findUnique({
      where: { email }
    });

    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    if (!user.isActive) return res.status(401).json({ error: 'Invalid credentials' });

    const isValidPassword = await comparePassword(password, user.password);

    if (!isValidPassword) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    assertSeedAccess(user.email);

    const isAdmin = user.role === 'admin';
    const mfaRequired = isAdmin && !localMfaBypass();
    const token = await generateToken(user, { mfaVerified: !mfaRequired });

    res.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        canHost: user.canHost ?? false,
        isPlatformOwner: user.isPlatformOwner ?? false,
        mfaEnabled: user.mfaEnabled ?? false,
        mustChangePassword: user.mustChangePassword ?? false,
        phone: user.phone ?? null,
        profileImageUrl: user.profileImageUrl ?? null,
      },
      token,
      mfaRequired: mfaRequired && user.mfaEnabled,
      mfaEnrollmentRequired: mfaRequired && !user.mfaEnabled,
      mustChangePassword: user.mustChangePassword ?? false,
    });
  } catch (error) {
    next(error);
  }
};

exports.beginAdminMfa = async (req, res, next) => {
  try {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
    const current = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!current || current.mfaEnabled) return res.status(409).json({ error: 'MFA is already enrolled for this account' });
    const secret = generateSecret();
    const uri = `otpauth://totp/ParknQuik:${encodeURIComponent(req.user.email)}?secret=${secret}&issuer=ParknQuik&digits=6&period=30`;
    const qrCode = await QRCode.toDataURL(uri);
    await prisma.user.update({ where: { id: req.user.id }, data: { mfaSecret: encryptTotpSecret(secret), mfaEnabled: false, lastMfaCounter: null } });
    return res.json({ secret, qrCode });
  } catch (error) { return next(error); }
};

exports.verifyAdminMfa = async (req, res, next) => {
  try {
    const { code } = req.body || {};
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    const counter = user?.mfaSecret ? matchedTotpCounter(decryptTotpSecret(user.mfaSecret), code) : null;
    if (!user || user.role !== 'admin' || user.mfaEnabled || counter === null) {
      return res.status(400).json({ error: 'Invalid authenticator code' });
    }
    const recoveryCodes = generateRecoveryCodes();
    const enrolled = await prisma.user.updateMany({
      where: { id: user.id, role: 'admin', mfaEnabled: false, mfaSecret: user.mfaSecret },
      data: { mfaEnabled: true, mfaRecoveryCodes: recoveryCodes.map(hashRecoveryCode), lastMfaCounter: counter },
    });
    if (enrolled.count !== 1) return res.status(409).json({ error: 'MFA enrollment has already been completed' });
    const token = await generateToken(user, { mfaVerified: true });
    return res.json({ token, recoveryCodes });
  } catch (error) { return next(error); }
};

exports.challengeAdminMfa = async (req, res, next) => {
  try {
    const { code } = req.body || {};
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user || user.role !== 'admin' || !user.mfaEnabled) return res.status(400).json({ error: 'MFA is not enrolled' });
    const counter = matchedTotpCounter(decryptTotpSecret(user.mfaSecret), code);
    let valid = false;
    if (counter !== null) {
      const consumed = await prisma.user.updateMany({
        where: { id: user.id, mfaEnabled: true, OR: [{ lastMfaCounter: null }, { lastMfaCounter: { lt: counter } }] },
        data: { lastMfaCounter: counter },
      });
      valid = consumed.count === 1;
    }
    const recoveryCodes = user.mfaRecoveryCodes || [];
    if (!valid && typeof code === 'string') {
      const hashedCode = hashRecoveryCode(code);
      const index = recoveryCodes.indexOf(hashedCode);
      if (index >= 0) {
        const consumed = await prisma.user.updateMany({
          where: { id: user.id, mfaRecoveryCodes: { has: hashedCode } },
          data: { mfaRecoveryCodes: recoveryCodes.filter((_, item) => item !== index) },
        });
        valid = consumed.count === 1;
      }
    }
    if (!valid) return res.status(400).json({ error: 'Invalid authenticator code' });
    const token = await generateToken(user, { mfaVerified: true });
    return res.json({ token });
  } catch (error) { return next(error); }
};

/**
 * Get current user
 */
exports.getCurrentUser = async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        canHost: true,
        isPlatformOwner: true,
        mfaEnabled: true,
        phone: true,
        profileImageUrl: true,
        createdAt: true
      }
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json(user);
  } catch (error) {
    next(error);
  }
};

/**
 * Logout user
 */
exports.logout = async (req, res, next) => {
  try {
    // If using JWT blacklist or refresh tokens, invalidate them here
    // For now, logout is handled client-side by removing the token
    res.json({ message: 'Logged out successfully' });
  } catch (error) {
    next(error);
  }
};

/**
 * Forgot password - Send reset token via email
 */
exports.forgotPassword = async (req, res, next) => {
  try {
    const { email } = req.validatedData;

    // Find user by email
    const user = await prisma.user.findUnique({
      where: { email }
    });

    // Always return success message (security: don't reveal if email exists)
    // This prevents email enumeration attacks
    const successMessage = 'If an account exists with that email, a password reset link has been sent.';

    if (!user) {
      return res.json({ message: successMessage });
    }

    try {
      assertSeedAccess(user.email);
    } catch {
      return res.json({ message: successMessage });
    }

    // Generate reset token (32 bytes = 64 hex characters)
    const resetToken = crypto.randomBytes(32).toString('hex');

    // Set expiry to 1 hour from now
    const resetExpires = new Date(Date.now() + 3600000); // 1 hour

    // Save token to database
    await prisma.user.update({
      where: { id: user.id },
      data: {
        resetPasswordToken: resetToken,
        resetPasswordExpires: resetExpires
      }
    });

    // Send email
    try {
      await sendPasswordResetEmail(user.email, user.name, resetToken);
     } catch (emailError) {
       // Don't expose email sending failures to client
     }

    res.json({ message: successMessage });
   } catch (error) {
     next(error);
   }
};

/**
 * Reset password - Validate token and update password
 */
exports.resetPassword = async (req, res, next) => {
  try {
    const { token, newPassword } = req.validatedData;

    // Find user with valid token
    const user = await prisma.user.findFirst({
      where: {
        resetPasswordToken: token,
        resetPasswordExpires: {
          gt: new Date() // Token not expired
        }
      }
    });

    if (!user) {
      return res.status(400).json({
        error: 'Invalid or expired reset token. Please request a new password reset.'
      });
    }

    // Validate new password (HIBP breach check)
    const passwordValidation = await validatePassword(newPassword);
    if (!passwordValidation.valid) {
      return res.status(400).json({ error: passwordValidation.error });
    }

    // Hash new password
    const hashedPassword = await hashPassword(newPassword);

    // Update password and clear reset token
    await prisma.user.update({
      where: { id: user.id },
      data: {
        password: hashedPassword,
        resetPasswordToken: null,
        resetPasswordExpires: null,
        updatedAt: new Date()
      }
    });

    const response = { message: 'Password reset successfully. You can now log in with your new password.' };

    // Include warnings if any
    if (passwordValidation.warnings) {
      response.warnings = passwordValidation.warnings;
    }

    res.json(response);
  } catch (error) {
    logger.error('Reset password error:', error);
    next(error);
  }
};
