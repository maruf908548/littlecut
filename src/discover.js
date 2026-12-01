const TWITCH_GQL = 'https://gql.twitch.tv/gql';
const TWITCH_CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
};

export const LANGS = {
  en: 'English', es: 'Spanish', pt: 'Portuguese', de: 'German', fr: 'French', ru: 'Russian',
  ja: 'Japanese', ko: 'Korean', it: 'Italian', tr: 'Turkish', ar: 'Arabic', hi: 'Hindi', any: 'Any language',
};

export const GROUPS = { celebs: 'Streamer celebs', chatting: 'Just chatting', gaming: 'Gaming' };

const NOT_GAMING = new Set([
  'just chatting', 'irl', 'special events', 'music', 'art', 'asmr', 'talk shows & podcasts', 'sports',
  'pools, hot tubs, and beaches', 'travel & outdoors', 'food & drink', 'makers & crafting', 'politics',
  'software and game development', 'science & technology', 'animals, aquariums, and zoos', 'slots',
  'fitness & health', 'beauty & body art', 'dj', 'djs', 'co-working & studying', 'virtual casino',
  'always on', 'crypto', 'watch parties',
]);

export const FAMOUS = [
  ['Kai Cenat', 'celebs', { twitch: 'kaicenat' }],
  ['IShowSpeed', 'celebs', { youtube: '@IShowSpeed', twitch: 'ishowspeed' }],
  ['Adin Ross', 'celebs', { kick: 'adinross', twitch: 'adinross' }],
  ['Marlon', 'celebs', { twitch: 'marlon' }],
  ['Fanum', 'celebs', { twitch: 'fanum' }],
  ['Duke Dennis', 'celebs', { twitch: 'duke' }],
  ['Agent 00', 'celebs', { twitch: 'agent00' }],
  ['PlaqueBoyMax', 'celebs', { twitch: 'plaqueboymax' }],
  ['Jynxzi', 'celebs', { twitch: 'jynxzi' }],
  ['Lacy', 'celebs', { twitch: 'lacy' }],
  ['CaseOh', 'celebs', { twitch: 'caseoh_' }],
  ['N3on', 'celebs', { kick: 'n3on', twitch: 'n3on' }],
  ['xQc', 'chatting', { kick: 'xqc', twitch: 'xqc' }],
  ['HasanAbi', 'chatting', { twitch: 'hasanabi' }],
  ['Asmongold', 'chatting', { twitch: 'zackrawrr' }],
  ['Pokimane', 'chatting', { twitch: 'pokimane' }],
  ['Emiru', 'chatting', { twitch: 'emiru' }],
  ['Mizkif', 'chatting', { twitch: 'mizkif' }],
  ['ExtraEmily', 'chatting', { twitch: 'extraemily' }],
  ['Ninja', 'gaming', { twitch: 'ninja' }],
  ['shroud', 'gaming', { twitch: 'shroud' }],
  ['summit1g', 'gaming', { twitch: 'summit1g' }],
  ['TimTheTatman', 'gaming', { twitch: 'timthetatman' }],
  ['Clix', 'gaming', { twitch: 'clix' }],
  ['TenZ', 'gaming', { twitch: 'tenz' }],
  ['Tarik', 'gaming', { twitch: 'tarik' }],
  ['moistcr1tikal', 'gaming', { twitch: 'moistcr1tikal' }],
];

const IMG_HOSTS = new Set([
  'yt3.googleusercontent.com',
  'yt3.ggpht.com',
  'static-cdn.jtvnw.net',
  'files.kick.com',
  'crusercontent.com',
]);

const cache = new Map();
const imgCache = new Map();

function urlFor(platform, handle) {
  if (platform === 'twitch') return `https://www.twitch.tv/${handle.toLowerCase()}`;
  if (platform === 'kick') return `https://kick.com/${handle.toLowerCase()}`;
  return `https://www.youtube.com/${handle}`;
}

export function picProxy(url, w = 160) {
  if (!url) return '';
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' && (IMG_HOSTS.has(u.hostname) || u.hostname.endsWith('.jtvnw.net') || u.hostname.endsWith('.googleusercontent.com'))) {
      return `/api/discover/img?u=${encodeURIComponent(url)}&w=${w}`;
    }
  } catch {}
  return '';
}

async function gql(query, variables) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(TWITCH_GQL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Client-ID': TWITCH_CLIENT_ID, ...UA },
      body: JSON.stringify({ query, variables }),
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error(`Twitch HTTP ${r.status}`);
    const d = await r.json();
    return d.data || {};
  } finally {
    clearTimeout(timer);
  }
}

const STREAM_FIELDS = 'viewersCount title language game{displayName} previewImageURL(width:440,height:248) contentClassificationLabels{id} broadcaster{login displayName profileImageURL(width:70) followers{totalCount}}';

function streamRow(n) {
  const b = n.broadcaster || {};
  const login = (b.login || '').toLowerCase();
  return {
    key: `twitch:${login}`,
    name: b.displayName || login,
    platform: 'twitch',
    channels: { twitch: urlFor('twitch', login) },
    viewers: n.viewersCount || 0,
    title: String(n.title || '').trim().slice(0, 140),
    game: n.game?.displayName || '',
    lang: String(n.language || '').toLowerCase(),
    thumb: picProxy(n.previewImageURL || '', 640),
    pic: picProxy(b.profileImageURL || ''),
    followers: b.followers?.totalCount ?? null,
    gated: Boolean(n.contentClassificationLabels?.length),
  };
}

async function cached(key, ttlSec, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlSec * 1000) return hit.val;
  try {
    const val = await fn();
    cache.set(key, { at: Date.now(), val });
    return val;
  } catch (err) {
    if (hit) return hit.val;
    throw err;
  }
}

export async function topLive(lang = 'en', kind = 'gaming', n = 24) {
  const l = LANGS[lang] ? lang : 'en';
  const k = kind === 'all' ? 'all' : 'gaming';
  return cached(`top:${l}:${k}`, 120, async () => {
    try {
      const opts = { sort: 'VIEWER_COUNT' };
      if (l !== 'any') opts.languages = [l.toUpperCase()];
      const q = `query($o:StreamOptions,$a:Cursor){streams(first:30,after:$a,options:$o){edges{cursor node{${STREAM_FIELDS}}}}}`;
      const d = await gql(q, { o: opts, a: null });
      let rows = (d.streams?.edges || []).map((e) => e.node).filter(Boolean).map(streamRow);
      if (k === 'gaming') {
        rows = rows.filter((r) => r.game && !NOT_GAMING.has(r.game.toLowerCase()));
      }
      return rows.slice(0, n);
    } catch {
      return [];
    }
  });
}

export async function gameLive(games = ['Grand Theft Auto VI', 'Grand Theft Auto V'], n = 30) {
  return cached(`game:${games.join('|')}`, 120, async () => {
    try {
      const q = `query($n:String!){game(name:$n){streams(first:30){edges{node{${STREAM_FIELDS}}}}}}`;
      const all = [];
      for (const g of games) {
        const d = await gql(q, { n: g });
        for (const e of d.game?.streams?.edges || []) {
          if (e.node) all.push(streamRow(e.node));
        }
      }
      all.sort((a, b) => (b.viewers || 0) - (a.viewers || 0));
      const seen = new Set();
      return all.filter((r) => !seen.has(r.key) && seen.add(r.key)).slice(0, n);
    } catch {
      return [];
    }
  });
}

export async function famous() {
  return cached('famous', 120, async () => {
    const twLogins = FAMOUS.flatMap(([, , ch]) => (ch.twitch ? [ch.twitch] : []));
    let twMap = {};
    try {
      const q = 'query($l:[String!]){users(logins:$l){login displayName profileImageURL(width:150) followers{totalCount} offlineImageURL bannerImageURL stream{viewersCount title game{displayName} previewImageURL(width:440,height:248) contentClassificationLabels{id}}}}';
      const d = await gql(q, { l: twLogins });
      for (const u of d.users || []) {
        if (!u) continue;
        const st = u.stream;
        twMap[u.login.toLowerCase()] = {
          followers: u.followers?.totalCount ?? null,
          pic: u.profileImageURL || '',
          cover: u.bannerImageURL || u.offlineImageURL || '',
          live: st
            ? {
                platform: 'twitch',
                viewers: st.viewersCount || 0,
                title: String(st.title || '').slice(0, 140),
                game: st.game?.displayName || '',
                thumb: st.previewImageURL || '',
                gated: Boolean(st.contentClassificationLabels?.length),
              }
            : null,
        };
      }
    } catch {
      twMap = {};
    }

    const rows = FAMOUS.map(([name, group, ch]) => {
      const tw = ch.twitch ? twMap[ch.twitch.toLowerCase()] : null;
      const live = tw?.live ? { ...tw.live, thumb: picProxy(tw.live.thumb, 640) } : null;
      return {
        key: `famous:${name.toLowerCase().replace(/\s+/g, '')}`,
        name,
        group,
        channels: Object.fromEntries(Object.entries(ch).map(([p, h]) => [p, urlFor(p, h)])),
        followers: tw?.followers || null,
        pic: picProxy(tw?.pic || ''),
        cover: picProxy(tw?.cover || '', 640),
        live,
      };
    });
    rows.sort((a, b) => Number(Boolean(b.live)) - Number(Boolean(a.live)) || ((b.live?.viewers || 0) - (a.live?.viewers || 0)) || ((b.followers || 0) - (a.followers || 0)));
    return rows;
  });
}

export async function searchStreamers(q) {
  const clean = String(q || '').trim().slice(0, 60);
  const sq = clean.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (sq.length < 2) return [];
  return cached(`search:${clean.toLowerCase()}`, 300, async () => {
    const fam = await famous();
    const out = [];
    const seen = new Set();
    const add = (r) => {
      const k = Object.values(r.channels).sort().join('|');
      if (!seen.has(k)) {
        seen.add(k);
        out.push(r);
      }
    };
    for (const r of fam) {
      if (r.name.toLowerCase().replace(/[^a-z0-9]/g, '').includes(sq)) add(r);
    }
    try {
      const qq = 'query($s:String!){searchFor(userQuery:$s,platform:"web",target:{index:USER}){users{items{login displayName profileImageURL(width:150) offlineImageURL bannerImageURL followers{totalCount} stream{viewersCount title game{displayName} previewImageURL(width:440,height:248)}}}}}';
      const d = await gql(qq, { s: clean });
      for (const u of (d.searchFor?.users?.items || []).slice(0, 12)) {
        const login = (u.login || '').toLowerCase();
        const st = u.stream;
        const f = u.followers?.totalCount || 0;
        if (f < 500 && !st) continue;
        add({
          key: `twitch:${login}`,
          name: u.displayName || login,
          group: '',
          channels: { twitch: urlFor('twitch', login) },
          followers: f,
          pic: picProxy(u.profileImageURL || ''),
          cover: picProxy(u.bannerImageURL || u.offlineImageURL || '', 640),
          live: st
            ? {
                platform: 'twitch',
                viewers: st.viewersCount || 0,
                title: String(st.title || '').slice(0, 140),
                game: st.game?.displayName || '',
                thumb: picProxy(st.previewImageURL || '', 640),
              }
            : null,
        });
      }
    } catch {}
    return out.slice(0, 9);
  });
}

export async function proxyImage(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !(IMG_HOSTS.has(u.hostname) || u.hostname.endsWith('.jtvnw.net') || u.hostname.endsWith('.googleusercontent.com'))) {
    return null;
  }
  const hit = imgCache.get(url);
  if (hit && Date.now() - hit.at < 600_000) return hit.val;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(url, { headers: { ...UA, Accept: 'image/*' }, signal: ctrl.signal });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 4_000_000) return null;
    const ctype = (r.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
    const val = { buf, ctype };
    imgCache.set(url, { at: Date.now(), val });
    if (imgCache.size > 400) {
      const firstKey = imgCache.keys().next().value;
      imgCache.delete(firstKey);
    }
    return val;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function channelPreview(rawUrl) {
  const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  let u;
  try {
    u = new URL(url);
  } catch {
    const err = new Error('Paste a YouTube, Twitch or Kick channel link.');
    err.status = 400;
    throw err;
  }
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);
  const handle = parts[0] || '';
  if (host.includes('twitch.tv') && handle) {
    try {
      const q = 'query($l:String!){user(login:$l){login displayName profileImageURL(width:150) followers{totalCount}}}';
      const d = await gql(q, { l: handle.toLowerCase() });
      if (d.user) {
        return {
          platform: 'Twitch',
          name: d.user.displayName || handle,
          followers: d.user.followers?.totalCount ? `${d.user.followers.totalCount.toLocaleString()} followers` : '',
          pic: d.user.profileImageURL || '',
        };
      }
    } catch {}
    return { platform: 'Twitch', name: handle, followers: '', pic: '' };
  }
  if (host.includes('kick.com') && handle) {
    return { platform: 'Kick', name: handle, followers: '', pic: '' };
  }
  if (host.includes('youtube.com') || host === 'youtu.be') {
    return { platform: 'YouTube', name: handle.replace(/^@/, '') || 'YouTube Channel', followers: '', pic: '' };
  }
  const chErr = new Error('Paste a YouTube, Twitch or Kick channel link.');
  chErr.status = 400;
  throw chErr;
}

export async function linkPreview(rawUrl) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    const err = new Error('Paste a full link to a YouTube, Twitch or Kick video.');
    err.status = 400;
    throw err;
  }
  const host = u.hostname.toLowerCase();
  if (host.includes('youtube.com') || host === 'youtu.be') {
    try {
      const r = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(rawUrl)}&format=json`);
      if (r.ok) {
        const d = await r.json();
        return { title: d.title || 'YouTube Video', uploader: d.author_name || 'YouTube', duration: 0, thumb: d.thumbnail_url || '' };
      }
    } catch {}
    return { title: 'YouTube Video', uploader: 'YouTube', duration: 0, thumb: '' };
  }
  if (host.includes('twitch.tv')) {
    return { title: 'Twitch Video', uploader: u.pathname.split('/')[1] || 'Twitch', duration: 0, thumb: '' };
  }
  if (host.includes('kick.com')) {
    return { title: 'Kick Video', uploader: u.pathname.split('/')[1] || 'Kick', duration: 0, thumb: '' };
  }
  const lnkErr = new Error('Paste a full link to a YouTube, Twitch or Kick video.');
  lnkErr.status = 400;
  throw lnkErr;
}

export async function listCampaigns() {
  return cached('campaigns', 1800, async () => {
    try {
      const r = await fetch('https://contentrewards.com/c/discover/clipping', { headers: { ...UA, Accept: 'text/html' } });
      if (!r.ok) return [];
      const html = await r.text();
      const pieces = [];
      const re = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
      let m;
      while ((m = re.exec(html)) !== null) {
        try {
          pieces.push(JSON.parse('"' + m[1] + '"'));
        } catch {}
      }
      const text = pieces.join('');
      const idx = text.indexOf('"campaigns":[');
      if (idx === -1) return [];
      const arrStart = idx + '"campaigns":'.length;
      let depth = 0;
      let end = arrStart;
      for (let i = arrStart; i < text.length; i++) {
        if (text[i] === '[') depth++;
        else if (text[i] === ']') {
          depth--;
          if (depth === 0) {
            end = i + 1;
            break;
          }
        }
      }
      const arr = JSON.parse(text.slice(arrStart, end));
      const platsMap = { tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube', x: 'X', facebook: 'Facebook', snapchat: 'Snapchat' };
      return arr
        .filter((c) => c && c.id && c.title)
        .slice(0, 50)
        .map((c) => ({
          id: String(c.id),
          title: String(c.title).slice(0, 120),
          brand: String(c.brand || '').slice(0, 60),
          category: String(c.category || '').slice(0, 40),
          about: String(c.description || '').slice(0, 500),
          rate: Number(c.payoutSortRaw || 0),
          pool: c.type !== 'cpm',
          budget: Number(c.budgetTotalRaw || 0),
          spent: Number(c.budgetSpentRaw || 0),
          left: Number(c.availableBudgetRaw || 0),
          creators: Math.round(Number(c.creatorCountRaw || 0)),
          platforms: (c.platforms || []).map((p) => platsMap[p]).filter(Boolean),
          verified: Boolean(c.isVerified),
          apply: Boolean(c.requiresApplication),
          launched: Number(c.launchedAtMs || 0) / 1000,
          thumb: picProxy(String(c.thumbnail || ''), 640),
          logo: picProxy(String(c.avatar || ''), 160),
          url: `https://contentrewards.com/c/campaigns/${c.id}`,
        }));
    } catch {
      return [];
    }
  });
}
