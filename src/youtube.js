import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ANDROID_UA = 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip';
const ANDROID_VR_UA =
  'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip';
const IOS_UA = 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)';

export function extractYoutubeId(rawUrl) {
  let u;
  try {
    u = new URL(String(rawUrl || '').trim());
  } catch {
    return '';
  }
  const host = u.hostname.toLowerCase();
  if (host === 'youtu.be') {
    const id = u.pathname.split('/').filter(Boolean)[0] || '';
    return /^[\w-]{11}$/.test(id) ? id : '';
  }
  if (host.includes('youtube.com')) {
    const v = u.searchParams.get('v');
    if (v && /^[\w-]{11}$/.test(v)) return v;
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length >= 2 && ['shorts', 'live', 'embed', 'v'].includes(parts[0]) && /^[\w-]{11}$/.test(parts[1])) {
      return parts[1];
    }
  }
  return '';
}

export function parseYoutubeCookies(raw) {
  const txt = String(raw || '').trim();
  if (!txt) return { header: '', sapisid: '' };

  const pairs = new Map();
  const lines = txt.split(/\r?\n/);
  const looksNetscape = lines.some((l) => l.includes('\t') || l.startsWith('# Netscape'));
  if (looksNetscape) {
    for (const line of lines) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const cols = t.split('\t');
      if (cols.length >= 7) {
        const domain = cols[0].toLowerCase();
        if (!domain.includes('youtube.com') && !domain.includes('google.com')) continue;
        const name = cols[5]?.trim();
        const val = cols[6]?.trim();
        if (name && val !== undefined) pairs.set(name, val);
      }
    }
  } else {
    for (const part of txt.replace(/^Cookie:\s*/i, '').split(/;\s*/)) {
      const eq = part.indexOf('=');
      if (eq > 0) {
        const name = part.slice(0, eq).trim();
        const val = part.slice(eq + 1).trim();
        if (name) pairs.set(name, val);
      }
    }
  }

  if (!pairs.size) return { header: '', sapisid: '' };
  const sapisid = pairs.get('SAPISID') || pairs.get('__Secure-3PAPISID') || pairs.get('__Secure-1PAPISID') || '';
  const header = [...pairs.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  return { header, sapisid };
}

function buildSapisidAuth(sapisid, origin = 'https://www.youtube.com') {
  if (!sapisid) return '';
  const ts = Math.floor(Date.now() / 1000);
  const hash = crypto.createHash('sha1').update(`${ts} ${sapisid} ${origin}`).digest('hex');
  return `SAPISIDHASH ${ts}_${hash}`;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\\n/g, '\n');
}

function parseChaptersFromDescription(desc) {
  const lines = String(desc || '').split(/\r?\n/);
  const chapters = [];
  for (const line of lines) {
    const m = line.match(/^\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\s*[-–—|]?\s+(.+)$/);
    if (!m) continue;
    const h = Number(m[1] || 0);
    const min = Number(m[2] || 0);
    const sec = Number(m[3] || 0);
    const t = h * 3600 + min * 60 + sec;
    const label = m[4].trim().slice(0, 100);
    if (label) chapters.push({ time: t, label });
  }
  return chapters;
}

function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export async function downloadYoutubeThumbnail(vid, destPath) {
  if (!vid || !destPath) return '';
  const urls = [
    `https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`,
    `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
  ];
  for (const u of urls) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': DESKTOP_UA } });
      if (!r.ok) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 1500) continue;
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, buf);
      return destPath;
    } catch {
      // try next resolution
    }
  }
  return '';
}

async function probeRangeOk(url, ua, cookieHeader = '') {
  if (!url) return false;
  try {
    const res = await fetch(url, {
      headers: {
        Range: 'bytes=0-1023',
        'User-Agent': ua,
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
      signal: AbortSignal.timeout(7000),
    });
    return res.ok || res.status === 206;
  } catch {
    return false;
  }
}

async function pickPlayableStreams(streamingData, ua, cookieHeader = '') {
  if (!streamingData) return null;

  // 1. Combined video+audio MP4
  const combined = (streamingData.formats || [])
    .filter((f) => f?.url && String(f.mimeType || '').includes('video/mp4'))
    .sort((a, b) => (Number(b.height) || 0) - (Number(a.height) || 0));
  for (const f of combined) {
    if (await probeRangeOk(f.url, ua, cookieHeader)) {
      return { streamUrl: f.url, audioUrl: '', streamUa: ua };
    }
  }

  // 2. Separate adaptive video/mp4 + audio/mp4
  const adaptive = streamingData.adaptiveFormats || [];
  const videos = adaptive
    .filter((f) => f?.url && String(f.mimeType || '').includes('video/mp4') && (Number(f.height) || 0) <= 1080)
    .sort((a, b) => (Number(b.height) || 0) - (Number(a.height) || 0));
  const audios = adaptive
    .filter((f) => f?.url && String(f.mimeType || '').includes('audio/mp4'))
    .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
  if (videos[0]?.url && audios[0]?.url) {
    const [vOk, aOk] = await Promise.all([
      probeRangeOk(videos[0].url, ua, cookieHeader),
      probeRangeOk(audios[0].url, ua, cookieHeader),
    ]);
    if (vOk && aOk) {
      return { streamUrl: videos[0].url, audioUrl: audios[0].url, streamUa: ua };
    }
  }

  // 3. HLS manifest fallback (common with IOS client)
  if (streamingData.hlsManifestUrl) {
    try {
      const hlsRes = await fetch(streamingData.hlsManifestUrl, {
        headers: { 'User-Agent': ua, ...(cookieHeader ? { Cookie: cookieHeader } : {}) },
        signal: AbortSignal.timeout(7000),
      });
      if (hlsRes.ok) {
        return { streamUrl: streamingData.hlsManifestUrl, audioUrl: '', streamUa: ua };
      }
    } catch {
      // ignore
    }
  }

  return null;
}

export async function fetchYoutubeInfo(rawUrl, lang = 'en', rawCookies = '') {
  const vid = extractYoutubeId(rawUrl);
  if (!vid) return null;

  const cookieSource = String(rawCookies || process.env.LITTLECUT_YT_COOKIES || '').trim();
  const { header: cookieHeader, sapisid } = parseYoutubeCookies(cookieSource);

  const out = {
    videoId: vid,
    title: 'YouTube Video',
    uploader: 'YouTube',
    duration: 0,
    description: '',
    chapters: [],
    transcript: '',
    thumbUrl: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
    streamUrl: '',
    audioUrl: '',
    streamUa: ANDROID_UA,
    streamBlocked: false,
  };

  // 1. oEmbed for reliable title / author / thumb
  try {
    const r = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${vid}`)}&format=json`
    );
    if (r.ok) {
      const d = await r.json();
      if (d.title) out.title = String(d.title).trim();
      if (d.author_name) out.uploader = String(d.author_name).trim();
      if (d.thumbnail_url) out.thumbUrl = String(d.thumbnail_url);
    }
  } catch {
    // ignore
  }

  // 2. Watch page HTML for approxDurationMs, full description, visitorData, and Innertube API key
  let apiKey = '';
  let visitorData = '';
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10000);
    try {
      const r = await fetch(`https://www.youtube.com/watch?v=${vid}`, {
        headers: {
          'User-Agent': DESKTOP_UA,
          'Accept-Language': 'en-US,en;q=0.9',
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        },
        signal: ctrl.signal,
      });
      if (r.ok) {
        const html = await r.text();
        apiKey = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1] || '';
        visitorData = html.match(/"visitorData":"([^"]+)"/)?.[1] || '';
        const durMs = html.match(/"approxDurationMs":"(\d+)"/)?.[1];
        if (durMs && Number(durMs) > 0) {
          out.duration = Math.round(Number(durMs) / 1000);
        }
        const shortDesc = html.match(/"shortDescription":"((?:[^"\\]|\\.)*)"/)?.[1];
        if (shortDesc) {
          try {
            out.description = JSON.parse(`"${shortDesc}"`);
          } catch {
            out.description = decodeHtmlEntities(shortDesc);
          }
        }
        if (!out.description) {
          const metaDesc = html.match(/<meta name="description" content="([^"]*)"/)?.[1];
          if (metaDesc) out.description = decodeHtmlEntities(metaDesc);
        }
        const metaTitle = html.match(/<meta name="title" content="([^"]*)"/)?.[1];
        if (metaTitle && out.title === 'YouTube Video') {
          out.title = decodeHtmlEntities(metaTitle);
        }
      }
    } finally {
      clearTimeout(t);
    }
  } catch {
    // ignore
  }

  // 3. Innertube player clients (try ANDROID_VR, ANDROID, IOS; plus WEB when cookies are set)
  if (apiKey) {
    const clients = [
      ...(cookieHeader
        ? [
            {
              client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: lang || 'en', gl: 'US', visitorData },
              ua: DESKTOP_UA,
              withAuth: true,
            },
          ]
        : []),
      {
        client: {
          clientName: 'ANDROID_VR',
          clientVersion: '1.60.19',
          deviceMake: 'Oculus',
          deviceModel: 'Quest 3',
          osName: 'Android',
          osVersion: '12L',
          androidSdkVersion: 32,
          hl: lang || 'en',
          gl: 'US',
          ...(visitorData ? { visitorData } : {}),
        },
        ua: ANDROID_VR_UA,
        withAuth: Boolean(cookieHeader),
      },
      {
        client: { clientName: 'ANDROID', clientVersion: '20.10.38', hl: lang || 'en', gl: 'US' },
        ua: ANDROID_UA,
        withAuth: false,
      },
      {
        client: {
          clientName: 'IOS',
          clientVersion: '20.10.4',
          deviceMake: 'Apple',
          deviceModel: 'iPhone16,2',
          osName: 'iPhone',
          osVersion: '18.3.2.22D82',
          hl: lang || 'en',
          gl: 'US',
        },
        ua: IOS_UA,
        withAuth: false,
      },
    ];

    let sawBlocked = false;
    for (const c of clients) {
      try {
        const headers = {
          'Content-Type': 'application/json',
          'User-Agent': c.ua,
          ...(visitorData ? { 'X-Goog-Visitor-Id': visitorData } : {}),
        };
        if (c.withAuth && cookieHeader) {
          headers.Cookie = cookieHeader;
          headers.Origin = 'https://www.youtube.com';
          headers['X-Origin'] = 'https://www.youtube.com';
          const auth = buildSapisidAuth(sapisid);
          if (auth) headers.Authorization = auth;
        }
        const pr = await fetch(`https://www.youtube.com/youtubei/v1/player?key=${apiKey}&prettyPrint=false`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            videoId: vid,
            context: { client: c.client },
            contentCheckOk: true,
            racyCheckOk: true,
          }),
          signal: AbortSignal.timeout(10000),
        });
        if (!pr.ok) continue;
        const d = await pr.json();
        const vd = d.videoDetails || {};
        if (vd.title) out.title = String(vd.title);
        if (vd.author) out.uploader = String(vd.author);
        if (Number(vd.lengthSeconds) > 0) out.duration = Number(vd.lengthSeconds);
        if (vd.shortDescription && (!out.description || vd.shortDescription.length > out.description.length)) {
          out.description = String(vd.shortDescription);
        }

        if (!out.transcript) {
          const tracks = d.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
          const pick =
            tracks.find((tr) => tr.languageCode === lang) ||
            tracks.find((tr) => String(tr.languageCode || '').startsWith('en')) ||
            tracks[0];
          if (pick?.baseUrl) {
            try {
              const capRes = await fetch(`${pick.baseUrl}&fmt=json3`, { headers: { 'User-Agent': DESKTOP_UA } });
              if (capRes.ok) {
                const capJson = await capRes.json();
                const lines = [];
                for (const ev of capJson.events || []) {
                  if (!ev.segs) continue;
                  const txt = ev.segs.map((s) => s.utf8 || '').join('').replace(/\s+/g, ' ').trim();
                  if (!txt) continue;
                  const sec = Math.floor((ev.tStartMs || 0) / 1000);
                  lines.push(`[${formatClock(sec)}] ${txt}`);
                }
                if (lines.length) out.transcript = lines.join('\n').slice(0, 14000);
              }
            } catch {}
          }
        }

        if (d.playabilityStatus?.status === 'OK') {
          const picked = await pickPlayableStreams(d.streamingData, c.ua, c.withAuth ? cookieHeader : '');
          if (picked) {
            out.streamUrl = picked.streamUrl;
            out.audioUrl = picked.audioUrl;
            out.streamUa = picked.streamUa;
            out.streamBlocked = false;
            break;
          }
          sawBlocked = true;
        } else {
          sawBlocked = true;
        }
      } catch {
        sawBlocked = true;
      }
    }
    if (!out.streamUrl && sawBlocked) {
      out.streamBlocked = true;
    }
  }

  // 4. Fallback /next description & chapters
  if (apiKey && !out.description) {
    try {
      const nr = await fetch(`https://www.youtube.com/youtubei/v1/next?key=${apiKey}&prettyPrint=false`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': DESKTOP_UA },
        body: JSON.stringify({
          videoId: vid,
          context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'en', gl: 'US' } },
        }),
      });
      if (nr.ok) {
        const nd = await nr.json();
        const raw = JSON.stringify(nd);
        const m = raw.match(/"attributedDescriptionBodyText":\{"content":"((?:[^"\\]|\\.)*)"/);
        if (m) {
          try {
            out.description = JSON.parse(`"${m[1]}"`);
          } catch {}
        }
      }
    } catch {
      // ignore
    }
  }

  out.chapters = parseChaptersFromDescription(out.description);
  if (!out.duration || out.duration < 10) out.duration = 420;
  return out;
}
