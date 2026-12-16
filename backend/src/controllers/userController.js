// backend/src/controllers/userController.js
import { executeQuery } from "../db/queryHelper.js";
import bcrypt from "bcrypt";
import { logToFile } from '../utils/logger.js';
import { sendAdminWelcomeEmail } from "../utils/emailService.js";
import { getAppBaseUrl } from "../utils/appBaseUrl.js";
import { ROLES, CREATABLE_ROLES } from "../config/roles.js";

// Fetch all users for the management table
export const getAllUsers = async (req, res) => {
    try {
        const rows = await executeQuery("SELECT * FROM v_users_management", []);
        res.json(rows);
    } catch (err) {
        logToFile("ERROR", "Failed to fetch all users", { error: err.message, stack: err.stack });
        res.status(500).json({ error: "Failed to fetch users" });
    }
};

// Simple toggle for user activation
export const toggleUserStatus = async (req, res) => {
    const { user_id, is_active } = req.body;
    try {
        await executeQuery("UPDATE users SET is_active = ? WHERE id = ?", [is_active, user_id]);
        res.json({ success: true });
    } catch (err) {
        logToFile("ERROR", "Failed to toggle user status", { 
          userId: user_id, 
          isActive: is_active, 
          error: err.message, 
          stack: err.stack 
        });
        res.status(500).json({ error: "Failed to update status" });
    }
};

export const createAdmin = async (req, res) => {
    const { email, full_name, project_ids, lang = 'en', role = ROLES.ADMIN } = req.body;

    // Never let this endpoint hand out "master" (or any typo'd/unknown role)
    // — it's reachable by any master, and this is the only gate stopping it
    // from being a privilege-escalation path to another full-access account.
    if (!CREATABLE_ROLES.includes(role)) {
        return res.status(400).json({ error: "Invalid role" });
    }

    // Checked before the account is created: without it the welcome email
    // (the new admin's only copy of the temporary password) can't be sent.
    const appBaseUrl = getAppBaseUrl();
    if (!appBaseUrl) {
        return res.status(500).json({ error: "APP_BASE_URL is not configured on the server, so the welcome email can't be sent" });
    }

    try {
        const existingUsers = await executeQuery("SELECT id FROM users WHERE email = ?", [email]);
        if (existingUsers.length > 0) {
            return res.status(400).json({
                error: "User with this email already exists"
            });
        }
        // 1. Get the requested role's ID
        const roles = await executeQuery("SELECT id FROM roles WHERE name = ?", [role]);
        if (roles.length === 0) return res.status(500).json({ error: "Role not found" });
        const roleId = roles[0].id;

        // 2. Create a temporary random password
        const tempPassword = Math.random().toString(36).slice(-10);
        const passwordHash = await bcrypt.hash(tempPassword, 10);

        // 3. Insert User (Transactionally if possible, or sequential)
        const userResult = await executeQuery(
            `INSERT INTO users (email, password_hash, full_name, role_id, must_change_password, created_at, updated_at)
             VALUES (?, ?, ?, ?, true, UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
            [email, passwordHash, full_name, roleId]
        );
        const newUserId = userResult.insertId;

        // 4. Assign Projects if any
        if (project_ids && project_ids.length > 0) {
            for (const pid of project_ids) {
                await executeQuery("INSERT INTO user_projects (user_id, project_id, assigned_at) VALUES (?, ?, UTC_TIMESTAMP())", [newUserId, pid]);
            }
        }

        // 5. Send the Welcome Email (login link from APP_BASE_URL, never request
        // headers -- see utils/appBaseUrl.js)
        // We do this asynchronously to not block the response
        sendAdminWelcomeEmail(email, { 
            fullName: full_name, 
            tempPassword,
            loginLink: appBaseUrl,
        }, lang).catch(err => logToFile("ERROR", "Failed to send admin welcome email", {
            email,
            fullName: full_name,
            error: err.message,
            stack: err.stack
        }));
        
        res.status(201).json({ 
            success: true, 
            message: "Admin created successfully and notification email sent.",
            userId: newUserId 
        });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') {
            return res.status(400).json({ error: "User with this email already exists" });
        }
        logToFile("ERROR", "Failed to create admin", { error: err.message, stack: err.stack });
        res.status(500).json({ error: "Failed to create admin" });
    }
};

export const updateUser = async (req, res) => {
    const { user_id, email, full_name } = req.body;
    try {
        await executeQuery(
            "UPDATE users SET email = ?, full_name = ? WHERE id = ?",
            [email, full_name, user_id]
        );
        res.json({ success: true, message: "User updated successfully" });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') {
            return res.status(400).json({ error: "Email already in use by another account" });
        }
        logToFile("ERROR", "Failed to update user", { 
          userId: user_id, 
          email, 
          error: err.message, 
          stack: err.stack 
        });
        res.status(500).json({ error: "Failed to update user" });
    }
};
