import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const envFile = path.join(ROOT, '.env');
if (existsSync(envFile) && !process.env.NO_ENV_FILE) process.loadEnvFile(envFile);

const env = process.env;

export const config = {
  botToken: env.BOT_TOKEN || '',
  adminPassword: env.ADMIN_PASSWORD || 'admin',
  port: Number(env.PORT || 3000),
  publicUrl: (env.PUBLIC_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/+$/, ''),
  telegramApi: (env.TELEGRAM_API || 'https://api.telegram.org').replace(/\/+$/, ''),
  dataDir: path.resolve(ROOT, env.DATA_DIR || 'data'),
  timezone: env.TIMEZONE || 'Asia/Tashkent',
  trustProxy: Number(env.TRUST_PROXY || 0),
  // Phone numbers typed without a country code get this one.
  countryCode: env.COUNTRY_CODE || '998',
};

export const uploadDir = path.join(config.dataDir, 'uploads');
mkdirSync(uploadDir, { recursive: true });
