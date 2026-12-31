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

describe('dates asked to the user', () => {
  it.each(['America/Montevideo', 'Europe/Berlin'])('keeps the day that was saved (%s)', (zone) => {
    const previous = process.env.TZ;
    process.env.TZ = zone;
    try {
      const days = [
        'Thu Jan 02 2020',
        'Thu Jan 02 2020 00:00:00 GMT+0100',
        '2020-01-02',
        '2020-01-02 00:00:00',
      ].map(
        (value) =>
          convertJimuFilter({
            logicalOperator: 'AND',
            parts: [
              {
                fieldObj: { name: 'DAY' },
                operator: 'dateOperatorIsAfter',
                valueObj: { type: 'value', value },
                interactiveObj: { prompt: 'Day' },
              },
            ],
          }).parameters[0]?.defaultValue,
      );
      expect(days).toEqual(Array(4).fill('2020-01-02'));
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });
});
