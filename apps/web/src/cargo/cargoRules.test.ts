import { describe, it, expect } from 'vitest';
import type { Vehicle } from '@shadrin-v/engine';
import {
  POSITION_RULE_DEFAULTS, REQUIRED_RULES, catalogRulesPatch, completenessIssues, missingDimFields,
  missingRequiredRules, stackPreviewFor, stepInvalid, stepsPatch, type CargoFields,
} from './cargoRules';
import { emptyPosition } from '../screens/setup/setupState';

const vehicle: Vehicle = { id: 'v', name: 'LKW Standard', length: 13600, width: 2450, height: 2450 };
const cargo = (p: Partial<CargoFields> = {}): CargoFields => ({
  id: 'p', name: 'EPAL', length: 1200, width: 800, height: 1000, quantity: 1, ...POSITION_RULE_DEFAULTS, ...p,
});

describe('POSITION_RULE_DEFAULTS', () => {
  it('= emptyPosition() без id, name, размеров и количества', () => {
    const { id: _i, name: _n, length: _l, width: _w, height: _h, quantity: _q, ...rest } = emptyPosition();
    expect(POSITION_RULE_DEFAULTS).toEqual(rest);
    expect(Object.isFrozen(POSITION_RULE_DEFAULTS)).toBe(true);
  });
});

describe('missingRequiredRules / stepsPatch', () => {
  it('порядок REQUIRED_RULES', () => {
    expect(REQUIRED_RULES).toEqual(['state', 'nestingMode', 'rotation']);
    expect(missingRequiredRules({ rotation: 'yawOnly' })).toEqual(['state', 'nestingMode']);
    expect(missingRequiredRules(undefined)).toEqual(['state', 'nestingMode', 'rotation']);
  });
  it('stepsPatch: отсутствующий шаг — пустой', () => {
    expect(stepsPatch({ nestStepPairwise: 5 })).toEqual({ nestStepPairwise: 5, nestStepSequential: '' });
  });
});

describe('catalogRulesPatch', () => {
  it('без state → умолчание и rulesMissing', () => {
    const r = catalogRulesPatch({ nestingMode: 'pairwise', rotation: 'full' }, {});
    expect(r.state).toBe('entschachtelt');
    expect(r.rulesMissing).toEqual(['state']);
    expect(r.rotation).toBe('full');
  });
  it('{} → все три в списке', () => {
    expect(catalogRulesPatch({}, {}).rulesMissing).toEqual(['state', 'nestingMode', 'rotation']);
    expect(catalogRulesPatch(undefined, {}).rulesMissing).toEqual(['state', 'nestingMode', 'rotation']);
  });
  it('полные правила без необязательных → пустые необязательные, rulesMissing undefined', () => {
    const r = catalogRulesPatch({ state: 'verschachtelt', nestingMode: 'sequential', rotation: 'yawOnly' }, { nestStepSequential: 20 });
    expect(r).toMatchObject({ maxTiers: '', maxNested: '', allowUnpairedTop: false, forkAxis: 'length', nestStepSequential: 20, nestStepPairwise: '' });
    expect(r.forkAccess).toBeUndefined();
    expect('forkAccess' in r).toBe(true);
    expect(r.rulesMissing).toBeUndefined();
  });
});

describe('completenessIssues', () => {
  const full = { rulesMissing: undefined };
  it('порядок и набор', () => {
    expect(completenessIssues(cargo(full))).toEqual([]);
    expect(completenessIssues(cargo({ rulesMissing: ['state'] }))).toEqual(['rulesMissing']);
    expect(completenessIssues(cargo({ length: '' }))).toEqual(['dimsMissing']);
    expect(completenessIssues(cargo({ state: 'verschachtelt' }))).toEqual(['stepInvalid']);
    expect(completenessIssues(cargo({ rulesMissing: ['state'], width: 0, state: 'verschachtelt' })))
      .toEqual(['rulesMissing', 'dimsMissing', 'stepInvalid']);
  });
  it('missingDimFields — порядок длина, ширина, высота', () => {
    expect(missingDimFields(cargo({ height: '', length: 0 }))).toEqual(['length', 'height']);
  });
});

describe('stackPreviewFor', () => {
  it('правила не подтверждены → null', () => {
    expect(stackPreviewFor(cargo({ rulesMissing: ['state'] }), vehicle)).toBeNull();
  });
  it('то же без rulesMissing → count 2', () => {
    expect(stackPreviewFor(cargo(), vehicle)?.count).toBe(2);
  });
  it('verschachtelt без шага → null', () => {
    expect(stackPreviewFor(cargo({ state: 'verschachtelt' }), vehicle)).toBeNull();
  });
  it('решение 4: нецелый шаг недействителен, целый — превью есть', () => {
    const frac = cargo({ state: 'verschachtelt', nestStepPairwise: 150.5 });
    expect(stepInvalid(frac.state, frac.nestStepPairwise, frac.height)).toBe(true);
    expect(stackPreviewFor(frac, vehicle)).toBeNull();
    expect(stackPreviewFor(cargo({ state: 'verschachtelt', nestStepPairwise: 150 }), vehicle)).not.toBeNull();
  });
});
