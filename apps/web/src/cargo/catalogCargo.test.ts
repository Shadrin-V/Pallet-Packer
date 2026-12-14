import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Vehicle } from '@shadrin-v/engine';
import {
  CATALOG_ERROR_CODES, ERR_CATALOG_DIMENSIONS_MISSING, ERR_CATALOG_NESTING_STEP_INVALID,
  ERR_CATALOG_RULES_MISSING, ERR_INVALID_INPUT, cargoFromCatalogEntry,
} from './catalogCargo';
import { POSITION_RULE_DEFAULTS, catalogRulesPatch, completenessIssues, stackPreviewFor, type CargoFields } from './cargoRules';
import { ERR_INVALID_INPUT as MOTOR_ERR_INVALID_INPUT, calculateCapacity } from '../erp/motor';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(path.join(HERE, '../../../../packages/contracts/fixtures/erp-v1/artikel-HAN0412.json'), 'utf8'),
).message as Record<string, unknown>;
const fullRules = { state: 'entschachtelt', nestingMode: 'pairwise', rotation: 'yawOnly' };
const base = { itemCode: 'X', length: 1200, width: 800, height: 144, rules: fullRules };
const vehicle: Vehicle = { id: 'v', name: 'LKW', length: 13600, width: 2450, height: 2450 };

const errors = (a: unknown) => {
  const r = cargoFromCatalogEntry(a);
  if (r.status !== 'invalid') throw new Error('expected invalid, got ok');
  return r.errors;
};

describe('коды', () => {
  it('ERR_INVALID_INPUT совпадает со значением фасада motor.ts', () => {
    expect(ERR_INVALID_INPUT).toBe(MOTOR_ERR_INVALID_INPUT);
    expect(CATALOG_ERROR_CODES).toEqual([ERR_CATALOG_RULES_MISSING, ERR_CATALOG_DIMENSIONS_MISSING, ERR_CATALOG_NESTING_STEP_INVALID]);
  });
});

describe('cargoFromCatalogEntry: успех', () => {
  it('фикстура Article → ok, без quantity/fill/orderId и мета-ключей', () => {
    const r = cargoFromCatalogEntry(fixture);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.cargo).toMatchObject({
      id: 'HAN0412', name: 'Einwegpalette 1200x800', length: 1200, width: 800, height: 144, state: 'verschachtelt',
      nesting: { nestable: true, stepHeight: 20, nestingMode: 'pairwise', maxNested: 10, allowUnpairedTop: true },
    });
    for (const k of ['quantity', 'fill', 'orderId', 'source', 'syncedAt', 'updatedAt', 'erpFields']) expect(r.cargo).not.toHaveProperty(k);
  });
  it('twoSides без forkAxis → forkAxis length', () => {
    const r = cargoFromCatalogEntry({ ...base, rules: { ...fullRules, forkAccess: 'twoSides' } });
    expect(r.status === 'ok' && r.cargo).toMatchObject({ forkAccess: 'twoSides', forkAxis: 'length' });
  });
  it('name по умолчанию = itemCode', () => {
    const r = cargoFromCatalogEntry(base);
    expect(r.status === 'ok' && r.cargo.name).toBe('X');
  });
});

describe('cargoFromCatalogEntry: полнота', () => {
  const nested = { ...base, rules: { ...fullRules, state: 'verschachtelt' } };
  it('шаг только у чужого режима → NESTING_STEP_INVALID {field: nestStepPairwise}', () => {
    expect(errors({ ...nested, nestStepSequential: 14 })).toEqual([
      { code: ERR_CATALOG_NESTING_STEP_INVALID, details: { field: 'nestStepPairwise' } },
    ]);
    expect(errors({ ...nested, rules: { ...nested.rules, nestingMode: 'sequential' }, nestStepPairwise: 20 })).toEqual([
      { code: ERR_CATALOG_NESTING_STEP_INVALID, details: { field: 'nestStepSequential' } },
    ]);
  });
  it('шаг больше высоты → тот же код', () => {
    expect(errors({ ...nested, nestStepPairwise: 145 })[0].code).toBe(ERR_CATALOG_NESTING_STEP_INVALID);
  });
  it('без правил и высоты → [RULES_MISSING(все три), DIMENSIONS_MISSING([height])]', () => {
    expect(errors({ itemCode: 'X', length: 1200, width: 800 })).toEqual([
      { code: ERR_CATALOG_RULES_MISSING, details: { missing: ['state', 'nestingMode', 'rotation'] } },
      { code: ERR_CATALOG_DIMENSIONS_MISSING, details: { missing: ['height'] } },
    ]);
  });
  it('rules без state → RULES_MISSING {missing:[state]}', () => {
    expect(errors({ ...base, rules: { nestingMode: 'pairwise', rotation: 'yawOnly' } })).toEqual([
      { code: ERR_CATALOG_RULES_MISSING, details: { missing: ['state'] } },
    ]);
  });
});

describe('cargoFromCatalogEntry: схема', () => {
  const bad = (a: unknown, field: string) =>
    expect(errors(a)[0], field).toEqual({ code: ERR_INVALID_INPUT, details: { field } });
  it('не объект', () => {
    for (const v of [null, [], 'x', 7, undefined]) bad(v, 'article');
  });
  it('лишний ключ', () => {
    bad({ ...base, foo: 1 }, 'article.foo');
    bad({ ...base, maxTiers: 4 }, 'article.maxTiers'); // maxTiers живёт только внутри rules
  });
  it('itemCode', () => {
    for (const v of ['', ' X', 'X ', 7, 'a'.repeat(141)]) bad({ ...base, itemCode: v }, 'article.itemCode');
    bad({ length: 1 }, 'article.itemCode');
  });
  it('name', () => bad({ ...base, name: 'a'.repeat(141) }, 'article.name'));
  it('размеры и шаги', () => {
    for (const k of ['length', 'width', 'height', 'nestStepPairwise', 'nestStepSequential']) {
      for (const v of [0, -1, 1.5, '1200', NaN, true, 20001, null]) bad({ ...base, [k]: v }, `article.${k}`);
    }
  });
  it('rules', () => {
    bad({ ...base, rules: null }, 'article.rules');
    bad({ ...base, rules: [] }, 'article.rules');
    bad({ ...base, rules: { ...fullRules, state: 'x' } }, 'article.rules.state');
    bad({ ...base, rules: { ...fullRules, nestingMode: 'x' } }, 'article.rules.nestingMode');
    bad({ ...base, rules: { ...fullRules, rotation: 'x' } }, 'article.rules.rotation');
    bad({ ...base, rules: { ...fullRules, forkAccess: 'x' } }, 'article.rules.forkAccess');
    bad({ ...base, rules: { ...fullRules, forkAxis: 'x' } }, 'article.rules.forkAxis');
    bad({ ...base, rules: { ...fullRules, foo: 1 } }, 'article.rules.foo');
    for (const k of ['maxTiers', 'maxNested']) for (const v of [0, 1001, 2.5, '3']) bad({ ...base, rules: { ...fullRules, [k]: v } }, `article.rules.${k}`);
    bad({ ...base, rules: { ...fullRules, allowUnpairedTop: 'false' } }, 'article.rules.allowUnpairedTop');
  });
  it('мета', () => {
    bad({ ...base, source: 'x' }, 'article.source');
    bad({ ...base, erpFields: 'name' }, 'article.erpFields');
    bad({ ...base, erpFields: [1] }, 'article.erpFields');
    bad({ ...base, syncedAt: 'a'.repeat(41) }, 'article.syncedAt');
    bad({ ...base, updatedAt: 5 }, 'article.updatedAt');
  });
  it('не бросает на странных входах', () => {
    const evil = Object.create(null);
    expect(() => cargoFromCatalogEntry(evil)).not.toThrow();
    expect(() => cargoFromCatalogEntry({ get itemCode(): string { throw new Error('x'); } })).not.toThrow();
  });
});

describe('свойство слоя', () => {
  // Нижние границы - не вкус: engine throws RangeError on tiny cargo — erp-y6tb9.20 (длина/ширина < 300,
  // шаг 1). Высота и шаг свободны, чтобы достигался stepInvalid (шаг > высоты).
  const num = fc.oneof(fc.integer({ min: 300, max: 3000 }), fc.constantFrom(-2, 0, 1.5, 20001), fc.constant(undefined));
  const height = fc.oneof(fc.integer({ min: 20, max: 3000 }), fc.constantFrom(-2, 0, 1.5, 20001), fc.constant(undefined));
  const small = fc.oneof(fc.integer({ min: 10, max: 3000 }), fc.constantFrom(-2, 0, 1.5, 20001), fc.constant(undefined));
  const rules = fc.record(
    {
      state: fc.constantFrom('verschachtelt', 'entschachtelt'),
      nestingMode: fc.constantFrom('pairwise', 'sequential'),
      rotation: fc.constantFrom('none', 'yawOnly', 'full'),
      maxNested: fc.integer({ min: 1, max: 1000 }),
      maxTiers: fc.integer({ min: 1, max: 1000 }),
      allowUnpairedTop: fc.boolean(),
      forkAccess: fc.constantFrom('all4', 'twoSides'),
      forkAxis: fc.constantFrom('length', 'width'),
    },
    { requiredKeys: [] },
  );
  const article = fc.record(
    { itemCode: fc.constant('P1'), length: num, width: num, height, nestStepPairwise: small, nestStepSequential: small, rules },
    { requiredKeys: ['itemCode'] },
  ).map((o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)));
  // Полные Article: три обязательных правила, целые габариты, шаги 1..100 при высоте >= 100.
  const complete = fc.record({
    itemCode: fc.constant('P1'),
    length: fc.integer({ min: 300, max: 3000 }),
    width: fc.integer({ min: 300, max: 3000 }),
    height: fc.integer({ min: 100, max: 3000 }),
    nestStepPairwise: fc.integer({ min: 10, max: 100 }),
    nestStepSequential: fc.integer({ min: 10, max: 100 }),
    rules: fc.record({
      state: fc.constantFrom('verschachtelt', 'entschachtelt'),
      nestingMode: fc.constantFrom('pairwise', 'sequential'),
      rotation: fc.constantFrom('none', 'yawOnly', 'full'),
      maxNested: fc.integer({ min: 1, max: 1000 }),
      allowUnpairedTop: fc.boolean(),
    }, { requiredKeys: ['state', 'nestingMode', 'rotation'] }),
  });
  const mixed = fc.oneof(complete, article);
  const NUM_RUNS = 300;

  it('ok ⇔ completenessIssues пуст ⇔ stackPreviewFor !== null; при ok расчёт не invalid', () => {
    let okCount = 0;
    let stepInvalidCount = 0;
    fc.assert(
      fc.property(mixed, (a) => {
        const r = cargoFromCatalogEntry(a);
        if (r.status === 'ok') okCount++;
        if (r.status === 'invalid' && r.errors.some((e) => e.code === ERR_CATALOG_NESTING_STEP_INVALID)) stepInvalidCount++;
        const x = a as Record<string, number | undefined>;
        const valid = (v: unknown) => v === undefined || (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 20000);
        const schemaOk = ['length', 'width', 'height', 'nestStepPairwise', 'nestStepSequential'].every((k) => valid(x[k]));
        if (!schemaOk) return r.status === 'invalid' && r.errors[0].code === ERR_INVALID_INPUT;
        const fields: CargoFields = {
          id: 'P1', name: 'P1', length: x.length ?? '', width: x.width ?? '', height: x.height ?? '', quantity: 1,
          ...POSITION_RULE_DEFAULTS, ...catalogRulesPatch((a as { rules?: Parameters<typeof catalogRulesPatch>[0] }).rules, x),
        };
        const complete = completenessIssues(fields).length === 0;
        const preview = stackPreviewFor(fields, vehicle) !== null;
        if ((r.status === 'ok') !== complete || complete !== preview) return false;
        if (r.status === 'ok') return calculateCapacity({ ...r.cargo, quantity: 1 }, vehicle).status !== 'invalid';
        return true;
      }),
      { numRuns: NUM_RUNS },
    );
    // Покрытие: свойство не должно выродиться в проверку одних отказов.
    expect(okCount).toBeGreaterThan(NUM_RUNS * 0.3);
    expect(stepInvalidCount).toBeGreaterThan(0);
  });
});
