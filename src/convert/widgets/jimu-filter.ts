import type { WhereParameter } from '@ignaciofagian/gisbuilder-config';

/*
 * Converts WAB "jimu" filter definitions (the FilterBuilder JSON used by the
 * Query and Filter widgets) into a where template: a SQL clause whose
 * `{name}` placeholders are the interactive ("Ask for values") parts.
 */

/** Input shape of a where parameter (defaults omitted). */
export type WhereParameterInput = Partial<WhereParameter> &
  Pick<WhereParameter, 'name' | 'label' | 'field' | 'type'>;

export interface JimuFilterResult {
  where: string;
  parameters: WhereParameterInput[];
  /** Why interactive parts had to be dropped, if they were. */
  warning?: string;
}

interface JimuPart {
  fieldObj?: { name?: string; label?: string; shortType?: string };
  operator?: string;
  valueObj?: { type?: string; value?: unknown };
  interactiveObj?: { prompt?: string; hint?: string } | string;
  caseSensitive?: boolean;
  logicalOperator?: string;
  parts?: JimuPart[];
}

class Unsupported extends Error {}

const STRING_OPERATORS: Record<string, string> = {
  stringOperatorIs: 'is',
  stringOperatorIsNot: 'is-not',
  stringOperatorStartsWith: 'starts-with',
  stringOperatorEndsWith: 'ends-with',
  stringOperatorContains: 'contains',
};
const NUMBER_OPERATORS: Record<string, string> = {
  numberOperatorIs: 'eq',
  numberOperatorIsNot: 'ne',
  numberOperatorIsLessThan: 'lt',
  numberOperatorIsAtMost: 'lte',
  numberOperatorIsGreaterThan: 'gt',
  numberOperatorIsAtLeast: 'gte',
  numberOperatorIsBetween: 'between',
};
const DATE_OPERATORS: Record<string, string> = {
  dateOperatorIsOn: 'on',
  dateOperatorIsBefore: 'before',
  dateOperatorIsAfter: 'after',
  dateOperatorIsBetween: 'between',
};
const SQL_COMPARISON: Record<string, string> = { eq: '=', ne: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=' };
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_.]*$/;

function isInteractive(part: JimuPart): boolean {
  return typeof part.interactiveObj === 'object' && part.interactiveObj !== null;
}

function hasInteractive(parts: readonly JimuPart[]): boolean {
  return parts.some((part) => (part.parts ? hasInteractive(part.parts) : isInteractive(part)));
}

function isoDate(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  // `Date.toString()` output names the day first: its time and zone are left out.
  const text = String(value).replace(/^([A-Z][a-z]{2} [A-Z][a-z]{2} \d{2} \d{4}) .*$/, '$1');
  const date = new Date(typeof value === 'number' ? value : text);
  if (Number.isNaN(date.getTime())) return undefined;
  if (typeof value === 'number' || /(?:Z|GMT|UTC|[+-]\d{2}:?\d{2})\b/.test(text.slice(10)))
    return date.toISOString().slice(0, 10);
  // Without a time zone the day is the one written, wherever the conversion runs.
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const pad = (part: number): string => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** SQL for a fixed (non-interactive) part. Only simple operators; anything else throws. */
function fixedPartSql(part: JimuPart, field: string): string {
  const operator = part.operator ?? '';
  const value = part.valueObj?.value;
  if (part.valueObj?.type === 'field') throw new Unsupported('field-to-field comparisons');
  if (/OperatorIsBlank$/.test(operator)) return `${field} IS NULL`;
  if (/OperatorIsNotBlank$/.test(operator)) return `${field} IS NOT NULL`;
  const string = STRING_OPERATORS[operator];
  if (string) {
    const text = String(value ?? '').replace(/'/g, "''");
    const target = part.caseSensitive ? field : `UPPER(${field})`;
    const literal = part.caseSensitive ? text : text.toUpperCase();
    switch (string) {
      case 'is':
        return `${target} = '${literal}'`;
      case 'is-not':
        return `${target} <> '${literal}'`;
      case 'starts-with':
        return `${target} LIKE '${literal}%'`;
      case 'ends-with':
        return `${target} LIKE '%${literal}'`;
      default:
        return `${target} LIKE '%${literal}%'`;
    }
  }
  const number = NUMBER_OPERATORS[operator];
  if (number) {
    if (number === 'between') {
      const range = (value ?? {}) as { value1?: unknown; value2?: unknown };
      if (typeof range.value1 !== 'number' || typeof range.value2 !== 'number')
        throw new Unsupported('incomplete ranges');
      return `${field} BETWEEN ${range.value1} AND ${range.value2}`;
    }
    if (typeof value !== 'number') throw new Unsupported('non-numeric values');
    return `${field} ${SQL_COMPARISON[number]} ${value}`;
  }
  throw new Unsupported(`the "${operator}" operator`);
}

function parameterFor(part: JimuPart, field: string, name: string): WhereParameterInput {
  const operator = part.operator ?? '';
  const interactive = part.interactiveObj as { prompt?: string; hint?: string };
  const base = {
    name,
    label: interactive.prompt?.trim() || part.fieldObj?.label || field,
    field,
    ...(interactive.hint?.trim() ? { hint: interactive.hint.trim() } : {}),
  };
  const valueType = part.valueObj?.type ?? 'value';
  const value = part.valueObj?.value;
  if (/unique|multiple/i.test(valueType)) {
    const multiple = /multiple/i.test(valueType);
    if (!['stringOperatorIs', 'numberOperatorIs'].includes(operator))
      throw new Unsupported(`list values with "${operator}"`);
    const options = Array.isArray(value)
      ? value.flatMap((item: unknown) => {
          const option = (item ?? {}) as { value?: unknown; alias?: unknown };
          return typeof option.value === 'string' || typeof option.value === 'number'
            ? [{ value: option.value, ...(typeof option.alias === 'string' ? { label: option.alias } : {}) }]
            : [];
        })
      : [];
    return /Predefined/i.test(valueType) && options.length > 0
      ? { ...base, type: 'list', source: 'static', options, multiple }
      : { ...base, type: 'list', source: 'unique', multiple };
  }
  const string = STRING_OPERATORS[operator];
  if (string) {
    return {
      ...base,
      type: 'string',
      operators: [string as 'is'],
      caseSensitive: part.caseSensitive === true,
      ...(typeof value === 'string' && value ? { defaultValue: value } : {}),
    };
  }
  const number = NUMBER_OPERATORS[operator];
  if (number) {
    const range = (value ?? {}) as { value1?: unknown; value2?: unknown };
    return {
      ...base,
      type: 'number',
      operators: [number as 'eq'],
      ...(number === 'between'
        ? {
            ...(typeof range.value1 === 'number' ? { defaultValue: range.value1 } : {}),
            ...(typeof range.value2 === 'number' ? { defaultValueTo: range.value2 } : {}),
          }
        : typeof value === 'number'
          ? { defaultValue: value }
          : {}),
    };
  }
  const date = DATE_OPERATORS[operator];
  if (date) {
    const range = (value ?? {}) as { value1?: unknown; value2?: unknown };
    const from = isoDate(date === 'between' ? range.value1 : value);
    const to = date === 'between' ? isoDate(range.value2) : undefined;
    return {
      ...base,
      type: 'date',
      operators: [date as 'on'],
      ...(from ? { defaultValue: from } : {}),
      ...(to ? { defaultValueTo: to } : {}),
    };
  }
  throw new Unsupported(`asking for values with "${operator}"`);
}

/** Converts a jimu filter (`{ logicalOperator, parts, expr }`) into a where template. */
export function convertJimuFilter(filter: unknown): JimuFilterResult {
  const record = (filter ?? {}) as { expr?: unknown; parts?: JimuPart[]; logicalOperator?: string };
  const expr = typeof record.expr === 'string' && record.expr.trim() ? record.expr.trim() : '1=1';
  const parts = Array.isArray(record.parts) ? record.parts : [];
  if (!hasInteractive(parts)) return { where: expr, parameters: [] };

  const parameters: WhereParameterInput[] = [];
  const names = new Set<string>();
  const uniqueName = (field: string) => {
    const base =
      field
        .replace(/[^A-Za-z0-9_]/g, '_')
        .replace(/^(\d)/, '_$1')
        .toLowerCase() || 'value';
    let name = base;
    for (let suffix = 2; names.has(name); suffix += 1) name = `${base}_${suffix}`;
    names.add(name);
    return name;
  };
  const build = (items: readonly JimuPart[], logical: string | undefined): string =>
    items
      .map((part) => {
        if (part.parts) return `(${build(part.parts, part.logicalOperator)})`;
        const field = part.fieldObj?.name ?? '';
        if (!FIELD_NAME.test(field)) throw new Unsupported(`the field "${field}"`);
        if (!isInteractive(part)) return `(${fixedPartSql(part, field)})`;
        const parameter = parameterFor(part, field, uniqueName(field));
        parameters.push(parameter);
        return `{${parameter.name}}`;
      })
      .join(logical?.toUpperCase() === 'OR' ? ' OR ' : ' AND ');

  try {
    return { where: build(parts, record.logicalOperator), parameters };
  } catch (error) {
    if (!(error instanceof Unsupported)) throw error;
    return {
      where: expr,
      parameters: [],
      warning: `Values asked to the user were dropped (${error.message} is not supported); the saved values are used instead.`,
    };
  }
}
