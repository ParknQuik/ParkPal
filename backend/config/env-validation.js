const logger = require('./logger');
const { isCloudSqlConnector, matchesCloudSqlTarget } = require('./cloudSql');

/**
 * Environment Variable Validation
 * Validates required environment variables on startup
 */

const REQUIRED_VARS = {
  production: [
    'DATABASE_URL',
    'KNOWLEDGE_DATABASE_URL',
    'GCS_BUCKET_NAME',
    'JWT_SECRET',
    'ADMIN_MFA_ENCRYPTION_KEY',
    'NODE_ENV',
    'PORT',
  ],
  development: [
    'DATABASE_URL',
    'KNOWLEDGE_DATABASE_URL',
    'GCS_BUCKET_NAME',
    'JWT_SECRET',
  ],
  test: [
    'DATABASE_URL',
    'KNOWLEDGE_DATABASE_URL',
    'JWT_SECRET',
  ],
};

const RECOMMENDED_VARS = [
  'REDIS_URL',
  'PAYMONGO_SECRET_KEY',
  'PAYMONGO_PUBLIC_KEY',
  'GOOGLE_MAPS_API_KEY',
  'GOOGLE_PLACES_API_KEY',
  'FRONTEND_URL',
];

const SECRET_VARS = [
  'JWT_SECRET',
  'ADMIN_MFA_ENCRYPTION_KEY',
  'QR_SECRET',
  'PAYMONGO_SECRET_KEY',
  'PAYMONGO_WEBHOOK_SECRET',
];

/**
 * Validate JWT secret strength
 */
function validateJwtSecret(secret) {
  if (!secret) return false;

  // Check if it's a placeholder
  const placeholders = [
    'your_jwt_secret',
    'change_this',
    'test_jwt',
    'development',
  ];

  const isPlaceholder = placeholders.some(p =>
    secret.toLowerCase().includes(p)
  );

  if (isPlaceholder && process.env.NODE_ENV === 'production') {
    return false;
  }

  // In production, require at least 64 characters
  if (process.env.NODE_ENV === 'production' && secret.length < 64) {
    return false;
  }

  // In development, require at least 32 characters
  if (secret.length < 32) {
    return false;
  }

  return true;
}

/**
 * Validate database URL format
 */
function validateDatabaseUrl(url) {
  if (!url) return false;

  // Check if it's PostgreSQL
  if (!url.startsWith('postgresql://') && !url.startsWith('postgres://')) {
    logger.warn('Database URL should use PostgreSQL (not SQLite or other)');
    return process.env.NODE_ENV !== 'production';
  }

  // In production, check for SSL
  try { url = new URL(url); } catch { return false; }
  if (process.env.NODE_ENV === 'production' && !['require', 'verify-full'].includes(url.searchParams.get('sslmode')) && !isCloudSqlConnector(url)) {
    logger.warn('Production database should use SSL (sslmode=require)');
  }

  // Check for connection pooling parameters
  if (!url.searchParams.has('connection_limit')) {
    logger.warn('Database URL missing connection_limit parameter (recommended: 20)');
  }

  return true;
}

const corsAllowedOrigins = () => (process.env.CORS_ALLOWED_ORIGINS || '').split(',').map(origin => origin.trim()).filter(Boolean);

function validHttpsOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value && !url.hostname.includes('*');
  } catch {
    return false;
  }
}

function validateSeedRuntime(role, errors) {
  const requiredSettings = { APP_ENV: 'development', NODE_ENV: 'production', KNOWLEDGE_ENABLED: 'false', ENABLE_IN_PROCESS_CRON: 'false' };
  Object.entries(requiredSettings).forEach(([key, value]) => {
    if (process.env[key] !== value) errors.push(`${key} must equal ${value} for the hosted seed`);
  });
  try {
    const url = new URL(process.env.DATABASE_URL);
    const connections = url.searchParams.get('connection_limit');
    if (!['postgresql:', 'postgres:'].includes(url.protocol) ||
        !/^[1-5]$/.test(connections || '') ||
        (url.searchParams.has('schema') && url.searchParams.get('schema') !== 'public') ||
        !matchesCloudSqlTarget(url) || !url.username || !url.password) {
      throw new Error('Invalid database configuration');
    }
  } catch {
    errors.push('Hosted DATABASE_URL requires the selected Cloud SQL instance and database, credentials, public schema, and connection_limit from 1 to 5');
  }

  const mode = process.env.PAYMONGO_MODE;
  if (!['live', 'test'].includes(mode)) {
    errors.push('PAYMONGO_MODE must be live or test for the hosted seed');
  } else {
    for (const [key, prefix] of role === 'worker' ? [['PAYMONGO_SECRET_KEY', 'sk']] : [['PAYMONGO_SECRET_KEY', 'sk'], ['PAYMONGO_PUBLIC_KEY', 'pk']]) {
      const value = process.env[key] || '';
      if (!new RegExp(`^${prefix}_${mode}_[A-Za-z0-9]+$`).test(value)) errors.push(`${key} must match PAYMONGO_MODE`);
    }
  }

  if (role === 'worker') {
    if (!/^[a-z][a-z0-9-]{0,40}$/.test(process.env.WORKER_SCHEDULER_JOB_PREFIX || '')) {
      errors.push('WORKER_SCHEDULER_JOB_PREFIX must be a valid Cloud Scheduler job prefix');
    }
    return;
  }

  if (!process.env.PAYMONGO_WEBHOOK_SECRET) errors.push('PAYMONGO_WEBHOOK_SECRET is required for the hosted seed API');
  const qrSecret = process.env.QR_SECRET || '';
  if (qrSecret.length < 32 || isWeakSecret('QR_SECRET', qrSecret) || qrSecret === process.env.JWT_SECRET) {
    errors.push('QR_SECRET must be a separate non-placeholder secret of at least 32 characters');
  }
  const origins = corsAllowedOrigins();
  if (!origins.length || !origins.every(validHttpsOrigin)) {
    errors.push('CORS_ALLOWED_ORIGINS must contain explicit HTTPS origins for the hosted seed API');
  }
  try {
    if (new URL(process.env.REDIS_URL).protocol !== 'rediss:') throw new Error('TLS required');
  } catch {
    errors.push('REDIS_URL must use TLS (rediss:) for the hosted seed API');
  }
  errors.push(...require('../services/seedAccess').validateSeedAccessConfig(true));
}

/**
 * Check if a variable looks like a secret that should be rotated
 */
function isWeakSecret(varName, value) {
  if (!SECRET_VARS.includes(varName)) return false;
  if (!value) return true;

  const weakPatterns = [
    'test',
    'development',
    'placeholder',
    'your_',
    'change_this',
    'example',
    'demo',
  ];

  return weakPatterns.some(pattern =>
    value.toLowerCase().includes(pattern)
  );
}

/**
 * Validate all environment variables
 */
function validateEnvironment(role = 'api') {
  const env = process.env.NODE_ENV || 'development';
  const seed = process.env.APP_ENV === 'development';
  const errors = [];
  const warnings = [];

  logger.info(`Validating environment variables for: ${env}`);

  // Check required variables
  const required = role === 'worker' ? ['DATABASE_URL', 'PORT'] : REQUIRED_VARS[env] || REQUIRED_VARS.development;

  required.forEach(varName => {
    if (varName === 'KNOWLEDGE_DATABASE_URL' && process.env.KNOWLEDGE_ENABLED === 'false') return;
    const value = process.env[varName];

    if (!value) {
      errors.push(`Missing required environment variable: ${varName}`);
      return;
    }

    // Specific validations
    if (varName === 'JWT_SECRET') {
      if (!validateJwtSecret(value)) {
        if (env === 'production') {
          errors.push('JWT_SECRET is weak or placeholder (requires 64+ chars in production)');
        } else {
          warnings.push('JWT_SECRET is weak (should be 64+ chars)');
        }
      }
    }

    if (varName === 'ADMIN_MFA_ENCRYPTION_KEY') {
      const key = Buffer.from(value, 'base64');
      if (key.length !== 32 || key.toString('base64') !== value) {
        errors.push('ADMIN_MFA_ENCRYPTION_KEY must be a base64 encoded 32-byte key');
      }
    }

    if (varName === 'DATABASE_URL') {
      if (!validateDatabaseUrl(value)) {
        if (env === 'production') {
          errors.push('DATABASE_URL is invalid or not PostgreSQL');
        } else {
          warnings.push('DATABASE_URL should use PostgreSQL for production');
        }
      }
    }

    if (varName === 'NODE_ENV') {
      const validEnvs = ['development', 'production', 'test'];
      if (!validEnvs.includes(value)) {
        warnings.push(`NODE_ENV="${value}" is not standard (use: ${validEnvs.join(', ')})`);
      }
    }
  });

  if (seed || role === 'worker') validateSeedRuntime(role, errors);

  // Check recommended variables
  if (role !== 'worker') RECOMMENDED_VARS.forEach(varName => {
    if (!process.env[varName]) {
      warnings.push(`Recommended variable not set: ${varName}`);
    }
  });

  if (role !== 'worker' && env !== 'test' && process.env.GOOGLE_AUTH_ENABLED !== 'false' && !process.env.GOOGLE_CLIENT_ID && !process.env.GOOGLE_WEB_CLIENT_ID) {
    warnings.push('GOOGLE_CLIENT_ID or GOOGLE_WEB_CLIENT_ID is required for Google Sign-In id_token audience verification');
  }

  // Check for weak secrets in production
  if (env === 'production') {
    SECRET_VARS.forEach(varName => {
      const value = process.env[varName];
      if (value && isWeakSecret(varName, value)) {
        warnings.push(`${varName} appears to be a test/placeholder value - rotate for production`);
      }
    });
  }

  // Check for development-only features in production
  if (env === 'production' && !seed && role !== 'worker') {
    if (process.env.USE_SECRET_MANAGER !== 'true') {
      warnings.push('USE_SECRET_MANAGER should be "true" in production');
    }
  }

  // Report results
  if (errors.length > 0) {
    logger.error('Environment validation failed:');
    errors.forEach(err => logger.error(`  - ${err}`));

    if (env === 'production' || seed || role === 'worker') {
      throw new Error(`Environment validation failed: ${errors.length} error(s)`);
    }
  }

  if (warnings.length > 0) {
    logger.warn('Environment validation warnings:');
    warnings.forEach(warn => logger.warn(`  - ${warn}`));
  }

  if (errors.length === 0 && warnings.length === 0) {
    logger.info('Environment validation passed - all checks OK');
  } else {
    logger.info(`Environment validation: ${errors.length} error(s), ${warnings.length} warning(s)`);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * Print environment summary (without exposing secrets)
 */
function printEnvironmentSummary() {
  const env = process.env.NODE_ENV || 'development';

  logger.info('Environment Configuration:');
  logger.info(`  Node Environment: ${env}`);
  logger.info(`  Port: ${process.env.PORT || '3001'}`);
  logger.info(`  Database: ${process.env.DATABASE_URL ? 'PostgreSQL' : 'Not configured'}`);
  logger.info(`  GCS Bucket: ${process.env.GCS_BUCKET_NAME || 'Not configured'}`);
  logger.info(`  Redis: ${process.env.REDIS_URL ? 'Enabled' : 'Disabled'}`);
  logger.info(`  Secret Manager: ${process.env.USE_SECRET_MANAGER === 'true' ? 'Enabled' : 'Disabled'}`);
  logger.info(`  JWT Secret: ${process.env.JWT_SECRET ? 'Set (' + process.env.JWT_SECRET.length + ' chars)' : 'Not set'}`);
  logger.info(`  PayMongo: ${process.env.PAYMONGO_SECRET_KEY ? 'Configured' : 'Not configured'}`);
  logger.info(`  Google Maps: ${process.env.GOOGLE_MAPS_API_KEY ? 'Configured' : 'Not configured'}`);
  logger.info(`  Google Places: ${process.env.GOOGLE_PLACES_API_KEY ? 'Configured' : 'Not configured'}`);
  logger.info(`  Google Auth: ${process.env.GOOGLE_CLIENT_ID || process.env.GOOGLE_WEB_CLIENT_ID ? 'Configured' : 'Not configured'}`);
}

module.exports = {
  corsAllowedOrigins,
  validateEnvironment,
  printEnvironmentSummary,
  validateJwtSecret,
  validateDatabaseUrl,
};
