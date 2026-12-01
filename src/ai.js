export const PROVIDERS = {
  gemini: ['Gemini', 'https://generativelanguage.googleapis.com/v1beta/models', 'gemini', 'https://aistudio.google.com/apikey', 'gemini-2.5-flash'],
  openai: ['OpenAI', 'https://api.openai.com/v1', 'openai', 'https://platform.openai.com/api-keys', 'gpt-4o-mini'],
  xai: ['Grok', 'https://api.x.ai/v1', 'openai', 'https://console.x.ai', 'grok-4'],
  groq: ['Groq', 'https://api.groq.com/openai/v1', 'openai', 'https://console.groq.com/keys', 'llama-3.3-70b-versatile'],
  openrouter: ['OpenRouter', 'https://openrouter.ai/api/v1', 'openai', 'https://openrouter.ai/keys', 'google/gemini-2.5-flash'],
  anthropic: ['Claude', 'https://api.anthropic.com/v1', 'anthropic', 'https://console.anthropic.com', ''],
  deepseek: ['DeepSeek', 'https://api.deepseek.com/v1', 'openai', 'https://platform.deepseek.com/api_keys', 'deepseek-chat'],
  mistral: ['Mistral', 'https://api.mistral.ai/v1', 'openai', 'https://console.mistral.ai/api-keys', 'mistral-small-latest'],
  together: ['Together AI', 'https://api.together.xyz/v1', 'openai', 'https://api.together.ai/settings/api-keys', ''],
  fireworks: ['Fireworks AI', 'https://api.fireworks.ai/inference/v1', 'openai', 'https://fireworks.ai/account/api-keys', ''],
  cerebras: ['Cerebras', 'https://api.cerebras.ai/v1', 'openai', 'https://cloud.cerebras.ai', ''],
  nvidia: ['NVIDIA', 'https://integrate.api.nvidia.com/v1', 'openai', 'https://build.nvidia.com', ''],
  moonshot: ['Moonshot (Kimi)', 'https://api.moonshot.ai/v1', 'openai', 'https://platform.moonshot.ai/console/api-keys', ''],
  qwen: ['Qwen (Alibaba)', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', 'openai', 'https://bailian.console.alibabacloud.com', 'qwen-plus'],
  lmstudio: ['LM Studio (on this machine)', 'http://127.0.0.1:1234/v1', 'openai', 'https://lmstudio.ai', ''],
  ollama: ['Ollama (on this machine)', 'http://127.0.0.1:11434/v1', 'openai', 'https://ollama.com', 'llama3.1'],
  custom: ['Custom (OpenAI-compatible)', '', 'openai', '', ''],
};

const ALIASES = { google: 'gemini', grok: 'xai', claude: 'anthropic', local: 'ollama' };
const NO_KEY = new Set(['ollama', 'lmstudio', 'custom']);

const envProviderRaw = (process.env.LITTLECUT_AI_PROVIDER || 'gemini').trim().toLowerCase();
const envModels = (process.env.LITTLECUT_AI_MODELS || '').split(',').map((m) => m.trim()).filter(Boolean);
const envBaseUrl = (process.env.LITTLECUT_AI_BASE_URL || '').trim().replace(/\/+$/, '');
const envKey = (process.env.LITTLECUT_AI_KEY || '').trim();

let savedConfig = null;
let lastProblem = { text: '', at: 0 };

function normProvider(p) {
  const low = String(p || '').trim().toLowerCase();
  return ALIASES[low] || low;
}

export function currentAi() {
  if (savedConfig && savedConfig.provider) {
    return {
      provider: normProvider(savedConfig.provider),
      models: [...(savedConfig.models || [])],
      base_url: String(savedConfig.base_url || '').replace(/\/+$/, ''),
      key: String(savedConfig.key || ''),
    };
  }
  return {
    provider: normProvider(envProviderRaw),
    models: [...envModels],
    base_url: envBaseUrl,
    key: envKey,
  };
}

export function aiLabel() {
  const c = currentAi();
  return PROVIDERS[c.provider]?.[0] || '';
}

function aiError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function cleanUpstreamError(status, rawText) {
  let parsedMsg = '';
  try {
    const j = JSON.parse(rawText);
    parsedMsg = j?.error?.message || j?.error?.detail || (typeof j?.error === 'string' ? j.error : '') || j?.detail || j?.message || '';
  } catch {
    // plain text
  }
  const clean = String(parsedMsg || rawText || '').replace(/\s+/g, ' ').trim().slice(0, 220);
  if (status === 401 || status === 403) {
    return clean ? `Invalid API key or access denied: ${clean}` : 'Invalid API key or access denied. Check your key and try again.';
  }
  if (status === 404) {
    return clean ? `Model or endpoint not found: ${clean}` : 'Model or endpoint not found (404). Check the model name and service address.';
  }
  return clean ? `AI service error (${status}): ${clean}` : `AI service returned HTTP ${status}.`;
}

function normalizeBase(how, rawBase) {
  let base = String(rawBase || '').trim().replace(/\/+$/, '');
  if (!base) return '';
  if (how === 'gemini') {
    base = base.replace(/\/[^/]+:generateContent$/i, '');
    if (/^https:\/\/generativelanguage\.googleapis\.com$/i.test(base)) return `${base}/v1beta/models`;
    if (/\/v1(?:beta|alpha)?$/i.test(base)) return `${base}/models`;
    return base;
  }
  if (how === 'anthropic') {
    return base.replace(/\/(?:messages|models)$/i, '');
  }
  return base.replace(/\/(?:chat\/completions|completions|models)$/i, '');
}

function normalizeModel(how, model) {
  const m = String(model || '').trim();
  return how === 'gemini' ? m.replace(/^models\//i, '') : m;
}

export function aiBaseUrl(c = currentAi()) {
  const how = PROVIDERS[c.provider]?.[2] || 'openai';
  return normalizeBase(how, c.base_url) || PROVIDERS[c.provider]?.[1] || '';
}

export function aiReady() {
  const c = currentAi();
  return Boolean(PROVIDERS[c.provider] && c.models.length && aiBaseUrl(c) && (c.key || NO_KEY.has(c.provider)));
}

export function aiProblem() {
  if (lastProblem.text && Date.now() / 1000 - lastProblem.at < 6 * 3600) {
    return lastProblem.text;
  }
  return '';
}

export function publicAi() {
  const c = currentAi();
  return {
    provider: c.provider,
    models: c.models,
    base_url: c.base_url,
    has_key: Boolean(c.key),
    key_hint: c.key.length >= 12 ? c.key.slice(-4) : '',
    ready: aiReady(),
    label: aiLabel(),
    saved_here: Boolean(savedConfig?.provider),
    providers: Object.entries(PROVIDERS).map(([id, v]) => ({
      id,
      label: v[0],
      address: v[1],
      needs_key: !NO_KEY.has(id),
      key_url: v[3],
      example: v[4],
    })),
  };
}

export function saveAi(providerId, modelIds, address = '', newKey = null) {
  const p = normProvider(providerId);
  if (!PROVIDERS[p]) throw aiError(400, 'Choose one of the AI services in the list.');
  const how = PROVIDERS[p][2];
  const rawList = Array.isArray(modelIds) ? modelIds : String(modelIds || '').split(',');
  const ms = rawList.map((m) => normalizeModel(how, m).slice(0, 120)).filter(Boolean).slice(0, 5);
  if (!ms.length) throw aiError(400, 'Enter the model to use.');
  if (ms.some((m) => !/^[\w.\-:/@]+$/.test(m))) throw aiError(400, 'A model id has letters, digits and . - : / only.');
  const addr = String(address || '').trim().replace(/\/+$/, '').slice(0, 300);
  if (addr && !/^https?:\/\/\S+$/.test(addr)) throw aiError(400, 'The address has to start with http:// or https://');
  if (p === 'custom' && !addr) throw aiError(400, 'A custom service needs its address, for example http://127.0.0.1:1234/v1');
  const old = currentAi();
  const k = newKey === null && old.provider === p ? old.key : String(newKey || '').trim().slice(0, 400);
  if (!k && !NO_KEY.has(p)) throw aiError(400, 'Paste the key for this service.');
  savedConfig = { provider: p, models: ms, base_url: addr, key: k };
  lastProblem = { text: '', at: 0 };
  return publicAi();
}

export function removeAiKey() {
  const c = currentAi();
  savedConfig = { provider: c.provider, models: c.models, base_url: c.base_url, key: '' };
  lastProblem = { text: '', at: 0 };
  return publicAi();
}

export async function listAiModels(providerId, address, withKey) {
  const c = currentAi();
  const p = normProvider(providerId || c.provider);
  if (!PROVIDERS[p]) throw aiError(400, 'Choose one of the AI services in the list.');
  const how = PROVIDERS[p][2];
  const k = String(withKey || '').trim() || (c.provider === p ? c.key : '');
  const base = normalizeBase(how, address) || (c.provider === p ? normalizeBase(how, c.base_url) : '') || PROVIDERS[p][1];
  if (!base) throw aiError(400, "Enter the service's address first.");

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    let resp;
    try {
      if (how === 'gemini') {
        resp = await fetch(`${base}?pageSize=200`, { headers: { 'x-goog-api-key': k }, signal: ctrl.signal });
      } else if (how === 'anthropic') {
        resp = await fetch(`${base}/models?limit=200`, {
          headers: { 'x-api-key': k, 'anthropic-version': '2023-06-01' },
          signal: ctrl.signal,
        });
      } else {
        resp = await fetch(`${base}/models`, {
          headers: k ? { Authorization: `Bearer ${k}` } : {},
          signal: ctrl.signal,
        });
      }
    } catch (netErr) {
      if (netErr?.name === 'AbortError') throw aiError(504, 'The AI service took too long to answer. Try again.');
      throw aiError(502, 'Could not reach that AI service. Check the address and try again.');
    }
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw aiError(resp.status >= 400 && resp.status < 500 ? 400 : 502, cleanUpstreamError(resp.status, txt));
    }
    const data = await resp.json();
    let found = [];
    if (how === 'gemini') {
      for (const m of data.models || []) {
        if (!(m.supportedGenerationMethods || []).includes('generateContent')) continue;
        const mid = String(m.name || '').split('/').pop() || '';
        const low = mid.toLowerCase();
        if (mid && low !== 'aqa' && !['-tts', '-image', 'imagen-', 'veo-', 'lyria-', 'embedding'].some((t) => low.includes(t))) {
          found.push(mid);
        }
      }
    } else {
      const rows = Array.isArray(data) ? data : data.data || [];
      found = rows.map((m) => (m && typeof m === 'object' ? String(m.id || '') : '')).filter(Boolean);
    }
    return [...new Set(found)].slice(0, 400);
  } finally {
    clearTimeout(timer);
  }
}

export async function testAi() {
  const c = currentAi();
  if (!aiReady()) throw aiError(400, 'Save a provider, model, and API key first.');
  const how = PROVIDERS[c.provider][2];
  const model = normalizeModel(how, c.models[0]);
  const base = aiBaseUrl(c);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    let resp;
    try {
      if (how === 'gemini') {
        resp = await fetch(`${base}/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': c.key },
          body: JSON.stringify({ contents: [{ parts: [{ text: 'Say ok' }] }], generationConfig: { maxOutputTokens: 4 } }),
          signal: ctrl.signal,
        });
      } else if (how === 'anthropic') {
        resp = await fetch(`${base}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': c.key, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ model, max_tokens: 4, messages: [{ role: 'user', content: 'Say ok' }] }),
          signal: ctrl.signal,
        });
      } else {
        resp = await fetch(`${base}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(c.key ? { Authorization: `Bearer ${c.key}` } : {}) },
          body: JSON.stringify({ model, max_tokens: 4, messages: [{ role: 'user', content: 'Say ok' }] }),
          signal: ctrl.signal,
        });
      }
    } catch (netErr) {
      if (netErr?.name === 'AbortError') throw aiError(504, 'The AI service took too long to answer. Try again.');
      throw aiError(502, 'Could not reach the AI service. Check the address and your connection.');
    }
    if (resp.status === 429 || resp.status >= 500) {
      return { ok: true, model, busy: true };
    }
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw aiError(resp.status >= 400 && resp.status < 500 ? 400 : 502, cleanUpstreamError(resp.status, txt));
    }
    lastProblem = { text: '', at: 0 };
    return { ok: true, model, busy: false };
  } catch (err) {
    lastProblem = { text: err.message, at: Date.now() / 1000 };
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function sanitizeControlCharsInStrings(str) {
  let out = '';
  let inStr = false;
  let esc = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (esc) {
      out += ch;
      esc = false;
      continue;
    }
    if (inStr) {
      if (ch === '\\') {
        out += ch;
        esc = true;
      } else if (ch === '"') {
        out += ch;
        inStr = false;
      } else if (ch === '\n' || ch === '\r') {
        out += ' ';
      } else if (ch === '\t') {
        out += ' ';
      } else if (ch.charCodeAt(0) < 32) {
        out += ' ';
      } else {
        out += ch;
      }
    } else {
      if (ch === '"') inStr = true;
      out += ch;
    }
  }
  return out;
}

function tryJsonParse(text) {
  if (!text) return null;
  const variants = [
    text,
    text.replace(/,\s*([}\]])/g, '$1'),
    sanitizeControlCharsInStrings(text).replace(/,\s*([}\]])/g, '$1'),
  ];
  for (const v of variants) {
    try {
      return JSON.parse(v);
    } catch {
      // try next cleanup
    }
  }
  return null;
}

function extractBalancedBlocks(text) {
  const blocks = [];
  let inStr = false;
  let esc = false;
  let depth = 0;
  let start = -1;
  let openCh = '';
  let closeCh = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (esc) {
      esc = false;
      continue;
    }
    if (inStr) {
      if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (depth === 0 && (ch === '{' || ch === '[')) {
      start = i;
      openCh = ch;
      closeCh = ch === '{' ? '}' : ']';
      depth = 1;
    } else if (depth > 0) {
      if (ch === openCh) depth++;
      else if (ch === closeCh) {
        depth--;
        if (depth === 0 && start !== -1) {
          blocks.push(text.slice(start, i + 1));
          start = -1;
        }
      }
    }
  }
  return blocks;
}

function parseRobustJson(raw) {
  const clean = String(raw || '')
    .replace(/^\uFEFF/, '')
    .replace(/```(?:json)?\s*/gi, '')
    .replace(/```/g, '')
    .trim();

  const direct = tryJsonParse(clean);
  if (direct && typeof direct === 'object') return direct;

  // Scan balanced JSON blocks from last to first (in case commentary/thoughts preceded JSON)
  const blocks = extractBalancedBlocks(clean);
  for (let i = blocks.length - 1; i >= 0; i--) {
    const parsed = tryJsonParse(blocks[i]);
    if (parsed && typeof parsed === 'object') return parsed;
  }

  // Fallback recovery for truncated "clips": [ {...}, {...}, ...
  const clipsIdx = clean.indexOf('"clips"');
  const arrStart = clipsIdx !== -1 ? clean.indexOf('[', clipsIdx) : clean.indexOf('[');
  if (arrStart !== -1) {
    const inner = clean.slice(arrStart + 1);
    const clipBlocks = extractBalancedBlocks(inner);
    const recovered = [];
    for (const blk of clipBlocks) {
      const obj = tryJsonParse(blk);
      if (obj && typeof obj === 'object' && ('start' in obj || 'title' in obj || 'hook' in obj)) {
        recovered.push(obj);
      }
    }
    if (recovered.length) return { clips: recovered };
  }

  // Last try with detailed SyntaxError message
  return JSON.parse(clean);
}

async function callAiJson(prompt, maxTokens = 8192, responseSchema = null) {
  const c = currentAi();
  if (!aiReady()) throw aiError(400, 'Add your AI key first. Open AI on the left and paste your key.');
  const how = PROVIDERS[c.provider][2];
  const base = aiBaseUrl(c);
  const models = c.models.map((m) => normalizeModel(how, m)).filter(Boolean);
  let lastErr = null;

  for (const model of models) {
    const attempts = how === 'gemini' && responseSchema ? [true, false] : [false];
    for (const useSchema of attempts) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 55000);
      try {
        let resp;
        try {
          if (how === 'gemini') {
            const genCfg = {
              responseMimeType: 'application/json',
              maxOutputTokens: Math.max(8192, maxTokens),
              temperature: 0.4,
            };
            if (useSchema && responseSchema) genCfg.responseSchema = responseSchema;
            resp = await fetch(`${base}/${encodeURIComponent(model)}:generateContent`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': c.key },
              body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: genCfg,
              }),
              signal: ctrl.signal,
            });
          } else if (how === 'anthropic') {
            resp = await fetch(`${base}/messages`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-api-key': c.key, 'anthropic-version': '2023-06-01' },
              body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] }),
              signal: ctrl.signal,
            });
          } else {
            resp = await fetch(`${base}/chat/completions`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...(c.key ? { Authorization: `Bearer ${c.key}` } : {}) },
              body: JSON.stringify({
                model,
                max_tokens: maxTokens,
                temperature: 0.4,
                messages: [{ role: 'user', content: prompt }],
              }),
              signal: ctrl.signal,
            });
          }
        } catch (netErr) {
          if (netErr?.name === 'AbortError') throw aiError(504, 'The AI service took too long to answer. Try again.');
          throw aiError(502, 'Could not reach the AI service. Check your connection or service address.');
        }

        if (!resp.ok) {
          const txt = await resp.text().catch(() => '');
          // If Gemini rejected responseSchema on a specific model/proxy, retry once without schema
          if (useSchema && resp.status === 400 && /schema/i.test(txt)) {
            continue;
          }
          lastErr = aiError(resp.status >= 400 && resp.status < 500 ? 400 : 502, cleanUpstreamError(resp.status, txt));
          break;
        }

        const d = await resp.json();
        let raw = '';
        let tokensIn = 0;
        let tokensOut = 0;
        if (how === 'gemini') {
          const parts = d.candidates?.[0]?.content?.parts || [];
          const answerParts = parts.filter((p) => !p.thought && typeof p.text === 'string');
          const picked = answerParts.length ? answerParts : parts.filter((p) => typeof p.text === 'string');
          raw = picked.map((p) => p.text || '').join('\n');
          tokensIn = Number(d.usageMetadata?.promptTokenCount || 0);
          tokensOut = Number(d.usageMetadata?.candidatesTokenCount || 0);
        } else if (how === 'anthropic') {
          raw = d.content?.[0]?.text || '';
          tokensIn = Number(d.usage?.input_tokens || 0);
          tokensOut = Number(d.usage?.output_tokens || 0);
        } else {
          raw = d.choices?.[0]?.message?.content || '';
          tokensIn = Number(d.usage?.prompt_tokens || 0);
          tokensOut = Number(d.usage?.completion_tokens || 0);
        }

        const parsed = parseRobustJson(raw);
        if (!parsed || typeof parsed !== 'object') {
          lastErr = aiError(502, 'The AI did not return valid JSON.');
          break;
        }
        lastProblem = { text: '', at: 0 };
        return {
          parsed,
          tokensIn: tokensIn || Math.ceil(prompt.length / 4),
          tokensOut: tokensOut || Math.ceil(raw.length / 4),
        };
      } catch (err) {
        lastErr = err?.status ? err : aiError(502, err?.message || 'AI call failed.');
      } finally {
        clearTimeout(timer);
      }
    }
  }
  const finalErr = lastErr || aiError(502, 'The AI service did not respond.');
  lastProblem = { text: finalErr.message, at: Date.now() / 1000 };
  throw finalErr;
}

const CLIPS_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    clips: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          start: { type: 'NUMBER' },
          end: { type: 'NUMBER' },
          score: { type: 'INTEGER' },
          category: { type: 'STRING' },
          hook: { type: 'STRING' },
          title: { type: 'STRING' },
          description: { type: 'STRING' },
          reason: { type: 'STRING' },
          hashtags: { type: 'ARRAY', items: { type: 'STRING' } },
          captions: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                start: { type: 'NUMBER' },
                end: { type: 'NUMBER' },
                text: { type: 'STRING' },
              },
              required: ['start', 'end', 'text'],
            },
          },
        },
        required: ['start', 'end', 'hook', 'title', 'description', 'hashtags', 'captions'],
      },
    },
  },
  required: ['clips'],
};

export async function generateClipsPlan(videoMeta, options = {}) {
  const duration = Math.max(20, Number(videoMeta.duration) || 420);
  const maxClips = Math.max(1, Math.min(12, Number(options.max_clips) || 6));
  const minLen = Math.max(8, Math.min(60, Number(options.min_len) || 15));
  const maxLen = Math.max(minLen + 5, Math.min(120, Number(options.max_len) || 60));
  const targetLen = Math.round(Math.min(maxLen, Math.max(minLen, (minLen + maxLen) / 2)));

  const rangeStart = Number.isFinite(options.range_start) ? Math.max(0, Number(options.range_start)) : 0;
  const rangeEnd = Number.isFinite(options.range_end) ? Math.min(duration, Number(options.range_end)) : duration;
  const effectiveEnd = Math.max(rangeStart + minLen, rangeEnd);

  const chapterText = (videoMeta.chapters || []).length
    ? videoMeta.chapters.map((c) => `${c.time}s: ${c.label}`).slice(0, 30).join('\n')
    : 'None';

  const prompt = [
    `You are a short-form video editor picking the best ${maxClips} vertical clips from a video.`,
    `Video title: ${videoMeta.title || 'Stream video'}`,
    `Creator: ${videoMeta.uploader || 'Creator'}`,
    `URL: ${videoMeta.url || ''}`,
    `Total duration: ${duration} seconds (pick clips strictly between ${rangeStart}s and ${effectiveEnd}s).`,
    `Clip length: between ${minLen} and ${maxLen} seconds each (aim around ${targetLen}s).`,
    options.hook_text ? `Required on-screen hook for every clip: ${options.hook_text}` : '',
    options.cap_lang ? `Write clip titles, hooks, descriptions and caption lines in language code: ${options.cap_lang}.` : '',
    `Chapters:\n${chapterText}`,
    videoMeta.description ? `Description:\n${String(videoMeta.description).slice(0, 1800)}` : '',
    videoMeta.transcript ? `Timed Transcript:\n${String(videoMeta.transcript).slice(0, 7500)}` : 'No transcript was provided by the video source; use the title, chapters, and description to choose distinct moments across the video timeline and write natural spoken-style caption lines.',
    '',
    `Return ONLY strict valid JSON in this exact shape:`,
    `{"clips":[{"start":12,"end":44,"score":92,"category":"highlight","hook":"short 3-7 word hook","title":"catchy clip title max 65 chars","description":"1-2 sentence social caption","reason":"why this moment grabs viewers","hashtags":["tag1","tag2","tag3","tag4"],"captions":[{"start":0.2,"end":3.2,"text":"first 3-5 word caption"},{"start":3.2,"end":6.5,"text":"next caption phrase"}]}]}`,
    `Rules: return ${maxClips} distinct clips ordered by timestamp, no overlapping timestamps, end > start, 3-5 concise caption phrases per clip (times relative to clip 0..duration). Never put unescaped double quotes or newlines inside JSON strings; use single quotes inside text if needed.`,
  ]
    .filter(Boolean)
    .join('\n');

  const { parsed, tokensIn, tokensOut } = await callAiJson(prompt, 8192, CLIPS_RESPONSE_SCHEMA);
  const rawClips = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.clips) ? parsed.clips : [];
  if (!rawClips.length) {
    throw aiError(502, 'The AI did not find any clips in that video.');
  }

  const normalized = [];
  const span = Math.max(minLen, effectiveEnd - rangeStart);
  const step = Math.max(minLen, Math.floor(span / Math.max(1, rawClips.length)));

  rawClips.slice(0, maxClips).forEach((rc, i) => {
    let s = Number(rc?.start);
    let e = Number(rc?.end);
    if (!Number.isFinite(s) || s < rangeStart || s >= effectiveEnd - 5) {
      s = Math.min(effectiveEnd - minLen, rangeStart + i * step);
    }
    if (!Number.isFinite(e) || e <= s + 5) {
      e = s + Math.min(targetLen, maxLen);
    }
    if (e - s < minLen) e = Math.min(effectiveEnd, s + minLen);
    if (e - s > maxLen) e = s + maxLen;
    if (e > effectiveEnd) {
      e = effectiveEnd;
      s = Math.max(rangeStart, e - Math.min(targetLen, effectiveEnd - rangeStart));
    }
    const dur = Math.max(6, Math.round(e - s));
    const capLines = Array.isArray(rc?.captions)
      ? rc.captions
          .map((cl) => ({
            start: Math.max(0.1, Number(cl?.start) || 0),
            end: Math.min(dur - 0.1, Math.max((Number(cl?.start) || 0) + 0.6, Number(cl?.end) || 0)),
            text: String(cl?.text || '').replace(/\s+/g, ' ').trim().slice(0, 60),
          }))
          .filter((cl) => cl.text && cl.end > cl.start)
      : [];

    normalized.push({
      start: Math.round(s),
      end: Math.round(s) + dur,
      score: Math.max(60, Math.min(99, Math.round(Number(rc?.score) || (94 - i * 3)))),
      category: String(rc?.category || 'highlight').trim().slice(0, 24) || 'highlight',
      hook: String(options.hook_text || rc?.hook || rc?.title || 'Watch till the end').trim().slice(0, 80),
      title: String(rc?.title || videoMeta.title || `Clip ${i + 1}`).trim().slice(0, 70),
      description: String(options.description_text || rc?.description || '').trim().slice(0, 500),
      reason: String(rc?.reason || 'Strong hook and clear payoff.').trim().slice(0, 220),
      hashtags: Array.isArray(rc?.hashtags)
        ? rc.hashtags.map((h) => String(h).replace(/^#+/, '').replace(/\s+/g, '')).filter(Boolean).slice(0, 5)
        : ['clips', 'shorts', 'highlights', 'viral'],
      caption_lines: capLines,
    });
  });

  return { clips: normalized, tokensIn, tokensOut };
}

export async function generatePostText(transcript, title, uploader) {
  if (!aiReady()) {
    return {
      title: (title || 'Highlight clip').slice(0, 70),
      description: transcript ? transcript.slice(0, 180) : `Best moment from ${uploader || 'the stream'}.`,
      hashtags: ['clips', 'gaming', 'shorts', 'highlights', 'viral'],
    };
  }
  const prompt = `Write social post copy for a short vertical video clip.\nVideo: ${title}\nCreator: ${uploader}\nTranscript: ${transcript}\nReturn strict JSON: {"title":"...","description":"...","hashtags":["tag1","tag2","tag3","tag4","tag5"]}`;
  try {
    const { parsed } = await callAiJson(prompt, 1024);
    return {
      title: String(parsed.title || title || 'Highlight clip').slice(0, 70),
      description: String(parsed.description || '').slice(0, 500),
      hashtags: Array.isArray(parsed.hashtags)
        ? parsed.hashtags.map((h) => String(h).replace(/^#+/, '')).filter(Boolean).slice(0, 5)
        : ['clips', 'shorts'],
    };
  } catch {
    return {
      title: (title || 'Highlight clip').slice(0, 70),
      description: transcript ? transcript.slice(0, 180) : `Best moment from ${uploader || 'the stream'}.`,
      hashtags: ['clips', 'gaming', 'shorts', 'highlights', 'viral'],
    };
  }
}
