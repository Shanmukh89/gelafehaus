import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { WordTiming } from './tts';

export interface TimelineEntry {
  id: string;
  text: string;
  markedText: string;
  t_start: number;
  t_end: number;
  audio: string;
  duration: number;
  words: WordTiming[];
}

const OUT_DIR = path.resolve(process.cwd(), 'demo/out');

function formatSrtTime(sec: number): string {
  const msTotal = Math.max(0, Math.round(sec * 1000));
  const ms = msTotal % 1000;
  const s = Math.floor(msTotal / 1000) % 60;
  const m = Math.floor(msTotal / 60000) % 60;
  const h = Math.floor(msTotal / 3600000);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

function formatAssTime(sec: number): string {
  const csTotal = Math.max(0, Math.round(sec * 100));
  const cs = csTotal % 100;
  const s = Math.floor(csTotal / 100) % 60;
  const m = Math.floor(csTotal / 6000) % 60;
  const h = Math.floor(csTotal / 360000);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs)}`;
}

function wrapPhraseLines(text: string, maxChars = 42, maxRows = 2): string[] {
  if (text.length <= maxChars) return [text];

  // Prefer splitting on comma / colon / phrase boundary near midpoint
  const mid = Math.floor(text.length / 2);
  let splitIdx = -1;
  let bestDist = Infinity;

  for (let i = 0; i < text.length; i++) {
    if (text[i] === ',' || text[i] === ':') {
      const candidate = i + 1;
      if (candidate <= maxChars && text.length - candidate - 1 <= maxChars) {
        const dist = Math.abs(candidate - mid);
        if (dist < bestDist) {
          bestDist = dist;
          splitIdx = candidate;
        }
      }
    }
  }

  if (splitIdx !== -1) {
    return [text.slice(0, splitIdx).trim(), text.slice(splitIdx).trim()];
  }

  // Fallback: split on space near midpoint
  const words = text.split(/\s+/);
  const rows: string[] = [];
  let current = '';
  for (const w of words) {
    if ((current ? `${current} ${w}` : w).length <= maxChars) {
      current = current ? `${current} ${w}` : w;
    } else {
      if (current) rows.push(current);
      current = w;
    }
  }
  if (current) rows.push(current);

  if (rows.length > maxRows) {
    return [rows[0], rows.slice(1).join(' ')];
  }
  return rows;
}

export function generateSrt(timeline: TimelineEntry[], outPath: string) {
  const blocks = timeline.map((entry, idx) => {
    const start = formatSrtTime(entry.t_start);
    const end = formatSrtTime(entry.t_start + entry.duration);
    const lines = wrapPhraseLines(entry.text, 42, 2);
    return `${idx + 1}\n${start} --> ${end}\n${lines.join('\n')}`;
  });
  fs.writeFileSync(outPath, `${blocks.join('\n\n')}\n`, 'utf-8');
}

export function generateAss(timeline: TimelineEntry[], outPath: string) {
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Inter,40,&H00FFFFFF,&H00FFFFFF,&H0012100E,&H99000000,-1,0,0,0,100,100,0,0,1,3,1.5,2,80,80,58,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const events: string[] = [];

  for (const entry of timeline) {
    const cueStart = entry.t_start;
    const cueEnd = entry.t_start + entry.duration;
    const wrapped = wrapPhraseLines(entry.text, 42, 2);

    // Map words onto wrapped lines
    const firstLineWordCount = wrapped[0].split(/\s+/).filter(Boolean).length;
    const words = entry.words;

    const renderWordTag = (w: WordTiming, idx: number): string => {
      const startMs = Math.max(0, Math.round(w.start * 1000));
      const endMs = Math.max(startMs + 80, Math.round(w.end * 1000));
      const popMidMs = Math.min(endMs, startMs + 120);

      if (w.emphasized) {
        // Ember #FF8A5C in ASS BGR hex (&H005C8AFF&) + pop 100->125->110->100
        return (
          `{\\c&H005C8AFF&` +
          `\\t(${startMs},${popMidMs},\\fscx125\\fscy125)` +
          `\\t(${popMidMs},${endMs},\\fscx110\\fscy110)` +
          `\\t(${endMs},${endMs + 100},\\fscx100\\fscy100)}` +
          `${w.word}` +
          `{\\c&H00FFFFFF&\\fscx100\\fscy100}`
        );
      }

      // Subtle karaoke-style highlight on spoken word, then return to white
      return (
        `{\\t(${startMs},${startMs + 60},\\bord3.5\\1c&H00FFF6EB&)` +
        `\\t(${endMs},${endMs + 80},\\bord3\\1c&H00FFFFFF&)}` +
        `${w.word}` +
        (idx < words.length - 1 ? '' : '')
      );
    };

    const line1Words = words.slice(0, firstLineWordCount).map((w, i) => renderWordTag(w, i));
    const line2Words = words.slice(firstLineWordCount).map((w, i) => renderWordTag(w, firstLineWordCount + i));

    const body =
      line2Words.length > 0
        ? `${line1Words.join(' ')}\\N${line2Words.join(' ')}`
        : line1Words.join(' ');

    events.push(
      `Dialogue: 0,${formatAssTime(cueStart)},${formatAssTime(cueEnd)},Default,,0,0,0,,{\\fad(120,150)}${body}`
    );
  }

  fs.writeFileSync(outPath, header + events.join('\n') + '\n', 'utf-8');
}

export function buildVoiceoverAndVideos(
  timeline: TimelineEntry[],
  rawWebmPath: string,
  totalDurationSec: number
) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const srtPath = path.join(OUT_DIR, 'demo.srt');
  const assPath = path.join(OUT_DIR, 'demo.ass');
  const voPath = path.join(OUT_DIR, 'voiceover.wav');
  const cfrVideoPath = path.join(OUT_DIR, 'video_cfr30.mp4');
  const demoMp4 = path.join(OUT_DIR, 'demo.mp4');
  const demoSubtitledMp4 = path.join(OUT_DIR, 'demo_subtitled.mp4');

  generateSrt(timeline, srtPath);
  generateAss(timeline, assPath);

  // 1. Mix all narration clips at exact t_start with adelay over silence, normalized to -16 LUFS
  const inputs: string[] = [
    '-f',
    'lavfi',
    '-t',
    totalDurationSec.toFixed(3),
    '-i',
    'anullsrc=r=48000:cl=mono',
  ];
  const filters: string[] = [];
  const mixLabels: string[] = ['[0:a]'];

  timeline.forEach((entry, idx) => {
    const inputIdx = idx + 1;
    inputs.push('-i', entry.audio);
    const delayMs = Math.max(0, Math.round(entry.t_start * 1000));
    filters.push(`[${inputIdx}:a]aresample=48000,adelay=${delayMs}|${delayMs}[a${inputIdx}]`);
    mixLabels.push(`[a${inputIdx}]`);
  });

  filters.push(
    `${mixLabels.join('')}amix=inputs=${timeline.length + 1}:normalize=0:duration=first,` +
      `loudnorm=I=-16:TP=-1.5:LRA=11[aout]`
  );

  execFileSync(
    'ffmpeg',
    ['-y', ...inputs, '-filter_complex', filters.join(';'), '-map', '[aout]', '-ar', '48000', '-ac', '2', voPath],
    { stdio: 'inherit' }
  );

  // 2. Convert Playwright WebM to constant 30fps 1080p to prevent A/V drift
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      rawWebmPath,
      '-vf',
      'fps=30,scale=1920:1080:flags=lanczos',
      '-c:v',
      'libx264',
      '-crf',
      '18',
      '-preset',
      'medium',
      '-pix_fmt',
      'yuv420p',
      '-an',
      cfrVideoPath,
    ],
    { stdio: 'inherit' }
  );

  // 3. Merge into demo.mp4 with soft SRT track
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      cfrVideoPath,
      '-i',
      voPath,
      '-i',
      srtPath,
      '-map',
      '0:v',
      '-map',
      '1:a',
      '-map',
      '2:s',
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-c:s',
      'mov_text',
      '-metadata:s:s:0',
      'language=eng',
      '-movflags',
      '+faststart',
      '-shortest',
      demoMp4,
    ],
    { stdio: 'inherit' }
  );

  // 4. Burn in styled ASS subtitles into demo_subtitled.mp4
  const assEscaped = assPath.replace(/\\/g, '/').replace(/:/g, '\\:');
  const fontsDir = path
    .resolve(process.env.USERPROFILE || '', '.cache/hyperframes/fonts/inter')
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:');

  const vfArg = fs.existsSync(
    path.resolve(process.env.USERPROFILE || '', '.cache/hyperframes/fonts/inter')
  )
    ? `ass='${assEscaped}':fontsdir='${fontsDir}'`
    : `ass='${assEscaped}'`;

  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      cfrVideoPath,
      '-i',
      voPath,
      '-vf',
      vfArg,
      '-map',
      '0:v',
      '-map',
      '1:a',
      '-c:v',
      'libx264',
      '-crf',
      '18',
      '-preset',
      'medium',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-movflags',
      '+faststart',
      '-shortest',
      demoSubtitledMp4,
    ],
    { stdio: 'inherit' }
  );

  fs.rmSync(cfrVideoPath, { force: true });
}
