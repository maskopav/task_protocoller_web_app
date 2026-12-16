// backend/src/controllers/authController.js
import bcrypt from "bcrypt";
import crypto from "crypto";
import { executeQuery, executeTransaction } from "../db/queryHelper.js";
import { assignProtocolToParticipant } from "../utils/assignmentHelper.js";
import { sendParticipantCredentials, sendPasswordResetEmail } from "../utils/emailService.js";
import { logToFile } from "../utils/logger.js";
import { signAdminToken } from "../utils/jwt.js";
import { getAppBaseUrl } from "../utils/appBaseUrl.js";

const SALT_ROUNDS = 10;

async function findParticipantByEmail(email) {
  const rows = await executeQuery(
    `SELECT * FROM participants WHERE login_email = ? OR contact_email = ?`,
    [email, email]
  );
  return rows[0];
}

// POST /api/auth/signup
export const participantSignup = async (req, res) => {
  const { projectToken, full_name, birth_date, sex, email, contact_phone } = req.body;

  const appBaseUrl = getAppBaseUrl();
  if (!appBaseUrl) return res.status(500).json({ error: "Signup failed." });

  try {
    // 1. Resolve Project Protocol
    const ppRows = await executeQuery(
      `SELECT id, project_id, protocol_id FROM project_protocols WHERE access_token = ?`,
      [projectToken]
    );

    if (ppRows.length === 0) return res.status(404).json({ error: "Invalid Project Link" });
    const { id: projectProtocolId, project_id, protocol_id } = ppRows[0];

    // 2. Check duplicate (PREVENT EXISTING EMAIL)
    const existingUser = await findParticipantByEmail(email);
    if (existingUser) {
      return res.status(409).json({ error: "Account with this email already exists. Please log in." });
    }

    // 3. Create New Participant & Assign
    await executeTransaction(async (conn) => {
      // Generate password
      const rawPassword = crypto.randomBytes(4).toString("hex");
      const hash = await bcrypt.hash(rawPassword, SALT_ROUNDS);

      // Create unique externalId
      let externalId;
      let isUnique = false;
      
      while (!isUnique) {
        externalId = `S-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
        
        // Check if this specific ID already exists
        const [existingId] = await conn.query(
          `SELECT id FROM participants WHERE external_id = ?`, 
          [externalId]
        );
        
        if (existingId.length === 0) isUnique = true;
      }

      const [resIns] = await conn.query(
        `INSERT INTO participants (external_id, full_name, birth_date, sex, contact_email, contact_phone, login_email, login_password_hash, creation_source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
        [externalId, full_name, birth_date, sex, email, contact_phone, email, hash, 'signup']
      );
      
      const participantId = resIns.insertId;

      // Assign Protocol
      const assignment = await assignProtocolToParticipant(conn, participantId, project_id, protocol_id);
      
      // Activate
      await conn.query(`UPDATE participant_protocols SET is_active=1, start_date = UTC_TIMESTAMP() WHERE id=?`, [assignment.participant_protocol_id]);

      // Send Email (link from APP_BASE_URL, never request headers -- see utils/appBaseUrl.js)
      const link = `${appBaseUrl}/#/participant/${assignment.unique_token}`;
      await sendParticipantCredentials(email, full_name, rawPassword, link);

      return assignment.unique_token;
    }).then((token) => {
      res.json({ success: true, token });
    });

  } catch (err) {
    console.error("Signup error:", err);
    logToFile("ERROR", "Participant signup failed", { email, error: err.message, stack: err.stack });
    res.status(500).json({ error: "Signup failed." });
  }
};

// POST /api/auth/login
export const participantLogin = async (req, res) => {
  const { email, password, projectToken } = req.body;

  try {
    const participant = await findParticipantByEmail(email);
    if (!participant || !participant.login_password_hash) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    const match = await bcrypt.compare(password, participant.login_password_hash);
    if (!match) return res.status(401).json({ error: "Invalid credentials" });

    // Resolve Context
    const cleanToken = (projectToken || '').trim();
    const ppRows = await executeQuery(
      `SELECT id, project_id, protocol_id FROM project_protocols WHERE access_token = ?`,
      [cleanToken]
    );
    
    if (ppRows.length === 0) return res.status(404).json({ error: "Invalid Project Context" });
    const { id: projectProtocolId, project_id, protocol_id } = ppRows[0];

    // Check Assignment
    const assignRows = await executeQuery(
      `SELECT access_token FROM participant_protocols 
       WHERE participant_id = ? AND project_protocol_id = ?`,
      [participant.id, projectProtocolId]
    );

    // LOGIC CHANGE: If not assigned, assign them now (Enroll via Login)
    if (assignRows.length === 0) {
      logToFile("INFO", "Auto-assigning user to protocol upon login", { 
        participantId: participant.id, 
        protocolId: protocol_id 
      });

      const token = await executeTransaction(async (conn) => {
        const assignment = await assignProtocolToParticipant(conn, participant.id, project_id, protocol_id);
        await conn.query(`UPDATE participant_protocols SET is_active=1, start_date = UTC_TIMESTAMP() WHERE id=?`, [assignment.participant_protocol_id]);
        return assignment.unique_token;
      });
      
      return res.json({ success: true, token });
    }

    res.json({ success: true, token: assignRows[0].access_token });

  } catch (err) {
    logToFile("ERROR", "Participant login failed", { email, error: err.message, stack: err.stack });
    res.status(500).json({ error: "Login failed" });
  }
};

// POST /api/auth/forgot-password
export const forgotPassword = async (req, res) => {
  const { email, protocolToken, lang } = req.body;

  const appBaseUrl = getAppBaseUrl();
  if (!appBaseUrl) return res.status(500).json({ error: "Request failed" });

  try {
    const participant = await findParticipantByEmail(email);
    if (!participant) {
      // Return success even if not found to prevent email scraping
      return res.json({ success: true, message: "If account exists, email sent." });
    }

    // Generate Token
    const token = crypto.randomBytes(32).toString('hex');

    // Save to DB
    await executeQuery(
      `UPDATE participants SET reset_password_token = ?, reset_password_expires = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR) WHERE id = ?`,
      [token, participant.id]
    );

    // Send Email (link from APP_BASE_URL, never request headers -- see utils/appBaseUrl.js)
    const resetLink = `${appBaseUrl}/#/reset-password/${token}`;
    await sendPasswordResetEmail(email, resetLink, protocolToken, lang);

    res.json({ success: true });
  } catch (err) {
    logToFile("ERROR", "Forgot password request failed", { email, error: err.message, stack: err.stack });
    res.status(500).json({ error: "Request failed" });
  }
};

// POST /api/auth/reset-password
export const resetPassword = async (req, res) => {
  const { token, newPassword } = req.body;
  try {
    // Verify Token
    const rows = await executeQuery(
      `SELECT * FROM participants WHERE reset_password_token = ? AND reset_password_expires > UTC_TIMESTAMP()`,
      [token]
    );

    if (rows.length === 0) {
      return res.status(400).json({ error: "Invalid or expired token" });
    }
    const participant = rows[0];

    // Update Password
    const hash = await bcrypt.hash(newPassword, SALT_ROUNDS);
    await executeQuery(
      `UPDATE participants SET login_password_hash = ?, reset_password_token = NULL, reset_password_expires = NULL WHERE id = ?`,
      [hash, participant.id]
    );

    res.json({ success: true });
  } catch (err) {
    logToFile("ERROR", "Reset password failed", { error: err.message, stack: err.stack });
    res.status(500).json({ error: "Reset failed" });
  }
};

// POST /api/auth/admin/login
export const adminLogin = async (req, res) => {
  const { email, password } = req.body;

  try {
    // 1. Find user - Include is_active in the SELECT statement
    const rows = await executeQuery(
      `SELECT u.id, u.email, u.password_hash, u.full_name, u.role_id, r.name as role, u.is_active, u.must_change_password 
      FROM users u
      JOIN roles r ON u.role_id = r.id
      WHERE u.email = ?`,
      [email]
    );

    if (rows.length === 0) {
      return res.status(401).json({ error: "Invalid admin credentials" });
    }

    const user = rows[0];

    // 2. CHECK IF ACTIVE (NEW)
    if (user.is_active === 0) {
      return res.status(403).json({ error: "Your account is deactivated. Please contact the Master admin." });
    }

    // 3. Verify Password
    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) {
      return res.status(401).json({ error: "Invalid admin credentials" });
    }

    // 4. Return user data + session token
    const userPayload = {
      id: user.id,
      email: user.email,
      full_name: user.full_name,
      role: user.role,
      role_id: user.role_id,
      must_change_password: user.must_change_password
    };

    res.json({
      success: true,
      user: userPayload,
      token: signAdminToken(userPayload)
    });

  } catch (err) {
    logToFile("ERROR", "Admin login failed", { email, error: err.message, stack: err.stack });
    res.status(500).json({ error: "Login failed" });
  }
};

// POST /api/auth/admin/forgot-password
export const adminForgotPassword = async (req, res) => {
  const { email, lang } = req.body;

  const appBaseUrl = getAppBaseUrl();
  if (!appBaseUrl) return res.status(500).json({ error: "Request failed" });

  try {
    const rows = await executeQuery(`SELECT id FROM users WHERE email = ?`, [email]);
    if (rows.length === 0) {
      // Prevent email scraping by returning success
      return res.json({ success: true, message: "If account exists, email sent." });
    }

    const token = crypto.randomBytes(32).toString('hex');

    await executeQuery(
      `UPDATE users SET reset_password_token = ?, reset_password_expires = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR) WHERE id = ?`,
      [token, rows[0].id]
    );

    // Admins redirect to the root admin login after reset
    // (link from APP_BASE_URL, never request headers -- see utils/appBaseUrl.js)
    const resetLink = `${appBaseUrl}/#/admin/reset-password/${token}`;
    
    // Reuse existing email service helper (pass null for protocolToken)
    await sendPasswordResetEmail(email, resetLink, null, lang);

    res.json({ success: true });
  } catch (err) {
    logToFile("ERROR", "Admin forgot password request failed", { email, error: err.message, stack: err.stack });
    res.status(500).json({ error: "Request failed" });
  }
};

// POST /api/auth/admin/reset-password
export const adminResetPassword = async (req, res) => {
  const { token, password } = req.body;
  try {
    const rows = await executeQuery(
      `SELECT id FROM users WHERE reset_password_token = ? AND reset_password_expires > UTC_TIMESTAMP()`,
      [token]
    );

    if (rows.length === 0) {
      return res.status(400).json({ error: "Invalid or expired token" });
    }

    const hash = await bcrypt.hash(password, 12);
    await executeQuery(
      `UPDATE users SET password_hash = ?, reset_password_token = NULL, reset_password_expires = NULL WHERE id = ?`,
      [hash, rows[0].id]
    );

    res.json({ success: true });
  } catch (err) {
    logToFile("ERROR", "Admin reset password failed", { error: err.message, stack: err.stack });
    res.status(500).json({ error: "Reset failed" });
  }
};

// Same minimum the onboarding form enforces client-side (OnboardingPage.jsx);
// repeated here because the form is only a UX nicety, the API is the gate.
const MIN_ADMIN_PASSWORD_LENGTH = 8;

// POST /api/auth/setup-profile -- mounted behind requireAuth (routes/auth.js).
// The account comes from the verified login token (req.admin.id), never from
// the request body: a body userId let anyone set any admin's password.
// Only allowed while the account still has its emailed temporary password
// (must_change_password = 1), so a stolen login token can't be used to
// quietly replace an established admin's password.
export const setupAdminProfile = async (req, res) => {
  const userId = req.admin.id;
  const { fullName, password } = req.body;

  if (typeof password !== "string" || password.length < MIN_ADMIN_PASSWORD_LENGTH) {
    return res.status(400).json({ error: `Password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters` });
  }

  try {
    const hashedPassword = await bcrypt.hash(password, 12);

    const result = await executeQuery(
      `UPDATE users
       SET full_name = ?,
           password_hash = ?,
           must_change_password = 0,
           updated_at = UTC_TIMESTAMP()
       WHERE id = ? AND must_change_password = 1`,
      [fullName, hashedPassword, userId]
    );

    if (result.affectedRows === 0) {
      return res.status(409).json({ error: "Profile setup has already been completed for this account" });
    }

    logToFile("INFO", "Admin completed first-login profile setup", { userId });
    res.json({ success: true, message: "Profile setup complete" });
  } catch (err) {
    logToFile("ERROR", "Admin profile setup failed", { userId, error: err.message, stack: err.stack });
    res.status(500).json({ error: "Failed to update profile" });
  }
};

