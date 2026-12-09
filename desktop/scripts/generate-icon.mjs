// Rebuild the desktop and mobile logo assets from the shared SVG.
// Requires Playwright and Microsoft Edge (or AVOCADO_BROWSER_PATH).
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const source = path.join(root, 'backend/web/logo.svg');
const renderer = path.join(root, 'desktop/src/renderer/logo.svg');
const build = path.join(root, 'desktop/build');
const mobile = path.join(root, 'mobile/assets');
const svg = await readFile(source);
await mkdir(build, { recursive: true });
await copyFile(source, renderer);

const browser = await chromium.launch(process.env.AVOCADO_BROWSER_PATH
  ? { executablePath: process.env.AVOCADO_BROWSER_PATH } : { channel: 'msedge' });
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
  async function render(size, padding, background) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>html,body{margin:0;width:100%;height:100%;background:${background}}body{display:grid;place-items:center}img{width:${100 - padding * 2}%;height:${100 - padding * 2}%;object-fit:contain}</style><img src="data:image/svg+xml;base64,${svg.toString('base64')}">`);
    await page.locator('img').evaluate((image) => image.decode());
    return page.screenshot({ omitBackground: background === 'transparent' });
  }
  const icon = await render(1024, 8, '#f7f4ea');
  await writeFile(path.join(mobile, 'icon.png'), icon);
  await writeFile(path.join(mobile, 'adaptive-icon.png'), await render(1024, 22, 'transparent'));
  await writeFile(path.join(mobile, 'logo.png'), await render(512, 4, 'transparent'));
  const desktopIcon = await render(256, 8, 'transparent');
  await writeFile(path.join(build, 'icon.png'), desktopIcon);
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(desktopIcon.length, 14);
  header.writeUInt32LE(22, 18);
  await writeFile(path.join(build, 'icon.ico'), Buffer.concat([header, desktopIcon]));
} finally {
  await browser.close();
}
