import fs from 'node:fs';
import path from 'node:path';
import {
  MEAL_SLOTS,
  computeDraftWarnings,
  getLogicalAdminTargetMonday,
  isMondayDate,
} from '@kabu-menu/shared';
import { detectImageMagicBytes } from '../media.js';
import { createVisionParserFromEnv } from './vision-parser.js';

function loadDotEnvIfPresent(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '../../.env'),
  ];
  for (const envPath of candidates) {
    if (fs.existsSync(envPath)) {
      if (typeof process.loadEnvFile === 'function') {
        process.loadEnvFile(envPath);
      }
      return;
    }
  }
}

async function main(): Promise<void> {
  loadDotEnvIfPresent();

  const args = process.argv.slice(2);
  const imageArg = args[0];
  const weekArg = args[1];

  if (!imageArg) {
    console.error(
      'Usage: pnpm --filter @kabu-menu/server ai:check <image-path> [target-monday-YYYY-MM-DD]',
    );
    process.exit(1);
  }

  const resolvedPath = path.resolve(process.cwd(), imageArg);
  if (!fs.existsSync(resolvedPath)) {
    console.error(`Image file not found: ${resolvedPath}`);
    process.exit(1);
  }

  const imageBytes = new Uint8Array(fs.readFileSync(resolvedPath));
  const detected = detectImageMagicBytes(imageBytes);
  if (!detected) {
    console.error(
      'Unsupported image file: magic bytes must be JPEG, PNG, or WebP.',
    );
    process.exit(1);
  }

  const targetWeekStart =
    weekArg && isMondayDate(weekArg)
      ? weekArg
      : getLogicalAdminTargetMonday(Date.now());

  const parser = createVisionParserFromEnv(process.env);
  console.log(
    `[ai:check] Parsing ${resolvedPath} (${detected.mimeType}, ${(imageBytes.byteLength / 1024).toFixed(1)} KB) for weekStart=${targetWeekStart}...`,
  );

  const startedAt = Date.now();
  const result = await parser.parseMenuImage({
    imageBytes,
    mimeType: detected.mimeType,
    targetWeekStart,
  });
  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);

  let dishCount = 0;
  for (const day of result.week.days) {
    for (const slot of MEAL_SLOTS) {
      const dishes = day.meals[slot];
      if (dishes) {
        dishCount += dishes.length;
      }
    }
  }

  const warnings = computeDraftWarnings(result.week);

  console.log('\n=== AI Vision Smoke Check Summary ===');
  console.log(`Model used      : ${result.modelUsed}${result.usedFallback ? ' (fallback)' : ''}${result.retried ? ' (retried)' : ''}`);
  console.log(`Elapsed         : ${elapsedSec}s`);
  console.log(`Target weekStart: ${result.week.weekStart} .. ${result.week.weekEnd}`);
  console.log(`Header date text: ${result.week.headerDateText ?? '(none)'}`);
  console.log(`School name     : ${result.week.schoolName ?? '(none)'}`);
  console.log(`Days parsed     : ${result.week.days.length}`);
  console.log(`Total dishes    : ${dishCount}`);
  console.log(`Warnings (${warnings.length}):`);
  if (warnings.length === 0) {
    console.log('  (none)');
  } else {
    for (const w of warnings) {
      console.log(`  - [${w.type}] ${w.message}`);
    }
  }
}

main().catch((err) => {
  console.error('[ai:check] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
