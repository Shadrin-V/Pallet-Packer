// Общий чистый слой правил груза (ERP-адаптер, задача 3): поля позиции, умолчания правил, сборка
// CargoType, полнота формы и превью укладки. Без React и без экранных модулей; runtime-импорт — только
// `@shadrin-v/engine` (замок в erp/pureModules.test.ts). Перенесено из setupState/stackFormula.
import { computeStack } from '@shadrin-v/engine';
import type {
  CargoType, ForkAccess, ForkAxis, NestingMode, NestingState, RotationRule, StackPreview, Vehicle,
} from '@shadrin-v/engine';
import type { ArticleRules } from '@shadrin-v/contracts';

export type Num = number | '';

/** Правила, без которых позицию считать нельзя: их нужно подтвердить явно, а не принять умолчанием. */
export type RequiredRule = 'state' | 'nestingMode' | 'rotation';
export const REQUIRED_RULES: readonly RequiredRule[] = ['state', 'nestingMode', 'rotation'];

export interface CargoFields {
  id: string;
  name: string;
  length: Num;
  width: Num;
  height: Num;
  quantity: Num;
  state: NestingState;
  rotation: RotationRule;
  forkAccess?: ForkAccess; // forklift access (ADR 018); undefined = all4
  forkAxis?: ForkAxis; // fork-entry axis for a two-sided pallet; default 'length'
  /** Constructive nesting increments (spec Q6): pairwise = top deck board thickness, sequential =
   *  the one-into-one increment. Both are physical properties, both come from the article. */
  nestStepPairwise: Num;
  nestStepSequential: Num;
  nestingMode: NestingMode;
  maxNested: Num; // nesting cap
  allowUnpairedTop: boolean; // pairwise only
  maxTiers: Num; // stacking cap
  /** Обязательные правила, которых каталог не дал (применены умолчания, но не подтверждены). */
  rulesMissing?: RequiredRule[];
}

/** Умолчания правил упаковки пустой позиции. */
export const POSITION_RULE_DEFAULTS = Object.freeze({
  state: 'entschachtelt',
  rotation: 'yawOnly',
  forkAxis: 'length',
  nestStepPairwise: '',
  nestStepSequential: '',
  nestingMode: 'pairwise',
  maxNested: '',
  allowUnpairedTop: false,
  maxTiers: '',
} as const satisfies Partial<CargoFields>);

/** Шаги вложения артикула → поля позиции; отсутствующий шаг становится пустым. */
export const stepsPatch = (s: { nestStepPairwise?: number; nestStepSequential?: number }) => ({
  nestStepPairwise: s.nestStepPairwise ?? ('' as Num),
  nestStepSequential: s.nestStepSequential ?? ('' as Num),
});

/** Обязательные правила, которых нет в `rules`, в порядке `REQUIRED_RULES`. */
export function missingRequiredRules(rules?: Partial<ArticleRules>): RequiredRule[] {
  const r = rules ?? {};
  return REQUIRED_RULES.filter((k) => r[k] === undefined);
}

/** Правила каталога + шаги → полная перезапись полей позиции (в отличие от `rulesPatch`, который
 *  незаданное не трогает). Недостающие обязательные правила получают умолчание и попадают в
 *  `rulesMissing`. */
export function catalogRulesPatch(
  rules: Partial<ArticleRules> | undefined,
  steps: { nestStepPairwise?: number; nestStepSequential?: number },
): Partial<CargoFields> {
  const r = rules ?? {};
  const missing = missingRequiredRules(r);
  return {
    ...stepsPatch(steps),
    state: r.state ?? POSITION_RULE_DEFAULTS.state,
    nestingMode: r.nestingMode ?? POSITION_RULE_DEFAULTS.nestingMode,
    rotation: r.rotation ?? POSITION_RULE_DEFAULTS.rotation,
    maxNested: r.maxNested ?? '',
    maxTiers: r.maxTiers ?? '',
    allowUnpairedTop: r.allowUnpairedTop ?? false,
    forkAccess: r.forkAccess,
    forkAxis: r.forkAxis ?? 'length',
    rulesMissing: missing.length ? missing : undefined,
  };
}

export const numOr0 = (v: Num): number => (v === '' ? 0 : v);

/** The increment that belongs to the position's current nesting mode. */
export function activeStep(p: CargoFields): Num {
  return p.nestingMode === 'pairwise' ? p.nestStepPairwise : p.nestStepSequential;
}

/** A nestable (verschachtelt) position needs an integer stepHeight in 1..height — same condition as
 *  the engine's validate (ADR 028). */
export function stepInvalid(state: NestingState, stepHeight: Num, height: Num): boolean {
  if (state !== 'verschachtelt') return false;
  if (stepHeight === '' || !Number.isInteger(stepHeight) || stepHeight <= 0) return true;
  if (height !== '' && stepHeight > height) return true;
  return false;
}

/** Build the engine CargoType for a position (used for both preview and the final Load). */
export function toCargo(p: CargoFields, orderId: string): CargoType {
  const step = numOr0(activeStep(p));
  const nestable = p.state === 'verschachtelt' && step > 0;
  return {
    id: p.id,
    name: p.name || p.id,
    length: numOr0(p.length),
    width: numOr0(p.width),
    height: numOr0(p.height),
    quantity: numOr0(p.quantity),
    rotation: p.rotation,
    ...(p.forkAccess === 'twoSides'
      ? { forkAccess: 'twoSides' as const, forkAxis: p.forkAxis ?? 'length' }
      : {}),
    stacking: { stackable: true, ...(numOr0(p.maxTiers) > 0 ? { maxTiers: numOr0(p.maxTiers) } : {}) },
    nesting: nestable
      ? {
          nestable: true,
          stepHeight: step,
          nestingMode: p.nestingMode,
          ...(numOr0(p.maxNested) > 0 ? { maxNested: numOr0(p.maxNested) } : {}),
          ...(p.nestingMode === 'pairwise' ? { allowUnpairedTop: p.allowUnpairedTop } : {}),
        }
      : { nestable: false },
    state: p.state,
    orderId,
  };
}

// ---- полнота формы ----------------------------------------------------------
export type DimField = 'length' | 'width' | 'height';

/** Незаполненные габариты (правило `numOr0 <= 0`) в порядке длина, ширина, высота. */
export function missingDimFields(p: CargoFields): DimField[] {
  return (['length', 'width', 'height'] as const).filter((k) => numOr0(p[k]) <= 0);
}

export const dimsComplete = (p: CargoFields): boolean => missingDimFields(p).length === 0;

export type CompletenessIssue = 'rulesMissing' | 'dimsMissing' | 'stepInvalid';

/** Чего не хватает позиции для расчёта, в порядке rulesMissing, dimsMissing, stepInvalid. */
export function completenessIssues(p: CargoFields): CompletenessIssue[] {
  const out: CompletenessIssue[] = [];
  if (p.rulesMissing?.length) out.push('rulesMissing');
  if (!dimsComplete(p)) out.push('dimsMissing');
  if (stepInvalid(p.state, activeStep(p), p.height)) out.push('stepInvalid');
  return out;
}

/**
 * Превью укладки позиции или `null`, если форма неполна либо движок бросил исключение.
 *
 * Гарантируется: правила подтверждены; размеры > 0; у вложенного груза шаг — целое в 1…высоты. Тем
 * самым шаговая часть предусловия `computeStack` выполнена.
 * НЕ гарантируется: целочисленность размеров — её проверяет `validateLoad` (`ERR_INVALID_DIMENSION`)
 * при расчёте, и превью на дробном размере возможно. `completenessIssues` — проверка полноты формы,
 * а не полная валидация движка.
 */
export function stackPreviewFor(p: CargoFields, vehicle: Vehicle): StackPreview | null {
  if (completenessIssues(p).length > 0) return null;
  try {
    return computeStack(toCargo(p, 'preview'), vehicle);
  } catch {
    return null;
  }
}
