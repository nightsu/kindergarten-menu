import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MenuWeekSchema } from '@kabu-menu/shared';
import type { MenuDatabase } from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveFixturesDir(explicitDir?: string): string | null {
  const candidates = [
    explicitDir,
    path.resolve(__dirname, '../../../fixtures'),
    path.resolve(process.cwd(), 'fixtures'),
    path.resolve(process.cwd(), '../../fixtures'),
  ].filter((p): p is string => Boolean(p));

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'demo-menu.json'))) {
      return dir;
    }
  }
  return null;
}

export function seedDemoDataIfEmpty(options: {
  db: MenuDatabase;
  uploadsDir: string;
  fixturesDir?: string;
  nowMs: number;
}): boolean {
  if (options.db.countWeeks() > 0) {
    return false;
  }

  const fixturesDir = resolveFixturesDir(options.fixturesDir);
  if (!fixturesDir) {
    return false;
  }

  const jsonPath = path.join(fixturesDir, 'demo-menu.json');
  const raw = fs.readFileSync(jsonPath, 'utf-8');
  const parsedWeek = MenuWeekSchema.parse(JSON.parse(raw));

  let imageFilename: string | null = null;
  const demoImagePath = path.join(fixturesDir, 'demo-menu.png');
  if (fs.existsSync(demoImagePath)) {
    const imgBytes = fs.readFileSync(demoImagePath);
    const hash8 = crypto
      .createHash('sha256')
      .update(imgBytes)
      .digest('hex')
      .slice(0, 8);
    imageFilename = `demo-menu.${hash8}.png`;
    fs.mkdirSync(options.uploadsDir, { recursive: true });
    const targetPath = path.join(options.uploadsDir, imageFilename);
    if (!fs.existsSync(targetPath)) {
      fs.writeFileSync(targetPath, imgBytes);
    }
  }

  options.db.upsertWeek(
    parsedWeek,
    imageFilename,
    new Date(options.nowMs).toISOString(),
  );
  return true;
}
