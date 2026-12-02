export const nodeEnv = process.env.NODE_ENV ?? 'development';
export const localPostgresDataDir = process.env.LOCAL_POSTGRES_DATA_DIR?.trim();
export const host = process.env.HOST ?? '127.0.0.1';
export const port = Number(process.env.PORT ?? 3000);
export const databaseUrl = (nodeEnv === 'test' ? process.env.TEST_DATABASE_URL : process.env.CLIENT_ADMIN_DATABASE_URL) ?? '';
export const sessionCookieName = process.env.SESSION_COOKIE_NAME ?? 'ec_session_token';

export function mailSettings() {
  const { SMTP_URL, MAIL_FROM, PASSWORD_LINK_URL } = process.env;
  if (!SMTP_URL || !MAIL_FROM || !PASSWORD_LINK_URL) throw new Error('Configure SMTP_URL, MAIL_FROM and PASSWORD_LINK_URL');
  if (!['smtp:', 'smtps:'].includes(new URL(SMTP_URL).protocol)) throw new Error('Invalid SMTP_URL');
  if (!['http:', 'https:'].includes(new URL(PASSWORD_LINK_URL).protocol)) throw new Error('Invalid PASSWORD_LINK_URL');
  return { smtpUrl: SMTP_URL, from: MAIL_FROM, pageUrl: PASSWORD_LINK_URL };
}

const defaultCorsOrigins = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
];

export const corsOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean)
  : defaultCorsOrigins;

export const staffOrigins = (process.env.STAFF_ORIGINS ??
  'http://localhost:5174,http://127.0.0.1:5174').split(',').map(origin => origin.trim()).filter(Boolean);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer from 1 to 65535');
}
