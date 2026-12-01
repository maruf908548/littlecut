import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import multer from 'multer';

import {
  FONTS,
  FONTS_DIR,
  LAYOUTS,
  STYLES,
  addTemplate,
  allTemplates,
  dropTemplate,
  editTemplate,
  setDefaultTemplate,
} from './src/templates.js';
import {
  aiReady,
  generatePostText,
  listAiModels,
  publicAi,
  removeAiKey,
  saveAi,
  testAi,
} from './src/ai.js';
import {
  channelPreview,
  famous,
  gameLive,
  linkPreview,
  listCampaigns,
  proxyImage,
  searchStreamers,
  topLive,
} from './src/discover.js';
import {
  ACCOUNTS_ENABLED,
  CAP_LANGS,
  CONTACT_EMAIL,
  LEGAL_COUNTRY,
  LEGAL_NAME,
  LOCAL_USER,
  LOGO_TYPES,
  MAX_ACTIVE_JOBS,
  MAX_UPLOAD_MB,
  PLATFORMS,
  PLATFORM_NAMES,
  PUBLIC_URL,
  RELEASE,
  UPLOAD_PART_MB,
  VERIFY_EMAIL,
  addCreatorCampaign,
  addNotice,
  adminFeedbackList,
  adminOverview,
  adminUserList,
  appsPublic,
  bump,
  busyJobsCount,
  campaignUsage,
  cancelJob,
  cancelUpload,
  changePassword,
  clipLiveNow,
  copyClip,
  createCreator,
  createJob,
  createResetToken,
  deleteAccountData,
  deleteClip,
  deleteCreator,
  deleteJob,
  dropCreatorCampaign,
  editCreatorCampaign,
  endSession,
  enqueuePosts,
  finishUpload,
  getCampaign,
  getCampaignLogoFile,
  getCreator,
  getJob,
  getOverview,
  getSchedule,
  httpError,
  libAdd,
  libAll,
  libDrop,
  libEdit,
  listAccounts,
  listCreators,
  listJobs,
  listNotices,
  loginUser,
  markNoticesRead,
  mediaFilePath,
  platformKey,
  postAction,
  postedPostsCount,
  publicJob,
  publicSettings,
  publicUser,
  putUploadPart,
  recordUsage,
  removeAccount,
  rerenderClip,
  resetPassword,
  saveApp,
  saveSettings,
  saveUploadedFile,
  setCampaignLogo,
  signupUser,
  speechDownload,
  speechList,
  speechRemove,
  startLiveCreator,
  startSession,
  startUpload,
  stopLiveSession,
  submitFeedback,
  submitRating,
  submitRatingMore,
  syncToken,
  unreadNotices,
  updateClipText,
  updateCreator,
  usageBrief,
  usageSummary,
  userFromCookie,
  verifyEmailToken,
  waitingPostsCount,
} from './src/store.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(ROOT, 'web');
const PORT = Number(process.env.PORT || process.env.LITTLECUT_PORT || 3000);
const HOST = process.env.LITTLECUT_HOST || '0.0.0.0';
const SESSION_COOKIE = 'pc_session';
const VIDEO_TYPES = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Math.min(256, MAX_UPLOAD_MB) * 1024 * 1024 },
});

const app = express();
app.disable('x-powered-by');
app.use(compression());
app.use(cookieParser());
app.use(express.json({ limit: '4mb' }));

// Permissive headers suitable for embedded preview iframe
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

const OPEN_PREFIXES = [
  '/api/auth/',
  '/api/public',
  '/auth/',
  '/brand/',
  '/assets/',
  '/fonts/',
  '/webhooks/',
  '/healthz',
  '/favicon.ico',
  '/robots.txt',
  '/sitemap.xml',
];
const OPEN_EXACT = new Set(['/', '/login', '/signup', '/reset', '/privacy', '/terms', '/acceptable-use', '/data-deletion']);

app.use((req, res, next) => {
  const token = req.cookies?.[SESSION_COOKIE] || '';
  req.user = userFromCookie(token);

  const p = req.path;
  const isOpen = OPEN_EXACT.has(p) || OPEN_PREFIXES.some((pref) => p.startsWith(pref));
  if (isOpen) return next();

  if (!req.user) {
    if (p.startsWith('/api/') || p.startsWith('/media/')) {
      return res.status(401).json({ detail: 'Please sign in.' });
    }
    const nxt = encodeURIComponent(req.originalUrl || '/app');
    return res.redirect(303, `/login?next=${nxt}`);
  }
  if ((p === '/admin' || p.startsWith('/admin/') || p.startsWith('/api/admin/')) && !req.user.is_admin) {
    return res.status(404).json({ detail: 'Not found' });
  }
  next();
});

function uid(req) {
  return req.user?.id || LOCAL_USER.id;
}

function requireAdmin(req) {
  if (!req.user?.is_admin) throw httpError(404, 'Not found');
  return req.user;
}

function requireAi() {
  if (!aiReady()) {
    throw httpError(409, 'Add your AI key first. Open AI on the left and paste your key.');
  }
}

function handleError(res, err) {
  const status = err?.status || 500;
  const msg = err?.message || 'Something went wrong.';
  if (status >= 500 && !err?.status) {
    console.error('[server error]', err);
  }
  return res.status(status).json({ detail: msg, error: msg });
}

function wrap(fn) {
  return (req, res) => {
    Promise.resolve(fn(req, res)).catch((err) => handleError(res, err));
  };
}

function escHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sendPage(res, filename, shared = false) {
  const filePath = path.join(WEB, filename);
  if (!fs.existsSync(filePath)) return res.status(404).send('Not found');
  res.setHeader('Cache-Control', `${shared ? 'public' : 'private'}, no-cache`);
  return res.sendFile(filePath);
}

// ---------------------------------------------------------------- Pages & Static Assets
app.get('/', (req, res) => {
  const filePath = path.join(WEB, 'landing.html');
  let html = fs.readFileSync(filePath, 'utf8');
  html = html.replaceAll('{{SITE}}', escHtml(PUBLIC_URL));
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.type('html').send(html);
});

app.get(['/login', '/signup'], (req, res) => sendPage(res, 'auth.html', true));
app.get('/reset', (req, res) => sendPage(res, 'reset.html', true));

const LEGAL = {
  privacy: ['Privacy Policy', 'How LittleCut collects, uses and protects your data, including Google user data, cookies and your privacy rights.'],
  terms: ['Terms of Service', 'The terms for using LittleCut, the AI clipping tool for streams and videos: accounts, availability and liability.'],
  'acceptable-use': ['Acceptable Use Policy', 'What you may and may not do with LittleCut, the AI stream clipping tool.'],
  'data-deletion': ['Data deletion', 'How to remove your connected accounts and delete your LittleCut data.'],
};

app.get(['/privacy', '/terms', '/acceptable-use', '/data-deletion'], (req, res) => {
  const page = req.path.replace(/^\/+/, '');
  const [title, desc] = LEGAL[page] || ['Legal', ''];
  const who = CONTACT_EMAIL ? `<a href="mailto:${escHtml(CONTACT_EMAIL)}">${escHtml(CONTACT_EMAIL)}</a>` : 'the contact details on our website';
  const name = escHtml(LEGAL_NAME || 'LittleCut');
  const law = LEGAL_COUNTRY ? `the laws of ${escHtml(LEGAL_COUNTRY)}` : "the laws of the country where LittleCut's operator is established";
  let html = fs.readFileSync(path.join(WEB, 'legal.html'), 'utf8');
  const reps = {
    '{{CONTACT}}': who,
    '{{PAGE}}': page,
    '{{PAGE_PATH}}': page,
    '{{SITE}}': escHtml(PUBLIC_URL),
    '{{NAME}}': name,
    '{{LAW}}': law,
    '{{TITLE}}': title,
    '{{DESC}}': desc,
    '{{EXPIRY}}': '',
  };
  for (const [k, v] of Object.entries(reps)) html = html.replaceAll(k, v);
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('html').send(html);
});

app.get(['/app', '/app/*splat'], (req, res) => sendPage(res, 'index.html', false));
app.get(['/admin', '/admin/*splat'], (req, res) => {
  requireAdmin(req);
  return sendPage(res, 'admin.html', false);
});

app.get('/healthz', (req, res) => res.json({ ok: true }));

app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /app\nDisallow: /api/\nDisallow: /auth/\nDisallow: /reset\nDisallow: /media/\n\nSitemap: ${PUBLIC_URL}/sitemap.xml\n`);
});

app.get('/sitemap.xml', (req, res) => {
  const day = new Date().toISOString().slice(0, 10);
  const pages = [
    ['/', '1.0', 'weekly'],
    ['/signup', '0.8', 'monthly'],
    ['/login', '0.4', 'monthly'],
    ['/terms', '0.3', 'yearly'],
    ['/privacy', '0.3', 'yearly'],
    ['/acceptable-use', '0.2', 'yearly'],
  ];
  const body = pages
    .map(([u, p, c]) => `<url><loc>${escHtml(PUBLIC_URL + u)}</loc><lastmod>${day}</lastmod><changefreq>${c}</changefreq><priority>${p}</priority></url>`)
    .join('');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</urlset>`);
});

app.get('/brand/:name', (req, res) => {
  const name = req.params.name;
  if (!/^[\w\-]+\.(svg|png|ico|webp|jpg|mp4)$/.test(name)) return res.status(404).end();
  const fp = path.join(WEB, 'brand', name);
  if (!fs.existsSync(fp)) return res.status(404).end();
  res.setHeader('Cache-Control', 'public, max-age=604800');
  return res.sendFile(fp);
});

app.get('/assets/:name', (req, res) => {
  const name = req.params.name;
  if (!/^[\w\-]+\.js$/.test(name)) return res.status(404).end();
  const fp = path.join(WEB, name);
  if (!fs.existsSync(fp)) return res.status(404).end();
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.type('application/javascript');
  return res.sendFile(fp);
});

app.get('/fonts/:name', (req, res) => {
  const name = req.params.name;
  if (!Object.values(FONTS).includes(name)) return res.status(404).send('No such font');
  const fp = path.join(FONTS_DIR, name);
  if (!fs.existsSync(fp)) return res.status(404).send('No such font');
  res.setHeader('Cache-Control', 'public, max-age=604800');
  res.type('font/ttf');
  return res.sendFile(fp);
});

app.get('/favicon.ico', (req, res) => res.redirect(308, '/brand/icon.png'));

// ---------------------------------------------------------------- Auth API
app.get('/api/public', (req, res) => {
  res.json({ google: false, mail: false, verify_email: VERIFY_EMAIL });
});

app.get('/api/auth/me', (req, res) => {
  res.json({ user: publicUser(req.user) });
});

function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 30 * 86400 * 1000,
  });
}

app.post('/api/auth/signup', wrap((req, res) => {
  const { user } = signupUser(req.body?.email, req.body?.password, req.body?.name);
  const tok = startSession(user.id);
  setSessionCookie(res, tok);
  res.json({ user: publicUser(user) });
}));

app.post('/api/auth/login', wrap((req, res) => {
  const user = loginUser(req.body?.email, req.body?.password);
  const tok = startSession(user.id);
  setSessionCookie(res, tok);
  res.json({ user: publicUser(user) });
}));

app.post('/api/auth/logout', (req, res) => {
  endSession(req.cookies?.[SESSION_COOKIE]);
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
});

app.post('/api/auth/password', wrap((req, res) => {
  changePassword(uid(req), req.body?.current, req.body?.new, req.cookies?.[SESSION_COOKIE] || '');
  res.json({ ok: true });
}));

app.post('/api/auth/resend-verification', (req, res) => {
  res.json({ verified: true });
});

app.get('/auth/verify', wrap((req, res) => {
  verifyEmailToken(String(req.query.t || ''));
  res.redirect(303, '/login?verified=1');
}));

app.post('/api/auth/forgot', (req, res) => {
  createResetToken(req.body?.email);
  res.json({ ok: true });
});

app.post('/api/auth/reset', wrap((req, res) => {
  const user = resetPassword(String(req.body?.token || ''), String(req.body?.password || ''));
  const tok = startSession(user.id);
  setSessionCookie(res, tok);
  res.json({ user: publicUser(user) });
}));

app.post('/api/account/delete', wrap((req, res) => {
  const confirm = String(req.body?.confirm || '').trim().toLowerCase();
  if (confirm !== String(req.user?.email || '').toLowerCase()) {
    throw httpError(400, 'Type your email address exactly to confirm.');
  }
  deleteAccountData(uid(req));
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- Status & Sync & Notifications
app.get('/api/status', (req, res) => {
  const u = req.user;
  const s = publicSettings(u.id);
  const readyApps = appsPublic();
  res.json({
    user: publicUser(u),
    update: null,
    updater: null,
    updated: null,
    accounts: ACCOUNTS_ENABLED,
    disk_full: false,
    no_ffmpeg: false,
    links: { repo: 'https://github.com/maruf908548/littlecut', follow: '' },
    ai: usageBrief(u.id),
    unread: unreadNotices(u.id),
    tour: !s.tour_done,
    ask_rating: false,
    youtube: readyApps.youtube.ready,
    connect: { youtube: readyApps.youtube.ready, instagram: readyApps.instagram.ready, tiktok: readyApps.tiktok.ready },
    open: { youtube: readyApps.youtube.open, instagram: readyApps.instagram.open, tiktok: readyApps.tiktok.open },
    max_upload_mb: MAX_UPLOAD_MB,
    upload_part_mb: UPLOAD_PART_MB,
    max_batch: MAX_ACTIVE_JOBS,
    styles: Object.fromEntries(Object.entries(STYLES).map(([k, v]) => [k, v.label])),
    layouts: LAYOUTS,
    speech: {
      en: { label: 'English', size_mb: 480, state: 'ready' },
      ar: { label: 'Arabic', size_mb: 107, state: 'ready' },
    },
    cap_langs: CAP_LANGS,
    waiting_posts: waitingPostsCount(u.id),
    posted_posts: postedPostsCount(u.id),
    release: RELEASE,
  });
});

app.get('/api/sync', (req, res) => {
  const id = uid(req);
  const tok = syncToken(id);
  if (req.query.v && req.query.v === tok) {
    return res.json({ v: tok });
  }
  res.json({
    v: tok,
    jobs: listJobs(id),
    creators: listCreators(id),
    accounts: listAccounts(id),
    ai: usageBrief(id),
    unread: unreadNotices(id),
  });
});

app.get('/api/notifications', (req, res) => res.json(listNotices(uid(req))));
app.post('/api/notifications/read', (req, res) => {
  markNoticesRead(uid(req));
  res.json({ ok: true });
});

app.post('/api/rating', wrap((req, res) => {
  const id = uid(req);
  if (req.body?.skip) {
    saveSettings(id, { rated: true });
    return res.json({ ok: true });
  }
  const out = submitRating(id, req.body?.stars);
  saveSettings(id, { rated: true });
  res.json(out);
}));

app.post('/api/rating/:fid', wrap((req, res) => {
  const ok = submitRatingMore(uid(req), req.params.fid, req.body?.reasons || [], req.body?.text || '');
  res.json({ ok });
}));

app.post('/api/feedback', wrap((req, res) => {
  const out = submitFeedback(uid(req), req.body?.kind, req.body?.message, req.body?.page, req.body?.context);
  res.json(out);
}));

// ---------------------------------------------------------------- Templates & Style Previews
app.get('/api/templates', (req, res) => res.json(allTemplates(uid(req))));

app.post('/api/templates', wrap((req, res) => {
  const id = uid(req);
  const t = addTemplate(id, req.body || {});
  bump(id);
  res.json({ ...allTemplates(id), saved: t.id });
}));

app.put('/api/templates/:tid', wrap((req, res) => {
  const id = uid(req);
  editTemplate(id, req.params.tid, req.body || {});
  bump(id);
  res.json({ ...allTemplates(id), saved: req.params.tid });
}));

app.delete('/api/templates/:tid', wrap((req, res) => {
  const id = uid(req);
  dropTemplate(id, req.params.tid);
  for (const c of listCreators(id)) {
    if (c.template === req.params.tid) updateCreator(id, c.id, { template: '' });
  }
  bump(id);
  res.json(allTemplates(id));
}));

app.post('/api/templates/:tid/default', wrap((req, res) => {
  const id = uid(req);
  setDefaultTemplate(id, req.params.tid);
  bump(id);
  res.json(allTemplates(id));
}));

app.get('/api/templates/sample.:ext', (req, res) => {
  const ext = req.params.ext;
  if (ext === 'mp4') return res.sendFile(path.join(WEB, 'brand', 'demo-clean.mp4'));
  if (ext === 'jpg' || ext === 'blur.jpg') return res.sendFile(path.join(WEB, 'brand', 'demo-clean.jpg'));
  return res.status(404).end();
});

app.post('/api/templates/sample/cam', (req, res) => {
  res.json({ ...allTemplates(uid(req)), found: false });
});

app.get('/api/templates/videos', (req, res) => {
  const id = uid(req);
  const videos = listJobs(id)
    .filter((j) => j.status === 'done')
    .slice(0, 20)
    .map((j) => ({ id: j.id, title: j.title, duration: j.duration }));
  res.json({ videos });
});

app.get('/api/templates/videos/:jid/thumb.jpg', (req, res) => {
  res.sendFile(path.join(WEB, 'brand', 'demo-clean.jpg'));
});

app.post('/api/templates/videos/:jid', (req, res) => {
  res.json(allTemplates(uid(req)));
});

// ---------------------------------------------------------------- Jobs, Uploads & Clips
app.get('/api/preview', wrap(async (req, res) => {
  const url = String(req.query.url || '').trim().slice(0, 500);
  const info = await linkPreview(url);
  res.json(info);
}));

app.get('/api/jobs', (req, res) => res.json(listJobs(uid(req))));

app.get('/api/jobs/:jid', wrap((req, res) => {
  const j = getJob(uid(req), req.params.jid);
  if (!j) throw httpError(404, 'No such video');
  res.json(publicJob(j));
}));

app.post('/api/jobs', wrap(async (req, res) => {
  requireAi();
  const id = uid(req);
  if (busyJobsCount(id) >= MAX_ACTIVE_JOBS) {
    throw httpError(429, `You already have ${MAX_ACTIVE_JOBS} videos in progress. Wait for one to finish.`);
  }
  const url = String(req.body?.url || '').trim().slice(0, 500);
  const prev = await linkPreview(url);
  const creatorId = req.body?.creator ? String(req.body.creator) : null;
  if (creatorId && !getCreator(id, creatorId)) throw httpError(404, 'No such streamer');
  const job = createJob(
    id,
    { type: 'url', url, name: prev.title || url, thumb: prev.thumb || '' },
    req.body?.options || {},
    creatorId,
    'video'
  );
  job.title = prev.title || job.title;
  job.uploader = prev.uploader || job.uploader;
  res.json(publicJob(job));
}));

app.post('/api/upload', upload.single('file'), wrap((req, res) => {
  requireAi();
  const id = uid(req);
  if (busyJobsCount(id) >= MAX_ACTIVE_JOBS) {
    throw httpError(429, `You already have ${MAX_ACTIVE_JOBS} videos in progress. Wait for one to finish.`);
  }
  if (!req.file) throw httpError(400, 'Upload a video file (mp4, mov, mkv or webm).');
  const ext = path.extname(req.file.originalname || 'video.mp4').toLowerCase() || '.mp4';
  if (!VIDEO_TYPES.has(ext)) throw httpError(400, 'Upload a video file (mp4, mov, mkv or webm).');
  let opts = {};
  try {
    opts = JSON.parse(req.body?.options || '{}');
  } catch {}
  const creatorId = req.body?.creator ? String(req.body.creator) : null;
  if (creatorId && !getCreator(id, creatorId)) throw httpError(404, 'No such streamer');
  const filePath = saveUploadedFile(req.file.originalname || 'video.mp4', req.file.buffer);
  const job = createJob(
    id,
    { type: 'file', name: req.file.originalname || 'video.mp4', filePath },
    opts,
    creatorId,
    'video'
  );
  res.json(publicJob(job));
}));

app.post('/api/upload/start', wrap((req, res) => {
  requireAi();
  const id = uid(req);
  if (busyJobsCount(id) >= MAX_ACTIVE_JOBS) {
    throw httpError(429, `You already have ${MAX_ACTIVE_JOBS} videos in progress. Wait for one to finish.`);
  }
  res.json(startUpload(id, req.body || {}));
}));

app.put('/api/upload/:upid/:n', express.raw({ type: '*/*', limit: `${UPLOAD_PART_MB + 2}mb` }), wrap((req, res) => {
  const n = Number(req.params.n);
  res.json(putUploadPart(uid(req), req.params.upid, n, Buffer.isBuffer(req.body) ? req.body : null));
}));

app.post('/api/upload/:upid/finish', wrap((req, res) => {
  res.json(finishUpload(uid(req), req.params.upid));
}));

app.delete('/api/upload/:upid', wrap((req, res) => {
  cancelUpload(uid(req), req.params.upid);
  res.json({ ok: true });
}));

app.post('/api/jobs/:jid/cancel', wrap((req, res) => {
  res.json(cancelJob(uid(req), req.params.jid));
}));

app.post('/api/jobs/:jid/clip-anyway', wrap((req, res) => {
  const j = getJob(uid(req), req.params.jid);
  if (!j) throw httpError(404, 'No such video');
  res.json(publicJob(j));
}));

app.delete('/api/jobs/:jid', wrap((req, res) => {
  deleteJob(uid(req), req.params.jid);
  res.json({ ok: true, kept: Boolean(Number(req.query.keep_clips || 0)) });
}));

app.post('/api/jobs/:jid/clips/:cid/render', wrap((req, res) => {
  res.json(rerenderClip(uid(req), req.params.jid, req.params.cid, req.body || {}));
}));

app.put('/api/jobs/:jid/clips/:cid/text', wrap((req, res) => {
  res.json(updateClipText(uid(req), req.params.jid, req.params.cid, req.body || {}));
}));

app.patch('/api/jobs/:jid/clips/:cid', wrap((req, res) => {
  res.json(updateClipText(uid(req), req.params.jid, req.params.cid, req.body || {}));
}));

app.post('/api/jobs/:jid/clips/:cid/write', wrap(async (req, res) => {
  const id = uid(req);
  const j = getJob(id, req.params.jid);
  const clip = j?.clips.find((c) => c.id === req.params.cid);
  if (!j || !clip) throw httpError(404, 'No such clip');
  const copy = await generatePostText(clip.hook || clip.description || j.title, j.title, j.uploader);
  recordUsage(id, 300, 120, 'write post', j.creator, j.title);
  res.json(copy);
}));

app.post('/api/jobs/:jid/clips/:cid/copy', wrap((req, res) => {
  res.json(copyClip(uid(req), req.params.jid, req.params.cid, req.body || {}));
}));

app.delete('/api/jobs/:jid/clips/:cid', wrap((req, res) => {
  if (!deleteClip(uid(req), req.params.jid, req.params.cid)) {
    throw httpError(404, 'No such clip');
  }
  res.json({ ok: true });
}));

app.post('/api/bulk/delete', wrap((req, res) => {
  const id = uid(req);
  let deleted = 0;
  for (const jid of Array.isArray(req.body?.videos) ? req.body.videos : []) {
    try {
      deleteJob(id, String(jid));
      deleted++;
    } catch {}
  }
  for (const pair of Array.isArray(req.body?.clips) ? req.body.clips : []) {
    if (Array.isArray(pair) && pair.length === 2) {
      if (deleteClip(id, String(pair[0]), String(pair[1]))) deleted++;
    }
  }
  res.json({ ok: true, deleted });
}));

app.get('/api/clips.zip', (req, res) => {
  res.status(501).json({ error: 'Not yet migrated', detail: 'Batch ZIP archive export is not migrated to the web runtime.' });
});

app.get('/media/:jid/:name', (req, res) => {
  const name = req.params.name;
  if (!/^[\w\-]+\.(mp4|jpg)$/.test(name)) return res.status(404).end();
  const j = getJob(uid(req), req.params.jid);
  if (!j) return res.status(404).end();
  const ext = path.extname(name);
  const clip = j.clips.find((c) => c.file === name || c.cover === name);
  if (req.query.download && ext === '.mp4') {
    const safeTitle = String(clip?.title || 'littlecut-clip').replace(/[^\w\s\-]/g, '').trim() || 'littlecut-clip';
    res.attachment(`${safeTitle}.mp4`);
  }
  const realPath = mediaFilePath(j.id, name);
  if (fs.existsSync(realPath)) {
    res.setHeader('Cache-Control', 'private, no-cache');
    return res.sendFile(realPath);
  }
  const styleKey = clip?.template === 'b-hype' ? 'hype' : clip?.template === 'b-bounce' ? 'bounce' : 'clean';
  const sampleName = `demo-${styleKey}${ext}`;
  const fp = path.join(WEB, 'brand', sampleName);
  return res.sendFile(fp);
});

// ---------------------------------------------------------------- Creators & Live & Campaigns
app.get('/api/channel-preview', wrap(async (req, res) => {
  const url = String(req.query.url || '').trim().slice(0, 300);
  res.json(await channelPreview(url));
}));

app.get('/api/creators', (req, res) => res.json(listCreators(uid(req))));

app.post('/api/creators', wrap((req, res) => {
  res.json(createCreator(uid(req), req.body || {}));
}));

app.put('/api/creators/:cid', wrap((req, res) => {
  res.json(updateCreator(uid(req), req.params.cid, req.body || {}));
}));

app.delete('/api/creators/:cid', wrap((req, res) => {
  res.json(deleteCreator(uid(req), req.params.cid, Boolean(Number(req.query.keep_videos || 0))));
}));

app.get('/api/creators/:cid/avatar', (req, res) => {
  res.status(404).end();
});

app.get('/api/creators/:cid/cam-frame.jpg', (req, res) => {
  res.sendFile(path.join(WEB, 'brand', 'demo-clean.jpg'));
});

app.post('/api/creators/:cid/cam/find', wrap((req, res) => {
  const c = getCreator(uid(req), req.params.cid);
  if (!c) throw httpError(404, 'No such streamer');
  res.json({ creator: c, found: false });
}));

app.post('/api/creators/:cid/live', wrap((req, res) => {
  requireAi();
  res.json(startLiveCreator(uid(req), req.params.cid, String(req.body?.channel || '')));
}));

app.post('/api/live/:jid/stop', wrap((req, res) => {
  stopLiveSession(uid(req), req.params.jid, String(req.body?.auto || ''));
  res.json({ ok: true });
}));

app.post('/api/live/:jid/clip', wrap(async (req, res) => {
  await clipLiveNow(uid(req), req.params.jid, req.body?.seconds);
  res.json({ ok: true });
}));

app.get('/api/my-campaigns', (req, res) => {
  const id = uid(req);
  res.json({ campaigns: libAll(id), usage: campaignUsage(id) });
});

app.post('/api/my-campaigns', wrap(async (req, res) => {
  const id = uid(req);
  let entry = req.body || {};
  if (entry.id) {
    const listed = (await listCampaigns()).find((x) => x.id === entry.id);
    if (listed) entry = { id: listed.id, name: listed.title, url: listed.url, rate: listed.rate, brief: listed.about, thumb: listed.thumb };
  }
  const { campaign, tags } = libAdd(id, entry);
  res.json({ creator: null, campaign, campaigns: libAll(id), added_tags: tags, message: 'Campaign added' });
}));

app.put('/api/my-campaigns/:key', wrap((req, res) => {
  const id = uid(req);
  const { campaign, added } = libEdit(id, req.params.key, req.body || {});
  res.json({ creator: null, campaign, campaigns: libAll(id), added_tags: added, message: 'Campaign changed' });
}));

app.delete('/api/my-campaigns/:key', wrap((req, res) => {
  const id = uid(req);
  const campaign = libDrop(id, req.params.key);
  res.json({ campaign, campaigns: libAll(id) });
}));

app.post('/api/my-campaigns/:key/logo', upload.single('file'), wrap((req, res) => {
  const id = uid(req);
  const key = req.params.key;
  if (!getCampaign(id, key)) throw httpError(404, 'No such campaign.');
  if (!req.file) throw httpError(400, 'Upload a PNG, JPG, WebP or GIF picture, or an MP4, MOV or WebM video.');
  const ext = path.extname(req.file.originalname || 'logo.png').toLowerCase();
  if (!LOGO_TYPES.has(ext)) throw httpError(400, 'Upload a PNG, JPG, WebP or GIF picture, or an MP4, MOV or WebM video.');
  const name = `logo-${key}${ext}`;
  setCampaignLogo(id, key, name, { buf: req.file.buffer, ctype: req.file.mimetype || 'image/png', name });
  res.json(getCampaign(id, key));
}));

app.delete('/api/my-campaigns/:key/logo', wrap((req, res) => {
  const id = uid(req);
  setCampaignLogo(id, req.params.key, '');
  res.json(getCampaign(id, req.params.key));
}));

app.get('/api/my-campaigns/:key/logo', (req, res) => {
  const f = getCampaignLogoFile(uid(req), req.params.key);
  if (!f) return res.status(404).end();
  res.type(f.ctype).send(f.buf);
});

app.post('/api/my-campaigns/:key/logo/brand', wrap((req, res) => {
  const c = getCampaign(uid(req), req.params.key);
  if (!c) throw httpError(404, 'No such campaign.');
  res.json(c);
}));

app.post('/api/creators/:cid/campaigns', wrap(async (req, res) => {
  const id = uid(req);
  let entry = req.body || {};
  if (entry.id) {
    const listed = (await listCampaigns()).find((x) => x.id === entry.id);
    if (listed) entry = { id: listed.id, name: listed.title, url: listed.url, rate: listed.rate, brief: listed.about, thumb: listed.thumb };
  }
  const { creator, campaign, tags } = addCreatorCampaign(id, req.params.cid, entry);
  res.json({ creator, campaign, campaigns: libAll(id), added_tags: tags, message: 'Campaign added' });
}));

app.put('/api/creators/:cid/campaigns/:key', wrap((req, res) => {
  const id = uid(req);
  const { creator, campaign, added } = editCreatorCampaign(id, req.params.cid, req.params.key, req.body || {});
  res.json({ creator, campaign, campaigns: libAll(id), added_tags: added, message: 'Campaign changed' });
}));

app.delete('/api/creators/:cid/campaigns/:key', wrap((req, res) => {
  const id = uid(req);
  const { creator, campaign } = dropCreatorCampaign(id, req.params.cid, req.params.key);
  res.json({ creator, campaign, campaigns: libAll(id), added_tags: [], message: 'Campaign removed' });
}));

app.post('/api/creators/:cid/campaigns/:key/logo', upload.single('file'), wrap((req, res) => {
  const id = uid(req);
  const key = req.params.key;
  if (!getCampaign(id, key)) throw httpError(404, 'No such campaign.');
  if (!req.file) throw httpError(400, 'Upload a logo file.');
  const ext = path.extname(req.file.originalname || 'logo.png').toLowerCase();
  if (!LOGO_TYPES.has(ext)) throw httpError(400, 'Unsupported logo file type.');
  const name = `logo-${key}${ext}`;
  setCampaignLogo(id, key, name, { buf: req.file.buffer, ctype: req.file.mimetype || 'image/png', name });
  res.json(getCreator(id, req.params.cid));
}));

app.delete('/api/creators/:cid/campaigns/:key/logo', wrap((req, res) => {
  const id = uid(req);
  setCampaignLogo(id, req.params.key, '');
  res.json(getCreator(id, req.params.cid));
}));

app.get('/api/creators/:cid/campaigns/:key/logo', (req, res) => {
  const f = getCampaignLogoFile(uid(req), req.params.key);
  if (!f) return res.status(404).end();
  res.type(f.ctype).send(f.buf);
});

app.post('/api/creators/:cid/campaigns/:key/logo/brand', wrap((req, res) => {
  const c = getCreator(uid(req), req.params.cid);
  if (!c) throw httpError(404, 'No such streamer');
  res.json(c);
}));

// ---------------------------------------------------------------- Discover
app.get('/api/discover/img', wrap(async (req, res) => {
  const got = await proxyImage(String(req.query.u || ''));
  if (!got) return res.status(404).end();
  res.setHeader('Cache-Control', 'public, max-age=600');
  res.type(got.ctype).send(got.buf);
}));

app.get('/api/discover/live', wrap(async (req, res) => {
  const rows = await topLive(String(req.query.lang || 'en'), String(req.query.kind || 'gaming'));
  res.json({ rows, at: Date.now() / 1000 });
}));

app.get('/api/discover/gta', wrap(async (req, res) => {
  const rows = await gameLive();
  res.json({ rows, at: Date.now() / 1000 });
}));

app.get('/api/discover/famous', wrap(async (req, res) => {
  const rows = await famous();
  res.json({ rows, at: Date.now() / 1000 });
}));

app.get('/api/discover/search', wrap(async (req, res) => {
  const rows = await searchStreamers(String(req.query.q || ''));
  res.json({ rows });
}));

app.post('/api/discover/follow', wrap((req, res) => {
  const id = uid(req);
  const onlyAdd = req.body?.record === false;
  const name = String(req.body?.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const raw = req.body?.channels;
  if (!name || !raw || typeof raw !== 'object') throw httpError(400, 'Pick a streamer first.');
  const channels = {};
  for (const [k, v] of Object.entries(raw)) {
    if (PLATFORMS.includes(k) && String(v || '').trim()) {
      channels[k] = String(v).trim().slice(0, 300);
    }
  }
  if (!Object.keys(channels).length) throw httpError(400, 'Pick a streamer first.');
  const existing = listCreators(id).find((c) => Object.values(c.channels || {}).some((u) => Object.values(channels).includes(u)));
  const creator = existing
    ? updateCreator(id, existing.id, onlyAdd ? { channels } : { channels, auto_watch: true })
    : createCreator(id, { name, channels, auto_watch: !onlyAdd });
  res.json({ creator, existed: Boolean(existing), recording: false, waiting_for: '' });
}));

app.get('/api/campaigns', wrap(async (req, res) => {
  const rows = await listCampaigns();
  res.json({ rows, at: Date.now() / 1000, source: 'Content Rewards', source_url: 'https://contentrewards.com/c/discover/clipping' });
}));

app.get('/api/campaigns/:camp', wrap(async (req, res) => {
  const rows = await listCampaigns();
  const c = rows.find((r) => r.id === req.params.camp);
  if (!c) throw httpError(404, 'Campaign not found.');
  res.json({ id: c.id, title: c.title, brief: c.about, payouts: [], rules: 0, requirements: 0, files: 0, approval: c.apply, url: c.url, source: 'Content Rewards' });
}));

// ---------------------------------------------------------------- AI, Speech, Usage, Settings, Schedule
app.get('/api/usage', (req, res) => res.json(usageSummary(uid(req))));

app.get('/api/ai', (req, res) => {
  requireAdmin(req);
  res.json(publicAi());
});

app.put('/api/ai', wrap((req, res) => {
  requireAdmin(req);
  const k = req.body?.key;
  const keyArg = k === null || k === undefined || (typeof k === 'string' && !k.trim() && !req.body?.remove_key) ? null : String(k);
  const out = saveAi(req.body?.provider, req.body?.models, req.body?.base_url || '', keyArg);
  bump(uid(req));
  res.json(out);
}));

app.delete('/api/ai/key', (req, res) => {
  requireAdmin(req);
  const out = removeAiKey();
  bump(uid(req));
  res.json(out);
});

app.post('/api/ai/models', wrap(async (req, res) => {
  requireAdmin(req);
  const models = await listAiModels(req.body?.provider, req.body?.base_url, req.body?.key);
  res.json({ models });
}));

app.post('/api/ai/test', wrap(async (req, res) => {
  requireAdmin(req);
  res.json(await testAi());
}));

app.get('/api/speech', (req, res) => {
  requireAdmin(req);
  res.json(speechList());
});

app.post('/api/speech/:lang', wrap((req, res) => {
  requireAdmin(req);
  res.json(speechDownload(req.params.lang));
}));

app.delete('/api/speech/:lang', wrap((req, res) => {
  requireAdmin(req);
  res.json(speechRemove(req.params.lang));
}));

app.get('/api/overview', (req, res) => res.json(getOverview(uid(req))));
app.get('/api/settings', (req, res) => res.json(publicSettings(uid(req))));
app.put('/api/settings', wrap((req, res) => res.json(saveSettings(uid(req), req.body || {}))));
app.get('/api/accounts', (req, res) => res.json(listAccounts(uid(req))));
app.delete('/api/accounts/:aid', (req, res) => {
  removeAccount(uid(req), req.params.aid);
  res.json({ ok: true });
});

app.get('/api/apps', (req, res) => {
  requireAdmin(req);
  res.json(appsPublic());
});

app.put('/api/apps', wrap((req, res) => {
  requireAdmin(req);
  res.json(saveApp(String(req.body?.platform || ''), req.body?.client_id, req.body?.client_secret, req.body?.config_id, req.body?.open));
}));

app.get('/api/storage', (req, res) => {
  requireAdmin(req);
  res.json({ path: './data', drive: '/', free_gb: 50.0, total_gb: 100.0, used_gb: 0.1, min_free_gb: 2, full: false, fixed: true, pending: '', local: false });
});

app.put('/api/storage', (req, res) => {
  requireAdmin(req);
  res.json({ path: './data', drive: '/', free_gb: 50.0, total_gb: 100.0, used_gb: 0.1, min_free_gb: 2, full: false, fixed: true, pending: '', local: false });
});

app.get('/api/update', (req, res) => {
  requireAdmin(req);
  res.json({ can: false, found: null, auto: false, doing: false });
});

app.put('/api/update/auto', (req, res) => {
  requireAdmin(req);
  res.json({ can: false, found: null, auto: false, doing: false });
});

app.post('/api/posts', wrap((req, res) => {
  res.json(enqueuePosts(uid(req), req.body || {}));
}));

app.get('/api/schedule', wrap((req, res) => {
  res.json(getSchedule(uid(req), req.query.start, req.query.end));
}));

app.post('/api/posts/:pid/move', wrap((req, res) => {
  res.json(postAction(uid(req), req.params.pid, 'move', req.body || {}));
}));

app.post('/api/posts/:pid/:action', wrap((req, res) => {
  postAction(uid(req), req.params.pid, req.params.action);
  res.json({ ok: true });
}));

app.post('/api/alerts/test', (req, res) => {
  const s = publicSettings(uid(req));
  if (!s.discord_webhook && !s.telegram_token) {
    return res.status(400).json({ detail: 'Save a Discord webhook or Telegram details first.' });
  }
  res.json({ ok: true });
});

// ---------------------------------------------------------------- Admin
app.get('/api/admin/overview', (req, res) => {
  requireAdmin(req);
  res.json(adminOverview());
});

app.get('/api/admin/users', (req, res) => {
  requireAdmin(req);
  res.json(adminUserList(req.query.q, req.query.show, req.query.sort, req.query.page));
});

app.get('/api/admin/feedback', (req, res) => {
  requireAdmin(req);
  res.json(adminFeedbackList(String(req.query.status || '')));
});

// ---------------------------------------------------------------- Unmigrated Desktop/OS/OAuth Features
app.all(['/api/app/shortcut', '/api/app/quit', '/api/storage/open', '/api/storage/pick', '/api/update/install', '/oauth/:platform/*splat'], (req, res) => {
  res.status(501).json({ error: 'Not yet migrated', detail: 'Desktop OS and third-party OAuth redirects are not migrated in this web runtime.' });
});

// Error fallback
app.use((err, req, res, _next) => {
  handleError(res, err);
});

app.listen(PORT, HOST, () => {
  console.log(`LittleCut server listening on http://${HOST}:${PORT}`);
});
