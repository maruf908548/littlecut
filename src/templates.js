import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FONTS_DIR = path.join(ROOT, 'assets', 'fonts');

export const FONTS = {
  'Poppins ExtraBold': 'Poppins-ExtraBold.ttf',
  'Poppins Black': 'Poppins-Black.ttf',
  'Anton': 'Anton-Regular.ttf',
  'Archivo Black': 'ArchivoBlack-Regular.ttf',
  'Bebas Neue': 'BebasNeue-Regular.ttf',
  'Bangers': 'Bangers-Regular.ttf',
  'Luckiest Guy': 'LuckiestGuy-Regular.ttf',
  'Lilita One': 'LilitaOne-Regular.ttf',
  'Titan One': 'TitanOne-Regular.ttf',
  'Permanent Marker': 'PermanentMarker-Regular.ttf',
  'Righteous': 'Righteous-Regular.ttf',
};

export const ANIMS = { pop: 'Pop', box: 'Box', fill: 'Fill', none: 'Plain' };
export const LAYOUTS = ['blur', 'zoom', 'crop', 'left', 'right', 'fit', 'split', 'gameplay', 'podcast'];
export const LAYOUT_NAMES = {
  blur: 'Full + blur',
  zoom: 'Zoomed in',
  crop: 'Fill the screen',
  left: 'Fill, keep the left side',
  right: 'Fill, keep the right side',
  fit: 'Full frame on black',
  split: 'Split screen (two people)',
  gameplay: 'Gameplay + facecam in the corner',
  podcast: 'Podcast split (follows the camera)',
};
export const LAYOUT_DESCRIPTIONS = {
  blur: 'Full frame + blurred fill',
  zoom: 'Zoomed in + blurred fill',
  crop: 'Fill the screen (centre crop)',
  left: 'Fill the screen, keep the left side',
  right: 'Fill the screen, keep the right side',
  fit: 'Full frame on black',
  split: 'Split screen: left half on top, right half below (two people)',
  gameplay: 'Gameplay fills the screen, facecam in the corner',
  podcast: 'Podcast split screen: two people one above the other, one full screen, switching with the camera',
};
export const STYLES = {
  bounce: { label: 'Bounce', font: 'Poppins ExtraBold', size: 132, base: 'FFFFFF', active: '00F0FF', strong: 'FFFFFF', outline: 7, pop: 112, upper: true, per: 3 },
  hype: { label: 'Hype', font: 'Anton', size: 152, base: 'FFFFFF', active: '3C3CFF', strong: '00D7FF', outline: 7, pop: 114, upper: true, per: 2 },
  clean: { label: 'Clean', font: 'Poppins ExtraBold', size: 100, base: 'FFFFFF', active: '6BD7FF', strong: 'FFFFFF', outline: 5, pop: 106, upper: false, per: 4 },
};
export const MAX_OWN = 30;
export const DEFAULT_ID = 'b-bounce';

const _CAP = {
  show: true, anim: 'pop', font: 'Poppins ExtraBold', color: 'FFFFFF', hi: 'FFF000', key: 'FFFFFF',
  outline: 7, shadow: false, size: 132, per: 3, upper: true, pop: 112, y: null, bg: false, bgc: '000000',
};
const _HOOK = {
  show: true, y: null, font: 'Poppins ExtraBold', color: '0E1014', bg: true, bgc: 'FFFFFF',
};

const LEGACY = {
  bounce: {},
  hype: { font: 'Anton', size: 152, hi: 'FF3C3C', key: 'FFD700', per: 2, pop: 114 },
  clean: { size: 100, hi: 'FFD76B', outline: 5, upper: false, per: 4, pop: 106 },
};

function makeLook(cap = {}, layout = 'blur', hook = {}, cam = null) {
  return cleanLook({ cap: { ..._CAP, ...cap }, hook: { ..._HOOK, ...hook }, layout, cam });
}

export const BUILTIN = [
  { id: 'b-bounce', name: 'Bounce', look: makeLook(LEGACY.bounce) },
  { id: 'b-hype', name: 'Hype', look: makeLook(LEGACY.hype) },
  { id: 'b-clean', name: 'Clean', look: makeLook(LEGACY.clean) },
  { id: 'b-box', name: 'Box', look: makeLook({ anim: 'box', font: 'Poppins Black', size: 118, hi: 'FF2E63', outline: 0, shadow: true, per: 3 }) },
  { id: 'b-fill', name: 'Fill', look: makeLook({ anim: 'fill', font: 'Titan One', size: 112, hi: '4ADE80', outline: 8, upper: false, per: 4 }) },
  { id: 'b-word', name: 'One word', look: makeLook({ font: 'Luckiest Guy', size: 172, hi: 'FFE600', outline: 9, per: 1, pop: 108 }) },
  { id: 'b-minimal', name: 'Minimal', look: makeLook({ anim: 'none', size: 80, outline: 0, shadow: true, upper: false, per: 5, y: 76 }, 'blur', { show: false }) },
  { id: 'b-full', name: 'Full screen', look: makeLook(LEGACY.hype, 'crop') },
  { id: 'b-podcast', name: 'Podcast split', look: makeLook(LEGACY.bounce, 'podcast') },
  { id: 'b-cam', name: 'Cam on top', look: makeLook(LEGACY.bounce, 'crop', {}, { x: 0, y: 0, w: 100, h: 40 }) },
];

const BY_ID = new Map(BUILTIN.map((t) => [t.id, t]));

function hexVal(v, d) {
  const s = String(v ?? '').trim().replace(/^#/, '').toUpperCase();
  return /^[0-9A-F]{6}$/.test(s) ? s : d;
}

function numVal(v, lo, hi, d) {
  const n = Number(v);
  if (!Number.isFinite(n)) return d;
  return Math.max(lo, Math.min(hi, Math.round(n)));
}

function pctVal(v) {
  if (v === null || v === undefined || v === '' || v === 'auto') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(5.0, Math.min(95.0, Math.round(n * 10) / 10));
}

export function cleanCam(v) {
  if (!v || typeof v !== 'object') return null;
  const w = Number(v.w), h = Number(v.h), x = Number(v.x), y = Number(v.y);
  if (![w, h, x, y].every(Number.isFinite)) return null;
  const cw = Math.max(15.0, Math.min(100.0, w));
  const ch = Math.max(8.0, Math.min(100.0, h));
  const cx = Math.max(0.0, Math.min(100.0 - cw, x));
  const cy = Math.max(0.0, Math.min(100.0 - ch, y));
  return { x: Math.round(cx * 10) / 10, y: Math.round(cy * 10) / 10, w: Math.round(cw * 10) / 10, h: Math.round(ch * 10) / 10 };
}

export function cleanLook(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const c = r.cap && typeof r.cap === 'object' ? r.cap : {};
  const h = r.hook && typeof r.hook === 'object' ? r.hook : {};
  const cap = {
    show: c.show === undefined ? true : Boolean(c.show),
    anim: ANIMS[c.anim] ? c.anim : _CAP.anim,
    font: FONTS[c.font] ? c.font : _CAP.font,
    color: hexVal(c.color, _CAP.color),
    hi: hexVal(c.hi, _CAP.hi),
    key: hexVal(c.key, hexVal(c.color, _CAP.key)),
    outline: numVal(c.outline, 0, 14, _CAP.outline),
    shadow: Boolean(c.shadow),
    size: numVal(c.size, 60, 200, _CAP.size),
    per: numVal(c.per, 1, 5, _CAP.per),
    upper: c.upper === undefined ? _CAP.upper : Boolean(c.upper),
    pop: numVal(c.pop, 100, 120, _CAP.pop),
    y: pctVal(c.y),
    bg: Boolean(c.bg),
    bgc: hexVal(c.bgc, _CAP.bgc),
  };
  const hookBg = h.bg === undefined ? true : Boolean(h.bg);
  const hook = {
    show: h.show === undefined ? true : Boolean(h.show),
    y: pctVal(h.y),
    font: FONTS[h.font] ? h.font : _HOOK.font,
    color: hexVal(h.color, _HOOK.color),
    bg: hookBg,
    bgc: hexVal(h.bgc, _HOOK.bgc),
    outline: numVal(h.outline, 0, 14, hookBg ? 0 : 6),
    size: numVal(h.size, 60, 160, 96),
    upper: Boolean(h.upper),
  };
  const cs = r.cam_style && typeof r.cam_style === 'object' ? r.cam_style : {};
  const cam_style = {
    r: numVal(cs.r, 0, 50, 0),
    bw: numVal(cs.bw, 0, 24, 0),
    bc: hexVal(cs.bc, 'FFFFFF'),
  };
  const layout = LAYOUTS.includes(r.layout) ? r.layout : 'blur';
  const cam = layout === 'podcast' ? null : cleanCam(r.cam);
  return { cap, hook, cam, cam_style, cam_src: cleanCam(r.cam_src), game_src: cleanCam(r.game_src), layout };
}

function cleanName(v) {
  return String(v ?? '').replace(/[\x00-\x1f\x7f<>{}]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
}

function readFontMetrics(fontName) {
  const file = FONTS[fontName] || FONTS['Poppins ExtraBold'];
  try {
    const buf = fs.readFileSync(path.join(FONTS_DIR, file));
    const numTables = buf.readUInt16BE(4);
    const tables = {};
    for (let i = 0; i < numTables; i++) {
      const off = 12 + 16 * i;
      const tag = buf.subarray(off, off + 4).toString('ascii');
      tables[tag] = buf.readUInt32BE(off + 8);
    }
    const upm = buf.readUInt16BE(tables.head + 18);
    const o = tables['OS/2'];
    const asc = buf.readUInt16BE(o + 74);
    const desc = buf.readUInt16BE(o + 76);
    const cap = buf.readInt16BE(o + 88) || Math.round(upm * 0.7);
    return { upm, asc, desc, cap };
  } catch {
    return { upm: 1000, asc: 800, desc: 200, cap: 700 };
  }
}

const FONT_METRICS = Object.fromEntries(Object.keys(FONTS).map((name) => [name, readFontMetrics(name)]));

function emRatio(name) {
  const m = FONT_METRICS[name] || FONT_METRICS['Poppins ExtraBold'];
  return Math.round((m.upm / (m.asc + m.desc)) * 10000) / 10000;
}

function hookScale(name) {
  const base = FONT_METRICS[_HOOK.font];
  const f = FONT_METRICS[name] || base;
  const val = (base.cap / (base.asc + base.desc)) / (f.cap / (f.asc + f.desc));
  return Math.round(val * 10000) / 10000;
}

const EM_MAP = Object.fromEntries(Object.keys(FONTS).map((n) => [n, emRatio(n)]));
const HK_MAP = Object.fromEntries(Object.keys(FONTS).map((n) => [n, hookScale(n)]));

// In-memory per-user template store: uid -> { list: [], default: '' }
const userTemplates = new Map();

function userRecord(uid) {
  let rec = userTemplates.get(uid);
  if (!rec) {
    rec = { list: [], default: '' };
    userTemplates.set(uid, rec);
  }
  return rec;
}

export function getTemplate(uid, tid) {
  if (BY_ID.has(tid)) return structuredClone(BY_ID.get(tid));
  if (!tid || !uid) return null;
  const found = userRecord(uid).list.find((t) => t.id === tid);
  return found ? structuredClone(found) : null;
}

export function defaultTemplateId(uid) {
  const rec = userRecord(uid);
  if (rec.default && (BY_ID.has(rec.default) || rec.list.some((t) => t.id === rec.default))) {
    return rec.default;
  }
  return DEFAULT_ID;
}

export function pickTemplate(uid, tid = null, creator = null) {
  for (const candidate of [tid, creator?.template]) {
    if (candidate) {
      const got = getTemplate(uid, candidate);
      if (got) return { id: got.id, look: cleanLook(got.look) };
    }
  }
  const d = defaultTemplateId(uid);
  const got = getTemplate(uid, d) || BY_ID.get(DEFAULT_ID);
  return { id: d, look: cleanLook(got.look) };
}

export function allTemplates(uid) {
  const rec = userRecord(uid);
  return {
    builtin: BUILTIN.map((t) => ({ ...structuredClone(t), builtin: true, hq: false })),
    own: rec.list.map((t) => ({ ...structuredClone(t), hq: false })),
    default: defaultTemplateId(uid),
    fonts: { ...FONTS },
    anims: { ...ANIMS },
    layouts: { ...LAYOUT_NAMES },
    em: EM_MAP,
    hk: HK_MAP,
    sample_cam: null,
    sample_v: 1,
  };
}

export function addTemplate(uid, data = {}) {
  const rec = userRecord(uid);
  if (rec.list.length >= MAX_OWN) {
    const err = new Error(`You can keep up to ${MAX_OWN} styles. Delete one to make room.`);
    err.status = 400;
    throw err;
  }
  const t = {
    id: 't-' + crypto.randomBytes(4).toString('hex'),
    name: cleanName(data.name) || 'My style',
    look: cleanLook(data.look),
  };
  rec.list.push(t);
  if (data.default) rec.default = t.id;
  return structuredClone(t);
}

export function editTemplate(uid, tid, data = {}) {
  const rec = userRecord(uid);
  const t = rec.list.find((x) => x.id === tid);
  if (!t) {
    const err = new Error('That style isn\'t there any more.');
    err.status = 404;
    throw err;
  }
  if ('name' in data) t.name = cleanName(data.name) || t.name;
  if ('look' in data) t.look = cleanLook(data.look);
  return structuredClone(t);
}

export function dropTemplate(uid, tid) {
  const rec = userRecord(uid);
  if (!rec.list.some((x) => x.id === tid)) {
    const err = new Error('That style isn\'t there any more.');
    err.status = 404;
    throw err;
  }
  rec.list = rec.list.filter((x) => x.id !== tid);
  if (rec.default === tid) rec.default = '';
}

export function setDefaultTemplate(uid, tid) {
  if (!getTemplate(uid, tid)) {
    const err = new Error('That style isn\'t there any more.');
    err.status = 404;
    throw err;
  }
  userRecord(uid).default = tid;
}
