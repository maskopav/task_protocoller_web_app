// src/utils/emailService.js¨
import "dotenv/config";
import nodemailer from "nodemailer";
import QRCode from "qrcode";
import path from "path";
import i18next from "i18next";
import Backend from "i18next-fs-backend";
import { fileURLToPath } from "url";
import { logToFile } from "./logger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Determine the base locales directory
// In Prod: Set I18N_PATH in your .env to "./locales"
// In Dev: Falls back to the frontend source folder
const baseLocalesDir = process.env.I18N_PATH 
  ? path.resolve(process.env.I18N_PATH) 
  : path.join(__dirname, "../../../frontend/src/i18n");

const localesPath = path.join(baseLocalesDir, "{{lng}}/{{ns}}.json");

// 1. Initialize i18next to use your FRONTEND translation files
// This points to: frontend/src/i18n/{{lng}}/common.json (or admin.json)
await i18next.use(Backend).init({
  initImmediate: false,
  fallbackLng: "en",
  preload: ["en", "cs"],
  ns: ["common"],
  backend: {
    loadPath: localesPath,
  },
});

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || "smtp.gmail.com",
  port: process.env.SMTP_PORT || 587,
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
  tls: { rejectUnauthorized: false }
});

/**
 * CORE ENGINE: Unified Send Function
 */
async function sendEmail({ to, subject, html, attachments = [], lang = "en" }) {
  try {
    const info = await transporter.sendMail({
      from: `"TaskProtocoller" <${process.env.SMTP_USER}>`,
      to,
      subject,
      html,
      attachments,
    });

    return true;
  } catch (error) {
    logToFile("ERROR", "Email delivery failed", { 
      to, 
      subject, 
      error: error.message, 
      stack: error.stack 
    });
    return false;
  }
}

/**
 * HELPER: Participant Credentials (with QR)
 */
export async function sendParticipantCredentials(email, data, lang = "en") {
  const t = i18next.getFixedT(lang, "common");
  const qrCodeBuffer = await QRCode.toBuffer(data.personalLink);

  const html = `
    <div style="font-family: sans-serif; max-width: 600px; border: 1px solid #eee; padding: 20px;">
      <h2 style="color: #3764df;">${t("email.welcome", { name: data.name })}</h2>
      <p>${t("email.assignedProtocol")}</p>
      <div style="text-align: center; background: #f9f9f9; padding: 20px; margin: 20px 0;">
        <a href="${data.personalLink}" style="background:#3764df; color:white; padding:12px 25px; text-decoration:none; border-radius:5px;">
           ${t("email.openProtocol")}
        </a>
        <br/><br/>
        <img src="cid:qrcode" width="150" />
      </div>
      <p>${t("email.manualLogin")}:</p>
      <ul>
        <li><strong>Email:</strong> ${email}</li>
        <li><strong>${t("email.password")}:</strong> ${data.password}</li>
      </ul>
    </div>
  `;

  return sendEmail({
    to: email,
    subject: t("email.subjectCredentials"),
    html,
    attachments: [{ filename: "qrcode.png", content: qrCodeBuffer, cid: "qrcode" }],
    lang
  });
}

/**
 * HELPER: Admin Password Reset
 */
export async function sendPasswordResetEmail(email, resetLink, protocolToken, lang = "en") {
  const t = i18next.getFixedT(lang, "common");
  
  // If a protocol token exists, append it to the reset link. Encoded: it comes
  // from the request, and a raw `"` would let the sender put their own link
  // or HTML into this email.
  const finalResetLink = `${resetLink}?returnToken=${encodeURIComponent(protocolToken)}`;

  const html = `
    <div style="font-family: sans-serif; padding: 20px;">
      <h2 style="color: #3764df;">${t("auth.resetPasswordTitle")}</h2>
      <p>${t("email.resetRequested")}</p>
      <a href="${finalResetLink}" style="background:#3764df; color:white; padding:10px 20px; text-decoration:none; border-radius:5px; display:inline-block;">
        ${t("email.btnSetNewPassword")}
      </a>
    </div>
  `;

  return sendEmail({
    to: email,
    subject: t("email.subjectReset"),
    html,
    lang
  });
}

/**
 * HELPER: New Admin Welcome (with temp password)
 */
export async function sendAdminWelcomeEmail(email, { fullName, tempPassword, loginLink }, lang = "en") {
  const t = i18next.getFixedT(lang, "common");

  const html = `
    <div style="font-family: sans-serif; max-width: 600px; border: 1px solid #eee; padding: 20px;">
      <h2 style="color: #3764df;">${t("email.adminWelcomeTitle", { name: fullName || email })}</h2>
      <p>${t("email.adminWelcomeBody")}</p>
      
      <div style="background: #f9f9f9; padding: 20px; margin: 20px 0; border-radius: 8px; border: 1px dashed #3764df;">
        <p style="margin: 0 0 10px 0;"><strong>${t("email.loginUrlLabel")}:</strong> <a href="${loginLink}">${loginLink}</a></p>
        <p style="margin: 0;"><strong>${t("email.tempPasswordLabel")}:</strong> <code style="background: #fff; padding: 2px 6px; border: 1px solid #ddd;">${tempPassword}</code></p>
      </div>

    </div>
  `;

  return sendEmail({
    to: email,
    subject: t("email.adminWelcomeSubject"),
    html,
    lang
  });
}

/**
 * HELPER: Send Manual/Optional Protocol Email (with QR and custom body)
 */
export async function sendManualProtocolEmail(email, { customBody, link, subject }, lang = "en") {
  const t = i18next.getFixedT(lang, "common");
  
  // Generate QR code from the protocol link
  const qrCodeBuffer = await QRCode.toBuffer(link);

  const finalSubject = subject || t("email.subjectProtocol");

  // Wrap the custom body in basic styling and include the QR code
  const html = `
    <div style="font-family: sans-serif; max-width: 600px; border: 1px solid #eee; padding: 20px;">
      <div style="white-space: pre-wrap; margin-bottom: 20px; font-size: 1.1em; color: #333;">
        ${customBody}
      </div>
      <div style="text-align: center; background: #f9f9f9; padding: 20px; border-radius: 8px;">
        <img src="cid:qrcode" width="150" alt="Protocol QR Code" />
        <p style="font-size: 0.8em; color: #666; margin-top: 10px;">${t("email.openProtocol")}</p>
      </div>
    </div>
  `;

  return sendEmail({
    to: email,
    subject: finalSubject,
    html,
    attachments: [{ filename: "qrcode.png", content: qrCodeBuffer, cid: "qrcode" }],
    lang
  });
}