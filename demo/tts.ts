import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { NARRATION_LINES, type NarrationLine } from './narration';

export interface WordTiming {
  word: string;
  start: number; // seconds relative to clip start
  end: number;   // seconds relative to clip start
  emphasized: boolean;
}

export interface GeneratedClip {
  id: string;
  text: string;
  markedText: string;
  audioPath: string;
  duration: number;
  words: WordTiming[];
}

const AUDIO_DIR = path.resolve(process.cwd(), 'demo/audio');
const EDGE_VOICES = ['en-IN-PrabhatNeural', 'en-US-AndrewNeural', 'en-US-GuyNeural'] as const;
const EDGE_RATE = '+4%';
const EDGE_PITCH = '-2Hz';
const SAPI_MALE_VOICE = 'Microsoft David Desktop';

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getClipDuration(filePath: string): number {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
    { encoding: 'utf-8' }
  ).trim();
  const dur = parseFloat(out);
  if (!Number.isFinite(dur) || dur <= 0) {
    throw new Error(`Invalid duration from ffprobe for ${filePath}: ${out}`);
  }
  return dur;
}

function buildProportionalWords(markedText: string, totalDuration: number): WordTiming[] {
  const tokens = markedText.split(/\s+/).filter(Boolean);
  const cleaned = tokens.map(tok => {
    const isStarred = /\*[^*]+\*/.test(tok) || (tok.startsWith('*') && tok.endsWith('*'));
    const word = tok.replace(/\*/g, '');
    const isNumberOrCurrency = /[\d₹]/.test(word);
    return {
      word,
      emphasized: isStarred || isNumberOrCurrency,
      weight: Math.max(1, word.replace(/[^a-zA-Z0-9]/g, '').length),
    };
  });

  // Handle multi-word *marked phrases* like *Table 7* or *sold out*
  let inStar = false;
  for (let i = 0; i < tokens.length; i++) {
    const raw = tokens[i];
    const starCount = (raw.match(/\*/g) || []).length;
    if (starCount === 1) {
      inStar = !inStar;
      cleaned[i].emphasized = true;
    } else if (inStar) {
      cleaned[i].emphasized = true;
    }
  }

  const totalWeight = cleaned.reduce((s, c) => s + c.weight, 0) || 1;
  let cursor = 0;
  return cleaned.map(c => {
    const slice = (c.weight / totalWeight) * totalDuration;
    const start = Number(cursor.toFixed(3));
    cursor += slice;
    const end = Number(cursor.toFixed(3));
    return {
      word: c.word,
      start,
      end,
      emphasized: c.emphasized,
    };
  });
}

function applyEmphasisFlags(words: WordTiming[], markedText: string): WordTiming[] {
  const tokens = markedText.split(/\s+/).filter(Boolean);
  let inStar = false;
  const emphFlags: boolean[] = tokens.map(raw => {
    const starCount = (raw.match(/\*/g) || []).length;
    const plain = raw.replace(/\*/g, '');
    const hasNum = /[\d₹]/.test(plain);
    if (starCount >= 2) return true;
    if (starCount === 1) {
      inStar = !inStar;
      return true;
    }
    return inStar || hasNum;
  });

  return words.map((w, idx) => ({
    ...w,
    emphasized: Boolean(emphFlags[idx]) || /[\d₹]/.test(w.word),
  }));
}

function generateSecMsGec(): string {
  const WIN_EPOCH = 11644473600n;
  const S_TO_NS = 10_000_000n;
  let ticks = BigInt(Math.floor(Date.now() / 1000)) + WIN_EPOCH;
  ticks -= ticks % 300n;
  ticks *= S_TO_NS;
  const strToHash = `${ticks}6A5AA1D4EAFF4E9FB37E23D68491D6F4`;
  return crypto.createHash('sha256').update(strToHash, 'ascii').digest('hex').toUpperCase();
}

async function synthesizeEdgeTts(
  plainText: string,
  markedText: string,
  outMp3: string,
  voiceName: string = EDGE_VOICES[0]
): Promise<{ duration: number; words: WordTiming[] }> {
  const reqId = crypto.randomUUID().replace(/-/g, '');
  const timestamp = new Date().toISOString();
  const secMsGec = generateSecMsGec();
  const wsUrl =
    'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1' +
    `?TrustedClientToken=6A5AA1D4EAFF4E9FB37E23D68491D6F4&Sec-MS-GEC=${secMsGec}&Sec-MS-GEC-Version=1-130.0.2849.68&ConnectionId=${reqId}`;

  const audioChunks: Buffer[] = [];
  const rawBoundaries: Array<{ word: string; start: number; end: number }> = [];

  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(wsUrl, {
      headers: {
        Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
      },
    } as unknown as string[]);
    const timeout = setTimeout(() => {
      try {
        ws.close();
      } catch {
        // ignore
      }
      reject(new Error('Edge TTS WebSocket timeout'));
    }, 20000);

    ws.addEventListener('open', () => {
      const configMsg =
        `X-Timestamp:${timestamp}\r\n` +
        'Content-Type:application/json; charset=utf-8\r\n' +
        'Path:speech.config\r\n\r\n' +
        JSON.stringify({
          context: {
            synthesis: {
              audio: {
                metadataoptions: {
                  sentenceBoundaryEnabled: 'false',
                  wordBoundaryEnabled: 'true',
                },
                outputFormat: 'audio-24khz-48kbitrate-mono-mp3',
              },
            },
          },
        });
      ws.send(configMsg);

      const lang = voiceName.startsWith('en-US') ? 'en-US' : 'en-IN';
      const ssml =
        `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${lang}'>` +
        `<voice name='${voiceName}'><prosody rate='${EDGE_RATE}' pitch='${EDGE_PITCH}'>${escapeXml(plainText)}</prosody></voice>` +
        `</speak>`;

      const ssmlMsg =
        `X-RequestId:${reqId}\r\n` +
        'Content-Type:application/ssml+xml\r\n' +
        `X-Timestamp:${timestamp}\r\n` +
        'Path:ssml\r\n\r\n' +
        ssml;
      ws.send(ssmlMsg);
    });

    ws.addEventListener('message', async event => {
      try {
        if (typeof event.data === 'string') {
          if (event.data.includes('Path:turn.end')) {
            clearTimeout(timeout);
            ws.close();
            resolve();
          } else if (event.data.includes('Path:audio.metadata')) {
            const idx = event.data.indexOf('\r\n\r\n');
            if (idx !== -1) {
              const json = JSON.parse(event.data.slice(idx + 4));
              for (const m of json.Metadata || []) {
                if (m.Type === 'WordBoundary' && m.Data?.text?.Text) {
                  const startSec = Number(m.Data.Offset) / 10_000_000;
                  const durSec = Number(m.Data.Duration) / 10_000_000;
                  rawBoundaries.push({
                    word: String(m.Data.text.Text),
                    start: Number(startSec.toFixed(3)),
                    end: Number((startSec + durSec).toFixed(3)),
                  });
                }
              }
            }
          }
        } else {
          const buf =
            event.data instanceof ArrayBuffer
              ? Buffer.from(event.data)
              : Buffer.from(await (event.data as Blob).arrayBuffer());
          const headerLen = buf.readUInt16BE(0);
          const header = buf.subarray(2, 2 + headerLen).toString('utf-8');
          if (header.includes('Path:audio')) {
            audioChunks.push(buf.subarray(2 + headerLen));
          }
        }
      } catch (err) {
        clearTimeout(timeout);
        reject(err);
      }
    });

    ws.addEventListener('error', err => {
      clearTimeout(timeout);
      reject(new Error(`Edge TTS WebSocket error: ${String(err)}`));
    });
  });

  if (audioChunks.length === 0) {
    throw new Error('Edge TTS returned empty audio');
  }

  fs.writeFileSync(outMp3, Buffer.concat(audioChunks));
  const duration = getClipDuration(outMp3);

  const words =
    rawBoundaries.length > 0
      ? applyEmphasisFlags(
          rawBoundaries.map(b => ({ ...b, emphasized: false })),
          markedText
        )
      : buildProportionalWords(markedText, duration);

  return { duration, words };
}

function applyClipFades(filePath: string): number {
  const rawDur = getClipDuration(filePath);
  const fadeOutStart = Math.max(0, rawDur - 0.12).toFixed(3);
  const tmpPath = filePath.replace(/\.mp3$/i, '.fade.mp3');
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      filePath,
      '-af',
      `afade=t=in:st=0:d=0.12,afade=t=out:st=${fadeOutStart}:d=0.12`,
      '-codec:a',
      'libmp3lame',
      '-b:a',
      '128k',
      tmpPath,
    ],
    { stdio: 'pipe' }
  );
  fs.renameSync(tmpPath, filePath);
  return getClipDuration(filePath);
}

async function synthesizeEdgeTtsWithFallback(
  plainText: string,
  markedText: string,
  outMp3: string
): Promise<{ duration: number; words: WordTiming[]; voice: string }> {
  let lastErr: unknown = null;
  for (const voice of EDGE_VOICES) {
    try {
      const res = await synthesizeEdgeTts(plainText, markedText, outMp3, voice);
      const duration = applyClipFades(outMp3);
      return { duration, words: res.words, voice };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error('All Edge TTS voices failed');
}

async function synthesizeWindowsSapi(
  plainText: string,
  markedText: string,
  outMp3: string
): Promise<{ duration: number; words: WordTiming[] }> {
  const wavPath = outMp3.replace(/\.mp3$/i, '.wav');
  const wordsJsonPath = outMp3.replace(/\.mp3$/i, '.sapi.json');
  const psScriptPath = outMp3.replace(/\.mp3$/i, '.ps1');

  const psScript = `
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try { $synth.SelectVoice("${SAPI_MALE_VOICE}") } catch {}
$synth.Rate = 1
$words = New-Object System.Collections.ArrayList
$synth.add_SpeakProgress({
  param($sender, $e)
  $null = $words.Add(@{
    word = $e.Text
    start = [Math]::Round($e.AudioPosition.TotalSeconds, 3)
  })
})
$synth.SetOutputToWaveFile('${wavPath.replace(/'/g, "''")}')
$synth.Speak('${plainText.replace(/'/g, "''")}')
$synth.Dispose()
$words | ConvertTo-Json -Compress | Set-Content -Encoding UTF8 '${wordsJsonPath.replace(/'/g, "''")}'
`;

  fs.writeFileSync(psScriptPath, psScript, 'utf-8');
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psScriptPath], {
    stdio: 'pipe',
  });
  execFileSync(
    'ffmpeg',
    ['-y', '-i', wavPath, '-codec:a', 'libmp3lame', '-b:a', '128k', outMp3],
    { stdio: 'pipe' }
  );
  fs.rmSync(wavPath, { force: true });
  fs.rmSync(psScriptPath, { force: true });

  const duration = applyClipFades(outMp3);
  let words: WordTiming[] = [];
  if (fs.existsSync(wordsJsonPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(wordsJsonPath, 'utf-8'));
      const arr = Array.isArray(raw) ? raw : raw ? [raw] : [];
      if (arr.length > 0) {
        words = applyEmphasisFlags(
          arr.map((w: { word: string; start: number }, idx: number) => ({
            word: String(w.word),
            start: Number(w.start) || 0,
            end: idx < arr.length - 1 ? Number(arr[idx + 1].start) || duration : duration,
            emphasized: false,
          })),
          markedText
        );
      }
    } catch {
      // ignore, fallback below
    }
    fs.rmSync(wordsJsonPath, { force: true });
  }

  if (words.length === 0) {
    words = buildProportionalWords(markedText, duration);
  }
  return { duration, words };
}

export async function generateAllNarrationClips(): Promise<GeneratedClip[]> {
  fs.mkdirSync(AUDIO_DIR, { recursive: true });

  const requestedProvider = (process.env.TTS_PROVIDER || 'edge').toLowerCase();
  let activeProvider = requestedProvider;
  if (requestedProvider === 'gemini' && !process.env.GEMINI_API_KEY) {
    console.warn(`TTS_PROVIDER=gemini requested (male voice Puck/Charon, "confident, warm, conversational"), but GEMINI_API_KEY is missing. Falling back to edge (${EDGE_VOICES[0]}).`);
    activeProvider = 'edge';
  } else if (requestedProvider === 'openai' && !process.env.OPENAI_API_KEY) {
    console.warn(`TTS_PROVIDER=openai requested (male voice ash/onyx, "confident, friendly, conversational pace"), but OPENAI_API_KEY is missing. Falling back to edge (${EDGE_VOICES[0]}).`);
    activeProvider = 'edge';
  } else if (requestedProvider === 'elevenlabs' && !process.env.ELEVENLABS_API_KEY) {
    console.warn(`TTS_PROVIDER=elevenlabs requested, but ELEVENLABS_API_KEY is missing. Falling back to edge (${EDGE_VOICES[0]}).`);
    activeProvider = 'edge';
  } else if (requestedProvider !== 'edge') {
    console.warn(`TTS_PROVIDER=${requestedProvider} falling back to edge (${EDGE_VOICES[0]}) for WordBoundary sync.`);
    activeProvider = 'edge';
  }

  const clips: GeneratedClip[] = [];

  for (const line of NARRATION_LINES) {
    const hash = crypto
      .createHash('sha256')
      .update(`${activeProvider}:${EDGE_VOICES.join(',')}:${EDGE_RATE}:${EDGE_PITCH}:${SAPI_MALE_VOICE}:fade120:${line.markedText}`)
      .digest('hex')
      .slice(0, 12);

    const mp3Path = path.join(AUDIO_DIR, `${line.id}.mp3`);
    const metaPath = path.join(AUDIO_DIR, `${line.id}.meta.json`);

    if (fs.existsSync(mp3Path) && fs.existsSync(metaPath)) {
      const cached = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
      if (cached.hash === hash && Number.isFinite(cached.duration)) {
        clips.push({
          id: line.id,
          text: line.plainText,
          markedText: line.markedText,
          audioPath: mp3Path,
          duration: cached.duration,
          words: cached.words,
        });
        continue;
      }
    }

    let duration: number;
    let words: WordTiming[];
    try {
      const res = await synthesizeEdgeTtsWithFallback(line.plainText, line.markedText, mp3Path);
      duration = res.duration;
      words = res.words;
    } catch {
      console.warn(`[tts] Edge TTS unavailable for ${line.id}; falling back to Windows SAPI (${SAPI_MALE_VOICE}).`);
      const res = await synthesizeWindowsSapi(line.plainText, line.markedText, mp3Path);
      duration = res.duration;
      words = res.words;
    }
    fs.writeFileSync(
      metaPath,
      JSON.stringify({ hash, duration, words }, null, 2),
      'utf-8'
    );

    clips.push({
      id: line.id,
      text: line.plainText,
      markedText: line.markedText,
      audioPath: mp3Path,
      duration,
      words,
    });
  }

  return clips;
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('tts.ts')) {
  generateAllNarrationClips()
    .then(clips => {
      console.log(`Generated/cached ${clips.length} TTS clips in demo/audio/`);
    })
    .catch(err => {
      console.error('TTS generation failed:', err);
      process.exit(1);
    });
}
