import nodemailer from "nodemailer";
import { config } from "./config.js";

function createTransport() {
  if (!config.smtp.user || !config.smtp.pass) {
    // No SMTP configured — log to console in dev
    return null;
  }
  return nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.port === 465,
    auth: { user: config.smtp.user, pass: config.smtp.pass },
  });
}

interface MailOptions {
  to: string;
  subject: string;
  html: string;
  /** Where a reply goes, when it should reach a person (SMTP only; TradAI sends as no-reply). */
  replyTo?: string;
}

export async function sendMail(opts: MailOptions): Promise<void> {
  const transport = createTransport();
  if (transport) {
    await transport.sendMail({
      from: `"Parul University" <${config.smtp.from}>`,
      to: opts.to,
      subject: opts.subject,
      html: opts.html,
      ...(opts.replyTo ? { replyTo: opts.replyTo } : {}),
    });
    return;
  }
  // No SMTP configured — fall back to TradAI when its API key is set.
  // Keeps a single sendMail() call site for all auth flows (password OTP,
  // password reset link, change-password OTP) regardless of which transport
  // the deployment has wired up.
  if (TRADAI_API_KEY) {
    await sendTradAiMail({ to: opts.to, subject: opts.subject, html: opts.html });
    return;
  }
  // Dev fallback: print to console
  console.log(`\n📧 [MAIL — no SMTP or TradAI configured]\nTo: ${opts.to}\nSubject: ${opts.subject}\n${opts.html.replace(/<[^>]+>/g, "")}\n`);
}

export function passwordOtpEmail(name: string, otp: string): string {
  return `
    <div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px">
      <h2 style="color:#1a1a1a">Your Password Reset Code</h2>
      <p>Hi ${name || "there"},</p>
      <p>Use the code below to reset your Parul University Knowledge Hub password. It expires in <strong>10 minutes</strong>.</p>
      <div style="text-align:center;margin:28px 0">
        <span style="display:inline-block;font-size:38px;font-weight:700;letter-spacing:12px;color:#1a1a1a;background:#f4f4f5;padding:18px 28px;border-radius:12px;font-family:monospace">
          ${otp}
        </span>
      </div>
      <p style="color:#666;font-size:13px">If you didn't request this, you can safely ignore this email.</p>
      <hr style="border:none;border-top:1px solid #eee;margin:24px 0">
      <p style="color:#999;font-size:12px">Parul University Knowledge Hub</p>
    </div>`;
}

/* Verification code for the public casting / request portals. Same transport and
   the same visual language as the password codes above — it goes out through
   sendMail(), so it inherits whichever of SMTP or TradAI the deployment has
   configured. There is no second mail setup. */
export function portalOtpEmail(otp: string, campaign: string, ttlMinutes: number): string {
  return `
    <div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px">
      <h2 style="color:#1a1a1a">NERVE Media Ops — Your verification code</h2>
      <p>Use the code below to continue${campaign ? ` with <strong>${campaign}</strong>` : ""}.</p>
      <div style="text-align:center;margin:28px 0">
        <span style="display:inline-block;font-size:38px;font-weight:700;letter-spacing:12px;color:#1a1a1a;background:#f4f4f5;padding:18px 28px;border-radius:12px;font-family:monospace">
          ${otp}
        </span>
      </div>
      <p>This code expires in <strong>${ttlMinutes} minutes</strong> and can be used once.</p>
      <p style="color:#666;font-size:13px">If you did not request this code, you can ignore this email.</p>
      <hr style="border:none;border-top:1px solid #eee;margin:24px 0">
      <p style="color:#999;font-size:12px">Parul University<br>NERVE Media Ops</p>
    </div>`;
}

export function passwordResetEmail(name: string, resetUrl: string): string {
  return `
    <div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px">
      <h2 style="color:#1a1a1a">Password Reset</h2>
      <p>Hi ${name || "there"},</p>
      <p>You requested a password reset for your Parul University Knowledge Hub account.</p>
      <p>
        <a href="${resetUrl}" style="display:inline-block;padding:10px 20px;background:#e91e8c;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">
          Reset Password
        </a>
      </p>
      <p style="color:#666;font-size:13px">This link expires in <strong>30 minutes</strong>. If you didn't request this, ignore this email.</p>
      <hr style="border:none;border-top:1px solid #eee;margin:24px 0">
      <p style="color:#999;font-size:12px">Parul University Knowledge Hub</p>
    </div>`;
}

export function emailVerificationMail(name: string, verifyUrl: string): string {
  return `
    <div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px">
      <h2 style="color:#1a1a1a">Verify Your Email</h2>
      <p>Hi ${name || "there"},</p>
      <p>Please verify your email address for your Parul University Knowledge Hub account.</p>
      <p>
        <a href="${verifyUrl}" style="display:inline-block;padding:10px 20px;background:#e91e8c;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">
          Verify Email
        </a>
      </p>
      <p style="color:#666;font-size:13px">This link expires in <strong>24 hours</strong>.</p>
      <hr style="border:none;border-top:1px solid #eee;margin:24px 0">
      <p style="color:#999;font-size:12px">Parul University Knowledge Hub</p>
    </div>`;
}

// ── TradAI email sender (OTP) ─────────────────────────────────────────────

const TRADAI_API_KEY = process.env.TRADAI_API_KEY ?? "";
const TRADAI_URL = "https://eapi01.tradai.co/api/v1/email/send";

export async function sendTradAiMail(opts: { to: string; subject: string; html: string }): Promise<void> {
  const payload = {
    from: "no-reply@paruluniversity.ac.in",
    senderName: "Parul University",
    to: [{ email: opts.to }],
    subject: opts.subject,
    trackOpens: false,
    trackLinks: false,
    htmlBody: opts.html,
  };
  const res = await fetch(TRADAI_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-apikey": TRADAI_API_KEY },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.text();
    console.error("TradAI email error:", err);
    throw new Error(`Failed to send email via TradAI: ${err}`);
  }
  console.log(`✅ TradAI email sent to ${opts.to}`);
}

export async function sendOtpEmail(to: string, name: string, otp: string): Promise<void> {
  const htmlBody = `
    <div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px;background:#f9fafb;border-radius:12px">
      <div style="text-align:center;margin-bottom:24px">
        <h2 style="color:#1a1a1a;margin:0">Parul University</h2>
        <p style="color:#666;margin:4px 0 0">Knowledge Hub — Email Verification</p>
      </div>
      <p>Hi <strong>${name || "there"}</strong>,</p>
      <p>Your account has been created. Please verify your email address using the OTP below:</p>
      <div style="text-align:center;margin:32px 0">
        <div style="display:inline-block;background:#1a1a2e;color:#fff;font-size:36px;font-weight:700;letter-spacing:12px;padding:16px 32px;border-radius:12px">
          ${otp}
        </div>
      </div>
      <p style="color:#666;font-size:13px;text-align:center">
        This OTP expires in <strong>15 minutes</strong>.<br/>
        If you did not expect this email, please ignore it.
      </p>
      <hr style="border:none;border-top:1px solid #eee;margin:24px 0">
      <p style="color:#999;font-size:12px;text-align:center">Parul University Knowledge Hub</p>
    </div>`;

  const payload = {
    from: "no-reply@paruluniversity.ac.in",
    senderName: "Parul University",
    to: [{ email: to }],
    subject: "Your OTP — Parul University Knowledge Hub",
    trackOpens: false,
    trackLinks: false,
    htmlBody,
  };

  const res = await fetch(TRADAI_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-apikey": TRADAI_API_KEY,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const err = await res.text();
    console.error("TradAI email error:", err);
    throw new Error(`Failed to send OTP email: ${err}`);
  }
  console.log(`✅ OTP email sent to ${to}`);
}
