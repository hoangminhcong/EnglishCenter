import nodemailer from 'nodemailer';
import { mailSettings } from '../../config/env.ts';

export async function sendPasswordLink(recipient: string, token: string, purpose: 'invite' | 'reset') {
  const settings = mailSettings();
  const url = new URL(settings.pageUrl);
  url.searchParams.set('token', token);
  const subject = purpose === 'invite' ? 'Kích hoạt tài khoản nhân sự' : 'Đặt lại mật khẩu học viên';
  const transport = nodemailer.createTransport({
    url: settings.smtpUrl,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
  }, {
    from: settings.from,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  await transport.sendMail({ to: recipient, subject, text: `${subject}\n\nMở liên kết sau để đặt mật khẩu:\n${url.href}\n` });
}
