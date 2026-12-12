import { describe, expect, it } from 'vitest';
import { convertJimuFilter } from './jimu-filter.ts';

const part = (operator: string, value: unknown, interactive = true, field = 'F') => ({
  fieldObj: { name: field },
  operator,
  valueObj: { type: 'value', value },
  ...(interactive ? { interactiveObj: { prompt: 'Value' } } : {}),
});

describe('convertJimuFilter', () => {
  it('keeps fixed filters as their saved expression', () => {
    expect(
      convertJimuFilter({ expr: "A = 'x'", parts: [part('stringOperatorIs', 'x', false, 'A')] }),
    ).toEqual({ where: "A = 'x'", parameters: [] });
    expect(convertJimuFilter(undefined)).toEqual({ where: '1=1', parameters: [] });
  });

  it('turns asked-for values into parameters, keeping nested sets and OR', () => {
    const result = convertJimuFilter({
      logicalOperator: 'OR',
      parts: [
        part('numberOperatorIsBetween', { value1: 1, value2: 5 }, true, 'N'),
        {
          logicalOperator: 'AND',
          parts: [
            part('dateOperatorIsAfter', '2020-03-01T00:00:00Z', true, 'D'),
            part('stringOperatorStartsWith', "O'B", false, 'S'),
          ],
        },
      ],
    });
    expect(result.where).toBe("{n} OR ({d} AND (UPPER(S) LIKE 'O''B%'))");
    expect(result.parameters).toMatchObject([
      { name: 'n', type: 'number', operators: ['between'], defaultValue: 1, defaultValueTo: 5 },
      { name: 'd', type: 'date', operators: ['after'], defaultValue: '2020-03-01' },
    ]);
  });

  it('falls back to the saved expression when a part cannot be converted', () => {
    const result = convertJimuFilter({
      expr: 'F IS NULL OR G = 1',
      parts: [part('stringOperatorIsBlank', null), part('numberOperatorIs', 1, false, 'G')],
    });
    expect(result).toMatchObject({ where: 'F IS NULL OR G = 1', parameters: [] });
    expect(result.warning).toMatch(/dropped/);
  });
});
