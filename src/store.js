import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BUILTIN,
  DEFAULT_ID,
  LAYOUTS,
  STYLES,
  cleanCam,
  pickTemplate,
} from './templates.js';
import { aiLabel, aiProblem, aiReady, currentAi, generateClipsPlan, generatePostText } from './ai.js';
import { channelPreview } from './discover.js';
import { downloadYoutubeThumbnail, extractYoutubeId, fetchYoutubeInfo } from './youtube.js';
import { extractThumbnail, probeVideo, renderClipMedia } from './render.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = path.resolve(process.env.LITTLECUT_DATA || path.join(ROOT, 'data'));
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

export function jobMediaDir(jid) {
  return path.join(MEDIA_DIR, String(jid || '').replace(/[^\w\-]/g, ''));
}

export function mediaFilePath(jid, name) {
  return path.join(jobMediaDir(jid), path.basename(String(name || '')));
}

export const ACCOUNTS_ENABLED = ['1', 'true', 'yes', 'on'].includes(String(process.env.LITTLECUT_ACCOUNTS || '').trim().toLowerCase());
export const VERIFY_EMAIL = ['1', 'true', 'yes', 'on'].includes(String(process.env.LITTLECUT_VERIFY_EMAIL || '').trim().toLowerCase());
export const MAX_UPLOAD_MB = Math.max(50, Math.min(20000, Number(process.env.LITTLECUT_MAX_UPLOAD_MB || 2000) || 2000));
export const UPLOAD_PART_MB = 20;
export const MAX_ACTIVE_JOBS = Math.max(1, Math.min(20, Number(process.env.LITTLECUT_MAX_JOBS || 5) || 5));
export const MAX_CREATORS = Math.max(1, Math.min(200, Number(process.env.LITTLECUT_MAX_CREATORS || 40) || 40));
export const PUBLIC_URL = String(process.env.LITTLECUT_PUBLIC_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
export const CONTACT_EMAIL = String(process.env.LITTLECUT_CONTACT_EMAIL || '').trim();
export const LEGAL_NAME = String(process.env.LITTLECUT_LEGAL_NAME || '').trim();
export const LEGAL_COUNTRY = String(process.env.LITTLECUT_LEGAL_COUNTRY || '').trim();
export const RELEASE = '2026-11-26';

export const CAP_LANGS = {
  rom: 'Hinglish (Roman Urdu / Hindi)',
  en: 'English',
  ur: 'Urdu',
  hi: 'Hindi',
  es: 'Spanish',
  pt: 'Portuguese',
  fr: 'French',
  de: 'German',
  it: 'Italian',
  id: 'Indonesian',
  tr: 'Turkish',
};

export const SPEECH_MODELS = {
  en: ['English', 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8', 480, 'Parakeet TDT 0.6b v2 by NVIDIA (CC-BY-4.0)'],
  ar: ['Arabic', 'sherpa-onnx-nemo-fast-conformer-ctc-be-de-en-es-fr-hr-it-pl-ru-uk-20k', 107, 'FastConformer Arabic by NVIDIA (CC-BY-4.0)'],
};

export const PLATFORM_NAMES = { youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok' };
export const PLATFORMS = ['youtube', 'twitch', 'kick'];
export const LOGO_POS = new Set(['tl', 'tc', 'tr', 'bl', 'bc', 'br', 'full']);
export const LOGO_TYPES = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.mov', '.webm']);
const COLORS = 12;

export const LOCAL_USER = {
  id: 'u_local',
  email: 'you@localhost',
  name: 'You',
  is_admin: true,
  disabled: false,
  google_sub: '',
  verified: true,
  created_at: Date.now() / 1000,
  last_seen: Date.now() / 1000,
};

const BOOT = crypto.randomBytes(4).toString('hex');

// In-memory state stores
const users = new Map([[LOCAL_USER.id, { ...LOCAL_USER, password_hash: '' }]]);
const sessions = new Map(); // token -> { user_id, expires_at }
const resetTokens = new Map(); // token -> { user_id, expires_at }
const verifyTokens = new Map(); // token -> { user_id, expires_at }

const userVersions = new Map(); // uid -> number
const settingsMap = new Map(); // uid -> settings obj
const accountsMap = new Map(); // uid -> array of connected social accounts
const noticesMap = new Map(); // uid -> array of notification objects
const creatorsMap = new Map(); // uid -> Map<cid, creator>
const myCampaignsMap = new Map(); // uid -> array of campaign objects
const campaignLogos = new Map(); // `${uid}:${key}` -> { buf, ctype, name }
const jobsMap = new Map(); // uid -> Map<jid, job>
const uploadsMap = new Map(); // upid -> upload meta + parts Buffer Map
const postsList = []; // all scheduled/posted/cancelled posts across users
const usageList = []; // all AI usage log rows
const feedbackList = []; // { id, user_id, t, kind, message, page, context, status, updated_at }
const adminLogs = []; // { t, admin_id, action, target_id, detail }
const appsConfig = new Map(); // platform -> { id, secret, config, open }
const speechDownloaded = new Set(['en']);

let feedbackSeq = 1;
let noticeSeq = 1;

export function bump(uid = LOCAL_USER.id) {
  userVersions.set(uid, (userVersions.get(uid) || 1) + 1);
}

export function syncToken(uid = LOCAL_USER.id) {
  return `${BOOT}.${userVersions.get(uid) || 1}.0`;
}

function nowSec() {
  return Date.now() / 1000;
}

function dayStr(t = nowSec()) {
  const d = new Date(t * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${da}`;
}

export function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

// ------------------------------------------------------------------ Auth & Users
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, keyHex] = String(stored || '').split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  return derived.length === keyBuf.length && crypto.timingSafeEqual(derived, keyBuf);
}

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.is_admin ? 'admin' : 'user',
    is_admin: Boolean(u.is_admin),
    verified: VERIFY_EMAIL ? Boolean(u.verified || u.is_admin) : true,
    google: Boolean(u.google_sub),
    photo: '',
  };
}

export function userFromCookie(token) {
  if (!ACCOUNTS_ENABLED) return LOCAL_USER;
  if (!token) return null;
  const s = sessions.get(token);
  if (!s || s.expires_at < nowSec()) {
    if (s) sessions.delete(token);
    return null;
  }
  const u = users.get(s.user_id);
  if (!u || u.disabled) return null;
  u.last_seen = nowSec();
  return u;
}

export function getUserById(uid) {
  return users.get(uid) || null;
}

export function signupUser(email, password, name) {
  const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 254);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw httpError(400, 'Enter a valid email address.');
  }
  if (String(password || '').length < 8) {
    throw httpError(400, 'Use at least 8 characters for the password.');
  }
  for (const u of users.values()) {
    if (u.id !== LOCAL_USER.id && u.email === cleanEmail) {
      throw httpError(400, 'There is already an account with that email.');
    }
  }
  const realCount = [...users.values()].filter((u) => u.id !== LOCAL_USER.id).length;
  const isFirst = realCount === 0;
  const id = 'u_' + crypto.randomBytes(6).toString('hex');
  const user = {
    id,
    email: cleanEmail,
    name: String(name || cleanEmail.split('@')[0]).trim().slice(0, 80) || 'User',
    is_admin: isFirst,
    disabled: false,
    google_sub: '',
    verified: !VERIFY_EMAIL || isFirst,
    password_hash: hashPassword(password),
    created_at: nowSec(),
    last_seen: nowSec(),
  };
  users.set(id, user);
  return { user, first: isFirst };
}

export function loginUser(email, password) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const user = [...users.values()].find((u) => u.id !== LOCAL_USER.id && u.email === cleanEmail);
  if (!user || !verifyPassword(String(password || ''), user.password_hash)) {
    throw httpError(400, 'Wrong email or password.');
  }
  if (user.disabled) {
    throw httpError(403, 'This account is turned off.');
  }
  user.last_seen = nowSec();
  return user;
}

export function startSession(uid) {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, { user_id: uid, expires_at: nowSec() + 30 * 86400 });
  return token;
}

export function endSession(token) {
  if (token) sessions.delete(token);
}

export function changePassword(uid, currentPw, newPw, keepToken = '') {
  const u = users.get(uid);
  if (!u) throw httpError(401, 'Please sign in.');
  if (u.password_hash && !verifyPassword(String(currentPw || ''), u.password_hash)) {
    throw httpError(400, 'Your current password is wrong.');
  }
  if (String(newPw || '').length < 8) {
    throw httpError(400, 'Use at least 8 characters for the new password.');
  }
  u.password_hash = hashPassword(newPw);
  for (const [tok, s] of sessions.entries()) {
    if (s.user_id === uid && tok !== keepToken) sessions.delete(tok);
  }
}

export function createResetToken(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const u = [...users.values()].find((x) => x.id !== LOCAL_USER.id && x.email === cleanEmail);
  if (!u) return null;
  const tok = crypto.randomBytes(20).toString('hex');
  resetTokens.set(tok, { user_id: u.id, expires_at: nowSec() + 3600 });
  return tok;
}

export function resetPassword(token, newPw) {
  const rec = resetTokens.get(token);
  if (!rec || rec.expires_at < nowSec()) {
    throw httpError(400, 'This reset link has expired. Ask for a new one.');
  }
  if (String(newPw || '').length < 8) {
    throw httpError(400, 'Use at least 8 characters for the new password.');
  }
  const u = users.get(rec.user_id);
  if (!u) throw httpError(400, 'Account not found.');
  u.password_hash = hashPassword(newPw);
  resetTokens.delete(token);
  return u;
}

export function verifyEmailToken(token) {
  const rec = verifyTokens.get(token);
  if (!rec || rec.expires_at < nowSec()) {
    throw httpError(400, 'This verification link has expired.');
  }
  const u = users.get(rec.user_id);
  if (u) u.verified = true;
  verifyTokens.delete(token);
}

export function deleteAccountData(uid) {
  if (!ACCOUNTS_ENABLED || uid === LOCAL_USER.id) {
    throw httpError(409, 'This local account cannot be deleted.');
  }
  for (const j of listJobs(uid)) {
    if (j.status === 'running' || j.status === 'live') {
      throw httpError(409, 'Stop active videos and recordings before deleting this account.');
    }
  }
  users.delete(uid);
  for (const [t, s] of sessions.entries()) {
    if (s.user_id === uid) sessions.delete(t);
  }
  creatorsMap.delete(uid);
  myCampaignsMap.delete(uid);
  jobsMap.delete(uid);
  settingsMap.delete(uid);
  accountsMap.delete(uid);
  noticesMap.delete(uid);
  for (let i = postsList.length - 1; i >= 0; i--) {
    if (postsList[i].user === uid) postsList.splice(i, 1);
  }
}

// ------------------------------------------------------------------ Settings & Connected Accounts
const SETTING_DEFAULTS = {
  discord_webhook: '',
  telegram_token: '',
  telegram_chat: '',
  paused: false,
  digest_hour: 8,
  last_digest: '',
  tour_done: false,
  os_seen: false,
  rated: false,
  day_limit: 3,
  plans: {},
  yt_cookies: '',
};

export function getSettings(uid = LOCAL_USER.id) {
  if (!settingsMap.has(uid)) {
    settingsMap.set(uid, structuredClone(SETTING_DEFAULTS));
  }
  return settingsMap.get(uid);
}

export function publicSettings(uid = LOCAL_USER.id) {
  const s = getSettings(uid);
  return {
    ...s,
    discord_webhook: Boolean(s.discord_webhook),
    telegram_token: Boolean(s.telegram_token),
    yt_cookies: Boolean(s.yt_cookies),
  };
}

export function saveSettings(uid = LOCAL_USER.id, body = {}) {
  const s = getSettings(uid);
  for (const [k, raw] of Object.entries(body || {})) {
    if (!(k in SETTING_DEFAULTS)) continue;
    if (k === 'paused' || k === 'tour_done' || k === 'os_seen' || k === 'rated') {
      s[k] = Boolean(raw);
    } else if (k === 'digest_hour') {
      const n = Number(raw);
      if (Number.isFinite(n)) s[k] = Math.max(0, Math.min(23, Math.round(n)));
    } else if (k === 'day_limit') {
      const n = Number(raw);
      if (Number.isFinite(n)) s[k] = Math.max(1, Math.min(20, Math.round(n)));
    } else if (k === 'plans') {
      if (raw && typeof raw === 'object') s.plans = structuredClone(raw);
    } else if (k === 'yt_cookies') {
      s.yt_cookies = String(raw || '').trim().slice(0, 16000);
    } else {
      const v = String(raw || '').trim().slice(0, 300);
      if (k === 'discord_webhook' && v && !v.startsWith('https://discord.com/api/webhooks/')) {
        throw httpError(400, "That doesn't look like a Discord webhook link.");
      }
      if ((k === 'discord_webhook' || k === 'telegram_token') && v === '') continue;
      s[k] = v;
    }
  }
  bump(uid);
  return publicSettings(uid);
}

export function listAccounts(uid = LOCAL_USER.id) {
  return (accountsMap.get(uid) || []).map((a) => ({
    id: a.id,
    platform: a.platform,
    label: PLATFORM_NAMES[a.platform] || a.platform,
    name: a.name,
    added: a.added,
    detail: a.detail || '',
  }));
}

export function getAccount(uid = LOCAL_USER.id, aid) {
  return (accountsMap.get(uid) || []).find((a) => a.id === aid) || null;
}

export function removeAccount(uid = LOCAL_USER.id, aid) {
  const cur = accountsMap.get(uid) || [];
  accountsMap.set(uid, cur.filter((a) => a.id !== aid));
  bump(uid);
}

export function appsPublic() {
  const platforms = {
    youtube: ['Client ID', 'Client secret', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    instagram: ['Instagram app ID', 'Instagram app secret', 'LITTLECUT_IG_APP_ID', 'LITTLECUT_IG_APP_SECRET'],
    tiktok: ['Client key', 'Client secret', 'LITTLECUT_TIKTOK_CLIENT_KEY', 'LITTLECUT_TIKTOK_CLIENT_SECRET'],
  };
  const out = {};
  for (const [plat, [idLabel, secretLabel, idEnv, secEnv]] of Object.entries(platforms)) {
    const saved = appsConfig.get(plat) || {};
    const cid = saved.id || String(process.env[idEnv] || '').trim();
    const secret = saved.secret || String(process.env[secEnv] || '').trim();
    out[plat] = {
      ready: Boolean(cid && secret),
      id_label: idLabel,
      secret_label: secretLabel,
      id_hint: cid.length > 10 ? cid.slice(0, 6) + '…' : cid,
      redirect: `${PUBLIC_URL}/oauth/${plat}/callback`,
      https: PUBLIC_URL.startsWith('https://'),
      from_dashboard: Boolean(saved.id),
      open: saved.open === undefined ? true : Boolean(saved.open),
    };
  }
  const igCfg = String((appsConfig.get('instagram') || {}).config || process.env.LITTLECUT_IG_CONFIG_ID || '').trim();
  out.instagram.config_label = 'Login configuration ID (Facebook login, newer Meta apps)';
  out.instagram.facebook = Boolean(igCfg);
  out.instagram.config_hint = igCfg.length > 10 ? igCfg.slice(0, 6) + '…' : igCfg;
  return out;
}

export function saveApp(platform, clientId, clientSecret, configId, openFlag) {
  if (!PLATFORM_NAMES[platform]) throw httpError(400, 'Unknown platform.');
  const cur = appsConfig.get(platform) || { open: true };
  if (clientId !== null && clientId !== undefined) cur.id = String(clientId).trim();
  if (clientSecret !== null && clientSecret !== undefined && String(clientSecret).trim()) {
    cur.secret = String(clientSecret).trim();
  }
  if (configId !== null && configId !== undefined) cur.config = String(configId).trim();
  if (typeof openFlag === 'boolean') cur.open = openFlag;
  appsConfig.set(platform, cur);
  return appsPublic();
}

// ------------------------------------------------------------------ Notifications & Usage & Feedback
export function addNotice(uid, kind, title, body = '', link = '') {
  if (!uid) return;
  const list = noticesMap.get(uid) || [];
  list.unshift({
    id: noticeSeq++,
    t: nowSec(),
    kind: String(kind || 'info').slice(0, 20),
    title: String(title || '').slice(0, 160),
    body: String(body || '').slice(0, 400),
    link: String(link || '').slice(0, 200),
    read: false,
  });
  noticesMap.set(uid, list.slice(0, 100));
  bump(uid);
}

export function listNotices(uid = LOCAL_USER.id) {
  const items = (noticesMap.get(uid) || []).slice(0, 40);
  const unread = items.filter((n) => !n.read).length;
  return { unread, items };
}

export function unreadNotices(uid = LOCAL_USER.id) {
  return (noticesMap.get(uid) || []).filter((n) => !n.read).length;
}

export function markNoticesRead(uid = LOCAL_USER.id) {
  for (const n of noticesMap.get(uid) || []) n.read = true;
  bump(uid);
}

export function recordUsage(uid, tokensIn, tokensOut, purpose, creator = null, place = '') {
  if (!uid) return;
  usageList.unshift({
    user_id: uid,
    t: nowSec(),
    tokens_in: Math.max(0, Math.round(tokensIn || 0)),
    tokens_out: Math.max(0, Math.round(tokensOut || 0)),
    purpose: String(purpose || '').slice(0, 60),
    creator: creator || null,
    place: String(place || '').slice(0, 200),
  });
  if (usageList.length > 5000) usageList.length = 5000;
  bump(uid);
}

export function usageBrief(uid = LOCAL_USER.id) {
  const c = currentAi();
  const today = dayStr();
  let todayCalls = 0;
  let todayTokens = 0;
  for (const r of usageList) {
    if (r.user_id === uid && dayStr(r.t) === today) {
      todayCalls++;
      todayTokens += r.tokens_in + r.tokens_out;
    }
  }
  return {
    ready: aiReady(),
    provider: aiLabel(),
    model: c.models[0] || '',
    today_calls: todayCalls,
    today_tokens: todayTokens,
    problem: aiProblem(),
  };
}

export function usageSummary(uid = LOCAL_USER.id) {
  const creatorNames = new Map(listCreators(uid).map((c) => [c.id, c.name]));
  const mine = usageList.filter((r) => r.user_id === uid);
  const byPurposeMap = new Map();
  const byCreatorMap = new Map();
  const days = Array.from({ length: 30 }, (_, idx) => dayStr(nowSec() - 86400 * (29 - idx)));
  const dailyMap = new Map(days.map((d) => [d, { tokens: 0, calls: 0 }]));
  let tokensTotal = 0;
  for (const r of mine) {
    const tok = r.tokens_in + r.tokens_out;
    tokensTotal += tok;
    const p = byPurposeMap.get(r.purpose) || [r.purpose, 0, 0];
    p[1] += tok;
    p[2] += 1;
    byPurposeMap.set(r.purpose, p);

    const cname = r.creator ? creatorNames.get(r.creator) || 'No creator' : 'No creator';
    const cr = byCreatorMap.get(cname) || [cname, 0, 0];
    cr[1] += tok;
    cr[2] += 1;
    byCreatorMap.set(cname, cr);

    const d = dayStr(r.t);
    if (dailyMap.has(d)) {
      const slot = dailyMap.get(d);
      slot.tokens += tok;
      slot.calls += 1;
    }
  }
  return {
    ...usageBrief(uid),
    calls_total: mine.length,
    tokens_total: tokensTotal,
    daily: days.map((day) => ({ day, ...dailyMap.get(day) })),
    by_purpose: [...byPurposeMap.values()].sort((a, b) => b[1] - a[1]),
    by_creator: [...byCreatorMap.values()].sort((a, b) => b[1] - a[1]),
    recent: mine.slice(0, 60).map((r) => ({
      t: r.t,
      tokens: r.tokens_in + r.tokens_out,
      purpose: r.purpose,
      where: r.place,
      creator_name: r.creator ? creatorNames.get(r.creator) || '' : '',
    })),
  };
}

export function submitFeedback(uid, kind, message, page = '', context = '') {
  const cleanMsg = String(message || '').trim();
  if (cleanMsg.length < 3) throw httpError(400, 'Write a few words so we know what you mean.');
  if (cleanMsg.length > 4000) throw httpError(400, "That's a bit long. Keep it under 4,000 characters.");
  const item = {
    id: feedbackSeq++,
    user_id: uid,
    t: nowSec(),
    kind: ['bug', 'idea', 'other', 'rating'].includes(kind) ? kind : 'other',
    message: cleanMsg,
    page: String(page || '').slice(0, 200),
    context: String(context || '').slice(0, 1000),
    status: 'new',
    updated_at: nowSec(),
  };
  feedbackList.unshift(item);
  return { id: item.id };
}

export function submitRating(uid, stars) {
  const n = Math.round(Number(stars));
  if (!Number.isFinite(n) || n < 1 || n > 5) throw httpError(400, 'Pick from 1 to 5 stars.');
  return submitFeedback(uid, 'rating', `${'★'.repeat(n)}${'☆'.repeat(5 - n)} ${n}/5`, 'rating pop-up');
}

export function submitRatingMore(uid, fid, reasons = [], text = '') {
  const row = feedbackList.find((x) => x.id === Number(fid) && x.user_id === uid && x.kind === 'rating');
  if (!row) throw httpError(400, 'That rating could not be found.');
  const picked = (Array.isArray(reasons) ? reasons : []).slice(0, 10).map((r) => String(r));
  const clean = String(text || '').trim().slice(0, 2000);
  if (!picked.length && !clean) return false;
  const firstLine = row.message.split('\n')[0];
  row.message = firstLine + (picked.length ? '\nReasons: ' + picked.join(', ') : '') + (clean ? '\n' + clean : '');
  row.status = 'new';
  row.updated_at = nowSec();
  return true;
}

// ------------------------------------------------------------------ Campaigns & Creators
const CREATOR_DEFAULTS = {
  name: '',
  channel: '',
  style: 'bounce',
  layout: 'blur',
  captions: true,
  min_len: 15,
  max_len: 60,
  max_clips: 6,
  min_score: 80,
  auto_watch: false,
  buffer_min: 20,
  live_per_hour: 4,
  ai_every_min: 3,
  ai_only_on_spike: true,
  auto_jump_pct: 60,
  decide_mode: 'both',
  must_clip_min: 0,
  min_gap_min: 2,
  game: '',
  hook_text: '',
  description_text: '',
  trigger_words: 'clip that, clip it',
  autopost: false,
  accounts: [],
  post_min_score: 75,
  post_gap_min: 45,
  daily_cap: 6,
  privacy: 'public',
  post_footer: '',
  rate_per_1k: 0.0,
  channels: {},
  lang: 'en',
  campaigns: [],
  campaign_keys: [],
  campaign_use: '',
  campaign_name: '',
  campaign_url: '',
  template: '',
  cam: null,
  cam_auto: false,
  cam_none: false,
  cap_lang: '',
  quality: 720,
  profiles: {},
};

export function platformKey(rawUrl) {
  try {
    const h = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`).hostname.toLowerCase();
    if (h.includes('youtube') || h === 'youtu.be') return 'youtube';
    if (h.includes('twitch')) return 'twitch';
    if (h.includes('kick')) return 'kick';
  } catch {}
  return '';
}

export function cleanHook(v) {
  return String(v || '').replace(/\s+/g, ' ').trim().slice(0, 60);
}

export function cleanDescription(v) {
  return String(v || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim().slice(0, 2000);
}

function briefTags(text) {
  const tags = [];
  const seen = new Set();
  const re = /(?:^|[\s,(])#([A-Za-z][A-Za-z0-9_]{1,29})/g;
  let m;
  while ((m = re.exec(String(text || ''))) !== null) {
    const t = m[1].toLowerCase();
    if (!seen.has(t)) {
      seen.add(t);
      tags.push(t);
    }
    if (tags.length >= 12) break;
  }
  return tags;
}

function tagList(raw) {
  const arr = Array.isArray(raw) ? raw : String(raw || '').split(/[\s,]+/);
  const out = [];
  const seen = new Set();
  for (const x of arr) {
    const t = String(x || '').replace(/^#+/, '').replace(/[^\w]/g, '').toLowerCase().slice(0, 30);
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
    if (out.length >= 12) break;
  }
  return out;
}

function normalizeCampaign(e = {}, base = CREATOR_DEFAULTS) {
  const name = String(e.name || e.title || '').trim().slice(0, 100);
  if (!name) return null;
  const key = /^[a-z0-9]{8}$/.test(String(e.key || '')) ? String(e.key) : crypto.randomBytes(4).toString('hex');
  const rateNum = Number(e.rate || 0);
  const brief = String(e.brief || '').trim().slice(0, 4000);
  const rawTags = e.hashtags ?? e.tags;
  const hashtags = rawTags === undefined || rawTags === null ? briefTags(brief) : tagList(rawTags);
  const rulesIn = e.rules && typeof e.rules === 'object' ? e.rules : {};
  const rules = {
    min_len: Math.max(5, Math.min(120, Math.round(Number(rulesIn.min_len ?? base.min_len) || 15))),
    max_len: Math.max(10, Math.min(180, Math.round(Number(rulesIn.max_len ?? base.max_len) || 60))),
    max_clips: Math.max(1, Math.min(20, Math.round(Number(rulesIn.max_clips ?? base.max_clips) || 6))),
    min_score: Math.max(0, Math.min(100, Math.round(Number(rulesIn.min_score ?? base.min_score) || 80))),
    layout: LAYOUTS.includes(rulesIn.layout) ? rulesIn.layout : base.layout || 'blur',
    style: STYLES[rulesIn.style] ? rulesIn.style : base.style || 'bounce',
    focus: String(rulesIn.focus || '').trim().slice(0, 300),
    hook_text: cleanHook(rulesIn.hook_text ?? ''),
    description_text: cleanDescription(rulesIn.description_text ?? ''),
  };
  const ap = e.autopost && typeof e.autopost === 'object' ? e.autopost : {};
  const accs = Array.isArray(ap.accounts) ? ap.accounts.map((x) => String(x).slice(0, 40)).slice(0, 20) : [];
  return {
    key,
    id: String(e.id || '').trim().slice(0, 60),
    name,
    url: /^https?:\/\/\S+/.test(String(e.url || '').trim()) ? String(e.url).trim().slice(0, 300) : '',
    rate: Number.isFinite(rateNum) ? Math.max(0, Math.min(1000, Math.round(rateNum * 100) / 100)) : 0,
    brief,
    thumb: String(e.thumb || '').slice(0, 400),
    hashtags,
    color: Number.isInteger(e.color) && e.color >= 0 && e.color < COLORS ? e.color : -1,
    logo: String(e.logo || '').slice(0, 60),
    logo_pos: LOGO_POS.has(e.logo_pos) ? e.logo_pos : 'tl',
    logo_size: ['s', 'm', 'l'].includes(e.logo_size) ? e.logo_size : 'm',
    overlay_text: String(e.overlay_text || '').trim().slice(0, 60),
    rules,
    autopost: {
      on: Boolean(ap.on && accs.length),
      accounts: accs,
      min_score: Math.max(0, Math.min(100, Math.round(Number(ap.min_score ?? 70) || 70))),
      gap_min: Math.max(0, Math.min(10080, Math.round(Number(ap.gap_min ?? 300) || 300))),
      cap: Math.max(1, Math.min(50, Math.round(Number(ap.cap ?? 6) || 6))),
    },
    ready: e.ready === undefined ? true : Boolean(e.ready),
  };
}

function myCamps(uid = LOCAL_USER.id) {
  if (!myCampaignsMap.has(uid)) myCampaignsMap.set(uid, []);
  return myCampaignsMap.get(uid);
}

function assignCampaignColors(list) {
  const used = new Set(list.filter((c) => c.color >= 0).map((c) => c.color));
  list.forEach((c, idx) => {
    if (c.color < 0) {
      let picked = idx % COLORS;
      for (let i = 0; i < COLORS; i++) {
        if (!used.has(i)) {
          picked = i;
          used.add(i);
          break;
        }
      }
      c.color = picked;
    }
  });
}

export function libAll(uid = LOCAL_USER.id) {
  return structuredClone(myCamps(uid));
}

export function getCampaign(uid = LOCAL_USER.id, key) {
  if (!key) return null;
  const found = myCamps(uid).find((e) => e.key === key);
  return found ? structuredClone(found) : null;
}

export function libAdd(uid = LOCAL_USER.id, entry = {}) {
  const list = myCamps(uid);
  if (list.length >= 40) throw httpError(400, 'You can keep up to 40 campaigns. Remove one to make room.');
  const existing = entry.id ? list.find((x) => x.id === entry.id) : null;
  if (existing) {
    if (entry.name) existing.name = String(entry.name).slice(0, 100);
    if (entry.url) existing.url = String(entry.url).slice(0, 300);
    if (entry.brief) existing.brief = String(entry.brief).slice(0, 4000);
    if (entry.rate !== undefined) existing.rate = Number(entry.rate) || existing.rate;
    bump(uid);
    return { campaign: structuredClone(existing), tags: existing.hashtags };
  }
  const c = normalizeCampaign({ ...entry, ready: entry.ready ?? false });
  if (!c) throw httpError(400, 'Give this campaign a name.');
  list.push(c);
  assignCampaignColors(list);
  bump(uid);
  return { campaign: structuredClone(c), tags: c.hashtags };
}

export function libEdit(uid = LOCAL_USER.id, key, patch = {}) {
  const list = myCamps(uid);
  const idx = list.findIndex((e) => e.key === key);
  if (idx === -1) throw httpError(404, "That campaign isn't in your campaigns any more.");
  const cur = list[idx];
  const merged = normalizeCampaign({ ...cur, ...patch, key: cur.key, logo: cur.logo });
  if (!merged) throw httpError(400, 'Give this campaign a name.');
  const oldTags = new Set(cur.hashtags || []);
  const addedTags = (merged.hashtags || []).filter((t) => !oldTags.has(t));
  list[idx] = merged;
  bump(uid);
  return { campaign: structuredClone(merged), added: addedTags };
}

export function libDrop(uid = LOCAL_USER.id, key) {
  const list = myCamps(uid);
  const idx = list.findIndex((e) => e.key === key);
  if (idx === -1) throw httpError(404, "That campaign isn't in your campaigns any more.");
  const [removed] = list.splice(idx, 1);
  for (const c of creatorStore(uid).values()) {
    c.campaign_keys = (c.campaign_keys || []).filter((k) => k !== key);
    if (c.campaign_use === key) c.campaign_use = c.campaign_keys[0] || '';
    syncCreatorCampaigns(uid, c);
  }
  bump(uid);
  return structuredClone(removed);
}

export function setCampaignLogo(uid = LOCAL_USER.id, key, logoName, fileData = null) {
  const list = myCamps(uid);
  const camp = list.find((e) => e.key === key);
  if (!camp) throw httpError(404, 'No such campaign.');
  if (!logoName) {
    camp.logo = '';
    campaignLogos.delete(`${uid}:${key}`);
  } else {
    camp.logo = logoName;
    if (fileData) campaignLogos.set(`${uid}:${key}`, fileData);
  }
  for (const c of creatorStore(uid).values()) syncCreatorCampaigns(uid, c);
  bump(uid);
  return structuredClone(camp);
}

export function getCampaignLogoFile(uid = LOCAL_USER.id, key) {
  return campaignLogos.get(`${uid}:${key}`) || null;
}

export function campaignUsage(uid = LOCAL_USER.id) {
  const out = {};
  for (const e of myCamps(uid)) {
    out[e.key] = { creators: [], clips: 0, posted: 0, planned: 0 };
  }
  for (const c of creatorStore(uid).values()) {
    for (const k of c.campaign_keys || []) {
      if (out[k]) out[k].creators.push({ id: c.id, name: c.name });
    }
  }
  for (const j of listJobs(uid)) {
    const u = out[j.campaign];
    if (!u) continue;
    for (const cl of j.clips || []) {
      if (cl.status !== 'done') continue;
      u.clips += 1;
      const st = Object.values(cl.posts || {}).map((p) => p.status);
      if (st.includes('posted')) u.posted += 1;
      if (st.some((s) => s === 'scheduled' || s === 'posting')) u.planned += 1;
    }
  }
  return out;
}

// ------------------------------------------------------------------ Creators
function creatorStore(uid = LOCAL_USER.id) {
  if (!creatorsMap.has(uid)) creatorsMap.set(uid, new Map());
  return creatorsMap.get(uid);
}

function syncCreatorCampaigns(uid, c) {
  const all = myCamps(uid);
  const byKey = new Map(all.map((e) => [e.key, e]));
  c.campaign_keys = (c.campaign_keys || []).filter((k) => byKey.has(k));
  c.campaigns = c.campaign_keys.map((k) => structuredClone(byKey.get(k)));
  if (c.campaign_use && !byKey.has(c.campaign_use)) c.campaign_use = c.campaign_keys[0] || '';
  const active = byKey.get(c.campaign_use) || null;
  c.campaign_name = active ? active.name : '';
  c.campaign_url = active ? active.url : '';
  c.rate_per_1k = active ? active.rate : Number(c.rate_per_1k || 0);
}

export function getCreator(uid = LOCAL_USER.id, cid) {
  const c = creatorStore(uid).get(cid);
  if (!c) return null;
  syncCreatorCampaigns(uid, c);
  return structuredClone(c);
}

export function listCreators(uid = LOCAL_USER.id) {
  const out = [];
  for (const c of creatorStore(uid).values()) {
    syncCreatorCampaigns(uid, c);
    const liveJob = [...(jobsMap.get(uid)?.values() || [])].find((j) => j.creator === c.id && j.status === 'live');
    out.push({
      ...structuredClone(c),
      live_job: liveJob ? liveJob.id : null,
    });
  }
  return out;
}

export function logCreator(uid, cid, msg) {
  const c = creatorStore(uid).get(cid);
  if (!c) return;
  c.log = c.log || [];
  c.log.push({ t: nowSec(), text: String(msg || '').slice(0, 300) });
  if (c.log.length > 60) c.log = c.log.slice(-60);
  bump(uid);
}

export function createCreator(uid = LOCAL_USER.id, body = {}) {
  const store = creatorStore(uid);
  if (store.size >= MAX_CREATORS) {
    throw httpError(400, `This server allows ${MAX_CREATORS} creators per account.`);
  }
  const name = String(body.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!name) throw httpError(400, 'Give this streamer a name.');
  const channels = {};
  if (body.channels && typeof body.channels === 'object') {
    for (const [k, v] of Object.entries(body.channels)) {
      if (PLATFORMS.includes(k) && String(v || '').trim()) {
        channels[k] = String(v).trim().slice(0, 300);
      }
    }
  }
  let channel = String(body.channel || '').trim().slice(0, 300);
  if (channel) {
    const pk = platformKey(channel);
    if (pk && !channels[pk]) channels[pk] = channel;
  } else {
    channel = Object.values(channels)[0] || '';
  }

  const cid = 'c_' + crypto.randomBytes(5).toString('hex');
  const creator = {
    ...structuredClone(CREATOR_DEFAULTS),
    id: cid,
    name,
    channel,
    channels,
    auto_watch: Boolean(body.auto_watch),
    style: STYLES[body.style] ? body.style : 'bounce',
    layout: LAYOUTS.includes(body.layout) ? body.layout : 'blur',
    lang: SPEECH_MODELS[body.lang] ? body.lang : 'en',
    cap_lang: CAP_LANGS[body.cap_lang] ? body.cap_lang : '',
    template: String(body.template || '').slice(0, 20),
    log: [{ t: nowSec(), text: `Added ${name}` }],
    profiles: {},
  };
  store.set(cid, creator);
  refreshCreatorProfile(uid, cid).catch(() => {});
  bump(uid);
  return getCreator(uid, cid);
}

export async function refreshCreatorProfile(uid, cid) {
  const c = creatorStore(uid).get(cid);
  if (!c) return;
  for (const [plat, url] of Object.entries(c.channels || {})) {
    try {
      const prev = await channelPreview(url);
      c.profiles[plat] = {
        channel: url,
        name: prev.name,
        followers: prev.followers,
        pic: prev.pic ? 'image/jpeg' : '',
        live: false,
      };
    } catch {}
  }
  bump(uid);
}

export function updateCreator(uid = LOCAL_USER.id, cid, body = {}) {
  const c = creatorStore(uid).get(cid);
  if (!c) throw httpError(404, 'No such streamer');
  const allowedKeys = new Set(Object.keys(CREATOR_DEFAULTS));
  for (const [k, v] of Object.entries(body || {})) {
    if (!allowedKeys.has(k)) continue;
    if (k === 'name') {
      const clean = String(v || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (clean) c.name = clean;
    } else if (k === 'channels' && v && typeof v === 'object') {
      const ch = {};
      for (const [pk, u] of Object.entries(v)) {
        if (PLATFORMS.includes(pk) && String(u || '').trim()) ch[pk] = String(u).trim().slice(0, 300);
      }
      c.channels = ch;
      if (!Object.values(ch).includes(c.channel)) c.channel = Object.values(ch)[0] || '';
    } else if (k === 'channel') {
      const url = String(v || '').trim().slice(0, 300);
      c.channel = url;
      const pk = platformKey(url);
      if (pk && url) c.channels[pk] = url;
    } else if (k === 'hook_text') {
      c.hook_text = cleanHook(v);
    } else if (k === 'description_text') {
      c.description_text = cleanDescription(v);
    } else if (k === 'cam') {
      c.cam = cleanCam(v);
    } else if (k === 'accounts' && Array.isArray(v)) {
      c.accounts = v.map((x) => String(x)).slice(0, 20);
    } else if (k === 'campaign_keys' && Array.isArray(v)) {
      c.campaign_keys = v.map((x) => String(x));
    } else {
      c[k] = v;
    }
  }
  syncCreatorCampaigns(uid, c);
  bump(uid);
  return getCreator(uid, cid);
}

export function deleteCreator(uid = LOCAL_USER.id, cid, keepVideos = false) {
  const store = creatorStore(uid);
  const c = store.get(cid);
  if (!c) return { ok: false };
  const jStore = jobStore(uid);
  for (const j of jStore.values()) {
    if (j.creator === cid && (j.status === 'running' || j.status === 'live')) {
      throw httpError(409, 'This streamer has a video or live recording running. Stop it first.');
    }
  }
  store.delete(cid);
  for (const [jid, j] of jStore.entries()) {
    if (j.creator === cid) {
      if (keepVideos) j.creator = null;
      else jStore.delete(jid);
    }
  }
  bump(uid);
  return { ok: true };
}

export function addCreatorCampaign(uid, cid, entry = {}) {
  const c = creatorStore(uid).get(cid);
  if (!c) throw httpError(404, 'No such streamer');
  const { campaign, tags } = libAdd(uid, entry);
  c.campaign_keys = c.campaign_keys || [];
  if (!c.campaign_keys.includes(campaign.key)) c.campaign_keys.push(campaign.key);
  if (!c.campaign_use) c.campaign_use = campaign.key;
  syncCreatorCampaigns(uid, c);
  bump(uid);
  return { creator: getCreator(uid, cid), campaign, tags };
}

export function editCreatorCampaign(uid, cid, key, body = {}) {
  const c = creatorStore(uid).get(cid);
  if (!c || !(c.campaign_keys || []).includes(key)) {
    throw httpError(404, "That campaign isn't on this streamer any more.");
  }
  const { campaign, added } = libEdit(uid, key, body);
  syncCreatorCampaigns(uid, c);
  bump(uid);
  return { creator: getCreator(uid, cid), campaign, added };
}

export function dropCreatorCampaign(uid, cid, key) {
  const c = creatorStore(uid).get(cid);
  if (!c || !(c.campaign_keys || []).includes(key)) {
    throw httpError(404, "That campaign isn't on this streamer any more.");
  }
  const removed = getCampaign(uid, key);
  c.campaign_keys = c.campaign_keys.filter((k) => k !== key);
  if (c.campaign_use === key) c.campaign_use = c.campaign_keys[0] || '';
  syncCreatorCampaigns(uid, c);
  bump(uid);
  return { creator: getCreator(uid, cid), campaign: removed };
}

// ------------------------------------------------------------------ Jobs, Clips & Uploads
function jobStore(uid = LOCAL_USER.id) {
  if (!jobsMap.has(uid)) jobsMap.set(uid, new Map());
  return jobsMap.get(uid);
}

export function cleanOptions(raw = {}) {
  const opts = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  if ('captions' in opts) out.captions = Boolean(opts.captions);
  if ('hook_text' in opts) out.hook_text = cleanHook(opts.hook_text);
  if ('description_text' in opts) out.description_text = cleanDescription(opts.description_text);
  if ('max_clips' in opts && opts.max_clips) out.max_clips = Math.max(1, Math.min(20, Math.round(Number(opts.max_clips) || 6)));
  if ('min_len' in opts && opts.min_len) out.min_len = Math.max(5, Math.min(120, Math.round(Number(opts.min_len) || 15)));
  if ('max_len' in opts && opts.max_len) out.max_len = Math.max(10, Math.min(180, Math.round(Number(opts.max_len) || 60)));
  if ('quality' in opts && opts.quality) out.quality = Math.max(360, Math.min(2160, Math.round(Number(opts.quality) || 720)));
  if ('style' in opts && STYLES[opts.style]) out.style = opts.style;
  if ('layout' in opts && LAYOUTS.includes(opts.layout)) out.layout = opts.layout;
  if ('lang' in opts && SPEECH_MODELS[opts.lang]) out.lang = opts.lang;
  if ('template' in opts && opts.template) out.template = String(opts.template).slice(0, 20);
  if ('cap_lang' in opts) out.cap_lang = CAP_LANGS[opts.cap_lang] ? opts.cap_lang : '';
  if ('campaign' in opts && opts.campaign) out.campaign = String(opts.campaign).slice(0, 20);
  if (opts.range_start !== undefined && opts.range_start !== null && opts.range_start !== '') {
    const s = Number(opts.range_start);
    if (!Number.isFinite(s) || s < 0) throw httpError(400, "That part of the video isn't valid.");
    out.range_start = s;
  }
  if (opts.range_end !== undefined && opts.range_end !== null && opts.range_end !== '') {
    const e = Number(opts.range_end);
    if (!Number.isFinite(e) || e <= (out.range_start || 0)) throw httpError(400, 'The end of the chosen part must be after its start.');
    out.range_end = e;
  }
  return out;
}

export function publicJob(j) {
  if (!j) return null;
  const { user, dir, sourceMeta, ...rest } = j;
  return {
    ...structuredClone(rest),
    source: { type: j.source?.type || 'url', url: j.source?.url || '', name: j.source?.name || '' },
    clips: (j.clips || []).filter((c) => c.status !== 'dropped').map((c) => structuredClone(c)),
    ai: { tokens: j.ai?.tokens || 0, note: j.ai?.note || '', used: Boolean(j.ai?.used) },
  };
}

export function listJobs(uid = LOCAL_USER.id) {
  return [...jobStore(uid).values()]
    .sort((a, b) => b.created - a.created)
    .map(publicJob);
}

export function getJob(uid = LOCAL_USER.id, jid) {
  return jobStore(uid).get(jid) || null;
}

export function busyJobsCount(uid = LOCAL_USER.id) {
  let n = 0;
  for (const j of jobStore(uid).values()) {
    if (j.kind === 'video' && (j.status === 'queued' || j.status === 'running')) n++;
  }
  return n;
}

export function createJob(uid = LOCAL_USER.id, source = {}, rawOptions = {}, creatorId = null, kind = 'video') {
  const c = creatorId ? creatorStore(uid).get(creatorId) || null : null;
  const picked = cleanOptions(rawOptions);
  const campKey = picked.campaign || (c ? c.campaign_use : '') || '';
  const tpl = pickTemplate(uid, picked.template || '', c);
  const look = picked.layout && !picked.template ? { ...tpl.look, layout: picked.layout } : tpl.look;
  const opts = {
    max_clips: c?.max_clips || 6,
    min_len: c?.min_len || 15,
    max_len: c?.max_len || 60,
    style: c?.style || 'bounce',
    layout: look.layout || 'blur',
    quality: c?.quality || 720,
    captions: c ? c.captions : true,
    hook_text: c?.hook_text || '',
    description_text: c?.description_text || '',
    lang: c?.lang || 'en',
    cap_lang: c?.cap_lang || '',
    ...picked,
    template: tpl.id,
    look,
  };

  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
  const jid = `${stamp}-${crypto.randomBytes(5).toString('hex')}`;
  const job = {
    id: jid,
    user: uid,
    kind,
    creator: c ? c.id : null,
    created: nowSec(),
    source: { type: source.type || 'url', url: source.url || '', name: source.name || '' },
    sourceMeta: {
      filePath: source.filePath || '',
      streamUrl: '',
      audioUrl: '',
      streamUa: '',
      thumbPath: '',
      streamBlocked: false,
    },
    options: opts,
    status: kind === 'live' ? 'live' : 'queued',
    stage: kind === 'live' ? 'Recording live stream' : 'Waiting',
    progress: kind === 'live' ? 0.1 : 0.0,
    title: source.name || 'Stream video',
    uploader: c?.name || '',
    duration: kind === 'live' ? 0 : 420,
    thumb: false,
    thumbUrl: source.thumb || '',
    clips: [],
    error: null,
    ai: { tokens: 0, note: '', used: false },
    campaign: campKey,
  };
  jobStore(uid).set(jid, job);
  bump(uid);
  if (kind === 'video') {
    runVideoJob(uid, jid).catch((err) => {
      const j = getJob(uid, jid);
      if (j && !j.cancel_asked && j.status !== 'error') {
        j.status = 'error';
        j.stage = 'Failed';
        j.error = err?.message || 'Could not make clips from this video.';
        bump(uid);
      }
    });
  }
  return job;
}

function buildClipObject(job, planClip, index, initialStatus = 'queued') {
  const cid = `c${String(index + 1).padStart(2, '0')}`;
  return {
    id: cid,
    status: initialStatus,
    start: planClip.start,
    end: planClip.end,
    score: planClip.score,
    category: planClip.category || 'highlight',
    hook: job.options.hook_text || planClip.hook,
    reason: planClip.reason || 'High energy reaction and clear setup-to-payoff arc.',
    title: planClip.title,
    description: job.options.description_text || planClip.description || '',
    hashtags: Array.isArray(planClip.hashtags) ? planClip.hashtags : ['clips', 'shorts', 'highlights'],
    caption_lines: Array.isArray(planClip.caption_lines) ? planClip.caption_lines : [],
    file: `${cid}.mp4`,
    cover: `${cid}.jpg`,
    version: 1,
    made_at: nowSec(),
    template: job.options.template || DEFAULT_ID,
    look: structuredClone(job.options.look),
    captions: Boolean(job.options.captions),
    draft: {},
    posts: {},
  };
}

async function runVideoJob(uid, jid) {
  const j = getJob(uid, jid);
  if (!j || j.cancel_asked || j.status === 'error') return;

  const setStage = (stage, progress) => {
    if (j.cancel_asked) return false;
    j.status = 'running';
    j.stage = stage;
    j.progress = progress;
    bump(uid);
    return true;
  };

  let videoMeta = {
    title: j.title,
    uploader: j.uploader || 'Creator',
    url: j.source?.url || '',
    duration: j.duration || 420,
    description: '',
    chapters: [],
    transcript: '',
  };
  let fallbackNote = '';

  try {
    if (j.source?.type === 'url' && j.source.url) {
      const vid = extractYoutubeId(j.source.url);
      if (vid) {
        if (!setStage('Fetching video info', 0.12)) return;
        const ytCookies = getSettings(uid).yt_cookies || '';
        const info = await fetchYoutubeInfo(j.source.url, j.options.lang, ytCookies);
        if (j.cancel_asked) return;
        if (info) {
          if (info.title) j.title = info.title;
          if (info.uploader) j.uploader = info.uploader;
          if (info.duration) j.duration = info.duration;
          if (info.thumbUrl) j.thumbUrl = info.thumbUrl;
          const thumbOut = path.join(jobMediaDir(jid), 'thumb.jpg');
          const gotThumb = await downloadYoutubeThumbnail(vid, thumbOut);
          if (gotThumb) {
            j.thumb = true;
            j.sourceMeta.thumbPath = gotThumb;
          }
          j.sourceMeta.streamUrl = info.streamUrl || '';
          j.sourceMeta.audioUrl = info.audioUrl || '';
          j.sourceMeta.streamUa = info.streamUa || '';
          j.sourceMeta.streamBlocked = Boolean(info.streamBlocked);
          videoMeta = {
            ...videoMeta,
            title: j.title,
            uploader: j.uploader,
            duration: j.duration,
            description: info.description || '',
            chapters: info.chapters || [],
            transcript: info.transcript || '',
          };
          if (!j.sourceMeta.streamUrl) {
            j.status = 'error';
            j.stage = 'Needs video file';
            j.error =
              "YouTube didn't hand this video over to the server IP. Download it below and upload it here, or paste YouTube cookies in Settings → Connected apps.";
            bump(uid);
            return;
          }
        }
      }
    } else if (j.source?.type === 'file' && j.sourceMeta?.filePath) {
      if (!setStage('Checking uploaded video', 0.14)) return;
      const probed = await probeVideo(j.sourceMeta.filePath);
      if (probed.duration > 0) j.duration = probed.duration;
      const thumbOut = path.join(jobMediaDir(jid), 'thumb.jpg');
      const gotThumb = await extractThumbnail(
        j.sourceMeta.filePath,
        thumbOut,
        Math.min(3, Math.max(0.5, (j.duration || 10) * 0.1))
      );
      if (gotThumb) {
        j.thumb = true;
        j.sourceMeta.thumbPath = gotThumb;
      }
      videoMeta.duration = j.duration;
    }

    if (j.cancel_asked) return;
    if (!setStage('Picking clips with AI', 0.36)) return;

    const plan = await generateClipsPlan(videoMeta, j.options);
    if (j.cancel_asked) return;
    recordUsage(uid, plan.tokensIn, plan.tokensOut, 'pick clips', j.creator, j.title);

    j.clips = plan.clips.map((pc, i) => buildClipObject(j, pc, i, 'queued'));
    bump(uid);

    const total = j.clips.length;
    for (let i = 0; i < total; i++) {
      if (j.cancel_asked) return;
      const clip = j.clips[i];
      clip.status = 'rendering';
      const pct = 0.5 + (i / Math.max(1, total)) * 0.46;
      if (!setStage(`Rendering clip ${i + 1} of ${total}`, pct)) return;

      try {
        await renderClipMedia({
          clip,
          sourcePath: j.sourceMeta.filePath,
          streamUrl: j.sourceMeta.streamUrl,
          audioUrl: j.sourceMeta.audioUrl,
          streamUa: j.sourceMeta.streamUa,
          thumbPath: j.sourceMeta.thumbPath,
          outDir: jobMediaDir(jid),
          options: j.options,
        });
        clip.status = 'done';
        clip.made_at = nowSec();
      } catch (rErr) {
        clip.status = 'error';
        clip.error = rErr?.message || 'Render failed';
      }
      bump(uid);
    }

    if (j.cancel_asked) return;
    const doneCount = j.clips.filter((c) => c.status === 'done').length;
    if (doneCount === 0) {
      throw new Error('Could not render any clips from this video.');
    }

    j.status = 'done';
    j.stage = 'Done';
    j.progress = 1.0;
    j.took = Math.max(1, Math.round(nowSec() - j.created));
    j.ai = { tokens: plan.tokensIn + plan.tokensOut, note: fallbackNote, used: true };
    if (j.creator) logCreator(uid, j.creator, `Made ${doneCount} clips from ${j.title}`);
    addNotice(uid, 'clips', `${doneCount} clips ready`, j.title, j.creator ? `/app/creators/${j.creator}` : '/app/library');
    bump(uid);
  } catch (err) {
    if (j.cancel_asked) return;
    j.status = 'error';
    j.stage = 'Failed';
    j.error = err?.message || 'Could not make clips from this video.';
    for (const c of j.clips) {
      if (c.status === 'queued' || c.status === 'rendering') c.status = 'dropped';
    }
    bump(uid);
  }
}

async function renderSingleClipBg(uid, jid, cid) {
  const j = getJob(uid, jid);
  const clip = j?.clips.find((c) => c.id === cid);
  if (!j || !clip) return;
  try {
    await renderClipMedia({
      clip,
      sourcePath: j.sourceMeta?.filePath || '',
      streamUrl: j.sourceMeta?.streamUrl || '',
      audioUrl: j.sourceMeta?.audioUrl || '',
      streamUa: j.sourceMeta?.streamUa || '',
      thumbPath: j.sourceMeta?.thumbPath || '',
      outDir: jobMediaDir(jid),
      options: j.options || {},
    });
    clip.status = 'done';
    clip.made_at = nowSec();
  } catch (err) {
    clip.status = 'error';
    clip.error = err?.message || 'Render failed';
  }
  bump(uid);
}

export function cancelJob(uid, jid) {
  const j = getJob(uid, jid);
  if (!j) throw httpError(404, 'No such video');
  if (j.kind === 'live' || !['queued', 'running'].includes(j.status)) {
    throw httpError(400, 'Only a video that is still being made can be cancelled.');
  }
  j.cancel_asked = true;
  j.status = 'error';
  j.stage = 'Cancelled';
  j.error = 'Cancelled by you.';
  for (const c of j.clips) {
    if (c.status === 'queued' || c.status === 'rendering') c.status = 'dropped';
  }
  bump(uid);
  return publicJob(j);
}

export function deleteJob(uid, jid) {
  const store = jobStore(uid);
  const j = store.get(jid);
  if (!j) throw httpError(404, 'No such video');
  if (['queued', 'running', 'live'].includes(j.status)) {
    throw httpError(409, 'This is still being worked on. Stop it or wait for it to finish first.');
  }
  store.delete(jid);
  try {
    fs.rmSync(jobMediaDir(jid), { recursive: true, force: true });
    if (j.sourceMeta?.filePath && j.sourceMeta.filePath.startsWith(UPLOADS_DIR)) {
      fs.rmSync(j.sourceMeta.filePath, { force: true });
    }
  } catch {}
  bump(uid);
}

export function deleteClip(uid, jid, cid) {
  const j = getJob(uid, jid);
  if (!j) throw httpError(404, 'No such video');
  const idx = j.clips.findIndex((c) => c.id === cid);
  if (idx === -1) return false;
  j.clips.splice(idx, 1);
  bump(uid);
  return true;
}

export function rerenderClip(uid, jid, cid, body = {}) {
  const j = getJob(uid, jid);
  const clip = j?.clips.find((c) => c.id === cid);
  if (!j || !clip) throw httpError(404, 'No such clip');
  if (body.template) {
    const picked = pickTemplate(uid, body.template, j.creator ? getCreator(uid, j.creator) : null);
    clip.template = picked.id;
    clip.look = picked.look;
  }
  if (body.look && typeof body.look === 'object') {
    clip.look = { ...clip.look, ...body.look };
  }
  if (typeof body.captions === 'boolean') clip.captions = body.captions;
  if ('hook' in body) clip.hook = cleanHook(body.hook);
  clip.version = (clip.version || 1) + 1;
  clip.status = 'rendering';
  bump(uid);
  renderSingleClipBg(uid, jid, cid);
  return publicJob(j);
}

export function copyClip(uid, jid, cid, body = {}) {
  const j = getJob(uid, jid);
  const src = j?.clips.find((c) => c.id === cid);
  if (!j || !src) throw httpError(404, 'No such clip');
  const newId = `c${String(j.clips.length + 1).padStart(2, '0')}`;
  const clone = {
    ...structuredClone(src),
    id: newId,
    file: `${newId}.mp4`,
    cover: `${newId}.jpg`,
    status: 'rendering',
    version: 1,
    made_at: nowSec(),
    posts: {},
    draft: {},
    hook: 'hook' in body ? cleanHook(body.hook) : src.hook,
    captions: typeof body.captions === 'boolean' ? body.captions : src.captions,
    look: body.look && typeof body.look === 'object' ? { ...src.look, ...body.look } : structuredClone(src.look),
  };
  j.clips.push(clone);
  bump(uid);
  renderSingleClipBg(uid, jid, newId);
  return { job: publicJob(j), clip: clone };
}

export function updateClipText(uid, jid, cid, body = {}) {
  const j = getJob(uid, jid);
  const clip = j?.clips.find((c) => c.id === cid);
  if (!j || !clip) throw httpError(404, 'No such clip');
  if ('title' in body) clip.title = String(body.title || '').trim().slice(0, 100);
  if ('description' in body) clip.description = cleanDescription(body.description);
  if ('hashtags' in body) clip.hashtags = tagList(body.hashtags);
  if ('hook' in body) clip.hook = cleanHook(body.hook);
  if ('draft' in body && body.draft && typeof body.draft === 'object') clip.draft = body.draft;
  bump(uid);
  return publicJob(j);
}

// Live controls
export function startLiveCreator(uid, cid, channelUrl = '') {
  const c = creatorStore(uid).get(cid);
  if (!c) throw httpError(404, 'No such streamer');
  const url = channelUrl || c.channel || Object.values(c.channels || {})[0];
  if (!url) throw httpError(400, 'Add a channel link for this streamer first.');
  const active = [...jobStore(uid).values()].find((j) => j.creator === cid && j.status === 'live');
  if (active) return publicJob(active);
  const job = createJob(uid, { type: 'live', url, name: `${c.name} Live` }, {}, cid, 'live');
  logCreator(uid, cid, `Started live recording from ${url}`);
  return publicJob(job);
}

export async function clipLiveNow(uid, jid, seconds = 30) {
  const j = getJob(uid, jid);
  if (!j || j.status !== 'live') throw httpError(404, 'This recording has already ended');
  const idx = j.clips.length;
  const dur = Math.max(5, Math.min(180, Number(seconds) || 30));
  const start = Math.max(0, (idx + 1) * 40);
  const copy = await generatePostText(`Highlight moment ${idx + 1} from ${j.title}`, j.title, j.uploader || 'Creator');
  recordUsage(uid, 320, 110, 'live clip', j.creator, j.title);
  const clip = buildClipObject(
    j,
    {
      start,
      end: start + dur,
      score: Math.max(75, 95 - idx * 3),
      hook: j.options.hook_text || 'Live highlight moment!',
      title: copy.title,
      description: copy.description,
      hashtags: copy.hashtags,
      caption_lines: [],
    },
    idx,
    'done'
  );
  await renderClipMedia({
    clip,
    sourcePath: j.sourceMeta?.filePath || '',
    thumbPath: j.sourceMeta?.thumbPath || '',
    outDir: jobMediaDir(jid),
    options: j.options || {},
  }).catch(() => {});
  j.clips.push(clip);
  addNotice(uid, 'clips', 'Live clip created', clip.title, j.creator ? `/app/creators/${j.creator}` : '/app/library');
  bump(uid);
  return clip;
}

export function stopLiveSession(uid, jid, auto = '') {
  const j = getJob(uid, jid);
  if (!j || j.status !== 'live') throw httpError(404, 'This recording has already ended');
  j.status = 'done';
  j.stage = 'Recording stopped';
  j.progress = 1.0;
  if (j.creator && auto === 'off') {
    const c = creatorStore(uid).get(j.creator);
    if (c) c.auto_watch = false;
  }
  bump(uid);
}

export function saveUploadedFile(originalName, buf) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const ext = path.extname(originalName || 'video.mp4').toLowerCase() || '.mp4';
  const id = crypto.randomBytes(10).toString('hex');
  const dest = path.join(UPLOADS_DIR, `${id}${ext}`);
  fs.writeFileSync(dest, buf);
  return dest;
}

// Chunked uploads
export function startUpload(uid, body = {}) {
  const name = String(body.name || 'video.mp4').slice(0, 120);
  const size = Number(body.size);
  if (!Number.isInteger(size) || size <= 0) throw httpError(400, 'Bad file size.');
  if (size > MAX_UPLOAD_MB * 1024 * 1024) {
    throw httpError(413, `That file is too big. The limit is ${MAX_UPLOAD_MB} MB.`);
  }
  const part = UPLOAD_PART_MB * 1024 * 1024;
  const parts = Math.ceil(size / part);
  const upid = crypto.randomBytes(12).toString('hex');
  const dir = path.join(UPLOADS_DIR, `part_${upid}`);
  fs.mkdirSync(dir, { recursive: true });
  uploadsMap.set(upid, {
    user: uid,
    name,
    size,
    part,
    parts,
    dir,
    options: cleanOptions(body.options || {}),
    creator: String(body.creator || '') || null,
    received: new Set(),
  });
  return { id: upid, part, parts };
}

export function putUploadPart(uid, upid, partIdx, buf = null) {
  const up = uploadsMap.get(upid);
  if (!up || up.user !== uid) throw httpError(404, 'No such upload');
  if (partIdx < 0 || partIdx >= up.parts) throw httpError(400, 'No such piece.');
  if (Buffer.isBuffer(buf) && buf.length > 0) {
    fs.writeFileSync(path.join(up.dir, `${partIdx}.part`), buf);
  }
  up.received.add(partIdx);
  return { ok: true, n: partIdx };
}

export function finishUpload(uid, upid) {
  const up = uploadsMap.get(upid);
  if (!up || up.user !== uid) throw httpError(404, 'This upload has expired. Start it again.');
  uploadsMap.delete(upid);
  let filePath = '';
  let fd = null;
  try {
    const ext = path.extname(up.name || 'video.mp4').toLowerCase() || '.mp4';
    const dest = path.join(UPLOADS_DIR, `${upid}${ext}`);
    fd = fs.openSync(dest, 'w');
    let wrote = 0;
    for (let i = 0; i < up.parts; i++) {
      const pFile = path.join(up.dir, `${i}.part`);
      if (fs.existsSync(pFile)) {
        const chunk = fs.readFileSync(pFile);
        fs.writeSync(fd, chunk);
        wrote += chunk.length;
      }
    }
    fs.closeSync(fd);
    fd = null;
    if (wrote > 0) filePath = dest;
    fs.rmSync(up.dir, { recursive: true, force: true });
  } catch {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
  return publicJob(createJob(uid, { type: 'file', name: up.name, filePath }, up.options, up.creator, 'video'));
}

export function cancelUpload(uid, upid) {
  const up = uploadsMap.get(upid);
  if (!up || up.user !== uid) throw httpError(404, 'No such upload');
  uploadsMap.delete(upid);
  try {
    fs.rmSync(up.dir, { recursive: true, force: true });
  } catch {}
}

// ------------------------------------------------------------------ Posting & Schedule & Overview
export function enqueuePosts(uid, body = {}) {
  const j = getJob(uid, String(body.job || ''));
  const clip = j?.clips.find((c) => c.id === body.clip);
  if (!clip || clip.status !== 'done') throw httpError(404, 'That clip is not ready');
  const accIds = Array.isArray(body.accounts) ? body.accounts.map(String).slice(0, 20) : [];
  const now = Boolean(body.now);
  const due = now ? nowSec() : Number(body.at) || nowSec() + 1800;
  const made = [];
  for (const aid of accIds) {
    const acc = getAccount(uid, aid);
    if (!acc) continue;
    const p = {
      id: crypto.randomBytes(8).toString('hex'),
      user: uid,
      job: j.id,
      clip: clip.id,
      creator: j.creator,
      account: aid,
      account_name: acc.name,
      platform: acc.platform,
      status: now ? 'posted' : 'scheduled',
      due_at: due,
      posted_at: now ? nowSec() : null,
      created: nowSec(),
      title: clip.title || clip.hook || 'Clip',
      score: clip.score || 0,
      url: '',
      error: null,
      views: now ? 120 : null,
    };
    postsList.push(p);
    clip.posts = clip.posts || {};
    clip.posts[p.id] = {
      account: p.account,
      account_name: p.account_name,
      platform: p.platform,
      status: p.status,
      url: p.url,
      due_at: p.due_at,
      error: p.error,
    };
    made.push(p);
  }
  if (!made.length) {
    throw httpError(400, 'Nothing was queued. Connect an account first in Settings.');
  }
  bump(uid);
  return { queued: made.length, paused: getSettings(uid).paused };
}

export function waitingPostsCount(uid = LOCAL_USER.id) {
  return postsList.filter((p) => p.user === uid && (p.status === 'scheduled' || p.status === 'posting')).length;
}

export function postedPostsCount(uid = LOCAL_USER.id) {
  return postsList.filter((p) => p.user === uid && p.status === 'posted').length;
}

export function getSchedule(uid, start, end) {
  const s = Number(start);
  const e = Number(end);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) {
    throw httpError(400, 'Pick the days to show.');
  }
  const names = new Map(listCreators(uid).map((c) => [c.id, c.name]));
  const rows = postsList
    .filter((p) => p.user === uid)
    .map((p) => {
      const at = p.status === 'posted' && p.posted_at ? p.posted_at : p.due_at;
      const job = getJob(uid, p.job);
      const clip = job?.clips.find((c) => c.id === p.clip);
      return {
        ...p,
        user: undefined,
        creator_name: names.get(p.creator) || '',
        at,
        cover: clip?.cover ? `/media/${job.id}/${clip.cover}?v=${clip.version || 1}` : '',
        clip_ok: Boolean(clip && clip.status === 'done'),
      };
    })
    .filter((r) => r.at >= s && r.at < e)
    .sort((a, b) => a.at - b.at);
  return {
    posts: rows,
    paused: getSettings(uid).paused,
    accounts: listAccounts(uid).map(({ id, platform, name }) => ({ id, platform, name })),
    waiting: waitingPostsCount(uid),
    day_limit: getSettings(uid).day_limit || 3,
  };
}

export function postAction(uid, pid, action, body = {}) {
  const p = postsList.find((x) => x.user === uid && x.id === pid);
  if (!p) throw httpError(404, 'Post not found.');
  if (action === 'cancel') {
    if (p.status !== 'scheduled') throw httpError(400, 'Only posts that are still waiting can be cancelled.');
    p.status = 'cancelled';
  } else if (action === 'retry') {
    if (p.status !== 'failed' && p.status !== 'cancelled') throw httpError(400, 'Only failed or cancelled posts can be retried.');
    p.status = 'scheduled';
    p.due_at = nowSec();
    p.error = null;
  } else if (action === 'now') {
    p.status = 'posted';
    p.posted_at = nowSec();
  } else if (action === 'move') {
    const t = Number(body.at);
    if (!Number.isFinite(t)) throw httpError(400, 'Pick a date and time for this post.');
    p.due_at = t;
  } else {
    throw httpError(404, 'Unknown post action');
  }
  const job = getJob(uid, p.job);
  const clip = job?.clips.find((c) => c.id === p.clip);
  if (clip) {
    clip.posts = clip.posts || {};
    clip.posts[p.id] = {
      account: p.account,
      account_name: p.account_name,
      platform: p.platform,
      status: p.status,
      url: p.url,
      due_at: p.due_at,
      error: p.error,
    };
  }
  bump(uid);
  return p;
}

export function getOverview(uid = LOCAL_USER.id) {
  const today = dayStr();
  const cs = listCreators(uid);
  const js = listJobs(uid);
  const ps = postsList.filter((p) => p.user === uid);
  const rows = cs.map((c) => {
    const cJobs = js.filter((j) => j.creator === c.id);
    const clips = cJobs.flatMap((j) => j.clips.filter((k) => k.status === 'done'));
    const cPosts = ps.filter((p) => p.creator === c.id);
    const views = cPosts.reduce((acc, p) => acc + (p.views || 0), 0);
    return {
      id: c.id,
      name: c.name,
      state: c.live_job ? 'recording' : c.auto_watch && c.channel ? 'waiting' : 'idle',
      autopost: Boolean(c.autopost && c.accounts?.length),
      clips_today: clips.filter((k) => dayStr(k.made_at || 0) === today).length,
      clips_total: clips.length,
      posted_today: cPosts.filter((p) => p.status === 'posted' && dayStr(p.posted_at || 0) === today).length,
      posted_total: cPosts.filter((p) => p.status === 'posted').length,
      queued: cPosts.filter((p) => p.status === 'scheduled' || p.status === 'posting').length,
      failed: cPosts.filter((p) => p.status === 'failed').length,
      views,
      earnings: Math.round((views / 1000) * (c.rate_per_1k || 0) * 100) / 100,
    };
  });
  const days = Array.from({ length: 14 }, (_, idx) => dayStr(nowSec() - 86400 * (13 - idx)));
  const dailyMap = new Map(days.map((d) => [d, { day: d, clips: 0, posted: 0, views: 0 }]));
  for (const j of js) {
    for (const k of j.clips || []) {
      const d = dayStr(k.made_at || j.created);
      if (k.status === 'done' && dailyMap.has(d)) dailyMap.get(d).clips++;
    }
  }
  for (const p of ps) {
    if (p.status === 'posted' && p.posted_at) {
      const d = dayStr(p.posted_at);
      if (dailyMap.has(d)) {
        dailyMap.get(d).posted++;
        dailyMap.get(d).views += p.views || 0;
      }
    }
  }
  const s = getSettings(uid);
  return {
    paused: s.paused,
    creators: rows,
    posts: ps.slice(0, 30),
    daily: [...dailyMap.values()],
    alerts: Boolean(s.discord_webhook || (s.telegram_token && s.telegram_chat)),
    recording: js.filter((j) => j.status === 'live').length,
  };
}

// ------------------------------------------------------------------ Admin helpers
export function adminOverview() {
  const allUsers = [...users.values()].filter((u) => ACCOUNTS_ENABLED ? u.id !== LOCAL_USER.id : true);
  const allJobs = [...jobsMap.values()].flatMap((m) => [...m.values()]);
  const aiCfg = currentAi();
  const days = Array.from({ length: 30 }, (_, idx) => dayStr(nowSec() - 86400 * (29 - idx)));
  const daily = days.map((day) => ({
    day,
    signups: allUsers.filter((u) => dayStr(u.created_at) === day).length,
    tokens: usageList.filter((r) => dayStr(r.t) === day).reduce((a, r) => a + r.tokens_in + r.tokens_out, 0),
    calls: usageList.filter((r) => dayStr(r.t) === day).length,
  }));
  return {
    totals: {
      users: allUsers.length,
      verified: allUsers.filter((u) => u.verified).length,
      disabled: allUsers.filter((u) => u.disabled).length,
      admins: allUsers.filter((u) => u.is_admin).length,
      signups_today: 0,
      signups_7d: allUsers.length,
      signups_30d: allUsers.length,
      active_7d: allUsers.length,
      ai_calls: usageList.length,
      ai_calls_today: usageList.filter((r) => dayStr(r.t) === dayStr()).length,
      tokens: usageList.reduce((a, r) => a + r.tokens_in + r.tokens_out, 0),
      videos: allJobs.length,
      clips: allJobs.reduce((a, j) => a + j.clips.filter((c) => c.status === 'done').length, 0),
      recording: allJobs.filter((j) => j.status === 'live').length,
      working: allJobs.filter((j) => j.status === 'queued' || j.status === 'running').length,
    },
    daily,
    by_purpose: [],
    log: adminLogs.slice(0, 40),
    now: {
      videos_running: allJobs.filter((j) => j.status === 'running').length,
      videos_waiting: allJobs.filter((j) => j.status === 'queued').length,
      clips_making: 0,
      live: allJobs.filter((j) => j.status === 'live').length,
      live_people: 0,
      live_per_user: 1,
      live_total: 4,
    },
    server: {
      speech_model: speechDownloaded.has('en'),
      speech_more: { Arabic: speechDownloaded.has('ar') },
      ai_key: aiReady(),
      ai_provider: aiLabel(),
      ai_model: aiCfg.models[0] || '',
      google: false,
      mail: false,
      free_gb: 50.0,
      load: 'ok',
      running: allJobs.filter((j) => j.status === 'running').length,
      waiting: allJobs.filter((j) => j.status === 'queued').length,
      database: 'in-memory',
    },
  };
}

export function adminUserList(q = '', show = 'all', sort = 'created_at', page = 1) {
  let rows = [...users.values()]
    .filter((u) => (ACCOUNTS_ENABLED ? u.id !== LOCAL_USER.id : true))
    .map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.is_admin ? 'admin' : 'user',
      disabled: Boolean(u.disabled),
      verified: Boolean(u.verified),
      google: Boolean(u.google_sub),
      created_at: u.created_at,
      last_seen: u.last_seen,
      ai_calls: usageList.filter((r) => r.user_id === u.id).length,
      tokens: usageList.filter((r) => r.user_id === u.id).reduce((a, r) => a + r.tokens_in + r.tokens_out, 0),
      videos: listJobs(u.id).length,
      clips: listJobs(u.id).reduce((a, j) => a + j.clips.filter((c) => c.status === 'done').length, 0),
    }));
  const cleanQ = String(q || '').trim().toLowerCase();
  if (cleanQ) {
    rows = rows.filter((x) => x.email.toLowerCase().includes(cleanQ) || x.name.toLowerCase().includes(cleanQ) || x.id.toLowerCase() === cleanQ);
  }
  if (show === 'disabled') rows = rows.filter((x) => x.disabled);
  if (show === 'admins') rows = rows.filter((x) => x.role === 'admin');
  rows.sort((a, b) => (b[sort] || 0) - (a[sort] || 0));
  const perPage = 50;
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  const p = Math.max(1, Math.min(Number(page) || 1, pages));
  return { users: rows.slice((p - 1) * perPage, p * perPage), total: rows.length, all: rows.length, page: p, pages };
}

export function adminFeedbackList(status = '') {
  const want = status === 'open' ? ['new', 'seen'] : ['new', 'seen', 'done'].includes(status) ? [status] : ['new', 'seen', 'done'];
  const items = feedbackList
    .filter((f) => want.includes(f.status))
    .slice(0, 300)
    .map((f) => {
      const u = users.get(f.user_id);
      return { ...f, email: u?.email || '', name: u?.name || '' };
    });
  const counts = {
    new: feedbackList.filter((f) => f.status === 'new').length,
    seen: feedbackList.filter((f) => f.status === 'seen').length,
    done: feedbackList.filter((f) => f.status === 'done').length,
  };
  return { items, counts };
}

export function speechList() {
  return {
    models: Object.entries(SPEECH_MODELS).map(([lang, [label, , size_mb, credit]]) => ({
      lang,
      label,
      size_mb,
      credit,
      state: speechDownloaded.has(lang) ? 'ready' : 'idle',
      percent: speechDownloaded.has(lang) ? 100 : 0,
      error: '',
      default: lang === 'en',
    })),
  };
}

export function speechDownload(lang) {
  if (!SPEECH_MODELS[lang]) throw httpError(400, 'LittleCut has no speech model for that language.');
  speechDownloaded.add(lang);
  return speechList();
}

export function speechRemove(lang) {
  if (!SPEECH_MODELS[lang]) throw httpError(400, 'LittleCut has no speech model for that language.');
  if (lang === 'en') throw httpError(400, 'The English model cannot be removed.');
  speechDownloaded.delete(lang);
  return speechList();
}
