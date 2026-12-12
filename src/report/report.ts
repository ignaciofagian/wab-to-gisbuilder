export type IssueLevel = 'info' | 'warning' | 'unsupported';

export type IssueScope = 'app' | 'map' | 'basemap' | 'layer' | 'renderer' | 'label' | 'popup' | 'widget';

export interface MigrationIssue {
  level: IssueLevel;
  scope: IssueScope;
  /** What the issue is about, e.g. a layer or widget title. */
  subject: string;
  message: string;
}

/** Collects everything that could not be migrated 1:1, so users know what to review. */
export class MigrationReport {
  readonly issues: MigrationIssue[] = [];

  info(scope: IssueScope, subject: string, message: string): void {
    this.issues.push({ level: 'info', scope, subject, message });
  }

  warn(scope: IssueScope, subject: string, message: string): void {
    this.issues.push({ level: 'warning', scope, subject, message });
  }

  unsupported(scope: IssueScope, subject: string, message: string): void {
    this.issues.push({ level: 'unsupported', scope, subject, message });
  }

  count(level: IssueLevel): number {
    return this.issues.filter((issue) => issue.level === level).length;
  }
}

export interface ReportSummary {
  title: string;
  source: string;
  generatedAt: string;
  layers: number;
  widgets: number;
}

const LEVEL_TITLES: Record<IssueLevel, string> = {
  unsupported: 'Not migrated',
  warning: 'Migrated with differences',
  info: 'Notes',
};

function escapeCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function reportToMarkdown(report: MigrationReport, summary: ReportSummary): string {
  const lines = [
    `# Migration report: ${summary.title}`,
    '',
    `- Source: ${summary.source}`,
    `- Generated: ${summary.generatedAt}`,
    `- Layers migrated: ${summary.layers}`,
    `- Widgets migrated: ${summary.widgets}`,
    `- Not migrated: ${report.count('unsupported')} · With differences: ${report.count('warning')} · Notes: ${report.count('info')}`,
    '',
  ];

  for (const level of ['unsupported', 'warning', 'info'] as const) {
    const issues = report.issues.filter((issue) => issue.level === level);
    if (issues.length === 0) continue;
    lines.push(`## ${LEVEL_TITLES[level]}`, '', '| Scope | Subject | Details |', '| --- | --- | --- |');
    for (const issue of issues) {
      lines.push(`| ${issue.scope} | ${escapeCell(issue.subject)} | ${escapeCell(issue.message)} |`);
    }
    lines.push('');
  }

  if (report.issues.length === 0) lines.push('Everything was migrated without known differences.', '');
  return lines.join('\n');
}
