// Адаптер ответа ERP `Article` (katalog.artikel) → груз фасада (ERP-адаптер, задача 4): схема на
// границе, затем те же проверки полноты, что у экрана (`completenessIssues`), затем `toCargo`.
// Чистый слой: runtime-импорты только '@shadrin-v/engine' и './cargoRules' (замок в erp/pureModules.test.ts).
import { FORK_ACCESS, FORK_AXES, NESTING_MODES, NESTING_STATES, ROTATION_RULES } from '@shadrin-v/engine';
import type { CargoType } from '@shadrin-v/engine';
import {
  POSITION_RULE_DEFAULTS, catalogRulesPatch, completenessIssues, missingDimFields, toCargo,
  type CargoFields,
} from './cargoRules';

/** Тот же код и то же значение, что `ERR_INVALID_INPUT` в erp/motor.ts (там не импортируем — слой чистый;
 *  равенство закреплено тестом). */
export const ERR_INVALID_INPUT = 'ERR_INVALID_INPUT';
export const ERR_CATALOG_RULES_MISSING = 'ERR_CATALOG_RULES_MISSING';
export const ERR_CATALOG_DIMENSIONS_MISSING = 'ERR_CATALOG_DIMENSIONS_MISSING';
export const ERR_CATALOG_NESTING_STEP_INVALID = 'ERR_CATALOG_NESTING_STEP_INVALID';
export const CATALOG_ERROR_CODES = [
  ERR_CATALOG_RULES_MISSING, ERR_CATALOG_DIMENSIONS_MISSING, ERR_CATALOG_NESTING_STEP_INVALID,
] as const;

export type CargoError = { code: string; details?: unknown };
export type CatalogCargo = Omit<CargoType, 'quantity' | 'fill' | 'orderId'>;
export type CatalogCargoResult =
  | { status: 'ok'; cargo: CatalogCargo }
  | { status: 'invalid'; errors: CargoError[] };

const ARTICLE_KEYS = [
  'itemCode', 'name', 'length', 'width', 'height', 'nestStepPairwise', 'nestStepSequential', 'rules',
  'source', 'syncedAt', 'updatedAt', 'erpFields',
];
const RULE_KEYS = ['state', 'nestingMode', 'rotation', 'maxNested', 'maxTiers', 'allowUnpairedTop', 'forkAccess', 'forkAxis'];
const MAX_TEXT = 140;
const MAX_META = 40;
const MAX_DIM = 20000;
const MAX_CAP = 1000;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max;
const oneOf = (list: readonly string[], v: unknown): boolean => typeof v === 'string' && list.includes(v);

/** Первое нарушение схемы → путь поля (`article.…`) или `null`. */
function schemaViolation(a: unknown): string | null {
  if (!isRecord(a)) return 'article';
  for (const k of Object.keys(a)) if (!ARTICLE_KEYS.includes(k)) return `article.${k}`;
  if (typeof a.itemCode !== 'string' || a.itemCode === '' || a.itemCode.length > MAX_TEXT || a.itemCode !== a.itemCode.trim()) return 'article.itemCode';
  if (a.name !== undefined && (typeof a.name !== 'string' || a.name.length > MAX_TEXT)) return 'article.name';
  for (const k of ['length', 'width', 'height', 'nestStepPairwise', 'nestStepSequential']) {
    if (a[k] !== undefined && !isInt(a[k], MAX_DIM)) return `article.${k}`;
  }
  if (a.rules !== undefined) {
    const r = a.rules;
    if (!isRecord(r)) return 'article.rules';
    for (const k of Object.keys(r)) if (!RULE_KEYS.includes(k)) return `article.rules.${k}`;
    const enums: Array<[string, readonly string[]]> = [
      ['state', NESTING_STATES], ['nestingMode', NESTING_MODES], ['rotation', ROTATION_RULES],
      ['forkAccess', FORK_ACCESS], ['forkAxis', FORK_AXES],
    ];
    for (const [k, list] of enums) if (r[k] !== undefined && !oneOf(list, r[k])) return `article.rules.${k}`;
    for (const k of ['maxNested', 'maxTiers']) if (r[k] !== undefined && !isInt(r[k], MAX_CAP)) return `article.rules.${k}`;
    if (r.allowUnpairedTop !== undefined && typeof r.allowUnpairedTop !== 'boolean') return 'article.rules.allowUnpairedTop';
  }
  if (a.source !== undefined && a.source !== 'erp') return 'article.source';
  for (const k of ['syncedAt', 'updatedAt']) {
    if (a[k] !== undefined && (typeof a[k] !== 'string' || (a[k] as string).length > MAX_META)) return `article.${k}`;
  }
  if (a.erpFields !== undefined && (!Array.isArray(a.erpFields) || a.erpFields.some((s) => typeof s !== 'string'))) return 'article.erpFields';
  return null;
}

const invalidInput = (field: string): CatalogCargoResult => ({
  status: 'invalid', errors: [{ code: ERR_INVALID_INPUT, details: { field } }],
});

/** Article ERP → груз без `quantity`/`fill`/`orderId`. Не бросает: любой сбой чтения — `ERR_INVALID_INPUT`. */
export function cargoFromCatalogEntry(article: unknown): CatalogCargoResult {
  try {
    const bad = schemaViolation(article);
    if (bad) return invalidInput(bad);
    const a = article as {
      itemCode: string; name?: string; length?: number; width?: number; height?: number;
      nestStepPairwise?: number; nestStepSequential?: number; rules?: Parameters<typeof catalogRulesPatch>[0];
    };
    const fields: CargoFields = {
      id: a.itemCode, name: a.name ?? a.itemCode, length: a.length ?? '', width: a.width ?? '', height: a.height ?? '',
      quantity: 1, ...POSITION_RULE_DEFAULTS, ...catalogRulesPatch(a.rules, a),
    };
    const errors: CargoError[] = [];
    for (const issue of completenessIssues(fields)) {
      if (issue === 'rulesMissing') errors.push({ code: ERR_CATALOG_RULES_MISSING, details: { missing: fields.rulesMissing } });
      else if (issue === 'dimsMissing') errors.push({ code: ERR_CATALOG_DIMENSIONS_MISSING, details: { missing: missingDimFields(fields) } });
      else errors.push({
        code: ERR_CATALOG_NESTING_STEP_INVALID,
        details: { field: fields.nestingMode === 'pairwise' ? 'nestStepPairwise' : 'nestStepSequential' },
      });
    }
    if (errors.length > 0) return { status: 'invalid', errors };
    const { quantity: _q, fill: _f, orderId: _o, ...cargo } = toCargo(fields, '') as CargoType & { fill?: unknown };
    return { status: 'ok', cargo };
  } catch {
    return invalidInput('article');
  }
}
