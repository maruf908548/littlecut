import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { FONTS, FONTS_DIR } from './templates.js';

const execFileAsync = promisify(execFile);

function fontFileFor(name) {
  const file = FONTS[name] || 'Poppins-ExtraBold.ttf';
  const full = path.join(FONTS_DIR, file);
  if (fs.existsSync(full)) return full;
  return path.join(FONTS_DIR, 'Poppins-ExtraBold.ttf');
}

function hexColor(hex, fallback = 'FFFFFF') {
  const c = String(hex || '').replace(/[^0-9A-Fa-f]/g, '').slice(0, 6);
  return '0x' + (c.length === 6 ? c.toUpperCase() : fallback);
}

function wrapLines(text, maxChars = 24, maxLines = 3) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if (cur.length + 1 + w.length <= maxChars) {
      cur += ' ' + w;
    } else {
      lines.push(cur);
      cur = w;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines.join('\n');
}

function escFilterPath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/:/g, '\\:');
}

export async function probeVideo(filePath) {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { timeout: 15000 }
    );
    const info = JSON.parse(stdout || '{}');
    const dur = Math.round(Number(info.format?.duration || 0));
    const vStream = (info.streams || []).find((s) => s.codec_type === 'video');
    return {
      duration: dur > 0 ? dur : 0,
      width: Number(vStream?.width || 0),
      height: Number(vStream?.height || 0),
    };
  } catch {
    return { duration: 0, width: 0, height: 0 };
  }
}

export async function extractThumbnail(sourcePath, outJpg, seekSec = 2) {
  try {
    fs.mkdirSync(path.dirname(outJpg), { recursive: true });
    await execFileAsync(
      'ffmpeg',
      ['-y', '-ss', String(Math.max(0, seekSec)), '-i', sourcePath, '-frames:v', '1', '-q:v', '3', outJpg],
      { timeout: 20000 }
    );
    return fs.existsSync(outJpg) ? outJpg : '';
  } catch {
    return '';
  }
}

function buildCaptionChunks(clip, durSec) {
  const list = Array.isArray(clip.caption_lines) && clip.caption_lines.length ? clip.caption_lines : [];
  if (list.length) {
    return list
      .map((c) => ({
        start: Math.max(0.1, Number(c.start) || 0),
        end: Math.min(durSec - 0.1, Math.max((Number(c.start) || 0) + 0.6, Number(c.end) || 0)),
        text: String(c.text || '').trim(),
      }))
      .filter((c) => c.text && c.end > c.start);
  }
  const sourceText = String(clip.description || clip.reason || clip.title || '').trim();
  const words = sourceText.split(/\s+/).filter(Boolean).slice(0, 36);
  if (!words.length) return [];
  const per = Math.max(1, Math.min(5, Number(clip.look?.cap?.per) || 3));
  const groups = [];
  for (let i = 0; i < words.length; i += per) {
    groups.push(words.slice(i, i + per).join(' '));
  }
  const slice = Math.max(1.2, (durSec - 0.6) / groups.length);
  return groups.map((text, i) => ({
    start: Number((0.3 + i * slice).toFixed(2)),
    end: Number(Math.min(durSec - 0.1, 0.3 + (i + 1) * slice).toFixed(2)),
    text,
  }));
}

export async function renderClipMedia({
  clip,
  sourcePath = '',
  streamUrl = '',
  audioUrl = '',
  streamUa = '',
  thumbPath = '',
  outDir,
  options = {},
}) {
  fs.mkdirSync(outDir, { recursive: true });
  const mp4Out = path.join(outDir, clip.file);
  const jpgOut = path.join(outDir, clip.cover);
  const tempFiles = [];

  const startSec = Math.max(0, Number(clip.start) || 0);
  const durSec = Math.max(5, Math.min(90, (Number(clip.end) || 30) - startSec || 20));
  const look = clip.look || {};
  const layout = look.layout || options.layout || 'blur';
  const showCaps = clip.captions !== false && look.cap?.show !== false;
  const showHook = look.hook?.show !== false && Boolean(clip.hook);

  const fontCap = escFilterPath(fontFileFor(look.cap?.font));
  const fontHook = escFilterPath(fontFileFor(look.hook?.font || look.cap?.font));
  const capColor = hexColor(look.cap?.hi || look.cap?.color, 'FFFFFF');
  const hookColor = hexColor(look.hook?.color, '0E1014');
  const hookBg = hexColor(look.hook?.bgc, 'FFFFFF');

  const W = 720;
  const H = 1280;

  const textFilters = [];
  if (showHook) {
    const hookTxtFile = path.join(outDir, `_hook_${clip.id}_${Date.now()}.txt`);
    fs.writeFileSync(hookTxtFile, wrapLines(clip.hook, 24, 3), 'utf8');
    tempFiles.push(hookTxtFile);
    const hookY = look.hook?.y ? Math.round((Number(look.hook.y) / 100) * H) : 115;
    textFilters.push(
      `drawtext=fontfile='${fontHook}':textfile='${escFilterPath(hookTxtFile)}':fontcolor=${hookColor}:fontsize=36:line_spacing=8:x=(w-text_w)/2:y=${hookY}${
        look.hook?.bg !== false ? `:box=1:boxcolor=${hookBg}@0.94:boxborderw=18` : ':borderw=4:bordercolor=0x000000'
      }`
    );
  }

  if (showCaps) {
    const chunks = buildCaptionChunks(clip, durSec);
    const capY = look.cap?.y ? Math.round((Number(look.cap.y) / 100) * H) : Math.round(H * 0.74);
    const rawSize = Number(look.cap?.size) || 120;
    const fontSize = Math.max(34, Math.min(62, Math.round((rawSize / 132) * 48)));
    const upper = Boolean(look.cap?.upper);
    chunks.slice(0, 14).forEach((ch, idx) => {
      const capFile = path.join(outDir, `_cap_${clip.id}_${idx}_${Date.now()}.txt`);
      const txt = upper ? ch.text.toUpperCase() : ch.text;
      fs.writeFileSync(capFile, wrapLines(txt, 20, 2), 'utf8');
      tempFiles.push(capFile);
      textFilters.push(
        `drawtext=fontfile='${fontCap}':textfile='${escFilterPath(capFile)}':fontcolor=${capColor}:fontsize=${fontSize}:line_spacing=6:borderw=5:bordercolor=0x000000:x=(w-text_w)/2:y=${capY}:enable='between(t,${ch.start},${ch.end})'`
      );
    });
  }

  const runVideoRender = async (inputArgs, audioMode = 'single') => {
    let baseChain;
    if (layout === 'crop' || layout === 'left' || layout === 'right') {
      const xExpr = layout === 'left' ? '0' : layout === 'right' ? 'iw-ow' : '(iw-ow)/2';
      baseChain = `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}:${xExpr}:(ih-oh)/2,setsar=1[base]`;
    } else if (layout === 'fit') {
      baseChain = `[0:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:0x0E1014,setsar=1[base]`;
    } else {
      const fgW = layout === 'zoom' ? Math.round(W * 1.18) : W;
      baseChain =
        `[0:v]split=2[bg][fg];` +
        `[bg]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=20:2,eq=brightness=-0.08[bgb];` +
        `[fg]scale=${fgW}:-2:force_original_aspect_ratio=decrease[fgs];` +
        `[bgb][fgs]overlay=(W-w)/2:(H-h)/2:shortest=1,crop=${W}:${H},setsar=1[base]`;
    }

    const tail = textFilters.length ? `[base]${textFilters.join(',')}[vout]` : `[base]copy[vout]`;
    const filterComplex = `${baseChain};${tail}`;
    const audioArgs =
      audioMode === 'dual'
        ? ['-map', '1:a?', '-c:a', 'aac', '-b:a', '128k']
        : audioMode === 'single'
          ? ['-map', '0:a?', '-c:a', 'aac', '-b:a', '128k']
          : ['-map', '1:a', '-c:a', 'aac', '-b:a', '96k'];

    const args = [
      '-y',
      ...inputArgs,
      '-filter_complex',
      filterComplex,
      '-map',
      '[vout]',
      ...audioArgs,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '26',
      '-pix_fmt',
      'yuv420p',
      '-t',
      String(durSec),
      '-movflags',
      '+faststart',
      mp4Out,
    ];

    await execFileAsync('ffmpeg', args, { timeout: 90000, maxBuffer: 10 * 1024 * 1024 });
  };

  try {
    let rendered = false;
    // 1. Try real footage (uploaded file or YouTube video stream + optional separate audio stream)
    const videoInput = sourcePath || streamUrl;
    if (videoInput) {
      try {
        const pre = [];
        if (!sourcePath && streamUa) pre.push('-user_agent', streamUa);
        pre.push('-ss', String(startSec), '-t', String(durSec), '-i', videoInput);
        if (!sourcePath && audioUrl) {
          if (streamUa) pre.push('-user_agent', streamUa);
          pre.push('-ss', String(startSec), '-t', String(durSec), '-i', audioUrl);
        }
        await runVideoRender(pre, !sourcePath && audioUrl ? 'dual' : 'single');
        rendered = fs.existsSync(mp4Out) && fs.statSync(mp4Out).size > 2000;
      } catch {
        rendered = false;
      }
    }

    // 2. Fallback to video thumbnail visual clip with burned-in hook & timed AI captions
    if (!rendered && thumbPath && fs.existsSync(thumbPath)) {
      try {
        await runVideoRender(
          ['-loop', '1', '-t', String(durSec), '-i', thumbPath, '-f', 'lavfi', '-t', String(durSec), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100'],
          'silent'
        );
        rendered = fs.existsSync(mp4Out) && fs.statSync(mp4Out).size > 2000;
      } catch {
        rendered = false;
      }
    }

    // 3. Last-resort solid branded canvas with hook & captions
    if (!rendered) {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-f',
          'lavfi',
          '-t',
          String(durSec),
          '-i',
          `color=c=0x1E1612:s=${W}x${H}:r=24`,
          '-f',
          'lavfi',
          '-t',
          String(durSec),
          '-i',
          'anullsrc=channel_layout=stereo:sample_rate=44100',
          ...(textFilters.length ? ['-vf', textFilters.join(',')] : []),
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '28',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-movflags',
          '+faststart',
          mp4Out,
        ],
        { timeout: 45000 }
      );
    }

    // Extract cover image from the rendered MP4
    if (fs.existsSync(mp4Out)) {
      await extractThumbnail(mp4Out, jpgOut, Math.min(1.5, durSec * 0.25));
    }
    if (!fs.existsSync(jpgOut) && thumbPath && fs.existsSync(thumbPath)) {
      fs.copyFileSync(thumbPath, jpgOut);
    }
  } finally {
    for (const tf of tempFiles) {
      try {
        fs.unlinkSync(tf);
      } catch {}
    }
  }

  return { mp4: mp4Out, jpg: jpgOut };
}
