import path from 'node:path';
import { DEFAULT_BACKUP_KEEP_COUNT, runOnlineBackup } from './backup.js';

interface CliArgs {
  dataDir: string;
  backupDir: string;
  keepCount: number;
}

function parseCliArgs(argv: string[]): CliArgs {
  let dataDir =
    process.env['DATA_DIR']?.trim() || path.resolve(process.cwd(), 'data');
  let backupDir = process.env['BACKUP_DIR']?.trim() || '';
  const rawEnvKeep = process.env['BACKUP_KEEP_COUNT']?.trim();
  let keepCount = rawEnvKeep ? Number(rawEnvKeep) : DEFAULT_BACKUP_KEEP_COUNT;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = argv[i + 1]!;
      i += 1;
    } else if (arg === '--backup-dir' && argv[i + 1]) {
      backupDir = argv[i + 1]!;
      i += 1;
    } else if (arg === '--keep' && argv[i + 1]) {
      keepCount = Number(argv[i + 1]);
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: backup-cli --backup-dir <dir> [--data-dir <dir>] [--keep <count>]',
      );
      process.exit(0);
    }
  }

  if (!backupDir) {
    throw new Error(
      'Missing backup destination: pass --backup-dir <dir> or set BACKUP_DIR.',
    );
  }

  return { dataDir, backupDir, keepCount };
}

function main(): void {
  const { dataDir, backupDir, keepCount } = parseCliArgs(process.argv.slice(2));
  const result = runOnlineBackup({
    dataDir,
    backupDir,
    keepCount,
  });

  console.log(
    JSON.stringify(
      {
        status: 'ok',
        snapshotName: result.snapshotName,
        snapshotDir: result.snapshotDir,
        dbBackupPath: result.dbBackupPath,
        copiedUploadsCount: result.copiedUploadsCount,
        prunedSnapshots: result.prunedSnapshots,
      },
      null,
      2,
    ),
  );
}

try {
  main();
} catch (err) {
  console.error(
    `[kabu-menu:backup] ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exit(1);
}
