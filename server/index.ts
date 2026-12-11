import express from "express";
import rateLimit from "express-rate-limit";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import multer from "multer";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { z } from "zod";
import {
  bootstrapSettingsDatabase,
  getAllSettings,
  setSettings,
  getSetting,
  createPasswordResetToken,
  consumePasswordResetToken,
  createEmailVerificationToken,
  consumeEmailVerificationToken,
  createPasswordOtp,
  verifyPasswordOtp,
} from "./settings-db.js";
import {
  sendMail,
  passwordResetEmail,
  emailVerificationMail,
  passwordOtpEmail,
} from "./mailer.js";
import { config } from "./config.js";
import {
  bootstrapDatabase,
  createBrandingRow,
  createEntry,
  createTeam,
  createUser,
  deleteBrandingRow,
  deleteEntry,
  deleteTeam,
  deleteUser,
  getBootstrapData,
  getUserByEmail,
  getUserById,
  listBrandingRows,
  listEntries,
  listTeams,
  listUsers,
  pool,
  updateBrandingRow,
  updateUser,
  listUserCapabilities,
  listCapabilitiesByUserIds,
  setUserCapabilities,
  type AppRole,
} from "./db.js";
import { isValidCapability } from "./capabilities.js";
import {
  bootstrapOutreach,
  listPages as listOutreachPages,
  createPage as createOutreachPage,
  deletePage as deleteOutreachPage,
  listCreators as listOutreachCreators,
  createCreator as createOutreachCreator,
  updateCreator as updateOutreachCreator,
  deleteCreator as deleteOutreachCreator,
  listCampaigns as listOutreachCampaigns,
  createCampaign as createOutreachCampaign,
  OutreachDuplicateError,
  OutreachValidationError,
  updateCampaign as updateOutreachCampaign,
  deleteCampaign as deleteOutreachCampaign,
  listPosts as listOutreachPosts,
  createPostsBulk as createOutreachPostsBulk,
  deletePost as deleteOutreachPost,
  PAGE_TYPES as OUTREACH_PAGE_TYPES,
  FOLLOWER_TIERS as OUTREACH_FOLLOWER_TIERS,
  CAMPAIGN_STATUSES as OUTREACH_CAMPAIGN_STATUSES,
  POST_TYPES as OUTREACH_POST_TYPES,
  POST_STATUSES as OUTREACH_POST_STATUSES,
  getPage as getOutreachPage,
  getPostOwner as getOutreachPostOwner,
  editPage as editOutreachPage,
  getCreator as getOutreachCreator,
  getCampaign as getOutreachCampaign,
  moveToPortal as moveToOutreachPortal,
  OUTREACH_PORTALS,
  type OutreachPortal,
} from "./outreach-db.js";
import {
  mayCreateOutreachStateUser,
  OUTREACH_STATE_USER_ROLE,
  hasTab,
  isOutreachAdmin,
  MEME_TAB,
  editsPortal,
  readablePortals,
  resolveOutreachAccess,
  stateInScope,
  type OutreachAccess,
  type OutreachScope,
} from "./outreach-scope.js";
import { canonicalGeography, canonicalState, tidyText } from "./outreach-states.js";
import { syncOutreach, addLivePosts, refreshLivePostMetrics, syncCampaignPosts } from "./outreach-sync.js";
import { verifyPassword } from "./password.js";
import {
  bootstrapBrandingDatabase,
  listWorkCategories,
  createWorkCategory,
  updateWorkCategory,
  deleteWorkCategory,
  createWorkSubCategory,
  updateWorkSubCategory,
  deleteWorkSubCategory,
  reorderWorkCategories,
  getOrCreateDailyReport,
  saveReportRows,
  submitDailyReport,
  autoSubmitOverdueReports,
  autoPauseRunningStopwatches,
  listAllDailyReports,
  getUserAnalytics,
  listKraParameters,
  getPeerMarkingEnabled,
  togglePeerMarking,
  getSelfAppraisal,
  submitSelfAppraisal,
  getCompletedPeerMarkings,
  submitPeerMarking,
  getPeerMarkingsForUser,
  getAllPeerMarkings,
  getAdminKraScore,
  setAdminKraScore,
  setAdminManualPenalty,
  setAdminTotalPenaltyOverride,
  finalPushKra,
  getKraReport,
  getAdminKraDashboard,
  listBrandingProjects,
  createBrandingProject,
  updateBrandingProject,
  updateBrandingProjectBoard,
  deleteBrandingProject,
  createAssignedReportRow,
  completeProjectAssignment,
  BOARD_STATUSES,
  PRIORITIES,
  listBrandingTodos,
  createBrandingTodo,
  toggleBrandingTodo,
  deleteBrandingTodo,
  listRowComments,
  createRowComment,
  updateRowComment,
  deleteRowComment,
  getRowOwner,
  getTeamReportStatus,
  getBrandingPortalStats,
  listBrandingDesigns,
  createBrandingDesign,
  deleteBrandingDesign,
  getBrandingDesignById,
  castDesignVote,
  getDesignVoters,
  applyLeave,
  getUserLeaves,
  getAllLeaves,
  reviewLeave,
  updateLeaveTransfer,
  cancelLeave,
  getLeaveForDate,
} from "./branding-db.js";
import * as designDb from "./design-db.js";
import { bootstrapMediaOpsDatabase } from "./mediaops-db.js";
import { registerMediaOpsApi, runMediaOpsAutomations, creatorStandingOf, moRoleOf, isMcpEligible } from "./mediaops-api.js";
import { registerQrApi } from "./qr-api.js";
import { bootstrapQrDatabase } from "./qr-db.js";
import { registerContentDeskApi } from "./content-desk/routes.js";
import { bootstrapContentDesk } from "./content-desk/db.js";
import { runDailyDigest, runDeadlineSweep } from "./content-desk/notify.js";
import { captureDocuments } from "./content-desk/store.js";
import { runContactSweep } from "./content-desk/contact.js";
import { runRagSync } from "./content-desk/rag.js";
function runContentDeskJobs() {
  runDeadlineSweep().catch(e => console.error("Content Desk reminder sweep failed:", e));
  runDailyDigest().catch(e => console.error("Content Desk digest failed:", e));
  // Copies of handed-in work (and Past work's linked docs) still waiting on Google.
  captureDocuments(40)
    .then(r => { if (r.stored || r.failed) console.log(`Content Desk copies: ${r.stored} kept, ${r.failed} could not be opened.`); })
    .catch(e => console.error("Content Desk copies failed:", e))
    // Published blogs go into Ask AI once their copy is in.
    .then(() => runRagSync())
    .catch(e => console.error("Content Desk → Ask AI failed:", e));
  // "Who is coming" emails to the people who sent events in.
  runContactSweep().catch(e => console.error("Content Desk contact emails failed:", e));
}
import { CASTING_PHOTO_MIME, CASTING_PHOTO_MAX_BYTES } from "./casting-photos.js";
import { registerOutreachVideoApi, isAcceptedVideoUpload, videoFileName } from "./outreach-video/routes.js";
import { registerOutreachAccessApi } from "./outreach-access-routes.js";
import { bootstrapBrandOpsDatabase } from "./brandops-db.js";
import { registerBrandOpsApi } from "./brandops-api.js";
import { acceptUpload, imageFileFilter, safeImageName, jsonErrorHandler } from "./upload-guard.js";
import { runCreatorNetworkAutomations } from "./creator-automations.js";
import { bootstrapMcpDatabase, pruneMcpStorageIfDue } from "./mcp-db.js";
import { bootstrapWhatsAppDatabase } from "./mediaops-whatsapp-db.js";
import { startWhatsAppDelivery } from "./mediaops-whatsapp-outbox.js";
import { bearerTokenOf, createMcpBearerGate } from "./mcp-access.js";
import { registerMcpOAuthApi } from "./mcp-oauth-routes.js";
import { protectedResourceMetadataUrl } from "./mcp-oauth-metadata.js";
import { runOutreachVideoAutomations } from "./outreach-video/automations.js";

const app = express();
const PgStore = connectPgSimple(session);

// ── File upload setup ──────────────────────────────────────────────────────
const UPLOADS_DIR = path.resolve("uploads/branding");
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const AVATARS_DIR = path.resolve("uploads/avatars");
fs.mkdirSync(AVATARS_DIR, { recursive: true });

/* Image types, the HEIC refusal and the on-disk name all live in
   ./upload-guard.ts, with the wrapper that turns a refused upload into JSON. */
const avatarUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, AVATARS_DIR),
    filename: (_req, file, cb) => cb(null, safeImageName(file)),
  }),
  limits: { fileSize: 3 * 1024 * 1024 }, // 3 MB
  fileFilter: imageFileFilter,
});

/**
 * One image from the `avatar` field, answering a refused file (wrong type, too
 * big) with JSON and its reason. Left to the default, multer's refusal
 * reaches the error handler as a 500 — a server fault, for what is really
 * someone picking an SVG or a 10 MB photo.
 */
const avatarImage = acceptUpload(avatarUpload.single("avatar"), { sizeLabel: "3 MB", noun: "photo", field: "avatar" });

const designUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
    filename: (_req, file, cb) => cb(null, safeImageName(file)),
  }),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
  fileFilter: imageFileFilter,
});

/* Outreach video workflow: a staging area for the editor's file on its way to
   Google Drive, which is where it actually lives (PRD §6). The temp file is
   removed as soon as the Drive upload resolves either way, so this directory
   only ever holds in-flight uploads.

   It lives under the OS temp directory, NOT under uploads/: everything in
   uploads/ is served publicly by express.static (and nginx), and a staged
   video is someone's unreleased footage and must never be fetchable while
   it is in flight, however unguessable its name. */
const VIDEO_STAGING_DIR = path.join(os.tmpdir(), "nerve-outreach-video");
fs.mkdirSync(VIDEO_STAGING_DIR, { recursive: true });

/* BrandOps keeps work-completion photos and material-delivery proof images on
   disk and the path in Postgres, matching how branding already stores designs
   — the prototype's base64-in-localStorage would not survive a real photo. */
const BRANDOPS_UPLOADS_DIR = path.resolve("uploads/brandops");
fs.mkdirSync(BRANDOPS_UPLOADS_DIR, { recursive: true });

const brandOpsUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, BRANDOPS_UPLOADS_DIR),
    filename: (_req, file, cb) => cb(null, safeImageName(file)),
  }),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
  fileFilter: imageFileFilter,
});

const videoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, VIDEO_STAGING_DIR),
    filename: (_req, file, cb) => cb(null, videoFileName(file.originalname)),
  }),
  limits: { fileSize: 2 * 1024 * 1024 * 1024 }, // 2 GB
  fileFilter: (_req, file, cb) => {
    /* Same rule the route applies: a known video type, or a generic one
       (application/octet-stream — what several browsers send for .mov/.mkv)
       on a known video extension. The bare allowlist refused those here
       before the route ever saw them. */
    if (isAcceptedVideoUpload(file.mimetype, file.originalname)) return cb(null, true);
    cb(new Error("Only video files can be uploaded here."));
  },
});

const DESIGN_PORTAL_UPLOADS_DIR = path.resolve("uploads/design");
fs.mkdirSync(DESIGN_PORTAL_UPLOADS_DIR, { recursive: true });

const designPortalUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, DESIGN_PORTAL_UPLOADS_DIR),
    filename: (_req, file, cb) => cb(null, safeImageName(file)),
  }),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
  fileFilter: imageFileFilter,
});

app.set("trust proxy", 1);
app.use("/uploads", express.static(path.resolve("uploads")));

// ── Nerve Media Ops prototype (+ its PWA assets) ────────────────────────────
// Served through the API so it rides the same nginx `/api` proxy as the media
// endpoints — independent of any static-hosting config. Registered BEFORE the
// global `X-Frame-Options: DENY` (below) and overridden to SAMEORIGIN, because the
// app is embedded in a same-origin <iframe> at /media (MediaOps.tsx); DENY would
// otherwise block the frame. Public (before the /api auth middleware), matching the
// old static path — the prototype itself is not sensitive; its /api/v1/media/* data
// calls remain authenticated.
app.use(
  "/api/media-ops",
  (_req, res, next) => { res.setHeader("X-Frame-Options", "SAMEORIGIN"); next(); },
  express.static(path.resolve("public/media-ops")),
);

// ── Nerve Media Crew TV board (office display) ──────────────────────────────
// A separate, deliberately small page: the 43" board in the Media Crew office.
// Mounted beside the prototype so it rides the same nginx `/api` proxy, and
// public in the same way — the SHELL is not sensitive; every number on it comes
// from the authenticated GET /api/v1/media/tv/board, which is module-gated.
// Framing stays DENY (unlike media-ops): nothing embeds this page.
app.use("/api/media-tv", express.static(path.resolve("public/media-tv")));

// ── External casting registration (public, no NERVE account) ───────────────
// A standalone page: no admin bundle, no session. Every /casting/register/<token>
// serves the same shell, which reads the token from the URL and authorises each
// call server-side against a verified Google identity.
app.use("/casting", express.static(path.resolve("public/casting")));
app.get("/casting/register/:token", (_req, res) => {
  res.setHeader("X-Frame-Options", "DENY");
  res.sendFile(path.resolve("public/casting/index.html"));
});
// External media request portal — same pattern, same guarantees.
// Canonical path is /request/register/:token so both portals share one public
// convention (/<portal>/register/<token>). /request/new/:token is kept as an
// alias because links may already have been circulated under it.
app.use("/request", express.static(path.resolve("public/request")));
app.get(["/request/register/:token", "/request/new/:token"], (_req, res) => {
  res.setHeader("X-Frame-Options", "DENY");
  res.sendFile(path.resolve("public/request/index.html"));
});

app.use(express.json());

// ── Security headers (VAPT TDL-003: missing headers, TDL-005: clickjacking) ─
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

app.use(
  session({
    store: new PgStore({
      pool,
      tableName: "session",
      createTableIfMissing: true,
    }),
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: config.cookieSecure,
      maxAge: 1000 * 60 * 60 * 24 * 7,
    },
  }),
);

type SessionRequest = express.Request & {
  session: express.Request["session"] & { userId?: string };
};

// task_manager mirrors task_owner exactly (same dashboard + lead powers); it
// exists so the branding head can hand out the role under a distinct title.
const roles = ["super_admin", "admin", "sub_admin", "user", "outreach_manager", "outreach_editor", "outreach_publisher", "inventory_manager", "branding_reports_admin", "design_reports_admin", "task_owner", "task_manager", "outreach_state_user", "brand_ops_manager", "design_ops_manager"] as const;

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const entrySchema = z.object({
  title: z.string().min(1),
  dept: z.string().min(1),
  type: z.string().min(1),
  body: z.string().min(1),
  priority: z.enum(["Normal", "High", "Key highlight"]),
  entry_date: z.string().min(1),
  created_by: z.string().nullable(),
  tags: z.array(z.string()).default([]),
  author_name: z.string().default(""),
  academic_year: z.string().default(""),
  student_count: z.number().int().nullable(),
  external_link: z.string().default(""),
  collaborating_org: z.string().default(""),
});

const createUserSchema = z.object({
  full_name: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(1),
  department: z.string().default(""),
  role: z.enum(roles),
  team: z.string().nullable(),
  managed_by: z.string().nullable(),
  // PRD §6 — optional, and blank is the same as absent.
  mobile: z.string().max(32).optional().nullable(),
});

const updateUserSchema = z.object({
  full_name: z.string().min(1).optional(),
  email: z.string().email().optional(),
  password: z.string().min(1).optional(),
  department: z.string().optional(),
  role: z.enum(roles).optional(),
  team: z.string().nullable().optional(),
  managed_by: z.string().nullable().optional(),
  mobile: z.string().max(32).optional().nullable(),
});

const teamSchema = z.object({
  name: z.string().min(1),
  color: z.string().min(1),
});

const brandingRowSchema = z.object({
  category: z.string().optional(),
  sub_category: z.string().optional(),
  time_taken: z.string().optional(),
  team_member: z.string().optional(),
  project_name: z.string().optional(),
  additional_info: z.string().optional(),
});

function sendError(res: express.Response, status: number, message: string) {
  return res.status(status).json({ message });
}

function asyncHandler(
  handler: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>,
): express.RequestHandler {
  return (req, res, next) => {
    void handler(req, res, next).catch(next);
  };
}

function isPgUniqueViolation(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

function getSingleParam(value: string | string[]) {
  return Array.isArray(value) ? value[0] : value;
}

// ── Rate limiters (VAPT TDL-001: OTP brute-force / login throttling) ───────
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many login attempts. Please try again in 15 minutes." },
});

const otpSendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many OTP requests. Please try again in 15 minutes." },
});

const otpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many verification attempts. Please try again in 15 minutes." },
});

async function getSessionUser(req: SessionRequest) {
  if (!req.session.userId) return null;
  const u = await getUserById(req.session.userId);
  // Removal takes effect immediately, not at next sign-in: an Admin who removes
  // someone mid-session must not leave that session usable.
  if (u && (u as { status?: string }).status && (u as { status?: string }).status !== "active") return null;
  return u;
}

function isBrandingManager(role: AppRole, team: string | null) {
  return role === "super_admin" || (team === "branding" && (role === "admin" || role === "sub_admin" || role === "user" || role === "task_owner" || role === "task_manager"));
}

function canCreateManagedUser(
  actor: Awaited<ReturnType<typeof getUserById>>,
  payload: z.infer<typeof createUserSchema>,
) {
  if (!actor) return false;
  /* The State User is outreach's alone, so it is decided by an outreach rule
     and kept out of the shared lists below: the admin list checks only "own
     team", which would let any department's admin create one. */
  if (payload.role === OUTREACH_STATE_USER_ROLE) return mayCreateOutreachStateUser(actor, payload.team);
  if (actor.role === "super_admin") return true;

  /* An outreach manager administers the outreach team: they staff it, so they
     create the three production roles on their own team and nothing else.
     Notably absent is "admin" — a manager cannot mint someone who outranks
     them, which is the grant that would let them hand away more authority
     than they hold. The video workflow enforces the same boundary on its own
     user registry (see managerMayActOn in outreach-video/routes.ts). */
  if (actor.role === "outreach_manager") {
    return actor.team === "outreach" && payload.team === "outreach"
      && ["outreach_editor", "outreach_publisher", "outreach_manager"].includes(payload.role);
  }

  if (actor.role !== "admin") return false;
  /* On the outreach team the admins are the super admin and the outreach
     manager (Account Tabs requirements): they alone add users and choose
     their tabs and states. The video workflow's Admin no longer does. Only
     an admin sitting on team outreach is affected; every other department's
     admins keep exactly the list below. */
  if (actor.team === "outreach") return false;
  // inventory_manager is a branding-team role (BrandOps), so a branding admin
  // can create one — which is the whole point of the module being theirs.
  // outreach_* are the outreach team's roles, for an admin sitting on it.
  return actor.team !== null && payload.team === actor.team
    && ["sub_admin", "user", "task_owner", "task_manager", "inventory_manager",
        "brand_ops_manager", "design_ops_manager",
        "outreach_editor", "outreach_publisher", "outreach_manager"].includes(payload.role);
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "nerve-api" });
});

/* `creator` is the user's standing on the Creator Network, read from
   mo_creator_profiles. The client needs it to pick an application: a creator
   is an ordinary Nerve user whose team happens to be 'creator', so role and
   team alone cannot distinguish a Creator Admin from somebody with no network
   membership at all. Status travels with it because a suspended creator must
   be told they are suspended rather than dropped somewhere generic.

   It is a routing hint and nothing more. Every Creator Network endpoint
   re-derives the same standing server-side through requireCreatorNetwork()
   and creatorScopeOf(); nothing here grants access to anything. */
app.get("/api/auth/me", asyncHandler(async (req, res) => {
  const user = await getSessionUser(req as SessionRequest);
  if (!user) return res.json({ user: null });
  const capabilities = await listUserCapabilities(user.id);
  const creator = await creatorStandingOf(user.id);
  res.json({ user: { ...user, password_hash: undefined, capabilities, creator } });
}));

/* The credential check, shared by the two places a Nerve password is typed:
   the ordinary sign-in page and the consent page a connected AI application
   sends people to (server/mcp-oauth-routes.ts). One function so the two can
   never disagree about who may sign in. */
type LoginUser = NonNullable<Awaited<ReturnType<typeof getUserByEmail>>>;
async function checkCredentials(email: string, password: string):
    Promise<{ ok: true; user: LoginUser } | { ok: false; status: number; message: string }> {
  const user = await getUserByEmail(email);
  if (!user) return { ok: false, status: 401, message: "Invalid email or password." };

  const valid = await verifyPassword(password, user.password_hash);
  if (!valid) return { ok: false, status: 401, message: "Invalid email or password." };

  // A removed account cannot sign in. Deliberately the same generic message as a
  // bad password: whether an account still exists is not something an anonymous
  // caller should be able to probe.
  if ((user as { status?: string }).status && (user as { status?: string }).status !== "active")
    return { ok: false, status: 401, message: "Invalid email or password." };

  // Check email verification if enabled
  const emailVerificationRequired = (await getSetting("auth.email_verification")) === "true";
  if (emailVerificationRequired && !user.email_verified && user.role !== "super_admin") {
    return { ok: false, status: 403, message: "EMAIL_NOT_VERIFIED" };
  }
  return { ok: true, user };
}

app.post("/api/auth/login", loginLimiter, asyncHandler(async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Invalid login payload.");

  const checked = await checkCredentials(parsed.data.email, parsed.data.password);
  if (!checked.ok) return sendError(res, checked.status, checked.message);
  const user = checked.user;

  (req as SessionRequest).session.userId = user.id;
  /* Same standing as /auth/me, so the first navigation after signing in is
     decided on the same fact as every navigation after it.

     Capabilities belong here for the same reason, and the omission was not
     harmless: a role whose own landing page is capability-gated — an Inventory
     Manager lands on the BrandOps dashboard — arrived with an empty capability
     list, failed its own guard, and was redirected to the page it had just
     been refused. That loop renders as a white screen on the first sign-in,
     and clears only on a manual reload once /auth/me fills the gap. */
  const [creator, capabilities] = await Promise.all([
    creatorStandingOf(user.id),
    listUserCapabilities(user.id),
  ]);
  res.json({ user: { ...user, password_hash: undefined, capabilities, creator } });
}));

app.post("/api/auth/logout", (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("connect.sid");
    res.json({ ok: true });
  });
});

// ── Forgot / Reset password (public) ──────────────────────────────────────

app.post("/api/auth/forgot-password", otpSendLimiter, asyncHandler(async (req, res) => {
  const { email } = req.body as { email?: string };
  if (!email?.trim()) return sendError(res, 400, "Email is required.");
  // Always return 200 to prevent email enumeration
  const user = await getUserByEmail(email.trim());
  if (user) {
    const raw = await createPasswordResetToken(user.id);
    const resetUrl = `${(process.env.APP_BASE_URL || "http://localhost:8080")}/reset-password?token=${raw}`;
    await sendMail({
      to: user.email,
      subject: "Password Reset — Parul University Knowledge Hub",
      html: passwordResetEmail(user.full_name, resetUrl),
    });
  }
  res.json({ ok: true });
}));

app.post("/api/auth/reset-password", asyncHandler(async (req, res) => {
  const { token, password } = req.body as { token?: string; password?: string };
  if (!token || !password) return sendError(res, 400, "Token and new password are required.");
  if (password.length < 6) return sendError(res, 400, "Password must be at least 6 characters.");
  const userId = await consumePasswordResetToken(token);
  if (!userId) return sendError(res, 400, "Reset link is invalid or has expired.");
  const { hashPassword } = await import("./password.js");
  await updateUser(userId, { password });
  res.json({ ok: true });
}));

// ── OTP password reset — public (forgot password on login page) ───────────

// Step 1: send OTP to email
app.post("/api/auth/send-otp", otpSendLimiter, asyncHandler(async (req, res) => {
  const { email } = req.body as { email?: string };
  if (!email?.trim()) return sendError(res, 400, "Email is required.");
  const user = await getUserByEmail(email.trim());
  if (user) {
    const otp = await createPasswordOtp(user.id);
    await sendMail({
      to: user.email,
      subject: "Your password reset code — Parul University",
      html: passwordOtpEmail(user.full_name, otp),
    });
  }
  res.json({ ok: true }); // always 200 to avoid email enumeration
}));

// Step 2: verify OTP → returns short-lived reset token
app.post("/api/auth/verify-otp", otpVerifyLimiter, asyncHandler(async (req, res) => {
  const { email, otp } = req.body as { email?: string; otp?: string };
  if (!email?.trim() || !otp?.trim()) return sendError(res, 400, "Email and OTP are required.");
  const user = await getUserByEmail(email.trim());
  if (!user) return sendError(res, 400, "Invalid OTP.");
  const resetToken = await verifyPasswordOtp(user.id, otp.trim());
  if (!resetToken) return sendError(res, 400, "OTP is incorrect or has expired.");
  res.json({ ok: true, token: resetToken });
}));

// ── OTP password change — authenticated (profile settings) ────────────────

// Send OTP to currently logged-in user's own email
app.post("/api/auth/send-change-otp", asyncHandler(async (req, res) => {
  const user = await getSessionUser(req as SessionRequest);
  if (!user) return sendError(res, 401, "Authentication required.");
  const otp = await createPasswordOtp(user.id);
  await sendMail({
    to: user.email,
    subject: "Your password change code — Parul University",
    html: passwordOtpEmail(user.full_name, otp),
  });
  res.json({ ok: true });
}));

// Verify OTP → returns reset token
app.post("/api/auth/verify-change-otp", asyncHandler(async (req, res) => {
  const user = await getSessionUser(req as SessionRequest);
  if (!user) return sendError(res, 401, "Authentication required.");
  const { otp } = req.body as { otp?: string };
  if (!otp?.trim()) return sendError(res, 400, "OTP is required.");
  const resetToken = await verifyPasswordOtp(user.id, otp.trim());
  if (!resetToken) return sendError(res, 400, "OTP is incorrect or has expired.");
  res.json({ ok: true, token: resetToken });
}));

// ── Email verification (public) ────────────────────────────────────────────

app.post("/api/auth/send-verification", asyncHandler(async (req, res) => {
  const { email } = req.body as { email?: string };
  if (!email?.trim()) return sendError(res, 400, "Email required.");
  const user = await getUserByEmail(email.trim());
  if (!user) return res.json({ ok: true }); // silent
  const raw = await createEmailVerificationToken(user.id);
  const verifyUrl = `${(process.env.APP_BASE_URL || "http://localhost:8080")}/verify-email?token=${raw}`;
  await sendMail({
    to: user.email,
    subject: "Verify your email — Parul University Knowledge Hub",
    html: emailVerificationMail(user.full_name, verifyUrl),
  });
  res.json({ ok: true });
}));

app.get("/api/auth/verify-email", asyncHandler(async (req, res) => {
  const token = getSingleParam((req.query as Record<string, string>).token ?? "");
  if (!token) return sendError(res, 400, "Token required.");
  const userId = await consumeEmailVerificationToken(token);
  if (!userId) return sendError(res, 400, "Verification link is invalid or has expired.");
  res.json({ ok: true });
}));

// ── Connected AI applications (MCP) — Media Ops only ───────────────────────
// The sign-in server a client such as Claude or ChatGPT uses to obtain a token
// for ONE Media Ops person. Registered before the /api gate: its machine
// endpoints are public by nature, and the ones that need a person resolve the
// session themselves. See server/mcp-oauth-routes.ts.
type McpUser = Parameters<Parameters<typeof createMcpBearerGate>[0]["eligible"]>[0];
const mcpEligible = (u: McpUser) => isMcpEligible({ id: u.id, role: u.role, team: u.team });
registerMcpOAuthApi(app, {
  issuer: config.mcp.issuer,
  resourceUrl: config.mcp.publicUrl,
  secret: config.sessionSecret,
  loginLimiter,
  getSessionUser: (req) => getSessionUser(req as SessionRequest),
  loadUser: (id) => getUserById(id),
  login: async (req, email, password) => {
    if (!z.string().email().safeParse(email).success || !password)
      return { ok: false, message: "Enter your Nerve email and password." };
    const checked = await checkCredentials(email, password);
    if (!checked.ok)
      return { ok: false, message: checked.message === "EMAIL_NOT_VERIFIED"
        ? "Verify your email address in Nerve first, then try again." : checked.message };
    (req as SessionRequest).session.userId = checked.user.id;
    return { ok: true };
  },
  logout: (req, res) => new Promise<void>((resolve) => {
    req.session.destroy(() => { res.clearCookie("connect.sid"); resolve(); });
  }),
  eligible: mcpEligible,
  isAdmin: (u) => moRoleOf({ id: u.id, role: u.role, team: u.team }) === "admin",
  auditRoleOf: (u) => moRoleOf({ id: u.id, role: u.role, team: u.team }) ?? (u.team === "creator" ? "creator" : null),
});

/* A connected application presents a bearer token instead of a session. The
   gate resolves it to the same res.locals.currentUser a session would, and
   then holds it to an allow-list of Media Ops routes — see server/mcp-access.ts
   for everything it checks, and server/mcp-allowlist.ts for the list. */
const mcpBearerGate = createMcpBearerGate({
  loadUser: (id) => getUserById(id),
  eligible: mcpEligible,
  resourceMetadataUrl: protectedResourceMetadataUrl(config.mcp.publicUrl),
  perMinute: config.mcp.perMinute,
  writesPerMinute: config.mcp.writesPerMinute,
});

app.use("/api", asyncHandler(async (req, res, next) => {
  if (req.path === "/health" || req.path.startsWith("/auth/")) return next();
  // The external casting registration is opened by university people who have no
  // NERVE account (§7). Identity is proven per-request by a verified Google token
  // inside the handler — never by a session — so these routes bypass the guard.
  if (req.path.startsWith("/v1/public/")) return next();
  /* The WhatsApp console is a program, not a person: it has a key of its own,
     checked by its own routes (server/mediaops-whatsapp-api.ts), which then act
     as the crew member whose WhatsApp number sent the form. */
  if (req.path.startsWith("/v1/whatsapp/")) return next();
  /* A bearer token is never combined with a session: if one is presented, it
     alone decides, under the token's narrower rules. A browser tab that is
     signed in cannot widen what a token may reach. */
  if (bearerTokenOf(req) !== null) return mcpBearerGate(req, res, next);
  const user = await getSessionUser(req as SessionRequest);
  if (!user) return sendError(res, 401, "Authentication required.");
  res.locals.currentUser = user;
  return next();
}));

// ── Nerve Media Ops API (/api/v1/media/*) — Phase 1: Projects, Deliverables,
// Daily Reporting, Dashboard. Registered after the auth middleware so every
// media-ops route sees res.locals.currentUser.
// §13: throttle the Media Ops API (100/min/user, burst 300). Keyed per authenticated
// user (the /api auth middleware above has already set res.locals.currentUser), falling
// back to IP. Applies before the routes are registered so every /api/v1/media/* is covered.
const mediaApiLimiter = rateLimit({
  windowMs: 60_000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req, res) => (res.locals.currentUser?.id as string) || req.ip || "anon",
  /* A connected AI application has budgets of its own, per person per
     application (server/mcp-access.ts). Counting it here as well would let an
     assistant spend the allowance of the browser tab its person is using. */
  skip: (_req, res) => !!res.locals.mcp,
  message: { message: "Too many requests — please slow down." },
});
app.use("/api/v1/media", mediaApiLimiter);

/* Ask Nerve AI is the one media route whose cost is not ours: every accepted
   request may become several provider calls. The 300/min media limit above is
   the right shape for reading Nerve and far too loose for that, so this narrows
   it — same library, same convention, applied to the one path that needs it.
   A runaway retry loop in the browser stops here rather than at the provider. */
const aiAskLimiter = rateLimit({
  windowMs: 60_000,
  max: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req, res) => (res.locals.currentUser?.id as string) || req.ip || "anon",
  message: { message: "Too many AI requests — please wait a moment before asking again." },
});
app.use("/api/v1/media/ai/ask", aiAskLimiter);

/* The equipment kiosk's PIN pad is the one media surface that sits unattended
   in a corridor, so a wrong guess there is cheap to repeat and worth its own
   budget — the 300/min media allowance would let a bored passer-by work
   through a four-digit space in an afternoon. Per IP, because a kiosk's
   signed-in session is shared by everyone who walks up to it. */
const kioskPinLimiter = rateLimit({
  windowMs: 15 * 60_000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.ip || "anon",
  message: { message: "Too many PIN attempts at this kiosk. Please wait a few minutes." },
});

// The portals' email-verification endpoints reuse the same limiters that guard
// the employee password-OTP endpoints, rather than declaring a second budget.
/* Phase 17L — the inventory spreadsheet arrives in MEMORY and is parsed there.
   Deliberately not one of the image uploaders above: those write to disk, and a
   source spreadsheet has no business being persisted — everything a reviewer
   needs is extracted into import rows, and keeping the file would mean holding a
   second copy of the department's inventory. The extension check here is a
   cheap first pass; the parse inside the endpoint is what actually decides
   whether this is a spreadsheet, because a filename is not evidence. */
const assetImportUpload = acceptUpload(multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  /* Refused out loud: skipping the file silently (`cb(null, false)`) left the
     handler to say "A spreadsheet file is required." to someone who had just
     chosen one. */
  fileFilter: (_req, file, cb) => {
    if (/\.(csv|xlsx|xls)$/i.test(file.originalname)) return cb(null, true);
    cb(new Error("Choose a .csv, .xlsx or .xls file."));
  },
}).single("file"), { sizeLabel: "5 MB", field: "file" });

/* External casting registration: the applicant's photo, on its way to Google
   Drive, which is where it lives (server/casting-photos.ts). Staged in a
   PRIVATE temp directory, deliberately not under uploads/: that tree is served
   by the express.static mount above, and a photo someone submitted about
   themselves must never be fetchable by URL, even for the seconds it sits
   here. The handler unlinks it on every path. The type check is the first
   pass; the extension comes from the validated MIME, never the filename. */
const CASTING_PHOTO_STAGING_DIR = path.join(os.tmpdir(), "nerve-casting-photos");
fs.mkdirSync(CASTING_PHOTO_STAGING_DIR, { recursive: true });
const castingPhotoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, CASTING_PHOTO_STAGING_DIR),
    filename: (_req, file, cb) =>
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${CASTING_PHOTO_MIME[file.mimetype] || ".bin"}`),
  }),
  limits: { fileSize: CASTING_PHOTO_MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (CASTING_PHOTO_MIME[file.mimetype]) return cb(null, true);
    cb(new Error("Please upload a JPG, PNG or WEBP photo."));
  },
}).single("photo");

registerMediaOpsApi(app, { asyncHandler, sendError, getSingleParam, otpSendLimiter, otpVerifyLimiter,
                           kioskPinLimiter, assetImportUpload, castingPhotoUpload });
registerOutreachVideoApi(app, { asyncHandler, sendError, getSingleParam, videoUpload, videoStagingDir: VIDEO_STAGING_DIR });
// Dynamic QR system: public /q/:token resolver + /api/qr/* management.
registerQrApi(app, { asyncHandler, sendError });
// Content Desk: leads → assignments → 48 h reports → review → photos → tracker.
registerContentDeskApi(app, { asyncHandler, sendError });
// Account Tabs & State-wise Analytics: who may open which outreach tab, and which states.
registerOutreachAccessApi(app, { asyncHandler, sendError, getSingleParam });

/* BrandOps takes up to ten photos per request; the factory gives it each field
   already wrapped, so its refusals are JSON like everyone else's. */
registerBrandOpsApi(app, { asyncHandler, sendError, getSingleParam, uploadsDir: BRANDOPS_UPLOADS_DIR,
  uploadImages: (field, maxFiles) =>
    acceptUpload(brandOpsUpload.array(field, maxFiles), { sizeLabel: "10 MB", maxFiles, field }) });

// ── App settings (super admin) ─────────────────────────────────────────────

app.get("/api/settings", asyncHandler(async (_req, res) => {
  if (res.locals.currentUser.role !== "super_admin") return sendError(res, 403, "Super admin only.");
  res.json({ settings: await getAllSettings() });
}));

app.patch("/api/settings", asyncHandler(async (req, res) => {
  if (res.locals.currentUser.role !== "super_admin") return sendError(res, 403, "Super admin only.");
  const patch = req.body as Record<string, string>;
  if (typeof patch !== "object" || Array.isArray(patch)) return sendError(res, 400, "Invalid payload.");
  // Sanitise: only allow known keys (don't write arbitrary data)
  const ALLOWED_KEYS = new Set([
    "site.name", "site.timezone",
    "auth.session_timeout_hours", "auth.max_login_attempts", "auth.email_verification",
    "branding.delete_window_mins",
    "smtp.host", "smtp.port", "smtp.user", "smtp.from",
    "smtp.pass",
    "design_gallery.enabled", "daily_reports.enabled", "kra_appraisal.enabled",
  ]);
  const filtered: Record<string, string> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (ALLOWED_KEYS.has(k) && typeof v === "string") filtered[k] = v;
  }
  await setSettings(filtered);
  res.json({ ok: true, settings: await getAllSettings() });
}));

app.get("/api/bootstrap", asyncHandler(async (_req, res) => {
  const currentUser = res.locals.currentUser;
  const data = await getBootstrapData(isBrandingManager(currentUser.role, currentUser.team));
  res.json(data);
}));

app.get("/api/entries", asyncHandler(async (_req, res) => {
  res.json({ entries: await listEntries() });
}));

app.post("/api/entries", asyncHandler(async (req, res) => {
  const parsed = entrySchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Invalid entry payload.");

  const currentUser = res.locals.currentUser;
  const entry = await createEntry({
    ...parsed.data,
    created_by: currentUser.id,
  });
  res.status(201).json({ entry });
}));

app.delete("/api/entries/:id", asyncHandler(async (req, res) => {
  await deleteEntry(getSingleParam(req.params.id));
  res.json({ ok: true });
}));

app.get("/api/users", asyncHandler(async (_req, res) => {
  const users = await listUsers();
  // Bulk-hydrate capabilities so the admin UI can show what each user has
  // been granted without an N+1 query per row.
  const capsByUser = await listCapabilitiesByUserIds(users.map(u => u.id));
  const hydrated = users.map(u => ({ ...u, capabilities: capsByUser.get(u.id) ?? [] }));
  res.json({ users: hydrated });
}));

// ── Per-user capability grants ─────────────────────────────────────────────
// Admin / super_admin only. Branding admin may only manage capabilities for
// members of their own team.

app.get("/api/users/:id/capabilities", asyncHandler(async (req, res) => {
  const currentUser = res.locals.currentUser;
  const isSuperAdmin = currentUser.role === "super_admin";
  const isBrandingAdmin = currentUser.role === "admin" && currentUser.team === "branding";
  if (!isSuperAdmin && !isBrandingAdmin) return sendError(res, 403, "Admin access required.");

  const userId = getSingleParam(req.params.id);
  const target = await getUserById(userId);
  if (!target) return sendError(res, 404, "User not found.");
  if (isBrandingAdmin && target.team !== "branding") {
    return sendError(res, 403, "You can only inspect members of your own team.");
  }
  res.json({ capabilities: await listUserCapabilities(userId) });
}));

/**
 * Which capability keys a team's administrator may hand out. A capability is
 * useless outside the team that owns the module — every capability-gated route
 * also checks team — so confining each administrator to their own team's keys
 * takes nothing away. What it prevents is a grant that silently does nothing:
 * a key the holder can never use, and a sidebar entry pointing at a door that
 * will not open for them.
 */
const GRANTABLE_PREFIXES: Record<string, string[]> = {
  branding: ["branding:", "brandops:"],
  design: ["design:"],
  outreach: ["outreach:"],
};

app.put("/api/users/:id/capabilities", asyncHandler(async (req, res) => {
  const currentUser = res.locals.currentUser;
  const isSuperAdmin = currentUser.role === "super_admin";
  const isBrandingAdmin = currentUser.role === "admin" && currentUser.team === "branding";
  /* The outreach manager administers outreach, so they grant its tabs — the
     same standing the branding admin has over BrandOps. An admin sitting on
     the outreach team administers it too. */
  /* The outreach manager administers outreach; the video workflow's Admin
     no longer grants anyone's tabs (Account Tabs requirements). */
  const isOutreachManager = currentUser.team === "outreach" && currentUser.role === "outreach_manager";
  if (!isSuperAdmin && !isBrandingAdmin && !isOutreachManager) {
    return sendError(res, 403, "Admin access required.");
  }

  const userId = getSingleParam(req.params.id);
  const target = await getUserById(userId);
  if (!target) return sendError(res, 404, "User not found.");
  if (!isSuperAdmin && target.team !== currentUser.team) {
    return sendError(res, 403, "You can only modify members of your own team.");
  }
  /* A manager must not be able to grant their way past their own standing by
     editing the person who outranks them. */
  if (isOutreachManager && currentUser.role === "outreach_manager" && target.role === "admin") {
    return sendError(res, 403, "A Manager cannot modify an Admin account.");
  }

  const schema = z.object({ capabilities: z.array(z.string()).max(50) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Invalid capabilities payload.");

  // Validate every key against the server-side catalog. Anything unknown is
  // dropped so the picker UI can evolve independently of the backend.
  let valid = parsed.data.capabilities.filter(isValidCapability);
  if (!isSuperAdmin) {
    const allowed = GRANTABLE_PREFIXES[currentUser.team ?? ""] ?? [];
    valid = valid.filter(k => allowed.some(prefix => k.startsWith(prefix)));
  }

  const finalSet = await setUserCapabilities(userId, valid, currentUser.id);
  res.json({ capabilities: finalSet });
}));

app.post("/api/users", asyncHandler(async (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Invalid user payload.");

  const currentUser = res.locals.currentUser;
  if (!canCreateManagedUser(currentUser, parsed.data)) {
    return sendError(res, 403, "You do not have permission to create that user.");
  }

  const existing = await getUserByEmail(parsed.data.email);
  if (existing) return sendError(res, 409, "An account with this email already exists.");

  const user = await createUser(parsed.data);
  res.status(201).json({ user });
}));

// ── Self-update: any logged-in user can update their own name/department ────
app.patch("/api/users/me", asyncHandler(async (req, res) => {
  const currentUser = res.locals.currentUser;
  const schema = z.object({
    full_name: z.string().min(1).optional(),
    department: z.string().optional(),
    appearance: z.object({
      primary: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      mode: z.enum(["light", "dark", "system"]).optional(),
    }).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Invalid payload.");
  const updated = await updateUser(currentUser.id, parsed.data);
  if (!updated) return sendError(res, 404, "User not found.");
  res.json({ user: updated });
}));

// ── Avatar upload: any logged-in user uploads their own photo ───────────────
app.post("/api/users/me/avatar", avatarImage, asyncHandler(async (req, res) => {
  const currentUser = res.locals.currentUser;
  if (!req.file) return sendError(res, 400, "No file uploaded.");
  const avatarUrl = `/uploads/avatars/${req.file.filename}`;
  const updated = await updateUser(currentUser.id, { avatar_url: avatarUrl });
  if (!updated) return sendError(res, 404, "User not found.");
  res.json({ user: updated, avatar_url: avatarUrl });
}));

/**
 * Whether `actor` may change `target`'s profile details as their team's
 * administrator: a Super Admin anyone; an Admin their own team; an outreach
 * Manager their own team except an Admin — the same ceiling as user creation
 * and tab grants, so a photo cannot be a way round it.
 */
function mayManageMember(
  actor: { role: string; team: string | null },
  target: { role: string; team: string | null },
): boolean {
  if (actor.role === "super_admin") return true;
  if (target.role === "super_admin") return false;
  if (!actor.team || target.team !== actor.team) return false;
  if (actor.role === "admin") return true;
  if (actor.role === "outreach_manager") return target.role !== "admin";
  return false;
}

/* PRD §6 "Profile Photo (optional)" — an administrator sets a member's photo
   while adding them. Authorised BEFORE the upload middleware runs, so a
   refused request never writes a file. Registered after /me/avatar so "me"
   is never read as a user id. */
app.post("/api/users/:id/avatar", asyncHandler(async (req, res, next) => {
  const target = await getUserById(getSingleParam(req.params.id));
  if (!target) return sendError(res, 404, "User not found.");
  if (!mayManageMember(res.locals.currentUser, target)) {
    return sendError(res, 403, "You can only set photos for members of your own team.");
  }
  res.locals.avatarTarget = target.id;
  next();
}), avatarImage, asyncHandler(async (req, res) => {
  if (!req.file) return sendError(res, 400, "No file uploaded.");
  const avatarUrl = `/uploads/avatars/${req.file.filename}`;
  const updated = await updateUser(res.locals.avatarTarget, { avatar_url: avatarUrl });
  if (!updated) return sendError(res, 404, "User not found.");
  res.json({ user: { ...updated, password_hash: undefined }, avatar_url: avatarUrl });
}));

// Media Ops: upload an image and get its URL (used for add-member + profile photos).
// Returns the URL only — the caller decides where to attach it.
app.post("/api/v1/media/upload-image",
  acceptUpload(avatarUpload.single("image"), { sizeLabel: "3 MB", noun: "image", field: "image" }),
  asyncHandler(async (req, res) => {
    if (!res.locals.currentUser) return sendError(res, 401, "Not authenticated.");
    if (!req.file) return sendError(res, 400, "No image uploaded.");
    res.json({ url: `/uploads/avatars/${req.file.filename}` });
  }));

app.patch("/api/users/:id", asyncHandler(async (req, res) => {
  const userId = getSingleParam(req.params.id);
  const currentUser = res.locals.currentUser;

  const isSuperAdmin = currentUser.role === "super_admin";
  const isBrandingAdmin = currentUser.role === "admin" && currentUser.team === "branding";

  if (!isSuperAdmin && !isBrandingAdmin) {
    return sendError(res, 403, "You do not have permission to modify users.");
  }

  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Invalid user update payload.");

  // Branding admin may only update users on their own team, and may not promote to admin/super_admin
  if (isBrandingAdmin) {
    const target = await getUserById(userId);
    if (!target || target.team !== "branding") {
      return sendError(res, 403, "You can only modify members of your own team.");
    }
    if (parsed.data.role && !["user", "sub_admin", "task_owner", "task_manager", "inventory_manager", "brand_ops_manager", "design_ops_manager"].includes(parsed.data.role)) {
      return sendError(res, 403, "You can only assign a branding team role (designer, lead, task owner/manager, inventory manager or an ops manager).");
    }
    if (parsed.data.team && parsed.data.team !== "branding") {
      return sendError(res, 403, "You cannot move users out of the branding team.");
    }
  }

  const updated = await updateUser(userId, parsed.data);
  if (!updated) return sendError(res, 404, "User not found.");
  res.json({ user: updated });
}));

app.delete("/api/users/:id", asyncHandler(async (req, res) => {
  const userId = getSingleParam(req.params.id);
  const currentUser = res.locals.currentUser;

  const isSuperAdmin = currentUser.role === "super_admin";
  const isBrandingAdmin = currentUser.role === "admin" && currentUser.team === "branding";

  if (!isSuperAdmin && !isBrandingAdmin) {
    return sendError(res, 403, "Only the super admin can delete users.");
  }
  if (currentUser.id === userId) {
    return sendError(res, 400, "You cannot delete your own account.");
  }

  // Branding admin may only delete their own team's non-admin members
  if (isBrandingAdmin) {
    const target = await getUserById(userId);
    if (!target || target.team !== "branding") {
      return sendError(res, 403, "You can only remove members of your own team.");
    }
    if (target.role === "admin") {
      return sendError(res, 403, "You cannot remove another admin.");
    }
  }

  await deleteUser(userId);
  res.json({ ok: true });
}));

app.get("/api/teams", asyncHandler(async (_req, res) => {
  res.json({ teams: await listTeams() });
}));

app.post("/api/teams", asyncHandler(async (req, res, next) => {
  const currentUser = res.locals.currentUser;
  if (currentUser.role !== "super_admin") {
    return sendError(res, 403, "Only the super admin can create teams.");
  }

  const parsed = teamSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Invalid team payload.");

  try {
    const team = await createTeam(parsed.data);
    res.status(201).json({ team });
  } catch (error: unknown) {
    if (isPgUniqueViolation(error)) {
      return sendError(res, 409, "A team with this name already exists.");
    }
    return next(error);
  }
}));

app.delete("/api/teams/:id", asyncHandler(async (req, res) => {
  const teamId = getSingleParam(req.params.id);
  const currentUser = res.locals.currentUser;
  if (currentUser.role !== "super_admin") {
    return sendError(res, 403, "Only the super admin can delete teams.");
  }

  const users = await listUsers();
  if (users.some((user) => user.team === teamId)) {
    return sendError(res, 400, "Reassign users before deleting this team.");
  }

  await deleteTeam(teamId);
  res.json({ ok: true });
}));

app.get("/api/branding-rows", asyncHandler(async (_req, res) => {
  const currentUser = res.locals.currentUser;
  if (!isBrandingManager(currentUser.role, currentUser.team)) {
    return sendError(res, 403, "Branding rows are only available to the branding team.");
  }
  res.json({ brandingRows: await listBrandingRows() });
}));

app.post("/api/branding-rows", asyncHandler(async (req, res) => {
  const currentUser = res.locals.currentUser;
  if (!isBrandingManager(currentUser.role, currentUser.team)) {
    return sendError(res, 403, "Only the branding team can add branding rows.");
  }

  const parsed = brandingRowSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Invalid branding row payload.");

  const brandingRow = await createBrandingRow(parsed.data);
  res.status(201).json({ brandingRow });
}));

app.patch("/api/branding-rows/:id", asyncHandler(async (req, res) => {
  const rowId = getSingleParam(req.params.id);
  const currentUser = res.locals.currentUser;
  if (!isBrandingManager(currentUser.role, currentUser.team)) {
    return sendError(res, 403, "Only the branding team can edit branding rows.");
  }

  const parsed = brandingRowSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Invalid branding row update payload.");

  const brandingRow = await updateBrandingRow(rowId, parsed.data);
  if (!brandingRow) return sendError(res, 404, "Branding row not found.");
  res.json({ brandingRow });
}));

app.delete("/api/branding-rows/:id", asyncHandler(async (req, res) => {
  const rowId = getSingleParam(req.params.id);
  const currentUser = res.locals.currentUser;
  if (!isBrandingManager(currentUser.role, currentUser.team)) {
    return sendError(res, 403, "Only the branding team can delete branding rows.");
  }

  await deleteBrandingRow(rowId);
  res.json({ ok: true });
}));

/* The JSON error handler — status-aware, so a body that is too large or not
   JSON answers 413/400 rather than "Internal server error.". Registered here
   for the routes above AND again after the last route (see "Start server"),
   because Express only hands an error to handlers registered AFTER the route
   that raised it: the portal upload routes below used to fall through to
   Express's own HTML 500 page, which the client cannot read. */
app.use(jsonErrorHandler);

// ── Branding Portal middleware ─────────────────────────────────────────────

function isBrandingTeamMember(role: AppRole, team: string | null) {
  return role === "super_admin" || team === "branding";
}
function isBrandingAdminOrSuper(role: AppRole, team: string | null) {
  return role === "super_admin" || (team === "branding" && role === "admin");
}
// Daily-reports + category management can be delegated to the
// `branding_reports_admin` role. KRA, leaves, peer-marking etc. stay
// admin-only.
function isBrandingReportsAdminOrAdminOrSuper(role: AppRole, team: string | null) {
  return isBrandingAdminOrSuper(role, team)
    || (team === "branding" && role === "branding_reports_admin");
}

function requireBranding(res: express.Response): boolean {
  const u = res.locals.currentUser;
  if (!isBrandingTeamMember(u.role, u.team)) {
    sendError(res, 403, "Branding team access only.");
    return false;
  }
  return true;
}
function requireBrandingAdmin(res: express.Response): boolean {
  const u = res.locals.currentUser;
  if (!isBrandingAdminOrSuper(u.role, u.team)) {
    sendError(res, 403, "Branding admin access only.");
    return false;
  }
  return true;
}
// For Daily Reports + Category endpoints — accepts branding_reports_admin too,
// plus any user with the `branding:manage_categories` capability grant. The
// capability check lets an admin delegate category management to a regular
// user without promoting them to admin.
function requireBrandingReportsAdmin(res: express.Response): boolean {
  const u = res.locals.currentUser;
  if (!isBrandingReportsAdminOrAdminOrSuper(u.role, u.team)) {
    sendError(res, 403, "Branding admin or reports-admin access only.");
    return false;
  }
  return true;
}
async function requireBrandingCategoryManager(res: express.Response): Promise<boolean> {
  const u = res.locals.currentUser;
  if (isBrandingReportsAdminOrAdminOrSuper(u.role, u.team)) return true;
  // Fallback: explicit capability grant on a branding-team member.
  if (u.team === "branding") {
    const caps = await listUserCapabilities(u.id);
    if (caps.includes("branding:manage_categories")) return true;
  }
  sendError(res, 403, "You need the 'Manage Categories' capability to do that.");
  return false;
}
// Project assignment: full branding admins always, plus any branding-team
// member the head has granted the 'assign_projects' capability to.
async function requireBrandingProjectAssigner(res: express.Response): Promise<boolean> {
  const u = res.locals.currentUser;
  if (isBrandingAdminOrSuper(u.role, u.team)) return true;
  // Task owners are leads with built-in assign rights.
  if (u.team === "branding" && (u.role === "task_owner" || u.role === "task_manager")) return true;
  if (u.team === "branding") {
    const caps = await listUserCapabilities(u.id);
    if (caps.includes("branding:assign_projects")) return true;
  }
  sendError(res, 403, "You need the 'Assign Projects' capability to do that.");
  return false;
}
// Branding "lead" roles: team leads (sub_admin) and task owners (a lead variant
// with built-in project-assign rights). Used wherever lead-level access applies.
function isBrandingLeadRole(role: AppRole, team: string | null): boolean {
  return team === "branding" && (role === "sub_admin" || role === "task_owner" || role === "task_manager");
}
function requireBrandingLead(res: express.Response): boolean {
  const u = res.locals.currentUser;
  const ok = u.role === "super_admin" ||
    (u.team === "branding" && u.role === "admin") ||
    isBrandingLeadRole(u.role, u.team);
  if (!ok) { sendError(res, 403, "Branding lead or admin access only."); return false; }
  return true;
}

// ── Category routes ────────────────────────────────────────────────────────

app.get("/api/branding/portal/categories", asyncHandler(async (_req, res) => {
  if (!requireBranding(res)) return;
  res.json({ categories: await listWorkCategories() });
}));

app.post("/api/branding/portal/categories", asyncHandler(async (req, res) => {
  if (!(await requireBrandingCategoryManager(res))) return;
  const { name } = z.object({ name: z.string().min(1) }).parse(req.body);
  const category = await createWorkCategory(name);
  res.status(201).json({ category });
}));

app.patch("/api/branding/portal/categories/:id", asyncHandler(async (req, res) => {
  if (!(await requireBrandingCategoryManager(res))) return;
  const { name } = z.object({ name: z.string().min(1) }).parse(req.body);
  const ok = await updateWorkCategory(getSingleParam(req.params.id), name);
  if (!ok) return sendError(res, 404, "Category not found.");
  res.json({ ok: true });
}));

app.delete("/api/branding/portal/categories/:id", asyncHandler(async (req, res) => {
  if (!(await requireBrandingCategoryManager(res))) return;
  const result = await deleteWorkCategory(getSingleParam(req.params.id));
  res.json({ ok: true, usageCount: result.usageCount });
}));

app.post("/api/branding/portal/categories/reorder", asyncHandler(async (req, res) => {
  if (!(await requireBrandingCategoryManager(res))) return;
  const { orderedIds } = z.object({ orderedIds: z.array(z.string()) }).parse(req.body);
  await reorderWorkCategories(orderedIds);
  res.json({ ok: true });
}));

app.post("/api/branding/portal/categories/:id/sub", asyncHandler(async (req, res) => {
  if (!(await requireBrandingCategoryManager(res))) return;
  const { name } = z.object({ name: z.string().min(1) }).parse(req.body);
  const sub = await createWorkSubCategory(getSingleParam(req.params.id), name);
  res.status(201).json({ sub });
}));

app.patch("/api/branding/portal/sub-categories/:id", asyncHandler(async (req, res) => {
  if (!(await requireBrandingCategoryManager(res))) return;
  const { name } = z.object({ name: z.string().min(1) }).parse(req.body);
  const ok = await updateWorkSubCategory(getSingleParam(req.params.id), name);
  if (!ok) return sendError(res, 404, "Sub-category not found or is a protected 'Others' entry.");
  res.json({ ok: true });
}));

app.delete("/api/branding/portal/sub-categories/:id", asyncHandler(async (req, res) => {
  if (!(await requireBrandingCategoryManager(res))) return;
  const result = await deleteWorkSubCategory(getSingleParam(req.params.id));
  res.json({ ok: true, usageCount: result.usageCount });
}));

// ── Daily Report routes ────────────────────────────────────────────────────

const saveRowsSchema = z.object({
  rows: z.array(z.object({
    sr_no: z.number().int().min(1),
    type_of_work: z.string(),
    sub_category: z.string(),
    specific_work: z.string(),
    time_taken: z.string(),
    collaborative_colleagues: z.array(z.string()).default([]),
    stopwatch_status: z.enum(['idle', 'running', 'paused', 'finished']).optional(),
    elapsed_seconds: z.number().int().min(0).optional(),
    stopwatch_started_at: z.string().nullable().optional(),
    carried_over_from_row_id: z.string().nullable().optional(),
  })),
});

app.get("/api/branding/portal/report", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const date = getSingleParam(req.query["date"] as string | string[]);
  if (!date) return sendError(res, 400, "date query param required (YYYY-MM-DD).");
  const user = res.locals.currentUser;
  const report = await getOrCreateDailyReport(user.id, date);
  res.json({ report });
}));

app.put("/api/branding/portal/report/:reportId/rows", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const parsed = saveRowsSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Invalid rows payload.");
  const user = res.locals.currentUser;
  const rows = await saveReportRows(getSingleParam(req.params.reportId), user.id, parsed.data.rows);
  if (!rows) return sendError(res, 403, "Report not found, already submitted, or past the 9 PM IST edit window.");
  res.json({ rows });
}));

app.post("/api/branding/portal/report/:reportId/submit", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const user = res.locals.currentUser;
  const report = await submitDailyReport(getSingleParam(req.params.reportId), user.id);
  if (!report) return sendError(res, 403, "Report not found or already submitted.");
  res.json({ report });
}));

app.get("/api/branding/portal/reports", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const q = req.query as Record<string, string | string[]>;
  const user = res.locals.currentUser;
  // Treat branding_reports_admin like an admin for the purposes of fetching
  // all team reports — that role's whole point is read-access to everyone's
  // daily submissions. A user explicitly granted `branding:view_team_dashboard`
  // gets the same broad read access without role escalation.
  let isAdmin = isBrandingReportsAdminOrAdminOrSuper(user.role, user.team);
  if (!isAdmin && user.team === "branding") {
    const caps = await listUserCapabilities(user.id);
    if (caps.includes("branding:view_team_dashboard")) isAdmin = true;
  }
  const teamScope = q["scope"] === "team"; // non-admin members may opt-in for live-collab UI

  // Parse userIds: supports ?userId=id1&userId=id2 (array) or ?userId=id1 (single)
  let userIds: string[] | undefined;
  let userId: string | undefined;
  if (isAdmin || teamScope) {
    const raw = q["userId"];
    if (Array.isArray(raw) && raw.length > 0) {
      userIds = raw;
    } else if (typeof raw === "string" && raw) {
      userIds = [raw];
    }
    // If no filter, userIds stays undefined → fetches all branding team
  } else {
    userId = user.id;
  }

  const reports = await listAllDailyReports({
    userId,
    userIds,
    dateFrom:    typeof q["dateFrom"]    === "string" ? q["dateFrom"]    : undefined,
    dateTo:      typeof q["dateTo"]      === "string" ? q["dateTo"]      : undefined,
    typeOfWork:  typeof q["typeOfWork"]  === "string" ? q["typeOfWork"]  : undefined,
    subCategory: typeof q["subCategory"] === "string" ? q["subCategory"] : undefined,
    collaborator: typeof q["collaborator"] === "string" ? q["collaborator"] : undefined,
    lockedOnly:  q["lockedOnly"] === "true",
  });
  res.json({ reports });
}));

app.get("/api/branding/portal/analytics", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const q = req.query as Record<string, string>;
  const user = res.locals.currentUser;
  const now = new Date();
  const dateFrom = q["dateFrom"] || new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split("T")[0];
  const dateTo   = q["dateTo"]   || now.toISOString().split("T")[0];
  const targetId = isBrandingAdminOrSuper(user.role, user.team) && q["userId"] ? q["userId"] : user.id;
  const analytics = await getUserAnalytics(targetId, dateFrom, dateTo);
  res.json({ analytics });
}));

// ── KRA routes ─────────────────────────────────────────────────────────────

app.get("/api/branding/portal/kra/parameters", asyncHandler(async (_req, res) => {
  if (!requireBranding(res)) return;
  res.json({ parameters: await listKraParameters() });
}));

app.get("/api/branding/portal/kra/peer-marking-enabled", asyncHandler(async (_req, res) => {
  if (!requireBranding(res)) return;
  res.json({ enabled: await getPeerMarkingEnabled() });
}));

app.patch("/api/branding/portal/kra/peer-marking-toggle", asyncHandler(async (req, res) => {
  if (!requireBrandingAdmin(res)) return;
  const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
  await togglePeerMarking(enabled, res.locals.currentUser.id);
  res.json({ ok: true, enabled });
}));

app.get("/api/branding/portal/kra/self-appraisal", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const { month, year } = req.query as { month: string; year: string };
  const appraisal = await getSelfAppraisal(res.locals.currentUser.id, parseInt(month), parseInt(year));
  res.json({ appraisal });
}));

app.post("/api/branding/portal/kra/self-appraisal", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const { month, year, scores } = z.object({
    month:  z.number().int().min(1).max(12),
    year:   z.number().int().min(2020),
    scores: z.record(z.string(), z.number().min(0).max(10)),
  }).parse(req.body);
  const result = await submitSelfAppraisal(res.locals.currentUser.id, month, year, scores);
  if (result === "already_submitted") return sendError(res, 409, "Self appraisal already submitted for this month.");
  res.status(201).json({ appraisal: result });
}));

app.get("/api/branding/portal/kra/peer-marking/completed", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const { month, year } = req.query as { month: string; year: string };
  const completed = await getCompletedPeerMarkings(res.locals.currentUser.id, parseInt(month), parseInt(year));
  res.json({ completed });
}));

app.post("/api/branding/portal/kra/peer-marking", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const enabled = await getPeerMarkingEnabled();
  if (!enabled) return sendError(res, 403, "Peer marking is currently disabled.");
  const { revieweeId, month, year, scores } = z.object({
    revieweeId: z.string(),
    month:  z.number().int().min(1).max(12),
    year:   z.number().int().min(2020),
    scores: z.record(z.string(), z.number().min(0).max(10)),
  }).parse(req.body);
  const user = res.locals.currentUser;
  if (revieweeId === user.id) return sendError(res, 400, "Cannot mark yourself.");
  const result = await submitPeerMarking(user.id, revieweeId, month, year, scores);
  if (result === "already_submitted") return sendError(res, 409, "Already marked this colleague.");
  res.status(201).json({ marking: result });
}));

app.get("/api/branding/portal/kra/report/:userId/:month/:year", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const { userId, month, year } = req.params;
  const currentUser = res.locals.currentUser;
  // User can only see own report unless admin/super
  if (userId !== currentUser.id && !isBrandingAdminOrSuper(currentUser.role, currentUser.team)) {
    return sendError(res, 403, "Access denied.");
  }
  const report = await getKraReport(getSingleParam(userId), parseInt(getSingleParam(month)), parseInt(getSingleParam(year)));
  if (!report) return sendError(res, 404, "KRA report not found.");
  // Non-admins only see composite if final-pushed
  if (!isBrandingAdminOrSuper(currentUser.role, currentUser.team) && !report.is_final_pushed) {
    return res.json({
      report: {
        ...report,
        peer_average: {},
        admin_score: null,
        composite_score: null,
        composite_score_after_penalty: null,
      },
    });
  }
  res.json({ report });
}));

app.get("/api/branding/portal/kra/admin/dashboard", asyncHandler(async (req, res) => {
  if (!requireBrandingAdmin(res)) return;
  const { month, year } = req.query as { month: string; year: string };
  const dashboard = await getAdminKraDashboard(parseInt(month), parseInt(year));
  res.json({ dashboard });
}));

app.get("/api/branding/portal/kra/admin/score/:userId/:month/:year", asyncHandler(async (req, res) => {
  if (!requireBrandingAdmin(res)) return;
  const { userId, month, year } = req.params;
  const score = await getAdminKraScore(getSingleParam(userId), parseInt(getSingleParam(month)), parseInt(getSingleParam(year)));
  res.json({ score });
}));

app.post("/api/branding/portal/kra/admin/score", asyncHandler(async (req, res) => {
  if (!requireBrandingAdmin(res)) return;
  const { userId, month, year, scores } = z.object({
    userId: z.string(),
    month:  z.number().int().min(1).max(12),
    year:   z.number().int().min(2020),
    scores: z.record(z.string(), z.number().min(0).max(10)),
  }).parse(req.body);
  const adminScore = await getAdminKraScore(userId, month, year);
  if (adminScore?.is_final_pushed) return sendError(res, 403, "KRA is already final-pushed and locked.");
  const score = await setAdminKraScore(userId, month, year, scores, res.locals.currentUser.id);
  res.json({ score });
}));

app.post("/api/branding/portal/kra/admin/penalty", asyncHandler(async (req, res) => {
  if (!requireBrandingAdmin(res)) return;
  const { userId, month, year, penalty_percent, reason } = z.object({
    userId: z.string(),
    month:  z.number().int().min(1).max(12),
    year:   z.number().int().min(2020),
    penalty_percent: z.number().min(0).max(100),
    reason: z.string().optional().default(''),
  }).parse(req.body);
  const existing = await getAdminKraScore(userId, month, year);
  if (existing?.is_final_pushed) return sendError(res, 403, "KRA is already final-pushed and locked.");
  const score = await setAdminManualPenalty(userId, month, year, penalty_percent, reason);
  res.json({ score });
}));

// Full TOTAL penalty override — replaces both auto (missed-report) and manual
// penalties. Pass percent=null to clear the override.
app.post("/api/branding/portal/kra/admin/penalty-override", asyncHandler(async (req, res) => {
  if (!requireBrandingAdmin(res)) return;
  const { userId, month, year, percent, reason } = z.object({
    userId: z.string(),
    month:  z.number().int().min(1).max(12),
    year:   z.number().int().min(2020),
    percent: z.number().min(0).max(100).nullable(),
    reason: z.string().optional().default(''),
  }).parse(req.body);
  const existing = await getAdminKraScore(userId, month, year);
  if (existing?.is_final_pushed) return sendError(res, 403, "KRA is already final-pushed and locked.");
  const score = await setAdminTotalPenaltyOverride(userId, month, year, percent, reason);
  res.json({ score });
}));

app.post("/api/branding/portal/kra/admin/final-push", asyncHandler(async (req, res) => {
  if (!requireBrandingAdmin(res)) return;
  const { userId, month, year } = z.object({
    userId: z.string(),
    month:  z.number().int().min(1).max(12),
    year:   z.number().int().min(2020),
  }).parse(req.body);
  const result = await finalPushKra(userId, month, year, res.locals.currentUser.id);
  if (result === "not_found")     return sendError(res, 404, "Admin KRA score not set yet.");
  if (result === "already_pushed") return sendError(res, 409, "KRA already final-pushed.");
  res.json({ ok: true, score: result });
}));

app.get("/api/branding/portal/kra/admin/peer-markings", asyncHandler(async (req, res) => {
  if (!requireBrandingAdmin(res)) return;
  const { month, year } = req.query as { month: string; year: string };
  const markings = await getAllPeerMarkings(parseInt(month), parseInt(year));
  res.json({ markings });
}));

// Get peer markings for a specific user (admin view of individual reviewer scores)
app.get("/api/branding/portal/kra/admin/user-peer-markings/:userId", asyncHandler(async (req, res) => {
  if (!requireBrandingAdmin(res)) return;
  const { month, year } = req.query as { month: string; year: string };
  const userId = getSingleParam(req.params.userId);
  const markings = await getPeerMarkingsForUser(userId, parseInt(month), parseInt(year));
  res.json({ markings });
}));

// ── Super admin branding stats ─────────────────────────────────────────────

app.get("/api/branding/portal/super-admin/stats", asyncHandler(async (req, res) => {
  const user = res.locals.currentUser;
  if (user.role !== "super_admin") return sendError(res, 403, "Super admin only.");
  res.json(await getBrandingPortalStats());
}));

// ── Team lead: report status ───────────────────────────────────────────────

app.get("/api/branding/portal/team/report-status", asyncHandler(async (req, res) => {
  if (!requireBrandingLead(res)) return;
  const date = getSingleParam((req.query as Record<string, string>).date ?? "");
  if (!date) return sendError(res, 400, "date query param required (YYYY-MM-DD).");
  const u = res.locals.currentUser;
  // sub_admin sees only their own managed members; admin/super_admin sees everyone
  const managedBy = u.role === "sub_admin" ? u.id : null;
  const statuses = await getTeamReportStatus(date, managedBy);
  res.json({ statuses });
}));

// ── Design gallery ────────────────────────────────────────────────────────

app.get("/api/branding/portal/designs", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const q = req.query as Record<string, string>;
  const designs = await listBrandingDesigns({
    search: q.search || undefined,
    category: q.category || undefined,
    uploaderId: q.uploaderId || undefined,
    dateFrom: q.dateFrom || undefined,
    dateTo: q.dateTo || undefined,
  }, res.locals.currentUser.id);
  res.json({ designs });
}));

app.post("/api/branding/portal/designs/:id/vote", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const id = getSingleParam(req.params.id);
  const { vote_type } = req.body as { vote_type: "up" | "down" | null };
  if (vote_type !== null && vote_type !== "up" && vote_type !== "down") {
    return sendError(res, 400, "vote_type must be 'up', 'down', or null.");
  }
  const result = await castDesignVote(id, res.locals.currentUser.id, vote_type);
  res.json(result);
}));

app.get("/api/branding/portal/designs/:id/voters", asyncHandler(async (req, res) => {
  if (!requireBrandingAdmin(res)) return;
  const id = getSingleParam(req.params.id);
  const voters = await getDesignVoters(id);
  res.json({ voters });
}));

app.post(
  "/api/branding/portal/designs",
  (req, res, next) => {
    if (!requireBranding(res)) return;
    next();
  },
  acceptUpload(designUpload.single("image"), { sizeLabel: "10 MB", field: "image" }),
  asyncHandler(async (req, res) => {
    const user = res.locals.currentUser;
    if (!req.file) return sendError(res, 400, "Image file is required.");
    const { title, description, category, tags } = req.body as {
      title?: string; description?: string; category?: string; tags?: string;
    };
    if (!title?.trim()) {
      fs.unlinkSync(req.file.path);
      return sendError(res, 400, "Title is required.");
    }
    const imageUrl = `/uploads/branding/${req.file.filename}`;
    const parsedTags = tags ? (tags as string).split(",").map((t: string) => t.trim()).filter(Boolean) : [];
    /* A design that could not be recorded must not leave its image behind:
       nothing would ever point at it, or delete it. */
    const stored = req.file.path;
    const design = await createBrandingDesign(
      title.trim(),
      description?.trim() ?? "",
      category?.trim() ?? "",
      parsedTags,
      imageUrl,
      user.id,
      user.full_name || user.email
    ).catch((err: unknown) => { fs.unlink(stored, () => {}); throw err; });
    res.status(201).json({ design });
  })
);

app.delete("/api/branding/portal/designs/:id", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const user = res.locals.currentUser;
  const id = getSingleParam(req.params.id);
  const design = await getBrandingDesignById(id);
  if (!design) return sendError(res, 404, "Design not found.");

  const isAdminLevel = isBrandingAdminOrSuper(user.role, user.team);

  if (!isAdminLevel) {
    // Non-admins can only delete their own design within 1 hour of upload
    if (design.uploader_id !== user.id) {
      return sendError(res, 403, "You can only delete your own designs.");
    }
    const ageMs = Date.now() - new Date(design.created_at).getTime();
    if (ageMs > 60 * 60 * 1000) {
      return sendError(res, 403, "The 1-hour deletion window has passed. Contact an admin to remove this design.");
    }
  }

  const imageUrl = await deleteBrandingDesign(id);
  if (imageUrl) {
    const filePath = path.resolve(imageUrl.replace(/^\//, ""));
    fs.unlink(filePath, () => {});
  }
  res.json({ ok: true });
}));

// ── Branding projects ──────────────────────────────────────────────────────

app.get("/api/branding/portal/projects", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  // Access restriction (req 5): admins/head see all projects; designers, leads
  // and task owners see only projects they're assigned to, supervise, or created.
  const u = res.locals.currentUser;
  let seesAll = isBrandingReportsAdminOrAdminOrSuper(u.role, u.team);
  // The team Kanban board requests ?scope=all. A member granted the
  // `branding:view_kanban` capability may see the whole board; their other
  // views (e.g. Daily Reports, no scope param) stay scoped to their own work.
  if (!seesAll && req.query.scope === "all" && u.team === "branding") {
    const caps = await listUserCapabilities(u.id);
    if (caps.includes("branding:view_kanban")) seesAll = true;
  }
  res.json({ projects: await listBrandingProjects(seesAll ? undefined : u.id) });
}));

// When a lead (sub_admin) creates/updates a project, they can only assign it
// to members they manage. Admin/super_admin can assign to anyone.
async function scopeAssignmentsForActor(
  actor: { id: string; role: string; team: string | null },
  ids: string[],
): Promise<string[]> {
  const isAdmin = actor.role === "super_admin" ||
    (actor.team === "branding" && actor.role === "admin");
  if (isAdmin) return ids;
  // Non-admin assigners (leads / task managers / capability grantees) can
  // assign to ANY branding-team member with an assignable role — the picker
  // shows the whole roster for everyone, so the filter must match. Self stays
  // allowed (a lead can assign work to themselves).
  const ASSIGNABLE_ROLES = ["user", "sub_admin", "task_owner", "task_manager"];
  const filtered: string[] = [];
  for (const id of ids) {
    const u = await getUserById(id);
    if (!u) continue;
    if (u.id === actor.id || (u.team === "branding" && ASSIGNABLE_ROLES.includes(u.role))) filtered.push(id);
  }
  return filtered;
}

app.post("/api/branding/portal/projects", asyncHandler(async (req, res) => {
  if (!requireBrandingLead(res)) return;
  const { name, description, deadline, assigned_user_ids, type_of_work, sub_category, specific_work, board_status, priority, assigned_lead_id } = req.body as {
    name: string; description?: string; deadline?: string; assigned_user_ids?: string[];
    type_of_work?: string; sub_category?: string; specific_work?: string;
    board_status?: string; priority?: string; assigned_lead_id?: string | null;
  };
  if (!name?.trim()) return sendError(res, 400, "Project name is required.");
  if (board_status !== undefined && !(BOARD_STATUSES as readonly string[]).includes(board_status)) return sendError(res, 400, "Invalid board status.");
  if (priority !== undefined && !(PRIORITIES as readonly string[]).includes(priority)) return sendError(res, 400, "Invalid priority.");
  const actor = res.locals.currentUser;
  const scoped = await scopeAssignmentsForActor(actor, assigned_user_ids ?? []);
  const project = await createBrandingProject(
    name.trim(),
    description?.trim() ?? "",
    deadline || null,
    actor.id,
    scoped,
    {
      typeOfWork: type_of_work?.trim() ?? "",
      subCategory: sub_category?.trim() ?? "",
      specificWork: specific_work?.trim() ?? "",
      // Honour the column/priority/lead the Kanban "Add project" modal sends,
      // instead of forcing notstarted/medium/null.
      boardStatus: board_status as typeof BOARD_STATUSES[number] | undefined,
      priority: priority as typeof PRIORITIES[number] | undefined,
      assignedLeadId: assigned_lead_id ?? null,
    },
  );
  res.status(201).json({ project });
}));

app.put("/api/branding/portal/projects/:id", asyncHandler(async (req, res) => {
  if (!requireBrandingLead(res)) return;
  const id = getSingleParam(req.params.id);
  const { name, description, deadline, status, assigned_user_ids, type_of_work, sub_category, specific_work } = req.body as {
    name: string; description?: string; deadline?: string;
    status?: "active" | "completed" | "on_hold"; assigned_user_ids?: string[];
    type_of_work?: string; sub_category?: string; specific_work?: string;
  };
  if (!name?.trim()) return sendError(res, 400, "Project name is required.");
  const actor = res.locals.currentUser;
  const scoped = await scopeAssignmentsForActor(actor, assigned_user_ids ?? []);
  const project = await updateBrandingProject(
    id,
    name.trim(),
    description?.trim() ?? "",
    deadline || null,
    status ?? "active",
    scoped,
    actor.id,
    {
      typeOfWork: type_of_work?.trim(),
      subCategory: sub_category?.trim(),
      specificWork: specific_work?.trim(),
    },
  );
  if (!project) return sendError(res, 404, "Project not found.");
  res.json({ project });
}));

// Move a project on the Kanban board and/or change its priority. Leads run
// their own board; a view_kanban-only grantee is read-only (enforced in the UI).
app.patch("/api/branding/portal/projects/:id/board", asyncHandler(async (req, res) => {
  if (!requireBrandingLead(res)) return;
  const id = getSingleParam(req.params.id);
  const { board_status, priority } = req.body as { board_status?: string; priority?: string };
  if (board_status !== undefined && !(BOARD_STATUSES as readonly string[]).includes(board_status)) return sendError(res, 400, "Invalid board status.");
  if (priority !== undefined && !(PRIORITIES as readonly string[]).includes(priority)) return sendError(res, 400, "Invalid priority.");
  const project = await updateBrandingProjectBoard(id, {
    boardStatus: board_status as typeof BOARD_STATUSES[number] | undefined,
    priority: priority as typeof PRIORITIES[number] | undefined,
  }, res.locals.currentUser.id);
  if (!project) return sendError(res, 404, "Project not found.");
  res.json({ project });
}));

// Assign a project to designers (capability-gated). Creates the project with
// its work classification, assigns the chosen designers, and seeds a row into
// each designer's daily report for the given work date. (Spec: leads granted
// the 'Assign Projects' capability assign work that lands in the designer's
// daily report.)
app.post("/api/branding/portal/projects/assign", asyncHandler(async (req, res) => {
  if (!(await requireBrandingProjectAssigner(res))) return;
  const { name, description, deadline, type_of_work, sub_category, specific_work, assigned_user_ids, assign_lead_id, work_date } = req.body as {
    name: string; description?: string; deadline?: string;
    type_of_work?: string; sub_category?: string; specific_work?: string;
    assigned_user_ids?: string[]; assign_lead_id?: string | null; work_date?: string;
  };
  if (!name?.trim()) return sendError(res, 400, "Project name is required.");
  const typeOfWork = type_of_work?.trim() ?? "";
  const subCategory = sub_category?.trim() ?? "";
  const specificWork = specific_work?.trim() ?? "";
  if (!typeOfWork || !subCategory || !specificWork) {
    return sendError(res, 400, "Type of work, sub-category and specific work are required.");
  }
  if (!work_date || !/^\d{4}-\d{2}-\d{2}$/.test(work_date)) {
    return sendError(res, 400, "A valid work date (YYYY-MM-DD) is required.");
  }
  const actor = res.locals.currentUser;
  // "Assign to designers" now accepts designers AND leads; each gets a report row.
  const scoped = await scopeAssignmentsForActor(actor, assigned_user_ids ?? []);
  if (scoped.length === 0) {
    return sendError(res, 400, "Assign the project to at least one branding team member.");
  }
  // "Assign Lead" (optional, supervisory) — must be a lead-role branding member
  // and does NOT get a daily-report row (req 4).
  let leadId: string | null = null;
  if (assign_lead_id) {
    const lead = await getUserById(assign_lead_id);
    if (lead && lead.team === "branding" && (lead.role === "admin" || lead.role === "sub_admin" || lead.role === "task_owner" || lead.role === "task_manager")) {
      leadId = lead.id;
    }
  }
  const project = await createBrandingProject(
    name.trim(), description?.trim() ?? "", deadline || null, actor.id, scoped,
    { typeOfWork, subCategory, specificWork, assignedLeadId: leadId },
  );
  // Seed a daily-report row for each "assign to designers" assignee (designers
  // and leads picked there) — but NOT for the supervisory Assign-Lead.
  for (const designerId of scoped) {
    await createAssignedReportRow({ designerId, workDate: work_date, typeOfWork, subCategory, specificWork, projectId: project.id });
  }
  res.status(201).json({ project });
}));

// Mark the current user's assignment on a project complete (req 6).
app.post("/api/branding/portal/projects/:id/complete", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const id = getSingleParam(req.params.id);
  const project = await completeProjectAssignment(id, res.locals.currentUser.id);
  if (!project) return sendError(res, 404, "You have no assignment on this project.");
  res.json({ project });
}));

// Deleting a project is restricted to the branding admin / super admin (from
// the Kanban board or Team Members); leads and members cannot delete.
app.delete("/api/branding/portal/projects/:id", asyncHandler(async (req, res) => {
  if (!requireBrandingAdmin(res)) return;
  const id = getSingleParam(req.params.id);
  const ok = await deleteBrandingProject(id);
  if (!ok) return sendError(res, 404, "Project not found.");
  res.json({ ok: true });
}));

// ── Report row comments ────────────────────────────────────────────────────
// Leads/admins post per-row feedback on a managed member's daily report; the
// member sees the thread on their own dashboard.

// Read: any branding member can fetch comments for rows they're allowed to see.
// We trust the row-id allowlist: the client only sends rows they already have
// access to via /reports (their own) or as a lead/admin viewing managed reports.
app.get("/api/branding/portal/report-row-comments", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const raw = req.query["row_ids"];
  const rowIds = typeof raw === "string"
    ? raw.split(",").filter(Boolean)
    : Array.isArray(raw)
      ? raw.flatMap(v => String(v).split(",")).filter(Boolean)
      : [];
  if (rowIds.length === 0) return res.json({ comments: [] });
  const comments = await listRowComments(rowIds);
  res.json({ comments });
}));

// Write: lead managing the row's owner, or admin/super_admin.
app.post("/api/branding/portal/report-row-comments", asyncHandler(async (req, res) => {
  if (!requireBrandingLead(res)) return;
  const { row_id, body } = req.body as { row_id?: string; body?: string };
  if (!row_id || !body?.trim()) return sendError(res, 400, "row_id and body are required.");
  const owner = await getRowOwner(row_id);
  if (!owner) return sendError(res, 404, "Row not found.");
  const actor = res.locals.currentUser;
  const isAdmin = actor.role === "super_admin" ||
    (actor.team === "branding" && actor.role === "admin");
  if (!isAdmin) {
    // sub_admin: only on managed members' rows (or their own).
    const target = await getUserById(owner.ownerUserId);
    if (!target || (target.managed_by !== actor.id && target.id !== actor.id)) {
      return sendError(res, 403, "You can only comment on rows of members you manage.");
    }
  }
  const comment = await createRowComment(row_id, actor.id, body.trim());
  res.status(201).json({ comment });
}));

// Edit/delete: author only.
app.patch("/api/branding/portal/report-row-comments/:id", asyncHandler(async (req, res) => {
  if (!requireBrandingLead(res)) return;
  const id = getSingleParam(req.params.id);
  const { body } = req.body as { body?: string };
  if (!body?.trim()) return sendError(res, 400, "body is required.");
  const comment = await updateRowComment(id, res.locals.currentUser.id, body.trim());
  if (!comment) return sendError(res, 404, "Comment not found or not yours to edit.");
  res.json({ comment });
}));

app.delete("/api/branding/portal/report-row-comments/:id", asyncHandler(async (req, res) => {
  if (!requireBrandingLead(res)) return;
  const id = getSingleParam(req.params.id);
  const ok = await deleteRowComment(id, res.locals.currentUser.id);
  if (!ok) return sendError(res, 404, "Comment not found or not yours to delete.");
  res.json({ ok: true });
}));

// ── Leave routes ───────────────────────────────────────────────────────────

// Apply for leave (any branding member, today or future only)
app.post("/api/branding/portal/leave", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const user = res.locals.currentUser;
  const body = req.body as {
    start_at?: string; end_at?: string;
    leave_date?: string;       // legacy clients (single full-day leave)
    reason?: string; transfer_date?: string;
  };
  let startAt = body.start_at;
  let endAt = body.end_at;
  if (!startAt || !endAt) {
    if (!body.leave_date) return sendError(res, 400, "start_at and end_at (or leave_date) are required.");
    startAt = `${body.leave_date}T09:00:00.000Z`;
    endAt   = `${body.leave_date}T17:00:00.000Z`;
  }
  const startDate = startAt.split("T")[0];
  const today = new Date().toISOString().split("T")[0];
  if (startDate < today) return sendError(res, 400, "Cannot apply leave for a past date.");
  try {
    const leave = await applyLeave(user.id, startAt, endAt, body.reason || "", body.transfer_date || undefined);
    res.status(201).json({ leave });
  } catch (e) {
    return sendError(res, 400, e instanceof Error ? e.message : "Invalid leave window.");
  }
}));

// Get leaves — user sees own; admins (or holders of the leave-calendar
// capability) see the whole team's.
app.get("/api/branding/portal/leaves", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const user = res.locals.currentUser;
  let canViewAll = isBrandingAdminOrSuper(user.role, user.team);
  if (!canViewAll && user.team === "branding") {
    const caps = await listUserCapabilities(user.id);
    canViewAll = caps.includes("branding:leave_calendar");
  }
  if (canViewAll) {
    const status = typeof req.query["status"] === "string" ? req.query["status"] : undefined;
    res.json({ leaves: await getAllLeaves(status) });
  } else {
    res.json({ leaves: await getUserLeaves(user.id) });
  }
}));

// Review a leave (admin: approve/reject + update transfer_date); users can only cancel pending
app.patch("/api/branding/portal/leave/:id", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const user = res.locals.currentUser;
  const leaveId = getSingleParam(req.params.id);
  if (!isBrandingAdminOrSuper(user.role, user.team)) {
    return sendError(res, 403, "Only admins can modify leave records.");
  }
  const { status, transfer_date } = req.body as { status?: string; transfer_date?: string | null };
  if (status) {
    if (status !== "approved" && status !== "rejected") return sendError(res, 400, "status must be approved or rejected.");
    const leave = await reviewLeave(leaveId, user.id, status);
    if (!leave) return sendError(res, 404, "Leave not found.");
    res.json({ leave });
  } else {
    // Admin updating transfer_date (no status change)
    const leave = await updateLeaveTransfer(leaveId, user.id, transfer_date ?? null);
    if (!leave) return sendError(res, 404, "Leave not found.");
    res.json({ leave });
  }
}));

// Cancel own pending leave
app.delete("/api/branding/portal/leave/:id", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const user = res.locals.currentUser;
  const ok = await cancelLeave(getSingleParam(req.params.id), user.id);
  if (!ok) return sendError(res, 404, "Leave not found or already reviewed.");
  res.json({ ok: true });
}));

// Check leave status for a specific date (used by report page)
app.get("/api/branding/portal/leave/date/:date", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const user = res.locals.currentUser;
  const leave = await getLeaveForDate(user.id, getSingleParam(req.params.date));
  res.json({ leave });
}));

// ── Personal to-dos (member + lead), surfaced on the Team Members panel ─────
app.get("/api/branding/portal/todos", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const user = res.locals.currentUser;
  let targetUserId = user.id;
  const requestedUserId = req.query.userId ? String(req.query.userId) : null;
  if (requestedUserId && requestedUserId !== user.id) {
    const isLeadOrAdmin =
      user.role === "super_admin" ||
      user.role === "admin" ||
      isBrandingLeadRole(user.role, user.team);
    if (!isLeadOrAdmin) {
      return sendError(res, 403, "Only team leads and admins can view other members' to-dos.");
    }
    targetUserId = requestedUserId;
  }
  const todos = await listBrandingTodos(targetUserId);
  res.json({ todos });
}));

app.post("/api/branding/portal/todos", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const user = res.locals.currentUser;
  const { title, due_date } = req.body as { title?: string; due_date?: string | null };
  if (!title?.trim()) return sendError(res, 400, "Title is required.");
  const todo = await createBrandingTodo(user.id, title.trim(), due_date || null);
  res.status(201).json({ todo });
}));

app.patch("/api/branding/portal/todos/:id/toggle", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const user = res.locals.currentUser;
  const { completed } = req.body as { completed: boolean };
  const todo = await toggleBrandingTodo(getSingleParam(req.params.id), user.id, Boolean(completed));
  if (!todo) return sendError(res, 404, "To-do item not found or unauthorized.");
  res.json({ todo });
}));

app.delete("/api/branding/portal/todos/:id", asyncHandler(async (req, res) => {
  if (!requireBranding(res)) return;
  const user = res.locals.currentUser;
  const ok = await deleteBrandingTodo(getSingleParam(req.params.id), user.id);
  if (!ok) return sendError(res, 404, "To-do item not found or unauthorized.");
  res.json({ ok: true });
}));


// ═══════════════════════════════════════════════════════════════════════════
// Design Portal — full clone of the Branding portal, scoped to team "design"
// and backed by the design_* tables (server/design-db.ts).
// ═══════════════════════════════════════════════════════════════════════════
// ── Design Portal middleware ─────────────────────────────────────────────

function isDesignTeamMember(role: AppRole, team: string | null) {
  return role === "super_admin" || team === "design";
}
function isDesignAdminOrSuper(role: AppRole, team: string | null) {
  return role === "super_admin" || (team === "design" && role === "admin");
}
// Daily-reports + category management can be delegated to the
// `design_reports_admin` role. KRA, leaves, peer-marking etc. stay
// admin-only.
function isDesignReportsAdminOrAdminOrSuper(role: AppRole, team: string | null) {
  return isDesignAdminOrSuper(role, team)
    || (team === "design" && role === "design_reports_admin");
}

function requireDesign(res: express.Response): boolean {
  const u = res.locals.currentUser;
  if (!isDesignTeamMember(u.role, u.team)) {
    sendError(res, 403, "Design team access only.");
    return false;
  }
  return true;
}
function requireDesignAdmin(res: express.Response): boolean {
  const u = res.locals.currentUser;
  if (!isDesignAdminOrSuper(u.role, u.team)) {
    sendError(res, 403, "Design admin access only.");
    return false;
  }
  return true;
}
// For Daily Reports + Category endpoints — accepts design_reports_admin too,
// plus any user with the `design:manage_categories` capability grant. The
// capability check lets an admin delegate category management to a regular
// user without promoting them to admin.
function requireDesignReportsAdmin(res: express.Response): boolean {
  const u = res.locals.currentUser;
  if (!isDesignReportsAdminOrAdminOrSuper(u.role, u.team)) {
    sendError(res, 403, "Design admin or reports-admin access only.");
    return false;
  }
  return true;
}
async function requireDesignCategoryManager(res: express.Response): Promise<boolean> {
  const u = res.locals.currentUser;
  if (isDesignReportsAdminOrAdminOrSuper(u.role, u.team)) return true;
  // Fallback: explicit capability grant on a design-team member.
  if (u.team === "design") {
    const caps = await listUserCapabilities(u.id);
    if (caps.includes("design:manage_categories")) return true;
  }
  sendError(res, 403, "You need the 'Manage Categories' capability to do that.");
  return false;
}
// Project assignment: full design admins always, plus any design-team
// member the head has granted the 'assign_projects' capability to.
async function requireDesignProjectAssigner(res: express.Response): Promise<boolean> {
  const u = res.locals.currentUser;
  if (isDesignAdminOrSuper(u.role, u.team)) return true;
  // Task owners are leads with built-in assign rights.
  if (u.team === "design" && (u.role === "task_owner" || u.role === "task_manager")) return true;
  if (u.team === "design") {
    const caps = await listUserCapabilities(u.id);
    if (caps.includes("design:assign_projects")) return true;
  }
  sendError(res, 403, "You need the 'Assign Projects' capability to do that.");
  return false;
}
// Design "lead" roles: team leads (sub_admin) and task owners (a lead variant
// with built-in project-assign rights). Used wherever lead-level access applies.
function isDesignLeadRole(role: AppRole, team: string | null): boolean {
  return team === "design" && (role === "sub_admin" || role === "task_owner" || role === "task_manager");
}
function requireDesignLead(res: express.Response): boolean {
  const u = res.locals.currentUser;
  const ok = u.role === "super_admin" ||
    (u.team === "design" && u.role === "admin") ||
    isDesignLeadRole(u.role, u.team);
  if (!ok) { sendError(res, 403, "Design lead or admin access only."); return false; }
  return true;
}

// ── Category routes ────────────────────────────────────────────────────────

app.get("/api/design/portal/categories", asyncHandler(async (_req, res) => {
  if (!requireDesign(res)) return;
  res.json({ categories: await designDb.listWorkCategories() });
}));

app.post("/api/design/portal/categories", asyncHandler(async (req, res) => {
  if (!(await requireDesignCategoryManager(res))) return;
  const { name } = z.object({ name: z.string().min(1) }).parse(req.body);
  const category = await designDb.createWorkCategory(name);
  res.status(201).json({ category });
}));

app.patch("/api/design/portal/categories/:id", asyncHandler(async (req, res) => {
  if (!(await requireDesignCategoryManager(res))) return;
  const { name } = z.object({ name: z.string().min(1) }).parse(req.body);
  const ok = await designDb.updateWorkCategory(getSingleParam(req.params.id), name);
  if (!ok) return sendError(res, 404, "Category not found.");
  res.json({ ok: true });
}));

app.delete("/api/design/portal/categories/:id", asyncHandler(async (req, res) => {
  if (!(await requireDesignCategoryManager(res))) return;
  const result = await designDb.deleteWorkCategory(getSingleParam(req.params.id));
  res.json({ ok: true, usageCount: result.usageCount });
}));

app.post("/api/design/portal/categories/reorder", asyncHandler(async (req, res) => {
  if (!(await requireDesignCategoryManager(res))) return;
  const { orderedIds } = z.object({ orderedIds: z.array(z.string()) }).parse(req.body);
  await designDb.reorderWorkCategories(orderedIds);
  res.json({ ok: true });
}));

app.post("/api/design/portal/categories/:id/sub", asyncHandler(async (req, res) => {
  if (!(await requireDesignCategoryManager(res))) return;
  const { name } = z.object({ name: z.string().min(1) }).parse(req.body);
  const sub = await designDb.createWorkSubCategory(getSingleParam(req.params.id), name);
  res.status(201).json({ sub });
}));

app.patch("/api/design/portal/sub-categories/:id", asyncHandler(async (req, res) => {
  if (!(await requireDesignCategoryManager(res))) return;
  const { name } = z.object({ name: z.string().min(1) }).parse(req.body);
  const ok = await designDb.updateWorkSubCategory(getSingleParam(req.params.id), name);
  if (!ok) return sendError(res, 404, "Sub-category not found or is a protected 'Others' entry.");
  res.json({ ok: true });
}));

app.delete("/api/design/portal/sub-categories/:id", asyncHandler(async (req, res) => {
  if (!(await requireDesignCategoryManager(res))) return;
  const result = await designDb.deleteWorkSubCategory(getSingleParam(req.params.id));
  res.json({ ok: true, usageCount: result.usageCount });
}));

// ── Daily Report routes ────────────────────────────────────────────────────

const designSaveRowsSchema = z.object({
  rows: z.array(z.object({
    sr_no: z.number().int().min(1),
    type_of_work: z.string(),
    sub_category: z.string(),
    specific_work: z.string(),
    time_taken: z.string(),
    collaborative_colleagues: z.array(z.string()).default([]),
    stopwatch_status: z.enum(['idle', 'running', 'paused', 'finished']).optional(),
    elapsed_seconds: z.number().int().min(0).optional(),
    stopwatch_started_at: z.string().nullable().optional(),
    carried_over_from_row_id: z.string().nullable().optional(),
  })),
});

app.get("/api/design/portal/report", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const date = getSingleParam(req.query["date"] as string | string[]);
  if (!date) return sendError(res, 400, "date query param required (YYYY-MM-DD).");
  const user = res.locals.currentUser;
  const report = await designDb.getOrCreateDailyReport(user.id, date);
  res.json({ report });
}));

app.put("/api/design/portal/report/:reportId/rows", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const parsed = designSaveRowsSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Invalid rows payload.");
  const user = res.locals.currentUser;
  const rows = await designDb.saveReportRows(getSingleParam(req.params.reportId), user.id, parsed.data.rows);
  if (!rows) return sendError(res, 403, "Report not found, already submitted, or past the 9 PM IST edit window.");
  res.json({ rows });
}));

app.post("/api/design/portal/report/:reportId/submit", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const user = res.locals.currentUser;
  const report = await designDb.submitDailyReport(getSingleParam(req.params.reportId), user.id);
  if (!report) return sendError(res, 403, "Report not found or already submitted.");
  res.json({ report });
}));

app.get("/api/design/portal/reports", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const q = req.query as Record<string, string | string[]>;
  const user = res.locals.currentUser;
  // Treat design_reports_admin like an admin for the purposes of fetching
  // all team reports — that role's whole point is read-access to everyone's
  // daily submissions. A user explicitly granted `design:view_team_dashboard`
  // gets the same broad read access without role escalation.
  let isAdmin = isDesignReportsAdminOrAdminOrSuper(user.role, user.team);
  if (!isAdmin && user.team === "design") {
    const caps = await listUserCapabilities(user.id);
    if (caps.includes("design:view_team_dashboard")) isAdmin = true;
  }
  const teamScope = q["scope"] === "team"; // non-admin members may opt-in for live-collab UI

  // Parse userIds: supports ?userId=id1&userId=id2 (array) or ?userId=id1 (single)
  let userIds: string[] | undefined;
  let userId: string | undefined;
  if (isAdmin || teamScope) {
    const raw = q["userId"];
    if (Array.isArray(raw) && raw.length > 0) {
      userIds = raw;
    } else if (typeof raw === "string" && raw) {
      userIds = [raw];
    }
    // If no filter, userIds stays undefined → fetches all design team
  } else {
    userId = user.id;
  }

  const reports = await designDb.listAllDailyReports({
    userId,
    userIds,
    dateFrom:    typeof q["dateFrom"]    === "string" ? q["dateFrom"]    : undefined,
    dateTo:      typeof q["dateTo"]      === "string" ? q["dateTo"]      : undefined,
    typeOfWork:  typeof q["typeOfWork"]  === "string" ? q["typeOfWork"]  : undefined,
    subCategory: typeof q["subCategory"] === "string" ? q["subCategory"] : undefined,
    collaborator: typeof q["collaborator"] === "string" ? q["collaborator"] : undefined,
    lockedOnly:  q["lockedOnly"] === "true",
  });
  res.json({ reports });
}));

app.get("/api/design/portal/analytics", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const q = req.query as Record<string, string>;
  const user = res.locals.currentUser;
  const now = new Date();
  const dateFrom = q["dateFrom"] || new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split("T")[0];
  const dateTo   = q["dateTo"]   || now.toISOString().split("T")[0];
  const targetId = isDesignAdminOrSuper(user.role, user.team) && q["userId"] ? q["userId"] : user.id;
  const analytics = await designDb.getUserAnalytics(targetId, dateFrom, dateTo);
  res.json({ analytics });
}));

// ── KRA routes ─────────────────────────────────────────────────────────────

app.get("/api/design/portal/kra/parameters", asyncHandler(async (_req, res) => {
  if (!requireDesign(res)) return;
  res.json({ parameters: await designDb.listKraParameters() });
}));

app.get("/api/design/portal/kra/peer-marking-enabled", asyncHandler(async (_req, res) => {
  if (!requireDesign(res)) return;
  res.json({ enabled: await designDb.getPeerMarkingEnabled() });
}));

app.patch("/api/design/portal/kra/peer-marking-toggle", asyncHandler(async (req, res) => {
  if (!requireDesignAdmin(res)) return;
  const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
  await designDb.togglePeerMarking(enabled, res.locals.currentUser.id);
  res.json({ ok: true, enabled });
}));

app.get("/api/design/portal/kra/self-appraisal", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const { month, year } = req.query as { month: string; year: string };
  const appraisal = await designDb.getSelfAppraisal(res.locals.currentUser.id, parseInt(month), parseInt(year));
  res.json({ appraisal });
}));

app.post("/api/design/portal/kra/self-appraisal", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const { month, year, scores } = z.object({
    month:  z.number().int().min(1).max(12),
    year:   z.number().int().min(2020),
    scores: z.record(z.string(), z.number().min(0).max(10)),
  }).parse(req.body);
  const result = await designDb.submitSelfAppraisal(res.locals.currentUser.id, month, year, scores);
  if (result === "already_submitted") return sendError(res, 409, "Self appraisal already submitted for this month.");
  res.status(201).json({ appraisal: result });
}));

app.get("/api/design/portal/kra/peer-marking/completed", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const { month, year } = req.query as { month: string; year: string };
  const completed = await designDb.getCompletedPeerMarkings(res.locals.currentUser.id, parseInt(month), parseInt(year));
  res.json({ completed });
}));

app.post("/api/design/portal/kra/peer-marking", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const enabled = await designDb.getPeerMarkingEnabled();
  if (!enabled) return sendError(res, 403, "Peer marking is currently disabled.");
  const { revieweeId, month, year, scores } = z.object({
    revieweeId: z.string(),
    month:  z.number().int().min(1).max(12),
    year:   z.number().int().min(2020),
    scores: z.record(z.string(), z.number().min(0).max(10)),
  }).parse(req.body);
  const user = res.locals.currentUser;
  if (revieweeId === user.id) return sendError(res, 400, "Cannot mark yourself.");
  const result = await designDb.submitPeerMarking(user.id, revieweeId, month, year, scores);
  if (result === "already_submitted") return sendError(res, 409, "Already marked this colleague.");
  res.status(201).json({ marking: result });
}));

app.get("/api/design/portal/kra/report/:userId/:month/:year", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const { userId, month, year } = req.params;
  const currentUser = res.locals.currentUser;
  // User can only see own report unless admin/super
  if (userId !== currentUser.id && !isDesignAdminOrSuper(currentUser.role, currentUser.team)) {
    return sendError(res, 403, "Access denied.");
  }
  const report = await designDb.getKraReport(getSingleParam(userId), parseInt(getSingleParam(month)), parseInt(getSingleParam(year)));
  if (!report) return sendError(res, 404, "KRA report not found.");
  // Non-admins only see composite if final-pushed
  if (!isDesignAdminOrSuper(currentUser.role, currentUser.team) && !report.is_final_pushed) {
    return res.json({
      report: {
        ...report,
        peer_average: {},
        admin_score: null,
        composite_score: null,
        composite_score_after_penalty: null,
      },
    });
  }
  res.json({ report });
}));

app.get("/api/design/portal/kra/admin/dashboard", asyncHandler(async (req, res) => {
  if (!requireDesignAdmin(res)) return;
  const { month, year } = req.query as { month: string; year: string };
  const dashboard = await designDb.getAdminKraDashboard(parseInt(month), parseInt(year));
  res.json({ dashboard });
}));

app.get("/api/design/portal/kra/admin/score/:userId/:month/:year", asyncHandler(async (req, res) => {
  if (!requireDesignAdmin(res)) return;
  const { userId, month, year } = req.params;
  const score = await designDb.getAdminKraScore(getSingleParam(userId), parseInt(getSingleParam(month)), parseInt(getSingleParam(year)));
  res.json({ score });
}));

app.post("/api/design/portal/kra/admin/score", asyncHandler(async (req, res) => {
  if (!requireDesignAdmin(res)) return;
  const { userId, month, year, scores } = z.object({
    userId: z.string(),
    month:  z.number().int().min(1).max(12),
    year:   z.number().int().min(2020),
    scores: z.record(z.string(), z.number().min(0).max(10)),
  }).parse(req.body);
  const adminScore = await designDb.getAdminKraScore(userId, month, year);
  if (adminScore?.is_final_pushed) return sendError(res, 403, "KRA is already final-pushed and locked.");
  const score = await designDb.setAdminKraScore(userId, month, year, scores, res.locals.currentUser.id);
  res.json({ score });
}));

app.post("/api/design/portal/kra/admin/penalty", asyncHandler(async (req, res) => {
  if (!requireDesignAdmin(res)) return;
  const { userId, month, year, penalty_percent, reason } = z.object({
    userId: z.string(),
    month:  z.number().int().min(1).max(12),
    year:   z.number().int().min(2020),
    penalty_percent: z.number().min(0).max(100),
    reason: z.string().optional().default(''),
  }).parse(req.body);
  const existing = await designDb.getAdminKraScore(userId, month, year);
  if (existing?.is_final_pushed) return sendError(res, 403, "KRA is already final-pushed and locked.");
  const score = await designDb.setAdminManualPenalty(userId, month, year, penalty_percent, reason);
  res.json({ score });
}));

// Full TOTAL penalty override — replaces both auto (missed-report) and manual
// penalties. Pass percent=null to clear the override.
app.post("/api/design/portal/kra/admin/penalty-override", asyncHandler(async (req, res) => {
  if (!requireDesignAdmin(res)) return;
  const { userId, month, year, percent, reason } = z.object({
    userId: z.string(),
    month:  z.number().int().min(1).max(12),
    year:   z.number().int().min(2020),
    percent: z.number().min(0).max(100).nullable(),
    reason: z.string().optional().default(''),
  }).parse(req.body);
  const existing = await designDb.getAdminKraScore(userId, month, year);
  if (existing?.is_final_pushed) return sendError(res, 403, "KRA is already final-pushed and locked.");
  const score = await designDb.setAdminTotalPenaltyOverride(userId, month, year, percent, reason);
  res.json({ score });
}));

app.post("/api/design/portal/kra/admin/final-push", asyncHandler(async (req, res) => {
  if (!requireDesignAdmin(res)) return;
  const { userId, month, year } = z.object({
    userId: z.string(),
    month:  z.number().int().min(1).max(12),
    year:   z.number().int().min(2020),
  }).parse(req.body);
  const result = await designDb.finalPushKra(userId, month, year, res.locals.currentUser.id);
  if (result === "not_found")     return sendError(res, 404, "Admin KRA score not set yet.");
  if (result === "already_pushed") return sendError(res, 409, "KRA already final-pushed.");
  res.json({ ok: true, score: result });
}));

app.get("/api/design/portal/kra/admin/peer-markings", asyncHandler(async (req, res) => {
  if (!requireDesignAdmin(res)) return;
  const { month, year } = req.query as { month: string; year: string };
  const markings = await designDb.getAllPeerMarkings(parseInt(month), parseInt(year));
  res.json({ markings });
}));

// Get peer markings for a specific user (admin view of individual reviewer scores)
app.get("/api/design/portal/kra/admin/user-peer-markings/:userId", asyncHandler(async (req, res) => {
  if (!requireDesignAdmin(res)) return;
  const { month, year } = req.query as { month: string; year: string };
  const userId = getSingleParam(req.params.userId);
  const markings = await designDb.getPeerMarkingsForUser(userId, parseInt(month), parseInt(year));
  res.json({ markings });
}));

// ── Super admin design stats ─────────────────────────────────────────────

app.get("/api/design/portal/super-admin/stats", asyncHandler(async (req, res) => {
  const user = res.locals.currentUser;
  if (user.role !== "super_admin") return sendError(res, 403, "Super admin only.");
  res.json(await designDb.getDesignPortalStats());
}));

// ── Team lead: report status ───────────────────────────────────────────────

app.get("/api/design/portal/team/report-status", asyncHandler(async (req, res) => {
  if (!requireDesignLead(res)) return;
  const date = getSingleParam((req.query as Record<string, string>).date ?? "");
  if (!date) return sendError(res, 400, "date query param required (YYYY-MM-DD).");
  const u = res.locals.currentUser;
  // sub_admin sees only their own managed members; admin/super_admin sees everyone
  const managedBy = u.role === "sub_admin" ? u.id : null;
  const statuses = await designDb.getTeamReportStatus(date, managedBy);
  res.json({ statuses });
}));

// ── Design gallery ────────────────────────────────────────────────────────

app.get("/api/design/portal/designs", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const q = req.query as Record<string, string>;
  const designs = await designDb.listDesignDesigns({
    search: q.search || undefined,
    category: q.category || undefined,
    uploaderId: q.uploaderId || undefined,
    dateFrom: q.dateFrom || undefined,
    dateTo: q.dateTo || undefined,
  }, res.locals.currentUser.id);
  res.json({ designs });
}));

app.post("/api/design/portal/designs/:id/vote", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const id = getSingleParam(req.params.id);
  const { vote_type } = req.body as { vote_type: "up" | "down" | null };
  if (vote_type !== null && vote_type !== "up" && vote_type !== "down") {
    return sendError(res, 400, "vote_type must be 'up', 'down', or null.");
  }
  const result = await designDb.castDesignVote(id, res.locals.currentUser.id, vote_type);
  res.json(result);
}));

app.get("/api/design/portal/designs/:id/voters", asyncHandler(async (req, res) => {
  if (!requireDesignAdmin(res)) return;
  const id = getSingleParam(req.params.id);
  const voters = await designDb.getDesignVoters(id);
  res.json({ voters });
}));

app.post(
  "/api/design/portal/designs",
  (req, res, next) => {
    if (!requireDesign(res)) return;
    next();
  },
  acceptUpload(designPortalUpload.single("image"), { sizeLabel: "10 MB", field: "image" }),
  asyncHandler(async (req, res) => {
    const user = res.locals.currentUser;
    if (!req.file) return sendError(res, 400, "Image file is required.");
    const { title, description, category, tags } = req.body as {
      title?: string; description?: string; category?: string; tags?: string;
    };
    if (!title?.trim()) {
      fs.unlinkSync(req.file.path);
      return sendError(res, 400, "Title is required.");
    }
    const imageUrl = `/uploads/design/${req.file.filename}`;
    const parsedTags = tags ? (tags as string).split(",").map((t: string) => t.trim()).filter(Boolean) : [];
    /* A design that could not be recorded must not leave its image behind:
       nothing would ever point at it, or delete it. */
    const stored = req.file.path;
    const design = await designDb.createDesignDesign(
      title.trim(),
      description?.trim() ?? "",
      category?.trim() ?? "",
      parsedTags,
      imageUrl,
      user.id,
      user.full_name || user.email
    ).catch((err: unknown) => { fs.unlink(stored, () => {}); throw err; });
    res.status(201).json({ design });
  })
);

app.delete("/api/design/portal/designs/:id", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const user = res.locals.currentUser;
  const id = getSingleParam(req.params.id);
  const design = await designDb.getDesignDesignById(id);
  if (!design) return sendError(res, 404, "Design not found.");

  const isAdminLevel = isDesignAdminOrSuper(user.role, user.team);

  if (!isAdminLevel) {
    // Non-admins can only delete their own design within 1 hour of upload
    if (design.uploader_id !== user.id) {
      return sendError(res, 403, "You can only delete your own designs.");
    }
    const ageMs = Date.now() - new Date(design.created_at).getTime();
    if (ageMs > 60 * 60 * 1000) {
      return sendError(res, 403, "The 1-hour deletion window has passed. Contact an admin to remove this design.");
    }
  }

  const imageUrl = await designDb.deleteDesignDesign(id);
  if (imageUrl) {
    const filePath = path.resolve(imageUrl.replace(/^\//, ""));
    fs.unlink(filePath, () => {});
  }
  res.json({ ok: true });
}));

// ── Design projects ──────────────────────────────────────────────────────

app.get("/api/design/portal/projects", asyncHandler(async (_req, res) => {
  if (!requireDesign(res)) return;
  // Access restriction (req 5): admins/head see all projects; designers, leads
  // and task owners see only projects they're assigned to, supervise, or created.
  const u = res.locals.currentUser;
  const seesAll = isDesignReportsAdminOrAdminOrSuper(u.role, u.team);
  res.json({ projects: await designDb.listDesignProjects(seesAll ? undefined : u.id) });
}));

// When a lead (sub_admin) creates/updates a project, they can only assign it
// to members they manage. Admin/super_admin can assign to anyone.
async function designScopeAssignmentsForActor(
  actor: { id: string; role: string; team: string | null },
  ids: string[],
): Promise<string[]> {
  const isAdmin = actor.role === "super_admin" ||
    (actor.team === "design" && actor.role === "admin");
  if (isAdmin) return ids;
  // Non-admin assigners (leads / task managers / capability grantees) can
  // assign to ANY design-team member with an assignable role — the picker
  // shows the whole roster for everyone, so the filter must match. Self stays
  // allowed (a lead can assign work to themselves).
  const ASSIGNABLE_ROLES = ["user", "sub_admin", "task_owner", "task_manager"];
  const filtered: string[] = [];
  for (const id of ids) {
    const u = await getUserById(id);
    if (!u) continue;
    if (u.id === actor.id || (u.team === "design" && ASSIGNABLE_ROLES.includes(u.role))) filtered.push(id);
  }
  return filtered;
}

app.post("/api/design/portal/projects", asyncHandler(async (req, res) => {
  if (!requireDesignLead(res)) return;
  const { name, description, deadline, assigned_user_ids, type_of_work, sub_category, specific_work } = req.body as {
    name: string; description?: string; deadline?: string; assigned_user_ids?: string[];
    type_of_work?: string; sub_category?: string; specific_work?: string;
  };
  if (!name?.trim()) return sendError(res, 400, "Project name is required.");
  const actor = res.locals.currentUser;
  const scoped = await designScopeAssignmentsForActor(actor, assigned_user_ids ?? []);
  const project = await designDb.createDesignProject(
    name.trim(),
    description?.trim() ?? "",
    deadline || null,
    actor.id,
    scoped,
    {
      typeOfWork: type_of_work?.trim() ?? "",
      subCategory: sub_category?.trim() ?? "",
      specificWork: specific_work?.trim() ?? "",
    },
  );
  res.status(201).json({ project });
}));

app.put("/api/design/portal/projects/:id", asyncHandler(async (req, res) => {
  if (!requireDesignLead(res)) return;
  const id = getSingleParam(req.params.id);
  const { name, description, deadline, status, assigned_user_ids, type_of_work, sub_category, specific_work } = req.body as {
    name: string; description?: string; deadline?: string;
    status?: "active" | "completed" | "on_hold"; assigned_user_ids?: string[];
    type_of_work?: string; sub_category?: string; specific_work?: string;
  };
  if (!name?.trim()) return sendError(res, 400, "Project name is required.");
  const actor = res.locals.currentUser;
  const scoped = await designScopeAssignmentsForActor(actor, assigned_user_ids ?? []);
  const project = await designDb.updateDesignProject(
    id,
    name.trim(),
    description?.trim() ?? "",
    deadline || null,
    status ?? "active",
    scoped,
    actor.id,
    {
      typeOfWork: type_of_work?.trim(),
      subCategory: sub_category?.trim(),
      specificWork: specific_work?.trim(),
    },
  );
  if (!project) return sendError(res, 404, "Project not found.");
  res.json({ project });
}));

// Assign a project to designers (capability-gated). Creates the project with
// its work classification, assigns the chosen designers, and seeds a row into
// each designer's daily report for the given work date. (Spec: leads granted
// the 'Assign Projects' capability assign work that lands in the designer's
// daily report.)
app.post("/api/design/portal/projects/assign", asyncHandler(async (req, res) => {
  if (!(await requireDesignProjectAssigner(res))) return;
  const { name, description, deadline, type_of_work, sub_category, specific_work, assigned_user_ids, assign_lead_id, work_date } = req.body as {
    name: string; description?: string; deadline?: string;
    type_of_work?: string; sub_category?: string; specific_work?: string;
    assigned_user_ids?: string[]; assign_lead_id?: string | null; work_date?: string;
  };
  if (!name?.trim()) return sendError(res, 400, "Project name is required.");
  const typeOfWork = type_of_work?.trim() ?? "";
  const subCategory = sub_category?.trim() ?? "";
  const specificWork = specific_work?.trim() ?? "";
  if (!typeOfWork || !subCategory || !specificWork) {
    return sendError(res, 400, "Type of work, sub-category and specific work are required.");
  }
  if (!work_date || !/^\d{4}-\d{2}-\d{2}$/.test(work_date)) {
    return sendError(res, 400, "A valid work date (YYYY-MM-DD) is required.");
  }
  const actor = res.locals.currentUser;
  // "Assign to designers" now accepts designers AND leads; each gets a report row.
  const scoped = await designScopeAssignmentsForActor(actor, assigned_user_ids ?? []);
  if (scoped.length === 0) {
    return sendError(res, 400, "Assign the project to at least one design team member.");
  }
  // "Assign Lead" (optional, supervisory) — must be a lead-role design member
  // and does NOT get a daily-report row (req 4).
  let leadId: string | null = null;
  if (assign_lead_id) {
    const lead = await getUserById(assign_lead_id);
    if (lead && lead.team === "design" && (lead.role === "admin" || lead.role === "sub_admin" || lead.role === "task_owner" || lead.role === "task_manager")) {
      leadId = lead.id;
    }
  }
  const project = await designDb.createDesignProject(
    name.trim(), description?.trim() ?? "", deadline || null, actor.id, scoped,
    { typeOfWork, subCategory, specificWork, assignedLeadId: leadId },
  );
  // Seed a daily-report row for each "assign to designers" assignee (designers
  // and leads picked there) — but NOT for the supervisory Assign-Lead.
  for (const designerId of scoped) {
    await designDb.createAssignedReportRow({ designerId, workDate: work_date, typeOfWork, subCategory, specificWork });
  }
  res.status(201).json({ project });
}));

// Mark the current user's assignment on a project complete (req 6).
app.post("/api/design/portal/projects/:id/complete", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const id = getSingleParam(req.params.id);
  const project = await designDb.completeProjectAssignment(id, res.locals.currentUser.id);
  if (!project) return sendError(res, 404, "You have no assignment on this project.");
  res.json({ project });
}));

app.delete("/api/design/portal/projects/:id", asyncHandler(async (req, res) => {
  if (!requireDesignLead(res)) return;
  const id = getSingleParam(req.params.id);
  const ok = await designDb.deleteDesignProject(id);
  if (!ok) return sendError(res, 404, "Project not found.");
  res.json({ ok: true });
}));

// ── Report row comments ────────────────────────────────────────────────────
// Leads/admins post per-row feedback on a managed member's daily report; the
// member sees the thread on their own dashboard.

// Read: any design member can fetch comments for rows they're allowed to see.
// We trust the row-id allowlist: the client only sends rows they already have
// access to via /reports (their own) or as a lead/admin viewing managed reports.
app.get("/api/design/portal/report-row-comments", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const raw = req.query["row_ids"];
  const rowIds = typeof raw === "string"
    ? raw.split(",").filter(Boolean)
    : Array.isArray(raw)
      ? raw.flatMap(v => String(v).split(",")).filter(Boolean)
      : [];
  if (rowIds.length === 0) return res.json({ comments: [] });
  const comments = await designDb.listRowComments(rowIds);
  res.json({ comments });
}));

// Write: lead managing the row's owner, or admin/super_admin.
app.post("/api/design/portal/report-row-comments", asyncHandler(async (req, res) => {
  if (!requireDesignLead(res)) return;
  const { row_id, body } = req.body as { row_id?: string; body?: string };
  if (!row_id || !body?.trim()) return sendError(res, 400, "row_id and body are required.");
  const owner = await designDb.getRowOwner(row_id);
  if (!owner) return sendError(res, 404, "Row not found.");
  const actor = res.locals.currentUser;
  const isAdmin = actor.role === "super_admin" ||
    (actor.team === "design" && actor.role === "admin");
  if (!isAdmin) {
    // sub_admin: only on managed members' rows (or their own).
    const target = await getUserById(owner.ownerUserId);
    if (!target || (target.managed_by !== actor.id && target.id !== actor.id)) {
      return sendError(res, 403, "You can only comment on rows of members you manage.");
    }
  }
  const comment = await designDb.createRowComment(row_id, actor.id, body.trim());
  res.status(201).json({ comment });
}));

// Edit/delete: author only.
app.patch("/api/design/portal/report-row-comments/:id", asyncHandler(async (req, res) => {
  if (!requireDesignLead(res)) return;
  const id = getSingleParam(req.params.id);
  const { body } = req.body as { body?: string };
  if (!body?.trim()) return sendError(res, 400, "body is required.");
  const comment = await designDb.updateRowComment(id, res.locals.currentUser.id, body.trim());
  if (!comment) return sendError(res, 404, "Comment not found or not yours to edit.");
  res.json({ comment });
}));

app.delete("/api/design/portal/report-row-comments/:id", asyncHandler(async (req, res) => {
  if (!requireDesignLead(res)) return;
  const id = getSingleParam(req.params.id);
  const ok = await designDb.deleteRowComment(id, res.locals.currentUser.id);
  if (!ok) return sendError(res, 404, "Comment not found or not yours to delete.");
  res.json({ ok: true });
}));

// ── Leave routes ───────────────────────────────────────────────────────────

// Apply for leave (any design member, today or future only)
app.post("/api/design/portal/leave", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const user = res.locals.currentUser;
  const body = req.body as {
    start_at?: string; end_at?: string;
    leave_date?: string;       // legacy clients (single full-day leave)
    reason?: string; transfer_date?: string;
  };
  let startAt = body.start_at;
  let endAt = body.end_at;
  if (!startAt || !endAt) {
    if (!body.leave_date) return sendError(res, 400, "start_at and end_at (or leave_date) are required.");
    startAt = `${body.leave_date}T09:00:00.000Z`;
    endAt   = `${body.leave_date}T17:00:00.000Z`;
  }
  const startDate = startAt.split("T")[0];
  const today = new Date().toISOString().split("T")[0];
  if (startDate < today) return sendError(res, 400, "Cannot apply leave for a past date.");
  try {
    const leave = await designDb.applyLeave(user.id, startAt, endAt, body.reason || "", body.transfer_date || undefined);
    res.status(201).json({ leave });
  } catch (e) {
    return sendError(res, 400, e instanceof Error ? e.message : "Invalid leave window.");
  }
}));

// Get leaves — user sees own; admins (or holders of the leave-calendar
// capability) see the whole team's.
app.get("/api/design/portal/leaves", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const user = res.locals.currentUser;
  let canViewAll = isDesignAdminOrSuper(user.role, user.team);
  if (!canViewAll && user.team === "design") {
    const caps = await listUserCapabilities(user.id);
    canViewAll = caps.includes("design:leave_calendar");
  }
  if (canViewAll) {
    const status = typeof req.query["status"] === "string" ? req.query["status"] : undefined;
    res.json({ leaves: await designDb.getAllLeaves(status) });
  } else {
    res.json({ leaves: await designDb.getUserLeaves(user.id) });
  }
}));

// Review a leave (admin: approve/reject + update transfer_date); users can only cancel pending
app.patch("/api/design/portal/leave/:id", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const user = res.locals.currentUser;
  const leaveId = getSingleParam(req.params.id);
  if (!isDesignAdminOrSuper(user.role, user.team)) {
    return sendError(res, 403, "Only admins can modify leave records.");
  }
  const { status, transfer_date } = req.body as { status?: string; transfer_date?: string | null };
  if (status) {
    if (status !== "approved" && status !== "rejected") return sendError(res, 400, "status must be approved or rejected.");
    const leave = await designDb.reviewLeave(leaveId, user.id, status);
    if (!leave) return sendError(res, 404, "Leave not found.");
    res.json({ leave });
  } else {
    // Admin updating transfer_date (no status change)
    const leave = await designDb.updateLeaveTransfer(leaveId, user.id, transfer_date ?? null);
    if (!leave) return sendError(res, 404, "Leave not found.");
    res.json({ leave });
  }
}));

// Cancel own pending leave
app.delete("/api/design/portal/leave/:id", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const user = res.locals.currentUser;
  const ok = await designDb.cancelLeave(getSingleParam(req.params.id), user.id);
  if (!ok) return sendError(res, 404, "Leave not found or already reviewed.");
  res.json({ ok: true });
}));

// Check leave status for a specific date (used by report page)
app.get("/api/design/portal/leave/date/:date", asyncHandler(async (req, res) => {
  if (!requireDesign(res)) return;
  const user = res.locals.currentUser;
  const leave = await designDb.getLeaveForDate(user.id, getSingleParam(req.params.date));
  res.json({ leave });
}));


// ── Outreach routes ────────────────────────────────────────────────────────

/* Reads and writes used to share one check (outreach_manager or
   super_admin), so read access could not be widened without handing out
   every write too. They are separate now — see server/outreach-scope.ts. */

/**
 * What the reader may see — their states, and which portals (Outreach, Meme
 * Pages) — or null (after answering 403) when they have no influencer access.
 * Resolved from the database on every call, so a change of role or assigned
 * states applies to the very next request.
 */
async function requireOutreachRead(res: express.Response): Promise<{ scope: OutreachScope; portals: OutreachPortal[] } | null> {
  const access = await resolveOutreachAccess(res.locals.currentUser);
  const portals = readablePortals(access);
  if (access && portals.length) return { scope: access.scope, portals };
  sendError(res, 403, "Influencer pages and analytics are not part of your role.");
  return null;
}

/**
 * A change on an influencer tab: the person needs Edit on one of `tabs`, or
 * on Meme Pages (an outreach admin always has both). Returns their access,
 * whose scope every caller then checks against the record — Edit on All Pages
 * for Gujarat is not Edit on a Rajasthan page — along with the record's
 * portal (portalRefused): Edit on All Pages is not Edit on a meme page.
 */
async function requireOutreachEdit(res: express.Response, tabs: string | string[]): Promise<OutreachAccess | null> {
  const access = await resolveOutreachAccess(res.locals.currentUser);
  const either = [...(typeof tabs === "string" ? [tabs] : tabs), MEME_TAB];
  if (access && hasTab(access, either, "edit")) return access;
  sendError(res, 403, hasTab(access, either, "view")
    ? "You have view-only access to this tab. Ask your outreach manager for edit access."
    : "This tab has not been given to you. Ask your outreach manager.");
  return null;
}

/** Answers for somebody who may not change records in `portal` — "not found" when they can't even see it. */
function portalRefused(res: express.Response, access: OutreachAccess, tabs: string | string[], portal: OutreachPortal): boolean {
  if (editsPortal(access, tabs, portal)) return false;
  if (readablePortals(access).includes(portal)) sendError(res, 403, "You have view-only access here. Ask your outreach manager for edit access.");
  else sendError(res, 404, OUT_OF_SCOPE);
  return true;
}

/**
 * Adding or deleting a page or creator, and the paid Apify syncs: outreach
 * admins only (super_admin, outreach_manager). Pages are created by an admin
 * and then edited by whoever holds Edit on All Pages for that page's state.
 */
function requireOutreachAdmin(res: express.Response): boolean {
  if (isOutreachAdmin(res.locals.currentUser)) return true;
  sendError(res, 403, "Only an outreach manager can do this.");
  return false;
}

/* A live post belongs to a campaign and to a page or creator, so Edit on any
   of those three tabs adds or removes one — within the person's states. */
const POST_TABS = ["campaigns", "pages", "creators"];

/* Another state's record is "not found" to a state-scoped person, never
   "forbidden": a 403 would confirm it exists. */
const OUT_OF_SCOPE = "That record was not found.";

/** The page or creator a post belongs to, or null when there is none. */
async function postOwner(owner: { page_id?: string | null; creator_id?: string | null }): Promise<{ state: string; portal: OutreachPortal } | null> {
  if (owner.page_id) return getOutreachPage(owner.page_id);
  if (owner.creator_id) return getOutreachCreator(owner.creator_id);
  return null;
}

/** Answers 404 or 403 when `access` may not add or remove a post of this page or creator. */
async function postRefused(res: express.Response, access: OutreachAccess, post: { page_id?: string | null; creator_id?: string | null }): Promise<boolean> {
  const owner = await postOwner(post);
  if (!stateInScope(access.scope, owner?.state)) { sendError(res, 404, OUT_OF_SCOPE); return true; }
  return owner ? portalRefused(res, access, POST_TABS, owner.portal) : false;
}

/** Whether every id in `ids` is a page (or creator) inside `access`'s states. */
async function allInScope(access: OutreachAccess, ids: string[] | undefined, kind: "page" | "creator"): Promise<boolean> {
  if (access.scope.kind === "all" || !ids?.length) return true;
  for (const id of ids) {
    const row = kind === "page" ? await getOutreachPage(id) : await getOutreachCreator(id);
    if (!row || !stateInScope(access.scope, row.state)) return false;
  }
  return true;
}

/**
 * A state as stored: its canonical name. Anything that is not on the master
 * list is refused with a 400 that names the field and the value, rather than
 * stored as one more spelling of a state ("Tamilnadu", "gujarat ") that every
 * filter, grouping and State User's access then treats as somewhere else.
 */
const outreachStateField = (blank: "allowed" | "refused") => z.string().transform((value, ctx) => {
  const canonical = canonicalState(value);
  if (canonical === null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: `"${tidyText(value)}" is not an Indian state or union territory — choose one from the list` });
    return z.NEVER;
  }
  if (canonical === "" && blank === "refused") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "is required — choose a state from the list" });
    return z.NEVER;
  }
  return canonical;
});

/**
 * A PATCH that hands back the row's own unrecognised state unchanged — an
 * edit form sends the whole record — must not be refused for it: that would
 * make a legacy row (one the migration could not place) uneditable until
 * somebody guessed its state. Only a state that is actually being CHANGED has
 * to be on the list.
 */
function withoutUnchangedLegacyState(body: unknown, current: { state: string } | null): unknown {
  if (!current || !body || typeof body !== "object" || Array.isArray(body)) return body;
  const { state, ...rest } = body as Record<string, unknown>;
  if (typeof state === "string" && canonicalState(state) === null && tidyText(state) === tidyText(current.state)) return rest;
  return body;
}

/** The first thing wrong with a request body, in words — not "Invalid payload". */
function payloadProblem(error: z.ZodError, what: string): string {
  const issue = error.issues[0];
  if (!issue) return `Invalid ${what}.`;
  // A strict schema's leftover keys, named in words rather than zod's "Unrecognized key(s) in object".
  if (issue.code === z.ZodIssueCode.unrecognized_keys) {
    const keys = issue.keys.map(k => `"${k}"`).join(", ");
    return `Invalid ${what}: ${keys} ${issue.keys.length === 1 ? "is not a field" : "are not fields"} that can be set here.`;
  }
  const field = issue.path.join(".").replace(/_/g, " ");
  return field ? `Invalid ${what}: ${field} — ${issue.message}.` : `Invalid ${what}: ${issue.message}.`;
}

/**
 * Answers a real duplicate (same campaign name, same page or creator) as 409,
 * and a reference to a campaign, page or creator that doesn't exist as 400.
 */
function outreachErrorAnswered(res: express.Response, err: unknown): boolean {
  if (err instanceof OutreachDuplicateError) { sendError(res, 409, err.message); return true; }
  if (err instanceof OutreachValidationError) { sendError(res, 400, err.message); return true; }
  return false;
}

/* A whole number the INTEGER column it lands in can hold. Without an upper
   bound, 3000000000 passed validation and overflowed the column — a 500
   "Internal server error." that named no field. */
const PG_INT_MAX = 2147483647;
const wholeCount = (max = PG_INT_MAX) => z.number()
  .int("must be a whole number")
  .min(0, "can't be negative")
  .max(max, `must be at most ${max}`);
// A campaign budget is a count of posts/stories/reels; anything past this is a typo.
const OUTREACH_BUDGET_MAX = 100000;

const outreachPageSchema = z.object({
  handle: z.string().min(1),
  // Instagram (default) or Facebook.
  platform: z.enum(["instagram", "facebook"]).optional(),
  // Free text (a city or region), tidied; a geography that IS a state takes its spelling.
  geography: z.string().transform(canonicalGeography).pipe(z.string().min(1)),
  state: outreachStateField("refused"),
  type: z.enum(OUTREACH_PAGE_TYPES),
  follower_tier: z.enum(OUTREACH_FOLLOWER_TIERS),
  content_types: z.array(z.enum(["static", "reel", "carousel"])).optional(),
  // PRD 6.5 — page content preference/category. Kept permissive (string[]) so the
  // configurable list can grow UI-side without a server change.
  content_preferences: z.array(z.string()).optional(),
  followers: wholeCount().optional(),
  inventory_posts: wholeCount(),
  inventory_stories: wholeCount(),
  notes: z.string().optional(),
});

/* Only creating says which portal: after that, only /outreach/portal/move changes it. */
const outreachPortalField = z.enum(OUTREACH_PORTALS).optional();

/* A person's edit of a page (PRD 6.5). Its own schema, not the create
   schema made partial: that one had no page_link, contact_person or status,
   and zod dropped them without a word — a PATCH setting a link answered 200
   and changed nothing. strict() makes any key that is not editable a 400 that
   names it. The platform is accepted only when it is the page's own (editPage
   refuses a different one); the handle and link are checked against the
   page's platform there, since that needs the row. */
const outreachPageEditSchema = z.object({
  handle: z.string(),
  platform: z.enum(["instagram", "facebook"]),
  geography: z.string().transform(canonicalGeography).pipe(z.string().min(1)),
  state: outreachStateField("refused"),
  type: z.enum(OUTREACH_PAGE_TYPES),
  follower_tier: z.enum(OUTREACH_FOLLOWER_TIERS),
  content_types: z.array(z.enum(["static", "reel", "carousel"])),
  content_preferences: z.array(z.string()),
  // Kept editable: only the Instagram sync writes followers; a Facebook
  // page's count exists only as typed.
  followers: wholeCount(),
  // Raised or lowered. Below what is already used is allowed — the page then
  // reads over-used, which is the truth.
  inventory_posts: wholeCount(),
  inventory_stories: wholeCount(),
  notes: z.string(),
  page_link: z.string().max(500, "must be at most 500 characters"),
  contact_person: z.string().max(120, "must be at most 120 characters"),
  status: z.enum(["active", "inactive"]),
}).partial().strict();

/* Creators used to BE the page schema, which accepts `platform` and
   `content_preferences` — columns outreach_creators doesn't have — so a PATCH
   carrying either passed validation and crashed in SQL. A creator is an
   Instagram account with no content preference; strict() turns those keys
   into a 400 that names them instead of quietly dropping them. */
const outreachCreatorSchema = outreachPageSchema.omit({ platform: true, content_preferences: true }).strict();

const outreachCampaignSchema = z.object({
  name: z.string().min(1),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  // Optional — campaigns are open-ended; '' or absent means no end date.
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).optional(),
  // '' means the campaign is not tied to one state.
  state: outreachStateField("allowed").optional(),
  goal: z.string().optional(),
  status: z.enum(OUTREACH_CAMPAIGN_STATUSES),
  budget_posts: wholeCount(OUTREACH_BUDGET_MAX),
  budget_stories: wholeCount(OUTREACH_BUDGET_MAX),
  budget_reels: wholeCount(OUTREACH_BUDGET_MAX),
  approvers: z.array(z.string()),
  creative_variants: z.array(z.string()),
  assigned_page_ids: z.array(z.string()),
  assigned_creator_ids: z.array(z.string()).optional(),
});

// Pages

/* What the signed-in person may see: {kind:'all'} or {kind:'states', states}.
   Its own endpoint so the list responses keep exactly their old shape. */
app.get("/api/outreach/scope", asyncHandler(async (_req, res) => {
  const view = await requireOutreachRead(res); if (!view) return;
  res.json(view.scope);
}));

app.get("/api/outreach/pages", asyncHandler(async (_req, res) => {
  const view = await requireOutreachRead(res); if (!view) return;
  res.json({ pages: await listOutreachPages(view.scope, view.portals) });
}));

app.post("/api/outreach/pages", asyncHandler(async (req, res) => {
  if (!requireOutreachAdmin(res)) return;
  const parsed = outreachPageSchema.extend({ portal: outreachPortalField }).safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, payloadProblem(parsed.error, "page"));
  try {
    const page = await createOutreachPage(parsed.data);
    res.status(201).json({ page });
  } catch (err) {
    if (outreachErrorAnswered(res, err)) return;
    throw err;
  }
}));

app.patch("/api/outreach/pages/:id", asyncHandler(async (req, res) => {
  /* Edit on All Pages is the grant; the Analytics heatmap's inventory top-up
     comes here too, and is the same change to the same record. */
  const access = await requireOutreachEdit(res, "pages"); if (!access) return;
  const id = getSingleParam(req.params.id);
  const current = await getOutreachPage(id);
  if (!current || !stateInScope(access.scope, current.state)) return sendError(res, 404, OUT_OF_SCOPE);
  if (portalRefused(res, access, "pages", current.portal)) return;
  const parsed = outreachPageEditSchema.safeParse(withoutUnchangedLegacyState(req.body, current));
  if (!parsed.success) return sendError(res, 400, payloadProblem(parsed.error, "page"));
  // Moving a page to a state the editor cannot see would hand it away from them.
  if (parsed.data.state !== undefined && !stateInScope(access.scope, parsed.data.state)) {
    return sendError(res, 403, `You can only move a page to one of your states, not ${parsed.data.state}.`);
  }
  try {
    const page = await editOutreachPage(id, parsed.data);
    if (!page) return sendError(res, 404, "Page not found.");
    res.json({ page });
  } catch (err) {
    if (outreachErrorAnswered(res, err)) return;
    throw err;
  }
}));

app.delete("/api/outreach/pages/:id", asyncHandler(async (req, res) => {
  if (!requireOutreachAdmin(res)) return;
  await deleteOutreachPage(getSingleParam(req.params.id));
  res.json({ ok: true });
}));

// Creators — same shape as pages but stored separately. They don't appear in
// the All Pages ledger and aren't auto-synced by Apify.

app.get("/api/outreach/creators", asyncHandler(async (_req, res) => {
  const view = await requireOutreachRead(res); if (!view) return;
  res.json({ creators: await listOutreachCreators(view.scope, view.portals) });
}));

app.post("/api/outreach/creators", asyncHandler(async (req, res) => {
  if (!requireOutreachAdmin(res)) return;
  const parsed = outreachCreatorSchema.extend({ portal: outreachPortalField }).safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, payloadProblem(parsed.error, "creator"));
  try {
    const creator = await createOutreachCreator(parsed.data);
    res.status(201).json({ creator });
  } catch (err) {
    if (outreachErrorAnswered(res, err)) return;
    throw err;
  }
}));

app.patch("/api/outreach/creators/:id", asyncHandler(async (req, res) => {
  const access = await requireOutreachEdit(res, "creators"); if (!access) return;
  const id = getSingleParam(req.params.id);
  const current = await getOutreachCreator(id);
  if (!current || !stateInScope(access.scope, current.state)) return sendError(res, 404, OUT_OF_SCOPE);
  if (portalRefused(res, access, "creators", current.portal)) return;
  const parsed = outreachCreatorSchema.partial().safeParse(withoutUnchangedLegacyState(req.body, current));
  if (!parsed.success) return sendError(res, 400, payloadProblem(parsed.error, "creator"));
  if (parsed.data.state !== undefined && !stateInScope(access.scope, parsed.data.state)) {
    return sendError(res, 403, `You can only move a creator to one of your states, not ${parsed.data.state}.`);
  }
  const creator = await updateOutreachCreator(id, parsed.data);
  if (!creator) return sendError(res, 404, "Creator not found.");
  res.json({ creator });
}));

app.delete("/api/outreach/creators/:id", asyncHandler(async (req, res) => {
  if (!requireOutreachAdmin(res)) return;
  await deleteOutreachCreator(getSingleParam(req.params.id));
  res.json({ ok: true });
}));

// Campaigns

app.get("/api/outreach/campaigns", asyncHandler(async (_req, res) => {
  const view = await requireOutreachRead(res); if (!view) return;
  res.json({ campaigns: await listOutreachCampaigns(view.scope, view.portals) });
}));

app.post("/api/outreach/campaigns", asyncHandler(async (req, res) => {
  const access = await requireOutreachEdit(res, "campaigns"); if (!access) return;
  const parsed = outreachCampaignSchema.extend({ portal: outreachPortalField }).safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, payloadProblem(parsed.error, "campaign"));
  if (portalRefused(res, access, "campaigns", parsed.data.portal ?? "outreach")) return;
  /* A state-scoped editor's campaign belongs to one of their states, and can
     only use their pages and creators. "No state" is an admin's choice: such a
     campaign is visible to nobody scoped, including whoever made it. */
  if (access.scope.kind === "states") {
    if (!parsed.data.state || !stateInScope(access.scope, parsed.data.state)) {
      return sendError(res, 400, "Choose one of your states for this campaign.");
    }
    if (!await allInScope(access, parsed.data.assigned_page_ids, "page")
      || !await allInScope(access, parsed.data.assigned_creator_ids, "creator")) {
      return sendError(res, 403, "A campaign can only use pages and creators in your states.");
    }
  }
  try {
    const campaign = await createOutreachCampaign(parsed.data);
    res.status(201).json({ campaign });
  } catch (err) {
    if (outreachErrorAnswered(res, err)) return;
    throw err;
  }
}));

app.patch("/api/outreach/campaigns/:id", asyncHandler(async (req, res) => {
  const access = await requireOutreachEdit(res, "campaigns"); if (!access) return;
  const id = getSingleParam(req.params.id);
  const current = await getOutreachCampaign(id);
  /* Editable only when the campaign is in their states. A campaign of
     another state that merely includes one of their pages is visible to them,
     read-only. */
  if (!current || !stateInScope(access.scope, current.state)) return sendError(res, 404, OUT_OF_SCOPE);
  if (portalRefused(res, access, "campaigns", current.portal)) return;
  const parsed = outreachCampaignSchema.partial().safeParse(withoutUnchangedLegacyState(req.body, current));
  if (!parsed.success) return sendError(res, 400, payloadProblem(parsed.error, "campaign"));
  if (access.scope.kind === "states") {
    if (parsed.data.state !== undefined && (!parsed.data.state || !stateInScope(access.scope, parsed.data.state))) {
      return sendError(res, 400, "Choose one of your states for this campaign.");
    }
    if (!await allInScope(access, parsed.data.assigned_page_ids, "page")
      || !await allInScope(access, parsed.data.assigned_creator_ids, "creator")) {
      return sendError(res, 403, "A campaign can only use pages and creators in your states.");
    }
    /* They are shown only their own states' assignments, so a list they send
       back is missing every other state's. Keep those: saving must never
       drop pages somebody cannot even see. */
    const keep = async (ids: string[], kind: "page" | "creator") => {
      const out: string[] = [];
      for (const x of ids) {
        const row = kind === "page" ? await getOutreachPage(x) : await getOutreachCreator(x);
        if (row && !stateInScope(access.scope, row.state)) out.push(x);
      }
      return out;
    };
    if (parsed.data.assigned_page_ids) {
      parsed.data.assigned_page_ids = [...new Set([...parsed.data.assigned_page_ids, ...await keep(current.assigned_page_ids, "page")])];
    }
    if (parsed.data.assigned_creator_ids) {
      parsed.data.assigned_creator_ids = [...new Set([...parsed.data.assigned_creator_ids, ...await keep(current.assigned_creator_ids ?? [], "creator")])];
    }
  }
  try {
    const campaign = await updateOutreachCampaign(id, parsed.data);
    if (!campaign) return sendError(res, 404, "Campaign not found.");
    res.json({ campaign });
  } catch (err) {
    if (outreachErrorAnswered(res, err)) return;
    throw err;
  }
}));

app.delete("/api/outreach/campaigns/:id", asyncHandler(async (req, res) => {
  const access = await requireOutreachEdit(res, "campaigns"); if (!access) return;
  const id = getSingleParam(req.params.id);
  const current = await getOutreachCampaign(id);
  if (!current || !stateInScope(access.scope, current.state)) return sendError(res, 404, OUT_OF_SCOPE);
  if (portalRefused(res, access, "campaigns", current.portal)) return;
  /* Deleting a campaign deletes its posts, including those on pages in other
     states — data a state-scoped editor cannot see and must not remove. */
  if (!await allInScope(access, current.assigned_page_ids, "page")
    || !await allInScope(access, current.assigned_creator_ids ?? [], "creator")) {
    return sendError(res, 403, "This campaign includes pages outside your states, so only an outreach manager can delete it.");
  }
  await deleteOutreachCampaign(id);
  res.json({ ok: true });
}));

// Posts

app.get("/api/outreach/posts", asyncHandler(async (req, res) => {
  const view = await requireOutreachRead(res); if (!view) return;
  const pageId = typeof req.query.page_id === "string" ? req.query.page_id : undefined;
  const creatorId = typeof req.query.creator_id === "string" ? req.query.creator_id : undefined;
  const campaignId = typeof req.query.campaign_id === "string" ? req.query.campaign_id : undefined;
  /* Another state's page asked for by id comes back as an empty list — the
     same answer as a page that does not exist, so nothing is given away. */
  res.json({ posts: await listOutreachPosts({ pageId, creatorId, campaignId }, view.scope, view.portals) });
}));

const outreachPlannedPostSchema = z.object({
  page_id: z.string().min(1).optional(),
  creator_id: z.string().min(1).optional(),
  /* No campaign is null. A blank string used to get through here and on to
     the foreign key, which refused it with a 500. */
  campaign_id: z.string().min(1).nullable().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  type: z.enum(OUTREACH_POST_TYPES),
  creative_variant: z.string().nullable().optional(),
  caption: z.string().optional(),
  status: z.enum(OUTREACH_POST_STATUSES),
}).refine(
  d => Boolean(d.page_id) !== Boolean(d.creator_id),
  { message: "Provide exactly one of page_id or creator_id." },
);

app.post("/api/outreach/posts", asyncHandler(async (req, res) => {
  const access = await requireOutreachEdit(res, POST_TABS); if (!access) return;
  const parsed = z.object({ posts: z.array(outreachPlannedPostSchema).min(1) }).safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, payloadProblem(parsed.error, "posts"));
  for (const post of parsed.data.posts) {
    if (await postRefused(res, access, post)) return;
  }
  try {
    const created = await createOutreachPostsBulk(parsed.data.posts);
    res.status(201).json({ posts: created });
  } catch (err) {
    if (outreachErrorAnswered(res, err)) return;
    throw err;
  }
}));

app.delete("/api/outreach/posts/:id", asyncHandler(async (req, res) => {
  const access = await requireOutreachEdit(res, POST_TABS); if (!access) return;
  const id = getSingleParam(req.params.id);
  const owner = await getOutreachPostOwner(id);
  if (!owner) return sendError(res, 404, OUT_OF_SCOPE);
  if (await postRefused(res, access, owner)) return;
  await deleteOutreachPost(id);
  res.json({ ok: true });
}));

// Fetch metrics for specific Instagram post/reel URLs and persist them as
// posts under (campaign, page). Used by the "add live posts" dialog.

const outreachLivePostsSchema = z.object({
  campaign_id: z.string().min(1).optional(),
  page_id: z.string().min(1).optional(),
  creator_id: z.string().min(1).optional(),
  urls: z.array(z.string().min(1)).min(1).max(20),
  /** Optional set/creative variant — must be one of the campaign's variants when set. */
  creative_variant: z.string().min(1).optional(),
}).refine(
  d => Boolean(d.page_id) !== Boolean(d.creator_id),
  { message: "Provide exactly one of page_id or creator_id." },
);

app.post("/api/outreach/posts/fetch-by-urls", asyncHandler(async (req, res) => {
  const access = await requireOutreachEdit(res, POST_TABS); if (!access) return;
  const parsed = outreachLivePostsSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, parsed.error.issues[0]?.message ?? "Invalid payload.");
  if (await postRefused(res, access, parsed.data)) return;
  if (parsed.data.campaign_id && access.scope.kind === "states") {
    const campaign = await getOutreachCampaign(parsed.data.campaign_id);
    if (!campaign || !stateInScope(access.scope, campaign.state)) return sendError(res, 404, OUT_OF_SCOPE);
  }
  try {
    const result = await addLivePosts({
      campaignId: parsed.data.campaign_id,
      pageId: parsed.data.page_id,
      creatorId: parsed.data.creator_id,
      urls: parsed.data.urls,
      creativeVariant: parsed.data.creative_variant,
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to fetch posts.";
    // Treat validation errors (campaign / page / creator / membership / variant)
    // as 400; Apify or network errors bubble up as 502. "is not in this
    // campaign" and "requires a campaign" (the creative-variant checks) used
    // to miss this list and read as an upstream failure.
    const status = /not found|not assigned|required|requires a campaign|not in this campaign|exactly one/i.test(msg) ? 400 : 502;
    return sendError(res, status, msg);
  }
}));

// Moving pages, creators and campaigns between Outreach and Meme Pages.

const outreachMoveSchema = z.object({
  portal: z.enum(OUTREACH_PORTALS),
  page_ids: z.array(z.string().min(1)).max(2000).default([]),
  creator_ids: z.array(z.string().min(1)).max(2000).default([]),
  campaign_ids: z.array(z.string().min(1)).max(2000).default([]),
}).strict();

app.post("/api/outreach/portal/move", asyncHandler(async (req, res) => {
  if (!requireOutreachAdmin(res)) return;
  const parsed = outreachMoveSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, payloadProblem(parsed.error, "move"));
  const { portal, page_ids, creator_ids, campaign_ids } = parsed.data;
  try {
    res.json({ moved: await moveToOutreachPortal(portal, { pageIds: page_ids, creatorIds: creator_ids, campaignIds: campaign_ids }) });
  } catch (err) {
    if (outreachErrorAnswered(res, err)) return;
    throw err;
  }
}));

/** Which portal a sync was asked to cover; both when it does not say. */
function syncPortal(body: unknown): OutreachPortal | undefined {
  const asked = (body as { portal?: unknown } | null | undefined)?.portal;
  return OUTREACH_PORTALS.find(p => p === asked);
}

// Sync — pulls latest profile + posts from Apify for all pages (or a subset)

app.post("/api/outreach/sync", asyncHandler(async (req, res) => {
  if (!requireOutreachAdmin(res)) return;
  const handlesRaw = req.body?.handles;
  const handles = Array.isArray(handlesRaw)
    ? handlesRaw.filter((h: unknown): h is string => typeof h === "string")
    : undefined;
  try {
    const result = await syncOutreach({ handles, portal: syncPortal(req.body) });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Sync failed.";
    return sendError(res, 502, msg);
  }
}));

// Per-campaign sync — re-scrapes ONLY the live posts attributed to one
// campaign (paid Apify calls, but scoped far tighter than a full refresh).
// Facebook posts are refreshed via the Facebook Posts Scraper (Apify).
app.post("/api/outreach/campaigns/:id/sync", asyncHandler(async (req, res) => {
  if (!requireOutreachAdmin(res)) return;
  try {
    const result = await syncCampaignPosts(getSingleParam(req.params.id));
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Campaign sync failed.";
    return sendError(res, /not found/i.test(msg) ? 404 : 502, msg);
  }
}));

// Refresh reach — re-scrapes every tracked live post (across all pages) by
// permalink and updates its metrics. This is the on-demand equivalent of what
// the scheduled 9AM/5PM runs do, without the profile scrape. Paid Apify calls.
app.post("/api/outreach/refresh-reach", asyncHandler(async (req, res) => {
  if (!requireOutreachAdmin(res)) return;
  try {
    const result = await refreshLivePostMetrics({ portal: syncPortal(req.body) });
    res.json({ ok: true, ...result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Refresh failed.";
    return sendError(res, 502, msg);
  }
}));

/* After every route, so nothing registered below the first handler falls
   through to Express's HTML error page. Must stay the last app.use(). */
app.use(jsonErrorHandler);

// ── Start server ───────────────────────────────────────────────────────────

bootstrapDatabase()
  .then(() => bootstrapBrandingDatabase())
  .then(() => bootstrapBrandOpsDatabase())
  .then(() => bootstrapSettingsDatabase())
  .then(() => bootstrapOutreach())
  .then(() => designDb.bootstrapDesignDatabase())
  .then(() => bootstrapMediaOpsDatabase())
  .then(() => bootstrapMcpDatabase())
  .then(() => bootstrapWhatsAppDatabase())
  .then(() => bootstrapQrDatabase())
  .then(() => bootstrapContentDesk())
  .then(async () => {
    // Catch up on any reports whose 21:00 IST submit cutoff or 17:00 IST
    // auto-pause cutoff already passed while the server was down, then keep an
    // interval running so future cutoffs fire even if no user action triggers
    // the API.
    try {
      const caught = await autoSubmitOverdueReports();
      if (caught > 0) console.log(`Auto-submitted ${caught} overdue daily report(s) on startup.`);
    } catch (e) {
      console.error('Initial auto-submit pass failed:', e);
    }
    try {
      const paused = await autoPauseRunningStopwatches();
      if (paused > 0) console.log(`Auto-paused ${paused} overdue running stopwatch(es) on startup.`);
    } catch (e) {
      console.error('Initial auto-pause pass failed:', e);
    }
    try {
      const dCaught = await designDb.autoSubmitOverdueReports();
      if (dCaught > 0) console.log(`Auto-submitted ${dCaught} overdue design daily report(s) on startup.`);
    } catch (e) {
      console.error('Initial design auto-submit pass failed:', e);
    }
    try {
      const dPaused = await designDb.autoPauseRunningStopwatches();
      if (dPaused > 0) console.log(`Auto-paused ${dPaused} overdue design stopwatch(es) on startup.`);
    } catch (e) {
      console.error('Initial design auto-pause pass failed:', e);
    }
    setInterval(() => {
      designDb.autoSubmitOverdueReports()
        .then(n => { if (n > 0) console.log(`Auto-submitted ${n} overdue design daily report(s).`); })
        .catch(e => console.error('Periodic design auto-submit failed:', e));
      designDb.autoPauseRunningStopwatches()
        .then(n => { if (n > 0) console.log(`Auto-paused ${n} overdue design stopwatch(es).`); })
        .catch(e => console.error('Periodic design auto-pause failed:', e));
      autoSubmitOverdueReports()
        .then(n => { if (n > 0) console.log(`Auto-submitted ${n} overdue daily report(s).`); })
        .catch(e => console.error('Periodic auto-submit failed:', e));
      autoPauseRunningStopwatches()
        .then(n => { if (n > 0) console.log(`Auto-paused ${n} overdue running stopwatch(es).`); })
        .catch(e => console.error('Periodic auto-pause failed:', e));
      runMediaOpsAutomations()
        .then(r => { if (r.autoApproved || r.notified || r.undeliverable) console.log(`Media Ops automations: ${r.autoApproved} report(s) auto-approved, ${r.notified} notification(s) queued${r.undeliverable ? `, ${r.undeliverable} undeliverable` : ''}.`); })
        .catch(e => console.error('Media Ops automations failed:', e));
      /* §14 — the outreach video workflow's deadline notices ride the same
         tick. Each notice is raised at most once a day per subject, so a tick
         every few minutes does not bury anyone. */
      runOutreachVideoAutomations()
        .then(r => { if (r.postingDue || r.campaignDeadlines) console.log(`Outreach video automations: ${r.postingDue} posting reminder(s), ${r.campaignDeadlines} campaign deadline notice(s).`); })
        .catch(e => console.error('Outreach video automations failed:', e));
      // The Creator Network rides the same tick — Nerve has one clock.
      runCreatorNetworkAutomations()
        .then(r => { if (r.notified || r.failures.length) console.log(`Creator Network automations: ${r.notified} notification(s) queued${r.failures.length ? `, ${r.failures.length} rule(s) failed` : ''}.`); })
        .catch(e => console.error('Creator Network automations failed:', e));
      /* Connected applications ride the same tick too: expired tokens, spent
         codes and old idempotency rows are dropped. The function does the work
         at most once an hour — nothing reads an expired row, so there is no
         hurry — and is a no-op on the ticks in between. */
      pruneMcpStorageIfDue().catch(e => console.error('MCP housekeeping failed:', e));
      /* Content Desk: report deadline reminders, overdue escalation and the
         managers' 9:00 IST digest. Every notice carries a dedupe key, so this
         tick (or a restart) never sends one twice. */
      runContentDeskJobs();
    }, 5 * 60 * 1000).unref();
    // Boot run so notifications / auto-approve don't wait for the first 5-min tick.
    setTimeout(() => { runMediaOpsAutomations().catch(e => console.error('Media Ops automations (boot) failed:', e)); }, 8000).unref();
    setTimeout(() => { runCreatorNetworkAutomations().catch(e => console.error('Creator Network automations (boot) failed:', e)); }, 9000).unref();
    setTimeout(runContentDeskJobs, 10000).unref();
    startWhatsAppDelivery();

    app.listen(config.apiPort, () => {
      console.log(`Nerve API listening on ${config.apiPort}`);
    });
  })
  .catch((error) => {
    console.error("Failed to start API", error);
    process.exit(1);
  });
