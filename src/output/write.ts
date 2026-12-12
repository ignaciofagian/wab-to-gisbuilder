import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { MigrationResult } from '../migrate.ts';
import { reportToMarkdown } from '../report/report.ts';

export interface WriteOptions {
  outDir: string;
  /** Built GisBuilder viewer (`gisbuilder/packages/viewer/dist`) to copy next to app.json, producing a deployable site. */
  viewerDist?: string;
}

export interface WrittenFiles {
  appConfig: string;
  reportMarkdown: string;
  reportJson: string;
}

/** Writes app.json and the migration report (Markdown + JSON) to `outDir`. */
export async function writeMigration(result: MigrationResult, options: WriteOptions): Promise<WrittenFiles> {
  const outDir = resolve(options.outDir);
  await mkdir(outDir, { recursive: true });
  if (options.viewerDist) await cp(resolve(options.viewerDist), outDir, { recursive: true });

  const { config, report } = result;
  const files: WrittenFiles = {
    appConfig: join(outDir, 'app.json'),
    reportMarkdown: join(outDir, 'migration-report.md'),
    reportJson: join(outDir, 'migration-report.json'),
  };
  const summary = {
    title: config.app.title,
    source: config.metadata?.source ?? '',
    generatedAt: config.metadata?.generatedAt ?? new Date().toISOString(),
    layers: config.layers.length,
    widgets: config.widgets.length,
  };

  await writeFile(files.appConfig, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  await writeFile(files.reportMarkdown, reportToMarkdown(report, summary), 'utf8');
  await writeFile(
    files.reportJson,
    `${JSON.stringify({ summary, issues: report.issues }, null, 2)}\n`,
    'utf8',
  );
  return files;
}
