const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const axios = require('axios');

const CACHE_DIR = path.join(__dirname, '..', 'public', 'audio', 'cache');
const VALID_STYLES = new Set(['female', 'female_bright', 'male', 'male_deep']);

function ensureCacheDir() {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function execFileAsync(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 15000, ...opts }, (err, stdout, stderr) => {
      if (err) return reject(err);
      resolve({ stdout, stderr });
    });
  });
}

async function fetchGoogleTTS(text) {
  const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=th&q=${encodeURIComponent(text)}`;
  const res = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 10000,
    headers: { 'User-Agent': 'Mozilla/5.0' }
  });
  return Buffer.from(res.data);
}

async function generateEdgeMaleTTS(text, pitch, outPath) {
  const pyCode = [
    'import asyncio, sys, edge_tts',
    'async def main():',
    '    text, pitch, out_path = sys.argv[1], sys.argv[2], sys.argv[3]',
    '    comm = edge_tts.Communicate(text, voice="th-TH-NiwatNeural", pitch=pitch)',
    '    await comm.save(out_path)',
    'asyncio.run(main())'
  ].join('\n');

  await execFileAsync('python', ['-X', 'utf8', '-c', pyCode, text, pitch, outPath]);
  return fs.readFileSync(outPath);
}

async function pitchShiftBright(srcPath, dstPath) {
  const af = 'asetrate=25680,aresample=24000,atempo=0.934579';
  await execFileAsync('ffmpeg', ['-y', '-v', 'error', '-i', srcPath, '-af', af, '-b:a', '64k', dstPath]);
  return fs.readFileSync(dstPath);
}

async function synthesizeTTS(text, style = 'female') {
  const cleanText = String(text || '').trim().slice(0, 200);
  if (!cleanText) {
    throw new Error('Text is required');
  }
  const safeStyle = VALID_STYLES.has(style) ? style : 'female';
  ensureCacheDir();

  const hash = crypto.createHash('sha1').update(`${safeStyle}|${cleanText}`).digest('hex');
  const cachePath = path.join(CACHE_DIR, `${safeStyle}_${hash}.mp3`);

  if (fs.existsSync(cachePath)) {
    const stat = fs.statSync(cachePath);
    if (stat.size > 0) {
      return fs.readFileSync(cachePath);
    }
  }

  let buf;
  if (safeStyle === 'female') {
    buf = await fetchGoogleTTS(cleanText);
    fs.writeFileSync(cachePath, buf);
    return buf;
  }

  if (safeStyle === 'female_bright') {
    const femaleHash = crypto.createHash('sha1').update(`female|${cleanText}`).digest('hex');
    const femalePath = path.join(CACHE_DIR, `female_${femaleHash}.mp3`);
    if (!fs.existsSync(femalePath) || fs.statSync(femalePath).size === 0) {
      const fBuf = await fetchGoogleTTS(cleanText);
      fs.writeFileSync(femalePath, fBuf);
    }
    try {
      buf = await pitchShiftBright(femalePath, cachePath);
      return buf;
    } catch (e) {
      // Fallback to base female voice if ffmpeg is unavailable
      return fs.readFileSync(femalePath);
    }
  }

  // male or male_deep via edge-tts (th-TH-NiwatNeural)
  const pitch = safeStyle === 'male_deep' ? '-6Hz' : '+0Hz';
  try {
    buf = await generateEdgeMaleTTS(cleanText, pitch, cachePath);
    return buf;
  } catch (e) {
    // Fallback to Google TTS if python/edge-tts is unavailable
    buf = await fetchGoogleTTS(cleanText);
    return buf;
  }
}

module.exports = { synthesizeTTS };
