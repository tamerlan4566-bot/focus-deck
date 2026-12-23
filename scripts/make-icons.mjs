import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import pngToIco from 'png-to-ico';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const iconsDir = path.join(root, 'public', 'icons');
const assetsDir = path.join(root, 'build-assets');
const tmpDir = path.join(root, 'build-assets', '.tmp-icons');

const roundedSvg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="512" y2="512" gradientUnits="userSpaceOnUse">
      <stop stop-color="#152823"/>
      <stop offset="0.55" stop-color="#0B1512"/>
      <stop offset="1" stop-color="#060A09"/>
    </linearGradient>
    <linearGradient id="em" x1="70" y1="100" x2="320" y2="320" gradientUnits="userSpaceOnUse">
      <stop stop-color="#6BF0BA"/>
      <stop offset="1" stop-color="#1FAE78"/>
    </linearGradient>
    <linearGradient id="am" x1="200" y1="190" x2="420" y2="410" gradientUnits="userSpaceOnUse">
      <stop stop-color="#FFC873"/>
      <stop offset="1" stop-color="#EE8738"/>
    </linearGradient>
    <radialGradient id="glowE" cx="0.2" cy="0.15" r="0.7">
      <stop stop-color="#3DDC97" stop-opacity="0.35"/>
      <stop offset="1" stop-color="#3DDC97" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glowA" cx="0.85" cy="0.9" r="0.6">
      <stop stop-color="#F7A34B" stop-opacity="0.3"/>
      <stop offset="1" stop-color="#F7A34B" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect x="16" y="16" width="480" height="480" rx="128" fill="url(#bg)"/>
  <rect x="16" y="16" width="480" height="480" rx="128" fill="url(#glowE)"/>
  <rect x="16" y="16" width="480" height="480" rx="128" fill="url(#glowA)"/>
  <rect x="17.5" y="17.5" width="477" height="477" rx="126.5" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="3"/>
  <g transform="rotate(-7 176 190)">
    <rect x="88" y="112" width="228" height="168" rx="54" fill="url(#em)"/>
    <rect x="112" y="134" width="90" height="14" rx="7" fill="rgba(4,22,16,0.28)"/>
    <rect x="112" y="162" width="140" height="12" rx="6" fill="rgba(4,22,16,0.18)"/>
  </g>
  <rect x="192" y="200" width="232" height="192" rx="60" fill="#0C1614" stroke="url(#am)" stroke-width="18"/>
  <circle cx="308" cy="296" r="40" fill="url(#am)"/>
  <circle cx="308" cy="296" r="70" fill="none" stroke="#F7A34B" stroke-opacity="0.36" stroke-width="12"/>
  <circle cx="308" cy="296" r="92" fill="none" stroke="#F7A34B" stroke-opacity="0.14" stroke-width="6" stroke-dasharray="10 22"/>
</svg>`;

const maskableSvg = roundedSvg
  .replace('x="16" y="16" width="480" height="480" rx="128" fill="url(#bg)"', 'x="0" y="0" width="512" height="512" rx="0" fill="url(#bg)"')
  .replace('x="16" y="16" width="480" height="480" rx="128" fill="url(#glowE)"', 'x="0" y="0" width="512" height="512" fill="url(#glowE)"')
  .replace('x="16" y="16" width="480" height="480" rx="128" fill="url(#glowA)"', 'x="0" y="0" width="512" height="512" fill="url(#glowA)"')
  .replace(/<rect x="17\.5"[^>]*\/>/, '')
  .replace('<g transform="rotate(-7 176 190)">', '<g transform="translate(256 256) scale(0.84) translate(-256 -256) rotate(-7 176 190)">')
  .replace('<rect x="192" y="200" width="232" height="192" rx="60"', '<g transform="translate(256 256) scale(0.84) translate(-256 -256)"><rect x="192" y="200" width="232" height="192" rx="60"');

// close the transform group for the maskable variant
const maskable = maskableSvg.replace('</svg>', '</g></svg>');

async function render(svg, size, out) {
  await sharp(Buffer.from(svg), { density: 384 }).resize(size, size).png().toFile(out);
}

async function main() {
  await fs.mkdir(iconsDir, { recursive: true });
  await fs.mkdir(tmpDir, { recursive: true });

  await render(roundedSvg, 192, path.join(iconsDir, 'icon-192.png'));
  await render(roundedSvg, 512, path.join(iconsDir, 'icon-512.png'));
  await render(roundedSvg, 180, path.join(iconsDir, 'apple-touch-icon.png'));
  await render(maskable, 512, path.join(iconsDir, 'icon-maskable-512.png'));
  await render(roundedSvg, 256, path.join(assetsDir, 'icon.png'));
  await render(roundedSvg, 512, path.join(assetsDir, 'icon-512.png'));

  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const icoPaths = [];
  for (const size of icoSizes) {
    const out = path.join(tmpDir, `icon-${size}.png`);
    await render(roundedSvg, size, out);
    icoPaths.push(out);
  }
  const ico = await pngToIco(icoPaths);
  await fs.writeFile(path.join(assetsDir, 'icon.ico'), ico);
  await fs.rm(tmpDir, { recursive: true, force: true });
  console.log('Icons generated:', ['public/icons/icon-192.png', 'public/icons/icon-512.png', 'public/icons/icon-maskable-512.png', 'build-assets/icon.ico'].join(', '));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
