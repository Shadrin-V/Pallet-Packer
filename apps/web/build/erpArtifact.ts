// Артефакт программы для встраивания в ERP (контракт erp-y6tb9 api-vertrag §7, бид lp-erp-build):
// постоянные имена файлов, паспорт `HERKUNFT.json` и сканеры запретов. ERP принимает артефакт только
// после пересборки из названного коммита с побайтовым совпадением, поэтому паспорт не несёт ничего,
// что меняется от прогона к прогону (времени сборки, путей машины), а ключи `files` отсортированы.
//
// Модуль — инструмент сборки (Node), не код страницы: в `ladungsplaner.js` он не попадает.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';

export const ERP_BASE = '/assets/schaefer_erp/ladungsplaner/';
/**
 * Файлы артефакта в паспорте. Первые три — страница (первый проход, `vite.erp.config.ts`); `lkw_motor.js` —
 * фасад ёмкости для Desk-страницы ERP (второй проход, `vite.erp-motor.config.ts`; ADR 027, поправка
 * 2026-11-25, решение A′).
 */
export const ERP_MOTOR_FILE = 'lkw_motor.js';
export const ERP_ARTIFACT_FILES = ['ladungsplaner.js', 'ladungsplaner.css', 'logo.svg', ERP_MOTOR_FILE] as const;
export const ALLOWED_ROOT_PREFIXES = ['/api/method/schaefer_erp.ladungsplaner.api.', ERP_BASE] as const;
export const HERKUNFT_FILE = 'HERKUNFT.json';
const ERP_API_CONTRACT_EXPECTED = 'erp-y6tb9-v1';

export interface Herkunft {
  artifact: 'ladungsplaner';
  commit: string;
  dirty: boolean;
  engineContractVersion: string;
  erpApiContract: string;
  base: string;
  files: Record<string, string>;
}

export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Паспорт артефакта; порядок полей — как в контракте §7, ключи `files` отсортированы. */
export function buildHerkunft(input: {
  commit: string;
  dirty: boolean;
  engineContractVersion: string;
  erpApiContract: string;
  files: Record<string, Uint8Array>;
}): Herkunft {
  const files: Record<string, string> = {};
  for (const name of Object.keys(input.files).sort()) files[name] = sha256Hex(input.files[name]);
  return {
    artifact: 'ladungsplaner',
    commit: input.commit,
    dirty: input.dirty,
    engineContractVersion: input.engineContractVersion,
    erpApiContract: input.erpApiContract,
    base: ERP_BASE,
    files,
  };
}

export function serializeHerkunft(h: Herkunft): string {
  return JSON.stringify(h, null, 2) + '\n';
}

// ---- сканеры ----------------------------------------------------------------------------------

/**
 * Строки в кавычках или бэктиках, начинающиеся с `/` + буква/`_` (адрес от корня сайта) или с `//`
 * (адрес другого хоста без схемы), кроме начинающихся с разрешённого префикса. Сам `"/"` и полные
 * адресы со схемой (`https://…` — тексты библиотек) не считаются.
 */
export function findRootAbsoluteLiterals(js: string, allowed: readonly string[] = ALLOWED_ROOT_PREFIXES): string[] {
  const found: string[] = [];
  for (const m of js.matchAll(/(["'`])(\/(?:\/|[A-Za-z_])[^"'`\n]*)\1/g)) {
    const literal = m[2];
    if (!allowed.some((prefix) => literal.startsWith(prefix))) found.push(literal);
  }
  return found;
}

/** Запреты стилей (контракт §7): `url(…)` кроме `data:`, `@import`, `@font-face`. */
export function findCssForbidden(css: string): string[] {
  return [...css.matchAll(/url\(\s*(?!["']?data:)[^)]*\)|@import[^;]*|@font-face/gi)].map((m) => m[0]);
}

/**
 * Динамический код (контракт §7; CSP оболочки без `unsafe-eval`): `eval(` и `new Function(`, а
 * также вызов `Function(` без `new` — CSP запрещает его точно так же.
 */
export function findDynamicCode(js: string): string[] {
  return [...js.matchAll(/\beval\s*\(|(?:\bnew\s+)?\bFunction\s*\(/g)].map((m) => m[0]);
}

/**
 * Замок «без сети и без ERP» для `lkw_motor.js` (erp-y6tb9.15, 🔬 У2): фасад — чистые функции, поэтому в
 * бандле нет ни сетевых API, ни Frappe, ни глобалов и хранилищ хоста, ни DOM, ни React. Список не ослаблять:
 * если он сработал на код бандлера — разбирать причину, а не убирать токен.
 */
export function findHostAccess(js: string): string[] {
  const re =
    /\bfetch\s*\(|\bXMLHttpRequest|\bWebSocket|\bEventSource|\bsendBeacon|frappe|\bwindow\.|\bglobalThis|\blocalStorage|\bsessionStorage|\bdocument\.|\bcrypto\b|\breact\b/gi;
  return [...js.matchAll(re)].map((m) => m[0]);
}

/**
 * Самодостаточность `lkw_motor.js`: ни одной внешней ссылки модуля — `import` в любой форме (статический,
 * `import(…)`, `import.meta`) и реэкспорт `export … from`. Свой `export { … }` без `from` разрешён.
 * Замок буквальный (🔬 У2): считается любое слово `import`, и в данных тоже — не сужать. Поэтому фасад не
 * тянет словари i18n (их ключи `setup.import.*`): подписи отсеков — своя константа `COMPARTMENT_LABELS_DE`.
 */
export function findModuleLinks(js: string): string[] {
  const re = /\bimport\b|\bexport\s*(?:\*|\{[^}]*\})\s*(?:as\s+[\w$]+\s*)?from\s*["'`]/g;
  return [...js.matchAll(re)].map((m) => m[0]);
}

/** Все сканеры запретов по файлам артефакта (контракт §7; для `lkw_motor.js` — и замки решения A′). */
export function scanArtifactFiles(files: ReadonlyMap<string, Uint8Array>): string[] {
  const text = (name: string) => {
    const bytes = files.get(name);
    return bytes ? Buffer.from(bytes).toString('utf8') : undefined;
  };
  const problems: string[] = [];
  const js = text('ladungsplaner.js') ?? '';
  const css = text('ladungsplaner.css') ?? '';
  for (const x of findRootAbsoluteLiterals(js)) problems.push(`ladungsplaner.js: адрес от корня вне разрешённых: ${x}`);
  for (const x of findRootAbsoluteLiterals(css)) problems.push(`ladungsplaner.css: адрес от корня вне разрешённых: ${x}`);
  for (const x of findDynamicCode(js)) problems.push(`ladungsplaner.js: динамический код: ${x}`);
  for (const x of findCssForbidden(css)) problems.push(`ladungsplaner.css: запрещено: ${x}`);
  const motor = text(ERP_MOTOR_FILE);
  if (motor === undefined) {
    problems.push(`${ERP_MOTOR_FILE}: нет файла`);
    return problems;
  }
  for (const x of findRootAbsoluteLiterals(motor)) problems.push(`${ERP_MOTOR_FILE}: адрес от корня вне разрешённых: ${x}`);
  for (const x of findDynamicCode(motor)) problems.push(`${ERP_MOTOR_FILE}: динамический код: ${x}`);
  for (const x of findHostAccess(motor)) problems.push(`${ERP_MOTOR_FILE}: сеть, ERP или хост: ${x}`);
  for (const x of findModuleLinks(motor)) problems.push(`${ERP_MOTOR_FILE}: внешняя ссылка модуля: ${x}`);
  return problems;
}

// ---- поверхность экспорта lkw_motor.js --------------------------------------------------------

/** Имена экспорта фасада `src/erp/motor.ts` (задача 1), отсортированы. */
export const MOTOR_EXPORTS = [
  'CAPACITY_API_VERSION',
  'COMPARTMENT_LABELS_DE',
  'DEFAULT_VEHICLE_PRESET_KEY',
  'ENGINE_CONTRACT_VERSION',
  'ERR_INVALID_INPUT',
  'FACADE_ERROR_CODES',
  'VEHICLE_PRESETS',
  'calculateCapacity',
  'cargoFromCatalogEntry',
  'maxUnitsInVehicle',
  'vehicleFromPreset',
] as const;

/** Пробный груз: европаллета 1200×800×144 — в стандартный LKW помещается заведомо. */
export const MOTOR_SMOKE_CARGO = {
  id: 'smoke',
  name: 'EUR-Palette',
  length: 1200,
  width: 800,
  height: 144,
  rotation: 'yawOnly',
  state: 'entschachtelt',
  stacking: { stackable: true },
  nesting: { nestable: false },
} as const;

/** Полная запись EUR в форме ответа ERP `Article` (с мета-ключами) для пробы адаптера каталога. */
export const MOTOR_CATALOG_ENTRY = {
  itemCode: 'EUR',
  name: 'EUR-Palette',
  length: 1200,
  width: 800,
  height: 144,
  rules: { state: 'entschachtelt', nestingMode: 'pairwise', rotation: 'yawOnly' },
  source: 'erp',
  syncedAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  erpFields: ['length', 'width', 'height'],
} as const;

/**
 * Нарушения загруженного модуля `lkw_motor.js` (ревью задачи 2, риск a): ровно имена `MOTOR_EXPORTS`,
 * `CAPACITY_API_VERSION` — "1", `ENGINE_CONTRACT_VERSION` — как в паспорте, пробный расчёт на пресете по
 * умолчанию даёт `fits`, адаптер каталога (erp-y6tb9.17) отвечает на четыре пробных записи как положено, а
 * вложенный груз движок отвергает `ERR_INVALID_NESTING` (ADR 028). Без этой проверки вытряхнутый до пустоты вход прошёл бы замки, паспорт и детерминизм.
 */
export function checkMotorModule(mod: Record<string, unknown>, engineContractVersion: unknown): string[] {
  const names = Object.keys(mod).sort();
  const expected = [...MOTOR_EXPORTS].sort();
  if (names.join('\n') !== expected.join('\n')) {
    return [`${ERP_MOTOR_FILE}: экспорт [${names.join(', ')}] ≠ [${expected.join(', ')}]`];
  }
  const problems: string[] = [];
  if (mod.CAPACITY_API_VERSION !== '1') problems.push(`${ERP_MOTOR_FILE}: CAPACITY_API_VERSION ${show(mod.CAPACITY_API_VERSION)} ≠ "1"`);
  if (mod.ENGINE_CONTRACT_VERSION !== engineContractVersion) {
    problems.push(`${ERP_MOTOR_FILE}: ENGINE_CONTRACT_VERSION ${show(mod.ENGINE_CONTRACT_VERSION)} ≠ паспорт ${show(engineContractVersion)}`);
  }
  try {
    const presets = mod.VEHICLE_PRESETS as ReadonlyArray<{ key: string }>;
    const preset = presets.find((p) => p.key === mod.DEFAULT_VEHICLE_PRESET_KEY);
    if (!preset) {
      problems.push(`${ERP_MOTOR_FILE}: нет пресета DEFAULT_VEHICLE_PRESET_KEY ${show(mod.DEFAULT_VEHICLE_PRESET_KEY)}`);
      return problems;
    }
    const vehicle = (mod.vehicleFromPreset as (p: unknown) => unknown)(preset);
    const result = (mod.calculateCapacity as (c: unknown, v: unknown) => { status?: unknown })(MOTOR_SMOKE_CARGO, vehicle);
    if (result?.status !== 'fits') {
      problems.push(`${ERP_MOTOR_FILE}: calculateCapacity(1200×800×144, пресет по умолчанию) = ${show(result)}, ожидалось fits`);
      return problems;
    }
    const adapter = mod.cargoFromCatalogEntry as (a: unknown) => { status?: unknown; cargo?: unknown; errors?: Array<{ code?: unknown }> };
    // (1) сценарий Codex (3): шаг только у чужого режима вложения — не ok, а ERR_CATALOG_NESTING_STEP_INVALID.
    const foreignStep = adapter({ ...MOTOR_CATALOG_ENTRY, rules: { ...MOTOR_CATALOG_ENTRY.rules, state: 'verschachtelt' }, nestStepSequential: 14 });
    if (foreignStep?.status !== 'invalid' || foreignStep.errors?.[0]?.code !== 'ERR_CATALOG_NESTING_STEP_INVALID') {
      problems.push(`${ERP_MOTOR_FILE}: cargoFromCatalogEntry(вложенный, шаг чужого режима) = ${show(foreignStep)}, ожидалось ERR_CATALOG_NESTING_STEP_INVALID`);
    }
    // (2) полная запись EUR с мета-ключами — ok и расчёт fits.
    const full = adapter(MOTOR_CATALOG_ENTRY);
    if (full?.status !== 'ok') {
      problems.push(`${ERP_MOTOR_FILE}: cargoFromCatalogEntry(полная запись EUR) = ${show(full)}, ожидалось ok`);
    } else {
      const r = (mod.calculateCapacity as (c: unknown, v: unknown) => { status?: unknown })(full.cargo, vehicle);
      if (r?.status !== 'fits') problems.push(`${ERP_MOTOR_FILE}: calculateCapacity(груз из адаптера) = ${show(r)}, ожидалось fits`);
    }
    // (3) вложенный груз без шага — движок отвергает (инвариант ядра, ADR 028), а не считает молча.
    const nested = (mod.calculateCapacity as (c: unknown, v: unknown) => { status?: unknown; errors?: Array<{ code?: unknown }> })(
      { ...MOTOR_SMOKE_CARGO, state: 'verschachtelt' }, vehicle);
    if (nested?.status !== 'invalid' || nested.errors?.[0]?.code !== 'ERR_INVALID_NESTING') {
      problems.push(`${ERP_MOTOR_FILE}: calculateCapacity(вложенный груз без шага) = ${show(nested)}, ожидалось invalid/ERR_INVALID_NESTING`);
    }
    // (4) Focus-1: запись 1200×800×1000 без rules.state — адаптер отвечает ERR_CATALOG_RULES_MISSING, а не
    // подставляет умолчание (обязательное правило каталога не угадывается).
    const { state: _state, ...rulesNoState } = MOTOR_CATALOG_ENTRY.rules;
    const noState = adapter({ ...MOTOR_CATALOG_ENTRY, name: 'Focus-1', itemCode: 'FOCUS-1', height: 1000, rules: rulesNoState });
    if (noState?.status !== 'invalid' || !noState.errors?.some((e) => e?.code === 'ERR_CATALOG_RULES_MISSING')) {
      problems.push(`${ERP_MOTOR_FILE}: cargoFromCatalogEntry(Focus-1 без rules.state) = ${show(noState)}, ожидалось ERR_CATALOG_RULES_MISSING`);
    }
  } catch (e) {
    problems.push(`${ERP_MOTOR_FILE}: пробный расчёт упал: ${e instanceof Error ? e.message : String(e)}`);
  }
  return problems;
}

// ---- эталон первого прохода -------------------------------------------------------------------

/** Метка приёмки страницы, чей паспорт держит `FIRST_PASS_REFERENCE`. */
export const FIRST_PASS_LABEL = 'erp-twu1s';

/**
 * sha256 файлов страницы: эталон приёмки erp-twu1s («паллета после артикула», движок 0.20.0; css и logo — прежние
 * из приёмки erp-y6tb9.17, ladungsplaner.js — новый). Второй
 * проход сборки обязан не менять первый: эти три файла — побайтово те же. Константа, а не чтение
 * `dist-erp/HERKUNFT.json` (его перезаписывает каждая сборка). Tailwind сканирует весь `src/**`, так что
 * новый файл исходников может изменить CSS — тогда искать причину, а не менять эталон (сканируются и тесты,
 * `tailwind.config.js:3`: голое слово вроде «blur» в комментарии или тексте теста даёт селектор). Сменить эталон —
 * только осознанно, вместе с новой приёмкой страницы в ERP.
 */
// эталон приёмки erp-twu1s; сменить — только с новой приёмкой страницы в ERP
export const FIRST_PASS_REFERENCE: Readonly<Record<string, string>> = Object.freeze({
  'ladungsplaner.js': '958835649db3d45ded48be1427f98204e559272536425306534ec7ba3687c623',
  'ladungsplaner.css': 'f0504847444b7ff079d189002a389261e0ecacb10ca31a0d42341ce52757965f',
  'logo.svg': 'aea33712175363e97a214ba5cebba06ef79b7fc9c712aceb77e8ced10121fac2',
});

/** Расхождения файлов страницы с эталоном `FIRST_PASS_LABEL`; пустой список — первый проход не изменился. */
export function checkFirstPassReference(files: ReadonlyMap<string, Uint8Array>): string[] {
  const problems: string[] = [];
  for (const [name, expected] of Object.entries(FIRST_PASS_REFERENCE)) {
    const bytes = files.get(name);
    if (!bytes) problems.push(`${name}: нет файла (эталон ${FIRST_PASS_LABEL} ${expected})`);
    else if (sha256Hex(bytes) !== expected) problems.push(`${name}: sha256 ${sha256Hex(bytes)} ≠ эталон ${FIRST_PASS_LABEL} ${expected}`);
  }
  return problems;
}

const HERKUNFT_KEYS = ['artifact', 'commit', 'dirty', 'engineContractVersion', 'erpApiContract', 'base', 'files'] as const;

const isPlainObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const show = (x: unknown): string => (x === undefined ? 'undefined' : JSON.stringify(x));

/**
 * Нарушения паспорта; пустой список — паспорт годен для сдачи в ERP. Принимает и разобранный JSON:
 * правила не мягче `pruefe` в ERP (`schaefer_erp/ladungsplaner/artefakt.py`) — ровно семь ключей, `dirty`
 * строго `false` (`true` — только с `--allow-dirty`, до коммита), версия движка — непустая строка, commit —
 * 40 hex в нижнем регистре, `files` — объект ровно файлов `ERP_ARTIFACT_FILES` (четырёх) со строками sha256.
 */
export function checkHerkunft(h: unknown, opts: { allowDirty: boolean }): string[] {
  if (!isPlainObject(h)) return [`${HERKUNFT_FILE}: не JSON-объект`];
  const problems: string[] = [];
  const keys = Object.keys(h);
  const extra = keys.filter((k) => !(HERKUNFT_KEYS as readonly string[]).includes(k));
  const missing = HERKUNFT_KEYS.filter((k) => !keys.includes(k));
  if (extra.length > 0 || missing.length > 0) {
    problems.push(`ключи: лишние [${extra.sort().join(', ')}], недостающие [${missing.join(', ')}]`);
  }
  if (h.artifact !== 'ladungsplaner') problems.push(`artifact: ${show(h.artifact)} ≠ "ladungsplaner"`);
  if (!(typeof h.commit === 'string' && /^[0-9a-f]{40}$/.test(h.commit))) problems.push(`commit: ${show(h.commit)} — не 40 hex`);
  if (h.dirty !== false && !(h.dirty === true && opts.allowDirty)) {
    problems.push(
      h.dirty === true
        ? 'dirty: сборка из дерева с незакоммиченными изменениями (ERP принимает только dirty: false)'
        : `dirty: ${show(h.dirty)} — не булево false`,
    );
  }
  const version = h.engineContractVersion;
  if (!(typeof version === 'string' && version.trim() !== '')) problems.push(`engineContractVersion: ${show(version)} — не непустая строка`);
  if (h.erpApiContract !== ERP_API_CONTRACT_EXPECTED) {
    problems.push(`erpApiContract: ${show(h.erpApiContract)} ≠ "${ERP_API_CONTRACT_EXPECTED}"`);
  }
  if (h.base !== ERP_BASE) problems.push(`base: ${show(h.base)} ≠ "${ERP_BASE}"`);
  if (!isPlainObject(h.files)) {
    problems.push(`files: ${show(h.files)} — не объект`);
    return problems;
  }
  const names = Object.keys(h.files).sort();
  const expected = [...ERP_ARTIFACT_FILES].sort();
  if (names.join('\n') !== expected.join('\n')) {
    problems.push(`files: [${names.join(', ')}] ≠ [${expected.join(', ')}]`);
  }
  for (const [name, hash] of Object.entries(h.files)) {
    if (!(typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash))) problems.push(`files["${name}"]: ${show(hash)} — не sha256 hex`);
  }
  return problems;
}

// ---- устойчивость к окружению машины (круг ревью 1, находка 1) --------------------------------

/**
 * Браузеры для autoprefixer в сборке ERP — явно, тем же набором, что сейчас даёт умолчание browserslist
 * (`browserslist.defaults`): так ни `.browserslistrc`/`package.json` в родительских каталогах, ни переменные
 * `BROWSERSLIST*` не меняют `ladungsplaner.css`. Сменить набор — осознанно, с новой приёмкой в ERP.
 */
export const ERP_BROWSERSLIST = ['> 0.5%', 'last 2 versions', 'Firefox ESR', 'not dead'] as const;

/**
 * Окружение второй сборки `verify:erp`: всё, что сборка ERP обязана игнорировать — dev-режим `NODE_ENV`,
 * другой набор браузеров и его выбор по окружению, сетка autoprefixer. Хэши обязаны совпасть с первой сборкой.
 */
export function hostileBuildEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...base,
    NODE_ENV: 'development',
    BROWSERSLIST: 'ie 11, safari 9',
    BROWSERSLIST_ENV: 'development',
    AUTOPREFIXER_GRID: 'autoplace',
  };
}

/** Расхождения двух сборок: состав каталога и байты каждого файла. */
export function diffBuilds(a: ReadonlyMap<string, Uint8Array>, b: ReadonlyMap<string, Uint8Array>): string[] {
  const problems: string[] = [];
  for (const name of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const x = a.get(name);
    const y = b.get(name);
    if (!x || !y) problems.push(`${name}: есть только в ${x ? 'первой' : 'второй'} сборке`);
    else if (sha256Hex(x) !== sha256Hex(y)) problems.push(`${name}: сборки дали разные байты (${sha256Hex(x)} / ${sha256Hex(y)})`);
  }
  return problems;
}

// ---- плагин сборки ----------------------------------------------------------------------------

const git = (cwd: string, args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' });

/**
 * Пишет `HERKUNFT.json` в каталог сборки после записи бандла. Подключён только ко второму проходу
 * (`vite.erp-motor.config.ts`, `lkw_motor.js`): к этому моменту первый проход уже положил страницу и
 * `logo.svg`, так что паспорт идёт по всем четырём файлам `ERP_ARTIFACT_FILES`.
 * `commit` — `git rev-parse HEAD`, `dirty` — непустой `git status --porcelain`. Версии
 * контрактов берутся из собранных пакетов в момент сборки (сам модуль их не импортирует: проверка
 * `verify:erp` запускается и на клоне, где пакеты ещё не собраны).
 */
export function herkunftPlugin(): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'ladungsplaner-herkunft',
    apply: 'build',
    configResolved(resolved) {
      config = resolved;
    },
    async writeBundle() {
      const outDir = path.resolve(config.root, config.build.outDir);
      const { ENGINE_CONTRACT_VERSION } = await import('@shadrin-v/engine');
      const { ERP_API_CONTRACT } = await import('@shadrin-v/contracts');
      const files: Record<string, Uint8Array> = {};
      for (const name of ERP_ARTIFACT_FILES) files[name] = readFileSync(path.join(outDir, name));
      const herkunft = buildHerkunft({
        commit: git(config.root, ['rev-parse', 'HEAD']).trim(),
        dirty: git(config.root, ['status', '--porcelain']).trim() !== '',
        engineContractVersion: ENGINE_CONTRACT_VERSION,
        erpApiContract: ERP_API_CONTRACT,
        files,
      });
      writeFileSync(path.join(outDir, HERKUNFT_FILE), serializeHerkunft(herkunft));
    },
  };
}
