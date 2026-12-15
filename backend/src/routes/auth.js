import express from "express";
import { participantSignup,
    participantLogin,
    forgotPassword,
    resetPassword,
    adminLogin,
    adminForgotPassword,
    adminResetPassword,
    setupAdminProfile
 } from "../controllers/authController.js";
import { loginLimiter, authLimiter } from "../middleware/rateLimiter.js";
import { requireAuth } from "../middleware/authMiddleware.js";

const router = express.Router();

router.post("/signup", authLimiter, participantSignup);
router.post("/login", loginLimiter, participantLogin);
router.post("/forgot-password", authLimiter, forgotPassword);
router.post("/reset-password", authLimiter, resetPassword);
router.post("/admin/login", loginLimiter, adminLogin);
router.post("/admin/forgot-password", authLimiter, adminForgotPassword);
router.post("/admin/reset-password", authLimiter, adminResetPassword);
// First-login password setup for a newly created admin. Unlike the routes
// above, this one requires the admin's own login token: the account it
// changes is taken from that verified token (req.admin.id), never from the
// request body -- otherwise anyone could set any admin's password.
// requireAuth runs first: a signed token can't be guessed, so there's nothing
// to brute-force, and anonymous requests are turned away without using up the
// /auth rate-limit budget that the public routes above share.
router.post("/setup-profile", requireAuth, authLimiter, setupAdminProfile);


export default router;