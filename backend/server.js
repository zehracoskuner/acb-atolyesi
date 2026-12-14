import "./config/validateEnvironment.js";
import express      from "express";
import cors         from "cors";
import cookieParser from "cookie-parser";
import cookieOrigin, { allowedOrigins as getAllowedOrigins } from "./middlewares/cookieOrigin.js";
import "dotenv/config";
import { apiSecurityHeaders } from './config/httpSecurity.js';
import mongoose from "mongoose";
import AuthSession from "./models/AuthSession.js";
import Log from "./models/Log.js";
import Work from "./models/Work.js";
import Chapter from "./models/Chapter.js";
import ImageAsset from "./models/ImageAsset.js";
import { readModerationImage } from "./services/imageAssets.js";
import { createLifecycle } from "./services/serverLifecycle.js";
import { connectDB } from "./config/db.js";
import passport      from "passport";
import "./config/passport-google.js";
import { prepareGoogleIdentityIndexes } from "./utils/googleUpsert.js";
import ensureAuth from "./middlewares/ensureAuth.js";
import readerAccess from "./middlewares/readerAccess.js";
import { prepareUploadRateLimits } from "./services/uploadRateStore.js";
import { prepareNotificationRetention } from "./services/notificationRetention.js";
import { prepareCharacterAccountIndexes } from "./services/prepareCharacterAccountIndexes.js";
import { prepareSpotlight, startSpotlightWorker } from "./services/spotlight.js";

// ── Rate limiters ──
import {
  generalLimiter,
  authLimiter,
  registerLimiter,
  writeLimiter,
  aiLimiter,
} from "./middlewares/rateLimiter.js";

// ── Routes ──
import authRoutes           from "./routes/auth.js";
import mobileRoutes from "./routes/mobile.js";
import mobileLinkRoutes from './routes/mobileLinks.js';
import adminRoutes from "./routes/admin.js";
import liveWritingEvents from "./routes/liveWritingEvents.js";
import { liveWritingPath } from "../shared/liveWritingEvents.js";
import { prepareLiveWritingIndexes, startLiveWritingParticipationWorker } from "./services/liveWritingParticipation.js";
import { liveWritingEventsEnabled } from './config/liveWritingEvents.js';
import { startLiveWritingWorker } from "./services/liveWritingTimeline.js";
import requireRole from "./middlewares/requireRole.js";
import userRoutes           from "./routes/user.js";
import profileRoutes        from "./routes/profile.js";
import worksRoutes          from "./routes/works.js";
import chapterRoutes        from "./routes/chapter.js";
import charactersRoutes     from "./routes/characters.js";
import { authorCharacterGuide } from "./routes/characterGuide.js";
import relationshipsRoutes  from "./routes/relationships.js";
import plotsRoutes          from "./routes/plots.js";
import worldRouter          from "./routes/world.js";
import { DRAWING_BODY_LIMIT } from "../shared/drawingProtocol.js";
import drawingRouter        from "./routes/drawing.js";
import beatsRoutes          from "./routes/beats.js";
import notesRoutes          from "./routes/notes.js";
import workNotesRoutes      from "./routes/workNotes.js";
import uploadRoutes         from "./routes/upload.js";
import characterApplications from "./routes/characterApplications.js";
import { sweepCharacterImages } from "./services/characterApplicationImages.js";
import { startCharacterAiWorker } from "./services/characterAi/worker.js";
import publicRouter         from "./routes/public.js";
import libraryRouter        from "./routes/library.js";
import likesRouter          from "./routes/likes.js";
import commentsRouter       from "./routes/comments.js";
import notificationsRouter  from "./routes/notifications.js";
import chapterLikesRouter   from "./routes/chapterLikes.js";
import readingProgressRoutes from "./routes/readingProgress.js";
import readingBookmarks from './routes/readingBookmarks.js';
import logsRouter           from "./routes/log.js";
import feedRouter           from "./routes/feed.js";
import searchRouter         from "./routes/search.js";
import aiRoutes             from "./routes/ai.js";
import inlineCommentsRouter from "./routes/inlineComments.js";
import quotesRouter from "./routes/quotes.js";
import readingListsRoutes   from "./routes/readingLists.js";
import reportsRouter from "./routes/reports.js";
import feedbackRouter from "./routes/feedback.js";
import contentModeration from "./routes/contentModeration.js";
import { prepareContentModeration } from './services/prepareContentModeration.js';
import moderatorRouter from "./routes/moderator.js";
import adminReportsRouter from "./routes/adminReports.js";

// ══════════════════════════════════════════

const app  = express();
let stopWorker = async () => {};
const lifecycle = createLifecycle({ database: mongoose, stopWorker: () => stopWorker(), exit: code => process.exit(code) });
const PORT = process.env.PORT || 5000;
const isProd = process.env.NODE_ENV === "production";
const adminPath = process.env.ADMIN_SECRET_PATH;
const railwayRelease = process.env.RAILWAY_GIT_COMMIT_SHA;
const hasRailwayRelease = /^[a-f0-9]{40}$/i.test(railwayRelease ?? "");
let imageEvidenceVerified = false;

if (!adminPath) {
  console.error("❌ ADMIN_SECRET_PATH tanımlı değil.");
  process.exit(1);
}

app.set("trust proxy", 1);

// ── Güvenlik başlıkları ──
app.use(apiSecurityHeaders);
app.use(mobileLinkRoutes);

// ── CORS ──
// Üretimde localhost'a asla fallback yapılmaz; CLIENT_URL/SITE_URL prod domain'i tutmalı.
const allowedOrigins = getAllowedOrigins();

app.use(cors({
  origin(origin, callback) {
    // origin yoksa (sunucu-içi istek, curl, mobil vs.) izin ver
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    callback(Object.assign(new Error("CORS: izin verilmeyen origin"), { status: 403 }));
  },
  credentials:    true,
  methods:        ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  exposedHeaders: ["Content-Disposition"],
}));


// ── Body / Cookie ──
// Upload ve Drawing hariç tüm endpointler için küçük limit
app.use((req, res, next) => {
  if (req.path.startsWith("/api/upload")) return next();
  if (req.path.startsWith("/api/drawing")) return next(); // ← ekle
  express.json({ limit: "1mb" })(req, res, next);
});
app.use((req, res, next) => {
  if (req.path.startsWith("/api/upload")) return next();
  if (req.path.startsWith("/api/drawing")) return next(); // ← ekle
  express.urlencoded({ limit: "1mb", extended: true })(req, res, next);
});

// ── NoSQL injection koruması ──
// MongoDB injection sanitize — express-mongo-sanitize yerine
const sanitizeValue = (v) => {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    return Object.fromEntries(
      Object.entries(v)
        .filter(([k]) => !k.startsWith('$'))
        .map(([k, val]) => [k, sanitizeValue(val)])
    );
  }
  return v;
};

app.use((req, res, next) => {
  if (req.body) req.body = sanitizeValue(req.body);
  if (req.params) req.params = sanitizeValue(req.params);
  next();
});


// Upload's existing 50 MB parsers run after authentication inside uploadRoutes.

// Drawing için — tldraw snapshot büyük olabiliyor
app.use("/api/drawing", express.json({ limit: DRAWING_BODY_LIMIT })); // ← ekle
app.use("/api/drawing", express.urlencoded({ limit: DRAWING_BODY_LIMIT, extended: true })); // ← ekle

app.use(cookieParser());
app.use('/api', cookieOrigin);

// ── Passport ──
app.use(passport.initialize());

// ── Health ──
app.get("/api/ready", (_req, res, next) => {
  if (hasRailwayRelease) res.set("X-ACB-Release", railwayRelease);
  if (imageEvidenceVerified) res.set("X-ACB-Image-Evidence", "verified");
  next();
}, lifecycle.ready);
app.get("/api/health", (_, res) =>
  res.json({ ok: true, msg: "ACB Atölyesi ayakta ✅" })
);

// ── Rate limit — auth (genel limiter'dan önce, daha kısıtlayıcı) ──
app.use("/api/auth/login",    authLimiter);
app.use("/api/auth/register", registerLimiter);

// Upload router authenticates and applies IP/account limits before parsing.
app.use("/api/upload", uploadRoutes);

// ── Genel API limiti — tüm /api/* için (public dahil) ──
app.use("/api", generalLimiter);
// All content routes share the policy, including studio and future endpoints.
app.use("/api", (req, res, next) => req.path.startsWith("/auth/") ? next() : readerAccess(req, res, next));

// ── Public (auth gerektirmez) ──
app.use("/api/public", publicRouter);
app.use("/api/character-applications", characterApplications);

// ── Auth ──
app.use("/api/auth", authRoutes);
app.use("/api/mobile", mobileRoutes);
app.use(`/api${liveWritingPath}`, liveWritingEvents);
app.use("/api/admin/reports", ensureAuth, requireRole("admin", "moderator"), adminReportsRouter);
app.use(`/api/${adminPath}`, ensureAuth, requireRole("admin"), adminRoutes);

app.use("/api/moderator", ensureAuth, requireRole("admin", "moderator"), moderatorRouter);

// ── Write limitli route'lar ──
app.use("/api/logs",     writeLimiter);
app.use("/api/comments", (req, res, next) => {
  if (["POST", "PATCH", "DELETE"].includes(req.method)) {
    return writeLimiter(req, res, next);
  }
  next();
});
app.use("/api/likes",    writeLimiter);
app.use("/api/inline-comments", (req, res, next) => {
  if (["POST", "PATCH", "DELETE"].includes(req.method)) return writeLimiter(req, res, next);
  next();
});
app.use("/api/quotes", (req, res, next) => {
  if (["POST", "DELETE"].includes(req.method)) return writeLimiter(req, res, next);
  next();
});

// ── AI (ayrı limiter) ──
app.use("/api/ai", aiLimiter);
app.use("/api/ai", aiRoutes);

// ── Kullanıcı & Profil ──
app.use("/api/user",    userRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/reading-lists", readingListsRoutes);

// ── Eser & İçerik ──
app.use("/api/works/:id/character-guide", authorCharacterGuide);
app.use("/api/works",         worksRoutes);
app.use("/api/chapters",      chapterRoutes);
app.use("/api/chapters",      chapterLikesRouter);
app.use("/api/characters",    charactersRoutes);
app.use("/api/relationships", relationshipsRoutes);
app.use("/api/quotes", quotesRouter);

// ── Plot & Dünya ──
app.use("/api/plots",   plotsRoutes);
app.use("/api/world",   worldRouter);
app.use("/api/drawing", drawingRouter);

// ── Beats & Notlar ──
app.use("/api/beats",              beatsRoutes);
app.use("/api/notes",              notesRoutes);
app.use("/api/works/:workId/notes", workNotesRoutes);

// ── Sosyal ──
app.use("/api/library",          libraryRouter);
app.use("/api/likes",            likesRouter);
app.use("/api/comments",         commentsRouter);
app.use("/api/notifications",    notificationsRouter);
app.use("/api/reading-progress", readingProgressRoutes);
app.use('/api/reading-bookmarks', readingBookmarks);
app.use("/api/inline-comments",  inlineCommentsRouter);

// ── Feed & Arama ──
app.use("/api/logs",   logsRouter);
app.use("/api/feed",   feedRouter);
app.use("/api/search", searchRouter);

// ---Reports----
app.use("/api/reports", ensureAuth, reportsRouter);
app.use("/api/feedback", ensureAuth, feedbackRouter);
app.use("/api/moderation", ensureAuth, contentModeration);
if (adminPath !== "admin") {
  app.use("/api/admin", ensureAuth, requireRole("admin"), adminRoutes);
}


// ── 404 ──
app.use((req, res) =>
  res.status(404).json({ message: `${req.method} ${req.path} bulunamadı.` })
);

// ── Global hata yakalayıcı ──
// Production'da stack trace client'a gitmez, sadece sunucu loguna yazılır
app.use((err, req, res, _next) => {
  console.error(`[${new Date().toISOString()}] ${req.method} ${req.path}`, err);
  res.status(err.status || 500).json({
    message: isProd ? "Beklenmeyen sunucu hatası." : err.message,
  });
});

const startServer = async () => {
  try {
    await connectDB();
    await Promise.all([AuthSession.init(), Work.init(), Chapter.init(), Log.init()]);
    if (liveWritingEventsEnabled()) await prepareLiveWritingIndexes();
    await prepareCharacterAccountIndexes();
    await prepareGoogleIdentityIndexes();
    await prepareNotificationRetention();
    await prepareUploadRateLimits();
    await prepareContentModeration();
    await prepareSpotlight();
    if (hasRailwayRelease) {
      // Prove that the deployed reader can retrieve evidence without loading MongoDB bytes.
      ImageAsset.findOne({ "evidence.publicId": { $exists: true } }).select("evidence").maxTimeMS(3000).lean()
        .then(async asset => { imageEvidenceVerified = Boolean(await readModerationImage(asset)); })
        .catch(error => console.error("Image evidence verification failed:", error.code || error.name));
    }
    const stopLiveWriting = startLiveWritingWorker();
    const stopLiveWritingParticipation = startLiveWritingParticipationWorker();
    const stopSpotlight = startSpotlightWorker();
    const stopCharacterAi = startCharacterAiWorker();
    let sweep;
    const sweepTimer = setInterval(() => {
      if (!sweep) sweep = sweepCharacterImages().catch(error => console.error("Character image cleanup:", error.name))
        .finally(() => { sweep = undefined; });
    }, 15 * 60_000);
    sweepTimer.unref();
    stopWorker = async () => { clearInterval(sweepTimer); await Promise.all([stopSpotlight(), stopCharacterAi(), stopLiveWriting(), stopLiveWritingParticipation(), sweep]); };
    console.log("📥 Veritabanı bağlantısı başarılı.");

    const server = app.listen(PORT, "0.0.0.0", () => {
      console.log(`🚀 ACB Atölyesi ${PORT} portunda çalışıyor`);
    });
    process.once("SIGTERM", () => { void lifecycle.shutdown(server); });
    process.once("SIGINT", () => { void lifecycle.shutdown(server); });
    server.once("error", () => { void lifecycle.shutdown(server); });
  } catch (error) {
    console.error("💥 Sunucu başlatılırken kritik hata oluştu:", error);
    process.exit(1);
  }
};

startServer();
