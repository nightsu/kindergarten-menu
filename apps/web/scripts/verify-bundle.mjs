import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.resolve(currentDir, '..', 'dist', 'assets');

if (!fs.existsSync(assetsDir)) {
  throw new Error(`Build verification failed: missing ${assetsDir}`);
}

const files = fs.readdirSync(assetsDir);
const jsFiles = files.filter((f) => f.endsWith('.js'));
const cssFiles = files.filter((f) => f.endsWith('.css'));

const entryJs = jsFiles.find((f) => f.startsWith('index-'));
const adminJs = jsFiles.find((f) => f.startsWith('AdminPage-'));

if (!entryJs) {
  throw new Error(`Build verification failed: missing public entry JS chunk in ${jsFiles.join(', ')}`);
}

if (!adminJs) {
  throw new Error(`Build verification failed: AdminPage was not emitted as a separate lazy JS chunk (${jsFiles.join(', ')})`);
}

const entryContent = fs.readFileSync(path.join(assetsDir, entryJs), 'utf8');
const forbiddenPublicStrings = [
  '食谱管理后台',
  '回滚到上一版本',
  '复制家庭免密分享链接',
  '/api/admin/login',
];

for (const marker of forbiddenPublicStrings) {
  if (entryContent.includes(marker)) {
    throw new Error(
      `Build verification failed: public entry chunk ${entryJs} leaked admin string "${marker}"`,
    );
  }
}

for (const cssFile of cssFiles) {
  const cssContent = fs.readFileSync(path.join(assetsDir, cssFile), 'utf8');
  if (/oklch\(|color-mix\(/.test(cssContent)) {
    throw new Error(
      `Build verification failed: CSS file ${cssFile} contains legacy-incompatible oklch() or color-mix()`,
    );
  }
}
