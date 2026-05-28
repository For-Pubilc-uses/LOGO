/**
 * Captures Apple UI Graph animation frame-by-frame → PNG frames → MP4.
 * Usage: node capture.js
 */
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

const FPS = 60;
const DURATION = 10;
const WIDTH = 1920;
const HEIGHT = 1080;
const FRAMES_DIR = path.join(__dirname, 'frames');
const HTML_PATH = 'file://' + path.resolve(__dirname, 'Apple UI Graph.html') + '?capture=1';
const OUTPUT = path.join(__dirname, 'Apple UI Graph.mp4');

async function main() {
  fs.mkdirSync(FRAMES_DIR, { recursive: true });
  // Clean old frames
  for (const f of fs.readdirSync(FRAMES_DIR)) fs.unlinkSync(path.join(FRAMES_DIR, f));

  const browser = await chromium.launch({
    executablePath: '/opt/pw-browsers/chromium_headless_shell-1194/chrome-linux/headless_shell',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--force-device-scale-factor=1'],
  });

  const page = await browser.newPage();
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });

  // Disable localStorage persistence so we always start at t=0
  await page.addInitScript(() => {
    window.localStorage.clear();
    const orig = Storage.prototype.getItem;
    Storage.prototype.getItem = function(k) { return k.endsWith(':t') ? '0' : orig.call(this, k); };
  });

  await page.goto(HTML_PATH, { waitUntil: 'networkidle', timeout: 30000 });

  // Wait for Babel transpile + React mount + our capture API
  await page.waitForFunction(() => window.__captureReady === true, { timeout: 15000 });
  // One extra rAF to let the first render settle
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

  const totalFrames = DURATION * FPS;
  console.log(`Capturing ${totalFrames} frames at ${FPS} fps…`);

  for (let f = 0; f < totalFrames; f++) {
    const t = f / FPS;

    await page.evaluate((time) => {
      window.__setTime(time);
    }, t);

    // Wait for React to flush the state update and repaint
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

    const framePath = path.join(FRAMES_DIR, `frame_${String(f).padStart(5, '0')}.png`);
    await page.screenshot({ path: framePath, clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT } });

    if (f % FPS === 0) process.stdout.write(`  t=${t.toFixed(1)}s  (${f}/${totalFrames})\n`);
  }

  await browser.close();
  console.log('\nEncoding MP4…');

  execSync(
    `ffmpeg -y -framerate ${FPS} -i "${FRAMES_DIR}/frame_%05d.png"` +
    ` -c:v libx264 -preset slow -crf 18 -pix_fmt yuv420p` +
    ` -vf "scale=${WIDTH}:${HEIGHT}"` +
    ` "${OUTPUT}"`,
    { stdio: 'inherit' }
  );

  console.log(`\nDone! → ${OUTPUT}`);
}

main().catch(err => { console.error(err); process.exit(1); });
