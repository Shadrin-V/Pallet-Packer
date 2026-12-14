// Эквивалентность страницы и адаптера (ERP-адаптер, задача 7): оба пути страницы — импорт строки
// заказа (`importLines` → `orderStateFromZone`) и выбор подсказки (`searchArticles` → `applySuggestion`)
// — обязаны блокироваться ровно тогда, когда `cargoFromCatalogEntry` отвергает ту же запись каталога, а
// при успехе давать тот же груз. Провайдер настоящий (`FrappeDataProvider`), сеть — фейковый fetch.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Vehicle } from '@shadrin-v/engine';
import { FrappeDataProvider } from '../data/FrappeDataProvider';
import { toSuggestion } from '../screens/components/ArticleCombobox';
import { applySuggestion, emptyOrder, emptyPosition, orderStateFromZone, type PositionState } from '../screens/setup/setupState';
import { setupMessages } from '../screens/setup/setupValidation';
import { cargoFromCatalogEntry } from './catalogCargo';
import { stackPreviewFor, toCargo } from './cargoRules';

const vehicle: Vehicle = { id: 'v', name: 'LKW', length: 13600, width: 2450, height: 2700 };
const SESSION = { user: 'u@x.de', fullName: 'U', language: 'de', csrfToken: 't', appVersion: '1' };
const blockingCodes = ['setup.msg.rulesMissing', 'setup.msg.dimsMissing', 'setup.msg.stepInvalid'];

/** Фейковый сервер: sitzung → сессия, positionen → зона из одной строки, artikel_suchen → [article]. */
function providerFor(article: Record<string, unknown>): FrappeDataProvider {
  const line = {
    itemCode: article.itemCode, itemName: article.name, quantity: 1, dimensionsSource: 'catalog',
    ...(article.length !== undefined ? { length: article.length } : {}),
    ...(article.width !== undefined ? { width: article.width } : {}),
    ...(article.height !== undefined ? { height: article.height } : {}),
    ...(article.nestStepPairwise !== undefined ? { nestStepPairwise: article.nestStepPairwise } : {}),
    ...(article.nestStepSequential !== undefined ? { nestStepSequential: article.nestStepSequential } : {}),
    rules: article.rules,
  };
  const fetchImpl = (async (url: string) => {
    const message = url.includes('sitzung') ? SESSION
      : url.includes('positionen') ? [{ orderId: 'PO-1', positions: [line] }]
      : [article];
    return new Response(JSON.stringify({ message }), { status: 200 });
  }) as unknown as typeof fetch;
  return new FrappeDataProvider({ fetchImpl });
}

// --- генератор сырых ответов каталога ------------------------------------------------------------
// Длина и ширина ≥ 300 мм: крошечный груз попадает в известный RangeError движка (bead erp-y6tb9.20,
// вне объёма этой задачи), и свойство проверяло бы его, а не эквивалентность путей.
const ENUMS = {
  state: ['entschachtelt', 'verschachtelt'],
  nestingMode: ['pairwise', 'sequential'],
  rotation: ['full', 'yawOnly', 'none'],
} as const;
const requiredRule = (k: keyof typeof ENUMS) =>
  fc.oneof(
    { weight: 10, arbitrary: fc.constantFrom(...ENUMS[k]).map((v) => ({ [k]: v })) },
    { weight: 1, arbitrary: fc.constant({}) },                              // нет
    { weight: 1, arbitrary: fc.constant({ [k]: 'bogus' }) },                // неизвестный enum
  );
const optionalRules = fc.record({
  maxNested: fc.option(fc.integer({ min: 1, max: 20 }), { nil: undefined }),
  maxTiers: fc.option(fc.integer({ min: 1, max: 20 }), { nil: undefined }),
  allowUnpairedTop: fc.option(fc.boolean(), { nil: undefined }),
  forkAccess: fc.option(fc.constantFrom('all4', 'twoSides'), { nil: undefined }),
  forkAxis: fc.option(fc.constantFrom('length', 'width'), { nil: undefined }),
}).map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)));

const stepFor = (height: number) => fc.oneof(
  { weight: 1, arbitrary: fc.constant(undefined) },
  { weight: 4, arbitrary: fc.integer({ min: 1, max: height }) },
  { weight: 1, arbitrary: fc.integer({ min: height + 1, max: height + 50 }) },
);
const dim = (min: number, max: number) => fc.oneof(
  { weight: 9, arbitrary: fc.integer({ min, max }) },
  { weight: 1, arbitrary: fc.constant(undefined) },
);

const rawArticle = fc
  .tuple(
    requiredRule('state'), requiredRule('nestingMode'), requiredRule('rotation'), optionalRules,
    dim(300, 1500), dim(300, 1500), dim(100, 1500),
    fc.string({ minLength: 1, maxLength: 12 }).map((s) => `A${s.replace(/\s/g, 'x')}`),
  )
  .chain(([s, m, r, opt, length, width, height, itemCode]) =>
    fc.tuple(stepFor(height ?? 100), stepFor(height ?? 100)).map(([pw, sq]) => {
      const a: Record<string, unknown> = {
        itemCode, name: `N ${itemCode}`, rules: { ...s, ...m, ...r, ...opt },
        source: 'erp', syncedAt: '2026-11-27', updatedAt: '2026-11-27', erpFields: [],
      };
      for (const [k, v] of Object.entries({ length, width, height, nestStepPairwise: pw, nestStepSequential: sq }))
        if (v !== undefined) a[k] = v;
      return a;
    }),
  );

const stripCargo = (c: Record<string, unknown>) => {
  const { id: _i, quantity: _q, orderId: _o, ...rest } = c;
  return rest;
};

describe('страница и адаптер: одна семантика каталожных правил', () => {
  const stats = { ok: 0, blocked: 0, runs: 0 };

  it('оба пути страницы блокируются ⇔ адаптер отвергает; при ok груз совпадает', async () => {
    await fc.assert(
      fc.asyncProperty(rawArticle, rawArticle, async (a, before) => {
        const dp = providerFor(a);
        const r = cargoFromCatalogEntry(a);
        const adapterOk = r.status === 'ok';
        stats.runs += 1;
        if (adapterOk) stats.ok += 1; else stats.blocked += 1;

        // Путь (i): импорт строки заказа.
        const [zone] = await dp.importLines(['line1']);
        const imported = orderStateFromZone(zone, 0);
        // Путь (ii): выбор подсказки после случайного каталожного A (A не чистится: прошёл бы через тот же провайдер).
        const [sugA] = await providerFor(before).searchArticles('x');
        const [sugB] = await dp.searchArticles('x');
        const afterA = { ...emptyPosition(), ...applySuggestion(toSuggestion(sugA)) } as PositionState;
        const picked = { ...afterA, ...applySuggestion(toSuggestion(sugB)) } as PositionState;

        for (const p of [imported.positions[0], picked]) {
          const blocked = setupMessages([{ ...emptyOrder(1), positions: [p] }], vehicle)
            .some((m) => m.level === 'error' && blockingCodes.includes(m.code));
          expect(blocked).toBe(!adapterOk);
          expect(stackPreviewFor(p, vehicle) === null).toBe(!adapterOk);
          if (r.status === 'ok') expect(stripCargo(r.cargo as unknown as Record<string, unknown>)).toEqual(stripCargo(toCargo(p, 'PO') as unknown as Record<string, unknown>));
        }
      }),
      { numRuns: 300 },
    );
    // Свойство не должно вырождаться в одну ветку (замечание ревью задачи 4).
    const counts = `runs=${stats.runs} ok=${stats.ok} blocked=${stats.blocked}`;
    expect(stats.ok / stats.runs, counts).toBeGreaterThan(0.15);
    expect(stats.blocked / stats.runs, counts).toBeGreaterThan(0.15);
  });
});
