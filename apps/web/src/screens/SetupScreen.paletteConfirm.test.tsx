// «Паллета после артикула: в» (бид erp-twu1s, erp-y6tb9.17): после артикула из каталога выбрана
// стандартная паллета (подсказка-пресет, напр. «EPAL 1») — правила прежнего артикула остаются, но строка
// заблокирована до «Regeln bestätigen»: значок у строки, расчёт и сохранение в каталог закрыты.
//
// Зачем отдельный файл. Живой порядок событий — «нажатие → выбор»: каждое нажатие в поле артикула уже
// сливает в строку патч `{ name, articleCode: undefined, … }` (PositionRow.tsx, onChange комбобокса), и к
// моменту выбора подсказки у строки `articleCode` нет — ВСЕГДА (выбор возможен только после непустого
// запроса). `renderRow` в PositionRow.test.tsx этот порядок не воспроизводит: он рендерит статичный проп,
// а тесты сливают с исходной строкой только последний патч — в момент выбора у строки там ещё стоит
// `articleCode`. Здесь каждый патч сливает по очереди настоящий экран (`SetupScreen`, `patchPosition`) в
// хосте ERP, ввод идёт через `userEvent.type` в поле артикула → появление опции → клик. Первый тест файла
// — самопроверка обвязки: после набора буквы и ДО выбора у строки в черновике `articleCode` уже снят.
//
// Утверждения — только ПОСЛЕ выбора подсказки, нажатия кнопки, сохранения или выхода из поля
// (`userEvent.tab()`, свой текст — Б16–Б18). Состояние значка и блока ВО ВРЕМЯ набора утверждают только
// тесты Т7 (задача Д3, последний блок файла): показ отложен до выхода из поля, состояние закрыто сразу.
// Тесты Б1–Б18 — по таблице «Задача Б» плана palette_bestaetigen v3 (Б8б — каталожная строка совсем без
// правил, Б13б — старый черновик с rulesMissing, Б14 — обычная сборка, Б15 — узкий экран). До кода часть
// из них красная.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Article, ArticleErpField, ArticleInput, ArticleRules, ErpSession, OrderZone } from '@shadrin-v/contracts';
import type { Vehicle } from '@shadrin-v/engine';
import { LocaleProvider } from '../i18n/LocaleContext';
import { DataProviderProvider } from '../data/DataProviderContext';
import type { DataProvider } from '../data/DataProvider';
import type { ErpSource } from '../data/ErpSource';
import { HostProvider, type Host } from '../host/HostContext';
import { SetupScreen, type SetupScreenProps } from './SetupScreen';
import { RULES_PANEL_ID } from './setup/PositionRow';
import {
  SETUP_STORAGE_KEY, emptyOrder, emptyPosition, orderStateFromZone,
  type OrderState, type PersistedSetup, type PositionState,
} from './setup/setupState';
import { setupMessages } from './setup/setupValidation';

/** Код сообщения «правила прежнего артикула не подтверждены» (`setup.msg.rulesUnconfirmed`, задача Д2).
 *  Коды сравниваются как строки: тест писался раньше кода, когда ключа в типах ещё не было. */
const RULES_UNCONFIRMED = 'setup.msg.rulesUnconfirmed';
const RULES_MISSING = 'setup.msg.rulesMissing';
type BlockCode = typeof RULES_UNCONFIRMED | typeof RULES_MISSING;

const SESSION: ErpSession = { user: 'tester@example.test', fullName: 'Test', language: 'de', csrfToken: 't', appVersion: '0.0.0' };
const ERP_HOST: Host = { kind: 'erp', session: SESSION, source: {} as ErpSource };

type OnCalculate = SetupScreenProps['onCalculate'];

/** Каталожный артикул подсказки: имя ≠ коду (нужно мутанту «предикат сравнивает с именем»). */
const Y: Article = {
  itemCode: 'Y-100',
  name: 'Gitterbox Y',
  length: 1240,
  width: 835,
  height: 970,
  rules: { state: 'entschachtelt', nestingMode: 'pairwise', rotation: 'yawOnly', maxTiers: 4 },
  source: 'erp',
  erpFields: ['length', 'width', 'height'],
  updatedAt: 'x',
};

/** Каталожный артикул, у которого в каталоге правил нет вовсе (Б8б): `rules` не пришли. Контракт
 *  требует `rules`, страница обязана пережить их отсутствие (`catalogRulesPatch(undefined, …)`). */
const Z_NO_RULES = {
  itemCode: 'Z-100', name: 'Gitterbox Z', length: 1240, width: 835, height: 970,
  source: 'erp', erpFields: ['length', 'width', 'height'], updatedAt: 'x',
} as Omit<Article, 'rules'> as Article;

/** Полные каталожные правила артикула X. */
const X_RULES: ArticleRules = { state: 'entschachtelt', nestingMode: 'pairwise', rotation: 'none', maxTiers: 3 };

/** Строка рейса с артикулом X: габариты и правила из каталога. */
const xZone = (pos: Partial<OrderZone['positions'][number]> = {}): OrderZone => ({
  orderId: 'PUR-ORD-1',
  positions: [{
    itemCode: 'X-100', itemName: 'Palette X', quantity: 10, uom: 'Nos', lineRef: 'x1',
    length: 1200, width: 800, height: 144, dimensionsSource: 'catalog', rules: X_RULES,
    ...pos,
  }],
});

const SAVED_ERP_FIELDS: readonly ArticleErpField[] = ['length', 'width', 'height'];

let onCalculate: ReturnType<typeof vi.fn<OnCalculate>>;
let upsertArticle: ReturnType<typeof vi.fn<(a: ArticleInput) => Promise<Article>>>;

beforeEach(() => {
  globalThis.localStorage?.clear();
  onCalculate = vi.fn<OnCalculate>(() => true);
  upsertArticle = vi.fn(async (a: ArticleInput): Promise<Article> => ({ ...a, source: 'erp', erpFields: SAVED_ERP_FIELDS, updatedAt: 'x' }));
});

// Узкий экран подставляется заглушкой `matchMedia`; снимается здесь, а не в теле теста (как в
// SetupScreen.test.tsx: упавший тест не должен оставить заглушку следующим).
afterEach(() => {
  vi.unstubAllGlobals();
});

/** Настоящий экран в хосте ERP с провайдером каталога (образец — SetupScreen.erpZone.test.tsx).
 *  Без `initialOrders` экран берёт черновик из хранилища (`loadSetup`). `catalogue` — что отдаёт поиск
 *  каталога на любой запрос; `host: 'standalone'` — обычная сборка (без хоста ERP). */
function renderSetupErp(
  initialOrders: OrderState[] | undefined,
  { catalogue = [Y], host = 'erp' }: { catalogue?: Article[]; host?: 'erp' | 'standalone' } = {},
) {
  const dp = { searchArticles: async () => catalogue, upsertArticle } as unknown as DataProvider;
  const screenEl = (
    <DataProviderProvider value={dp}>
      <SetupScreen
        initialOrders={initialOrders}
        onCalculate={onCalculate}
        loadingMode="combined"
        orderGrouping="strict"
        onLoadingModeChange={() => {}}
        onOrderGroupingChange={() => {}}
      />
    </DataProviderProvider>
  );
  return render(
    <LocaleProvider initial="de">
      {host === 'erp' ? <HostProvider value={ERP_HOST}>{screenEl}</HostProvider> : screenEl}
    </LocaleProvider>,
  );
}

/** Узкий экран (ниже порога двух колонок): панель правил — drawer, а не колонка. */
const narrow = () =>
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {},
  }));

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Черновик пишется экраном на каждое изменение (SetupScreen.tsx, эффект saveSetup). */
const savedDraft = () => JSON.parse(globalThis.localStorage.getItem(SETUP_STORAGE_KEY)!) as PersistedSetup;

/** Единственная размещаемая строка черновика — во всех сценариях, кроме Б14, она одна. */
function draftRow(): PositionState {
  const rows = savedDraft().orders.flatMap((o) => o.positions).filter((p) => !p.unplaceable);
  expect(rows, 'обвязка: в черновике ровно одна размещаемая строка').toHaveLength(1);
  return rows[0];
}

/** Коды сообщений этой строки (`setupMessages` по сохранённому черновику). */
function rowCodes(level?: 'error' | 'warning'): string[] {
  const d = savedDraft();
  const id = draftRow().id;
  return setupMessages(d.orders, d.vehicle)
    .filter((m) => m.where?.positionId === id && (level === undefined || m.level === level))
    .map((m) => m.code as string);
}
const blockCodes = () => rowCodes().filter((c) => c === RULES_UNCONFIRMED || c === RULES_MISSING);

const articleInput = () => screen.getByRole('combobox', { name: 'Artikel' }) as HTMLInputElement;
const chipEl = () => screen.getByTestId('rule-chip');
/** Строка позиции целиком: строка полей (в ней чип) и подсказки под ней. */
const rowEl = () => chipEl().parentElement!.parentElement!;
const panelEl = () => document.getElementById(RULES_PANEL_ID)!;
const saveButton = () =>
  within(panelEl()).getByRole('button', { name: /^(Artikel in die Datenbank speichern|Artikel aktualisieren)$/ });

/** Сотрудник выделяет текст поля артикула и набирает поверх: каждое нажатие — отдельный патч строки. */
async function typeArticle(text: string) {
  const input = articleInput();
  await userEvent.type(input, text, { initialSelectionStart: 0, initialSelectionEnd: input.value.length });
}
async function pickOption(name: RegExp) {
  await userEvent.click(await screen.findByRole('option', { name }));
}
/** «E» → выбор подсказки — живой порядок «нажатие → выбор». */
async function typeAndPick(name: RegExp) {
  await typeArticle('E');
  await pickOption(name);
}

/** Закрыть панель строки, нажать «Berechnen» в шапке; вернуть число вызовов расчёта ДО нажатия. */
async function pressCalculate(): Promise<number> {
  if (chipEl().getAttribute('aria-expanded') === 'true') await userEvent.click(chipEl());
  expect(chipEl(), 'обвязка: панель строки закрыта перед «Berechnen»').toHaveAttribute('aria-expanded', 'false');
  const before = onCalculate.mock.calls.length;
  await userEvent.click(screen.getAllByRole('button', { name: 'Berechnen' })[0]);
  // «Berechnen» с ошибкой уводит фокус в поле строки следующим кадром — дождаться, чтобы он не
  // перехватил последующий набор.
  await nextFrame();
  return before;
}

/** Строка заблокирована: значок, «↕ —» без числа, нет результата укладки в панели, ровно один код
 *  блока, сохранение закрыто, «Berechnen» не считает и ведёт к строке. Панель строки должна быть открыта. */
async function expectBlocked(code: BlockCode = RULES_UNCONFIRMED) {
  expect(chipEl(), 'обвязка: панель открыта на этой строке').toHaveAttribute('aria-expanded', 'true');
  expect(within(rowEl()).queryAllByTestId('rules-missing-mark'), 'блок: значок ⚠ у строки').toHaveLength(1);
  expect(within(rowEl()).queryAllByTestId('rules-missing-hint'), 'блок: строка ⓘ под строкой').toHaveLength(1);
  expect(within(chipEl()).queryByText('↕ —'), 'блок: в чипе «↕ —»').not.toBeNull();
  expect(within(chipEl()).queryByLabelText(/pro Stapel$/), 'блок: числа штук в чипе нет').toBeNull();
  expect(within(panelEl()).queryByTestId('stack-result'), 'блок: результата укладки в панели нет').toBeNull();
  expect(blockCodes(), 'блок: ровно один код блока у строки').toEqual([code]);
  expect(saveButton(), 'блок: сохранение в каталог закрыто').toBeDisabled();
  const before = await pressCalculate();
  expect(onCalculate.mock.calls.length, 'блок: «Berechnen» не считает').toBe(before);
  expect(chipEl(), 'блок: «Berechnen» ведёт к строке').toHaveAttribute('aria-expanded', 'true');
}

/** Строка свободна: всё обратное `expectBlocked`; «Berechnen» считает. */
async function expectFree() {
  expect(chipEl(), 'обвязка: панель открыта на этой строке').toHaveAttribute('aria-expanded', 'true');
  expect(within(rowEl()).queryAllByTestId('rules-missing-mark'), 'свободна: значка ⚠ у строки нет').toHaveLength(0);
  expect(within(rowEl()).queryAllByTestId('rules-missing-hint'), 'свободна: строки ⓘ под строкой нет').toHaveLength(0);
  expect(within(chipEl()).queryByText('↕ —'), 'свободна: «↕ —» в чипе нет').toBeNull();
  expect(within(chipEl()).queryByLabelText(/pro Stapel$/), 'свободна: число штук в чипе есть').not.toBeNull();
  expect(within(panelEl()).queryByTestId('stack-result'), 'свободна: результат укладки в панели есть').not.toBeNull();
  expect(blockCodes(), 'свободна: кодов блока у строки нет').toEqual([]);
  expect(saveButton(), 'свободна: сохранение в каталог открыто').toBeEnabled();
  const before = await pressCalculate();
  expect(onCalculate.mock.calls.length, 'свободна: «Berechnen» считает').toBe(before + 1);
}

/** Правила строки в черновике. */
const draftRules = () => {
  const p = draftRow();
  return { state: p.state, nestingMode: p.nestingMode, rotation: p.rotation, maxTiers: p.maxTiers };
};

const stapelbarField = () => within(panelEl()).getByRole('spinbutton', { name: 'Stapelbar' });

describe('SetupScreen in ERP — standard pallet after a catalogue article (erp-twu1s)', () => {
  it('harness self-check: a keystroke already unbinds the row before any suggestion is picked (live key→pick order)', async () => {
    renderSetupErp([orderStateFromZone(xZone(), 0)]);
    expect(draftRow().articleCode).toBe('X-100');
    await typeArticle('E');
    expect(articleInput()).toHaveValue('E');
    // Подсказки на запрос «E»: и каталожный Y, и пресет EPAL 1 — выбор ещё не сделан.
    expect(await screen.findByRole('option', { name: /Gitterbox Y/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /^EPAL 1/ })).toBeInTheDocument();
    const p = draftRow();
    expect(p.name).toBe('E');
    expect(p.articleCode).toBeUndefined();
  });

  it('(Б1) catalogue trip row X → "E" → EPAL 1: blocked, X rules kept; editing "Stapelbar" in the panel keeps the block', async () => {
    renderSetupErp([orderStateFromZone(xZone(), 0)]);
    await typeAndPick(/^EPAL 1/);
    await expectBlocked(RULES_UNCONFIRMED);
    expect(draftRules()).toEqual({ state: X_RULES.state, nestingMode: X_RULES.nestingMode, rotation: X_RULES.rotation, maxTiers: 3 });
    expect(stapelbarField()).toHaveValue(3);
    await userEvent.clear(stapelbarField());
    await userEvent.type(stapelbarField(), '4');
    expect(draftRow().maxTiers).toBe(4);
    await expectBlocked(RULES_UNCONFIRMED);
  });

  it('(Б2) X → "E" → catalogue article Y: free, Y rules', async () => {
    renderSetupErp([orderStateFromZone(xZone(), 0)]);
    await typeAndPick(/Gitterbox Y/);
    await expectFree();
    expect(draftRow().articleCode).toBe('Y-100');
    expect(draftRules()).toEqual({ state: 'entschachtelt', nestingMode: 'pairwise', rotation: 'yawOnly', maxTiers: 4 });
  });

  it('(Б3) empty row → pick catalogue Y → "E" → EPAL 1: blocked (suggestion path, not import)', async () => {
    renderSetupErp([emptyOrder(1)]);
    await typeAndPick(/Gitterbox Y/);
    await typeAndPick(/^EPAL 1/);
    await expectBlocked(RULES_UNCONFIRMED);
  });

  it('(Б4) blocked → "Regeln bestätigen" → free; then "E" → EPAL 2 → still free', async () => {
    renderSetupErp([orderStateFromZone(xZone(), 0)]);
    await typeAndPick(/^EPAL 1/);
    await expectBlocked(RULES_UNCONFIRMED);
    await userEvent.click(within(panelEl()).getByRole('button', { name: 'Regeln bestätigen' }));
    await expectFree();
    await typeAndPick(/^EPAL 2/);
    await expectFree();
  });

  it('(Б5) blocked → "E" → EPAL 2 without confirming: still blocked', async () => {
    renderSetupErp([orderStateFromZone(xZone(), 0)]);
    await typeAndPick(/^EPAL 1/);
    await expectBlocked(RULES_UNCONFIRMED);
    await typeAndPick(/^EPAL 2/);
    await expectBlocked(RULES_UNCONFIRMED);
  });

  it('(Б6) empty row → "Stapelbar" = 2 by hand in the panel → "E" → EPAL 1: free, the manual value stays', async () => {
    renderSetupErp([emptyOrder(1)]);
    await userEvent.click(chipEl());
    await userEvent.type(stapelbarField(), '2');
    expect(draftRow().maxTiers).toBe(2);
    await typeAndPick(/^EPAL 1/);
    await expectFree();
    expect(draftRow().maxTiers).toBe(2);
  });

  it('(Б7а) trip row without catalogue rules (dimensionsSource "manual", has itemCode) → "E" → EPAL 1: free', async () => {
    const { rules: _none, ...noRules } = xZone({ dimensionsSource: 'manual' }).positions[0];
    renderSetupErp([orderStateFromZone({ orderId: 'PUR-ORD-1', positions: [noRules] }, 0)]);
    await typeAndPick(/^EPAL 1/);
    await expectFree();
  });

  it('(Б7б) trip row with catalogue rules (dimensionsSource "manual" + rules) → "E" → EPAL 1: blocked', async () => {
    renderSetupErp([orderStateFromZone(xZone({ dimensionsSource: 'manual' }), 0)]);
    await typeAndPick(/^EPAL 1/);
    await expectBlocked(RULES_UNCONFIRMED);
  });

  it('(Б8) incomplete X (rules without state) → "E" → EPAL 1: blocked with exactly rulesUnconfirmed, not rulesMissing', async () => {
    const partial = { nestingMode: 'pairwise', rotation: 'none' } as Partial<ArticleRules> as ArticleRules;
    renderSetupErp([orderStateFromZone(xZone({ rules: partial }), 0)]);
    expect(draftRow().rulesMissing).toEqual(['state']);
    await typeAndPick(/^EPAL 1/);
    await expectBlocked(RULES_UNCONFIRMED);
  });

  it('(Б8б-1) catalogue trip row with NO rules at all (dimensionsSource "catalog", no rules) → "E" → EPAL 1: blocked with exactly rulesUnconfirmed; free after "Regeln bestätigen"', async () => {
    const { rules: _none, ...noRules } = xZone().positions[0];
    renderSetupErp([orderStateFromZone({ orderId: 'PUR-ORD-1', positions: [noRules] }, 0)]);
    expect(draftRow().rulesMissing).toEqual(['state', 'nestingMode', 'rotation']);
    await typeAndPick(/^EPAL 1/);
    await expectBlocked(RULES_UNCONFIRMED);
    await userEvent.click(within(panelEl()).getByRole('button', { name: 'Regeln bestätigen' }));
    await expectFree();
  });

  it('(Б8б-2) empty row → pick catalogue article Z with NO rules → "E" → EPAL 1: blocked with exactly rulesUnconfirmed; free after "Regeln bestätigen"', async () => {
    renderSetupErp([emptyOrder(1)], { catalogue: [Z_NO_RULES] });
    await typeAndPick(/Gitterbox Z/);
    expect(draftRow().articleCode).toBe('Z-100');
    expect(draftRow().rulesMissing).toEqual(['state', 'nestingMode', 'rotation']);
    await typeAndPick(/^EPAL 1/);
    await expectBlocked(RULES_UNCONFIRMED);
    await userEvent.click(within(panelEl()).getByRole('button', { name: 'Regeln bestätigen' }));
    await expectFree();
  });

  it('(Б9) nested X (verschachtelt, steps) → "E" → EPAL 1: blocked; row errors in order [rulesUnconfirmed, stepInvalid]', async () => {
    renderSetupErp([orderStateFromZone(xZone({
      rules: { state: 'verschachtelt', nestingMode: 'pairwise', rotation: 'yawOnly' }, nestStepPairwise: 22,
    }), 0)]);
    await typeAndPick(/^EPAL 1/);
    await expectBlocked(RULES_UNCONFIRMED);
    expect(rowCodes('error')).toEqual([RULES_UNCONFIRMED, 'setup.msg.stepInvalid']);
  });

  it('(Б10) incomplete X → state set by hand in the panel → "E" → EPAL 1: blocked, the manual state stays', async () => {
    const partial = { nestingMode: 'pairwise', rotation: 'none' } as Partial<ArticleRules> as ArticleRules;
    renderSetupErp([orderStateFromZone(xZone({ rules: partial }), 0)]);
    await userEvent.click(chipEl());
    await userEvent.click(within(within(panelEl()).getByRole('group', { name: 'Verschachtelung' })).getByRole('button', { name: 'Ver' }));
    expect(draftRow().state).toBe('verschachtelt');
    await typeAndPick(/^EPAL 1/);
    await expectBlocked(RULES_UNCONFIRMED);
    expect(draftRow().state).toBe('verschachtelt');
  });

  it('(Б11) blocked → "Regeln bestätigen" → save to catalogue: free and bound; then "E" → EPAL 2: blocked again', async () => {
    renderSetupErp([orderStateFromZone(xZone(), 0)]);
    await typeAndPick(/^EPAL 1/);
    await expectBlocked(RULES_UNCONFIRMED);
    await userEvent.click(within(panelEl()).getByRole('button', { name: 'Regeln bestätigen' }));
    await userEvent.click(saveButton());
    expect(await within(panelEl()).findByRole('button', { name: 'Artikel aktualisieren' })).toBeInTheDocument();
    expect(upsertArticle).toHaveBeenCalledTimes(1);
    expect(draftRow().articleCode).toBe('EPAL 1');
    await expectFree();
    await typeAndPick(/^EPAL 2/);
    await expectBlocked(RULES_UNCONFIRMED);
  });

  it('(Б12) save-to-catalogue lock: disabled after EPAL 1 until "Regeln bestätigen", enabled after it', async () => {
    renderSetupErp([orderStateFromZone(xZone(), 0)]);
    await typeAndPick(/^EPAL 1/);
    expect(saveButton(), 'сохранение закрыто до «Regeln bestätigen»').toBeDisabled();
    await userEvent.click(within(panelEl()).getByRole('button', { name: 'Regeln bestätigen' }));
    expect(saveButton(), 'после «Regeln bestätigen» сохранение открыто').toBeEnabled();
  });

  it('(Б13) KNOWN GAP, deliberate (Г4): an old draft bound to article X but saved without rulesFrom → "E" → EPAL 1 gives NO block', async () => {
    const vehicle: Vehicle = { id: 'v', name: 'LKW', length: 13600, width: 2450, height: 2450 };
    const positions = [{
      ...emptyPosition(), name: 'Alt', articleCode: 'X', length: 1200, width: 800, height: 144, quantity: 10, maxTiers: 3,
      dimsFromCatalog: true as const,
    }];
    const draft: PersistedSetup = { vehicle, orders: [{ key: 'k', orderId: 'SO-1', colorIndex: 0, positions }] };
    globalThis.localStorage.setItem(SETUP_STORAGE_KEY, JSON.stringify(draft));
    renderSetupErp(undefined);
    expect(articleInput()).toHaveValue('Alt');
    await typeAndPick(/^EPAL 1/);
    await expectFree();
  });

  it('(Б13б) KNOWN GAP, deliberate, same as today: an old draft bound to X with rulesMissing but without rulesFrom → "E" → EPAL 1 gives NO block', async () => {
    const vehicle: Vehicle = { id: 'v', name: 'LKW', length: 13600, width: 2450, height: 2450 };
    const positions = [{
      ...emptyPosition(), name: 'Alt', articleCode: 'X', length: 1200, width: 800, height: 144, quantity: 10,
      rulesMissing: ['state' as const], dimsFromCatalog: true as const,
    }];
    const draft: PersistedSetup = { vehicle, orders: [{ key: 'k', orderId: 'SO-1', colorIndex: 0, positions }] };
    globalThis.localStorage.setItem(SETUP_STORAGE_KEY, JSON.stringify(draft));
    renderSetupErp(undefined);
    expect(draftRow().rulesMissing).toEqual(['state']);
    await typeAndPick(/^EPAL 1/);
    await expectFree();
  });

  // В сборке для ERP неразмещаемая строка строкой не рисуется (OrderCard.tsx отфильтровывает её в отдельный
  // список, поля артикула нет); набрать в ней можно только в обычной сборке, где такой заказ — обычная
  // карточка (SetupScreen.erpZone.test.tsx, «обычная сборка: такой заказ рисуется карточкой»). Там и
  // проверяется: неразмещаемая строка с каталожными правилами после «E» → EPAL 1 значка, строки ⓘ и кода
  // блока не получает.
  // Страховка, в зачёт доказательств не идёт: в продукте неразмещаемая строка с полем артикула недостижима.
  // Ветку `unplaceable` предиката блока доказывает юнит-тест задачи Д.
  it('(Б14) safety net, synthetic path (ordinary build): unplaceable trip row with catalogue rules → "E" → EPAL 1: no mark, no ⓘ line, no block message', async () => {
    renderSetupErp([orderStateFromZone(xZone({
      quantity: 0, sourceQuantity: 3.5, uom: 'Cubic Meter', unplaceable: 'ERR_LINE_UNIT_NOT_PIECES',
    }), 0)], { host: 'standalone' });
    await typeAndPick(/^EPAL 1/);
    const d = savedDraft();
    const u = d.orders[0].positions[0];
    expect(u.unplaceable, 'обвязка: строка неразмещаемая').toBe('ERR_LINE_UNIT_NOT_PIECES');
    expect(u.name, 'обвязка: паллета выбрана в этой строке').toBe('EPAL 1');
    expect(within(rowEl()).queryAllByTestId('rules-missing-mark'), 'значка ⚠ у строки нет').toHaveLength(0);
    expect(within(rowEl()).queryAllByTestId('rules-missing-hint'), 'строки ⓘ под строкой нет').toHaveLength(0);
    const codes = setupMessages(d.orders, d.vehicle)
      .filter((m) => m.where?.positionId === u.id)
      .map((m) => m.code as string);
    expect(codes.filter((c) => c === RULES_UNCONFIRMED || c === RULES_MISSING), 'кода блока нет').toEqual([]);
  });

  it('(Б15) narrow screen (drawer): X → "E" → EPAL 1 → blocked, "Berechnen" opens the drawer; "Regeln bestätigen" there is visible and frees the row', async () => {
    narrow();
    renderSetupErp([orderStateFromZone(xZone(), 0)]);
    await typeAndPick(/^EPAL 1/);
    // Выбор подсказки сам открывает панель строки (PositionRow.tsx, onPick → onSelect) — в узком режиме drawer.
    // expectBlocked закрывает его чипом и жмёт «Berechnen»: при блоке тот снова открывает drawer строки (goTo).
    await expectBlocked(RULES_UNCONFIRMED);
    const drawer = screen.queryByRole('dialog', { name: 'Regeln' });
    expect(drawer, 'узкий экран: «Berechnen» открыл drawer строки').not.toBeNull();
    const confirm = within(drawer!).queryByRole('button', { name: 'Regeln bestätigen' });
    expect(confirm, 'узкий экран: «Regeln bestätigen» в drawer видна').not.toBeNull();
    expect(confirm).toBeVisible();
    await userEvent.click(confirm!);
    await expectFree();
  });

  // П-5 (отступления v3 r2): замок сохранения стоит и в самом обработчике `saveArticle`, а не только в
  // `disabled` кнопки. Кнопка под блоком закрыта, поэтому её обработчик зовётся напрямую (пропс React у
  // элемента) — так проверяется защита на границе записи в ERP, не разметка.
  it('(П-5) save handler itself refuses under the block: nothing sent to ERP; after "Regeln bestätigen" exactly one save', async () => {
    renderSetupErp([orderStateFromZone(xZone(), 0)]);
    await typeAndPick(/^EPAL 1/);
    const btn = saveButton();
    const propsKey = Object.keys(btn).find((k) => k.startsWith('__reactProps$'));
    expect(propsKey, 'обвязка: у кнопки есть пропсы React').toBeDefined();
    const onClick = (btn as unknown as Record<string, { onClick: () => Promise<void> }>)[propsKey!].onClick;
    await act(async () => { await onClick(); });
    expect(upsertArticle, 'обработчик при блоке ничего не шлёт в ERP').not.toHaveBeenCalled();
    await userEvent.click(within(panelEl()).getByRole('button', { name: 'Regeln bestätigen' }));
    await userEvent.click(saveButton());
    await waitFor(() => expect(upsertArticle).toHaveBeenCalledTimes(1));
  });

  // Свой текст вместо артикула (слово владельца: тоже просит подтверждения). Утверждения — только после
  // выхода из поля (`userEvent.tab()`); панель строки сотрудник открывает чипом.
  async function editNameAndLeave(keys: string) {
    const input = articleInput();
    await userEvent.type(input, keys, { initialSelectionStart: input.value.length, initialSelectionEnd: input.value.length });
    await userEvent.tab();
    expect(articleInput(), 'обвязка: фокус ушёл из поля артикула').not.toHaveFocus();
    await userEvent.click(chipEl());
  }

  it('(Б16) own text: X → "Y" appended to the name (no pick) → leave the field: blocked with rulesUnconfirmed, mark and ⓘ shown', async () => {
    renderSetupErp([orderStateFromZone(xZone(), 0)]);
    await editNameAndLeave('Y');
    expect(draftRow().name).toBe('Palette XY');
    await expectBlocked(RULES_UNCONFIRMED);
  });

  it('(Б17) own text: X → "Y" → erased back to the name of X (no pick) → leave the field: still blocked (typing does not re-bind)', async () => {
    renderSetupErp([orderStateFromZone(xZone(), 0)]);
    await editNameAndLeave('Y{Backspace}');
    expect(draftRow().name).toBe('Palette X');
    expect(draftRow().articleCode).toBeUndefined();
    await expectBlocked(RULES_UNCONFIRMED);
  });

  it('(Б18) own text on incomplete X (rules without state) → leave the field: exactly one code — rulesMissing, mark shown', async () => {
    const partial = { nestingMode: 'pairwise', rotation: 'none' } as Partial<ArticleRules> as ArticleRules;
    renderSetupErp([orderStateFromZone(xZone({ rules: partial }), 0)]);
    await editNameAndLeave('Y');
    expect(draftRow().name).toBe('Palette XY');
    await expectBlocked(RULES_MISSING);
  });

  // Гейт кода 07.12, MUSS-1: «Regeln bestätigen» у строки со СВОИМИ неполными правилами подтверждает их, но
  // не паллету, выбранную потом (карточка «в»: «один щелчок при каждой такой замене»).
  it('(Б19) incomplete X: "Regeln bestätigen" for its own rules → free; then "E" → EPAL 1: blocked again; free after confirming', async () => {
    const partial = { nestingMode: 'pairwise', rotation: 'none' } as Partial<ArticleRules> as ArticleRules;
    renderSetupErp([orderStateFromZone(xZone({ rules: partial }), 0)]);
    expect(draftRow().rulesMissing).toEqual(['state']);
    expect(draftRow().rulesFrom, 'обвязка: импорт ставит происхождение правил').toBe('X-100');
    await userEvent.click(chipEl());
    await expectBlocked(RULES_MISSING);
    await userEvent.click(within(panelEl()).getByRole('button', { name: 'Regeln bestätigen' }));
    await expectFree();
    expect(draftRow().rulesFrom, 'свои правила подтверждены — строка по-прежнему от X').toBe('X-100');
    await typeAndPick(/^EPAL 1/);
    await expectBlocked(RULES_UNCONFIRMED);
    await userEvent.click(within(panelEl()).getByRole('button', { name: 'Regeln bestätigen' }));
    await expectFree();
  });
});

// Задача Д3 (слово владельца «б»): расчёт, сохранение, превью и сообщения закрыты ПО СОСТОЯНИЮ с первой
// буквы; откладывается только ПОКАЗ — значок ⚠ и строка ⓘ строки, плашка панели — пока у строки
// набирается название (до выхода из поля, выбора подсказки, клика по чипу или перехода «Berechnen»).
describe('SetupScreen in ERP — the block is shown only after leaving the article field (erp-twu1s, Д3)', () => {
  /** Все узлы значка и строки ⓘ среди добавленных/удалённых (сами узлы и их потомки). */
  const MARKS = '[data-testid="rules-missing-mark"], [data-testid="rules-missing-hint"]';
  const countMarks = (nodes: NodeList) =>
    Array.from(nodes).reduce((n, node) => {
      if (!(node instanceof Element)) return n;
      return n + (node.matches(MARKS) ? 1 : 0) + node.querySelectorAll(MARKS).length;
    }, 0);
  /** Наблюдатель за контейнером, который переживает перерисовку строк: считает и появления, и
   *  исчезновения значка / строки ⓘ (мигание = появление + исчезновение). */
  function watchMarks(root: Node) {
    const seen = { added: 0, removed: 0 };
    const take = (records: MutationRecord[]) => {
      for (const r of records) {
        seen.added += countMarks(r.addedNodes);
        seen.removed += countMarks(r.removedNodes);
      }
    };
    const observer = new MutationObserver(take);
    observer.observe(root, { childList: true, subtree: true });
    return {
      stop() {
        take(observer.takeRecords());
        observer.disconnect();
        return seen;
      },
    };
  }
  const berechnen = () => screen.getAllByRole('button', { name: 'Berechnen' })[0];

  it('(Т7-а) X selected → "E" with focus kept in the field: no mark and no panel plaque while typing, yet save is closed and the draft carries rulesUnconfirmed; "Berechnen" does not calculate', async () => {
    renderSetupErp([orderStateFromZone(xZone(), 0)]);
    await userEvent.click(chipEl());
    expect(chipEl(), 'обвязка: панель открыта на строке X').toHaveAttribute('aria-expanded', 'true');
    await typeArticle('E');
    expect(articleInput(), 'обвязка: фокус остаётся в поле артикула').toHaveFocus();
    expect(draftRow().articleCode, 'обвязка: строка уже отвязана нажатием').toBeUndefined();
    // Мягкие утверждения: лог красного прогона показывает КАЖДОЕ упавшее, а не первое.
    expect.soft(within(rowEl()).queryByTestId('rules-missing-mark'), 'при наборе: значка ⚠ нет').toBeNull();
    expect.soft(within(panelEl()).queryByTestId('rules-incomplete-mark'), 'при наборе: плашки панели нет').toBeNull();
    expect.soft(within(panelEl()).queryByRole('button', { name: 'Regeln bestätigen' }), 'при наборе: кнопки плашки нет').toBeNull();
    expect.soft(saveButton(), 'по состоянию: сохранение в каталог закрыто').toBeDisabled();
    expect.soft(rowCodes(), 'по состоянию: код блока в черновике').toContain(RULES_UNCONFIRMED);
    fireEvent.click(berechnen());
    expect(onCalculate, 'по состоянию: «Berechnen» не считает').not.toHaveBeenCalled();
  });

  it('(Т7-б) X → "E" → click catalogue Y: the mark / ⓘ line never appear on the way (no flash between focus loss and pick)', async () => {
    const { container } = renderSetupErp([orderStateFromZone(xZone(), 0)]);
    expect(within(container).queryAllByTestId('rules-missing-mark'), 'в начале значка нет').toHaveLength(0);
    const watch = watchMarks(container);
    await typeArticle('E');
    await pickOption(/Gitterbox Y/);
    const seen = watch.stop();
    expect(seen, 'за весь путь значок и строка ⓘ не появлялись и не исчезали').toEqual({ added: 0, removed: 0 });
    expect(within(rowEl()).queryAllByTestId('rules-missing-mark'), 'в конце значка нет').toHaveLength(0);
    expect(draftRow().articleCode, 'в конце строка привязана к Y').toBe('Y-100');
    expect(blockCodes(), 'в конце блока нет').toEqual([]);
  });

  it('(Т7-в-1) X → "E" → leave the field (Tab): mark and ⓘ shown, calculation closed', async () => {
    renderSetupErp([orderStateFromZone(xZone(), 0)]);
    await typeArticle('E');
    await userEvent.tab();
    expect(articleInput(), 'обвязка: фокус ушёл из поля артикула').not.toHaveFocus();
    expect(within(rowEl()).queryAllByTestId('rules-missing-mark'), 'после выхода: значок ⚠').toHaveLength(1);
    expect(within(rowEl()).queryAllByTestId('rules-missing-hint'), 'после выхода: строка ⓘ').toHaveLength(1);
    await userEvent.click(chipEl());
    await expectBlocked(RULES_UNCONFIRMED);
  });

  it('(Т7-в-2) X → "E" → erased back to the name of X → leave the field (Tab): the block stays', async () => {
    renderSetupErp([orderStateFromZone(xZone(), 0)]);
    await typeArticle('E{Backspace}Palette X');
    expect(articleInput()).toHaveValue('Palette X');
    await userEvent.tab();
    expect(articleInput(), 'обвязка: фокус ушёл из поля артикула').not.toHaveFocus();
    expect(within(rowEl()).queryAllByTestId('rules-missing-mark'), 'после выхода: значок ⚠').toHaveLength(1);
    await userEvent.click(chipEl());
    await expectBlocked(RULES_UNCONFIRMED);
  });

  it('(Т7-в-3) two rows, row 2 already blocked (EPAL after X2): typing in row 1 never hides the mark of row 2', async () => {
    const zone = xZone();
    const two: OrderZone = {
      ...zone,
      positions: [...zone.positions, { ...zone.positions[0], itemCode: 'X2-100', itemName: 'Palette X2', lineRef: 'x2' }],
    };
    renderSetupErp([orderStateFromZone(two, 0)]);
    const inputs = () => screen.getAllByRole('combobox', { name: 'Artikel' }) as HTMLInputElement[];
    const row2 = () => screen.getAllByTestId('rule-chip')[1].parentElement!.parentElement!;
    // Строка 2: «E» → EPAL 1 → блок, значок виден.
    await userEvent.type(inputs()[1], 'E', { initialSelectionStart: 0, initialSelectionEnd: inputs()[1].value.length });
    await pickOption(/^EPAL 1/);
    await userEvent.tab();
    expect(within(row2()).queryAllByTestId('rules-missing-mark'), 'обвязка: строка 2 под блоком').toHaveLength(1);
    const watch = watchMarks(document.body);
    await userEvent.type(inputs()[0], 'E', { initialSelectionStart: 0, initialSelectionEnd: inputs()[0].value.length });
    expect(inputs()[0], 'обвязка: набор в строке 1 идёт').toHaveFocus();
    expect(within(row2()).queryAllByTestId('rules-missing-mark'), 'при наборе в строке 1: значок строки 2 виден').toHaveLength(1);
    expect(within(row2()).queryAllByTestId('rules-missing-hint'), 'при наборе в строке 1: строка ⓘ строки 2 видна').toHaveLength(1);
    expect(watch.stop().removed, 'значок строки 2 не исчезал').toBe(0);
  });

  it('(Т7-г-1) "E" without leaving the field → screen unmounted → reloaded from the same draft: mark shown at once (fail-closed)', async () => {
    const first = renderSetupErp([orderStateFromZone(xZone(), 0)]);
    await typeArticle('E');
    expect(articleInput(), 'обвязка: фокус остаётся в поле артикула').toHaveFocus();
    first.unmount();
    renderSetupErp(undefined);
    expect(articleInput(), 'после перезагрузки: черновик с набранным').toHaveValue('E');
    expect(articleInput(), 'после перезагрузки: фокуса в поле нет').not.toHaveFocus();
    expect(within(rowEl()).queryAllByTestId('rules-missing-mark'), 'после перезагрузки: значок ⚠ сразу').toHaveLength(1);
    expect(within(rowEl()).queryAllByTestId('rules-missing-hint'), 'после перезагрузки: строка ⓘ сразу').toHaveLength(1);
  });

  it('(Т7-г-2) a stored draft with articleCode undefined and rulesFrom "X" → load: mark shown', async () => {
    const vehicle: Vehicle = { id: 'v', name: 'LKW', length: 13600, width: 2450, height: 2450 };
    const positions = [{
      ...emptyPosition(), name: 'E', length: 1200, width: 800, height: 144, quantity: 10,
      maxTiers: 3, rulesFrom: 'X',
    }];
    const draft: PersistedSetup = { vehicle, orders: [{ key: 'k', orderId: 'SO-1', colorIndex: 0, positions }] };
    globalThis.localStorage.setItem(SETUP_STORAGE_KEY, JSON.stringify(draft));
    renderSetupErp(undefined);
    expect(draftRow().articleCode, 'обвязка: строка без артикула').toBeUndefined();
    expect(within(rowEl()).queryAllByTestId('rules-missing-mark'), 'после загрузки: значок ⚠').toHaveLength(1);
    expect(within(rowEl()).queryAllByTestId('rules-missing-hint'), 'после загрузки: строка ⓘ').toHaveLength(1);
  });

  it('(Т7-д) X → "E" → "Berechnen" clicked with focus still in the field: the mark and ⓘ appear, the row is opened', async () => {
    renderSetupErp([orderStateFromZone(xZone(), 0)]);
    await typeArticle('E');
    expect(articleInput(), 'обвязка: фокус остаётся в поле артикула').toHaveFocus();
    fireEvent.click(berechnen());
    expect(onCalculate, '«Berechnen» не считает').not.toHaveBeenCalled();
    expect(within(rowEl()).queryAllByTestId('rules-missing-mark'), 'после «Berechnen»: значок ⚠').toHaveLength(1);
    expect(within(rowEl()).queryAllByTestId('rules-missing-hint'), 'после «Berechnen»: строка ⓘ').toHaveLength(1);
    expect(chipEl(), '«Berechnen» открыл строку').toHaveAttribute('aria-expanded', 'true');
  });

  // Гейт кода 07.12, SOLL-2 (мутанты S2, S3; отступление П-12). S2: клик по раскрытому чипу «без потери фокуса» не бывает —
  // closePanel (SetupScreen.tsx:188–191) сам переводит фокус на чип, поле теряет фокус и onBlur снимает признак;
  // снятие в onDeselectPosition — вторая страховка того же. Тест держит путь целиком: если обе страховки уйдут,
  // значок после закрытия панели не появится. S3: drawer узкого экрана прячет плашку при наборе так же, как колонка.
  it('(Т7-е) X → panel open → "E" with focus kept → click on the open chip: focus moves to the chip, the typing flag is gone, the mark is shown', async () => {
    renderSetupErp([orderStateFromZone(xZone(), 0)]);
    await userEvent.click(chipEl());
    await typeArticle('E');
    expect(within(rowEl()).queryAllByTestId('rules-missing-mark'), 'обвязка: при наборе значка нет').toHaveLength(0);
    expect(articleInput(), 'обвязка: фокус в поле артикула до клика').toHaveFocus();
    fireEvent.click(chipEl());
    expect(chipEl(), 'closePanel перевёл фокус на чип (поэтому «без потери фокуса» не бывает)').toHaveFocus();
    expect(chipEl(), 'обвязка: панель строки закрыта кликом по чипу').toHaveAttribute('aria-expanded', 'false');
    expect(within(rowEl()).queryAllByTestId('rules-missing-mark'), 'после клика по чипу: значок ⚠').toHaveLength(1);
    expect(within(rowEl()).queryAllByTestId('rules-missing-hint'), 'после клика по чипу: строка ⓘ').toHaveLength(1);
  });

  it('(Т7-ж) narrow screen: X → panel in the drawer → "E" with focus kept: no plaque and no button in the drawer while typing; both after leaving the field', async () => {
    narrow();
    renderSetupErp([orderStateFromZone(xZone(), 0)]);
    await userEvent.click(chipEl());
    const drawer = () => screen.getByRole('dialog', { name: 'Regeln' });
    expect(drawer(), 'обвязка: панель строки — drawer').toBeInTheDocument();
    await typeArticle('E');
    expect(articleInput(), 'обвязка: фокус остаётся в поле артикула').toHaveFocus();
    expect(draftRow().articleCode, 'обвязка: строка уже отвязана нажатием').toBeUndefined();
    expect(within(drawer()).queryByTestId('rules-incomplete-mark'), 'при наборе: плашки в drawer нет').toBeNull();
    expect(within(drawer()).queryByRole('button', { name: 'Regeln bestätigen' }), 'при наборе: кнопки в drawer нет').toBeNull();
    await userEvent.tab();
    expect(articleInput(), 'обвязка: фокус ушёл из поля артикула').not.toHaveFocus();
    expect(within(drawer()).queryByTestId('rules-incomplete-mark'), 'после выхода: плашка в drawer').not.toBeNull();
    expect(within(drawer()).queryByRole('button', { name: 'Regeln bestätigen' }), 'после выхода: кнопка в drawer').not.toBeNull();
  });
});
