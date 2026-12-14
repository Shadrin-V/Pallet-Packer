import { describe, it, expect, beforeEach } from 'vitest';
import type { Vehicle } from '@shadrin-v/engine';
import type { OrderPosition, OrderZone } from '@shadrin-v/contracts';
import {
  SETUP_STORAGE_KEY, applySuggestion, emptyOrder, emptyPosition, isPristineDraft, loadSetup, nextColorIndex,
  nextOrderNumber, orderStateFromZone, positionPreviewFor, rulesBlock, rulesCarriedOver, toCargo, toCargoList,
  type PositionState,
} from './setupState';
import { setupMessages } from './setupValidation';
import { POSITION_RULE_DEFAULTS, completenessIssues, stackPreviewFor } from '../../cargo/cargoRules';

describe('nextOrderNumber', () => {
  it('is the highest SO-n plus one, so a deletion frees no number', () => {
    const os = [emptyOrder(1), emptyOrder(2)];
    expect(nextOrderNumber([os[1]])).toBe(3);
  });
  it('ignores orders renamed away from SO-n', () => {
    expect(nextOrderNumber([{ ...emptyOrder(1), orderId: 'AB-77' }])).toBe(1);
  });
});

describe('nextColorIndex', () => {
  it('is the lowest free slot, independent of the order id', () => {
    const renamed = { ...emptyOrder(1), orderId: 'AB-77', colorIndex: 0 };
    expect(nextColorIndex([renamed])).toBe(1);
  });
});

describe('toCargo', () => {
  it('drops nesting when the step is missing, even in verschachtelt', () => {
    const p = { ...emptyPosition(), height: 100, state: 'verschachtelt' as const, nestStepPairwise: '' as const };
    expect(toCargo(p, 'SO-1').nesting).toEqual({ nestable: false });
  });
  it('keeps forkAxis only for two-sided access', () => {
    const p = { ...emptyPosition(), forkAccess: 'twoSides' as const, forkAxis: 'width' as const };
    expect(toCargo(p, 'SO-1')).toMatchObject({ forkAccess: 'twoSides', forkAxis: 'width' });
    expect(toCargo(emptyPosition(), 'SO-1')).not.toHaveProperty('forkAxis');
  });
});

describe('loadSetup', () => {
  beforeEach(() => globalThis.localStorage?.clear());

  it('migrates a legacy draft that carries a single stepHeight', () => {
    const legacy = {
      vehicle: { id: 'v', name: 'v', length: 1, width: 1, height: 1 },
      orders: [{ key: 'k', orderId: 'SO-1', positions: [{ ...emptyPosition(), nestingMode: 'sequential', stepHeight: 120 }] }],
    };
    globalThis.localStorage.setItem(SETUP_STORAGE_KEY, JSON.stringify(legacy));
    const p = loadSetup()!.orders[0].positions[0];
    expect(p.nestStepSequential).toBe(120);
    expect(p).not.toHaveProperty('stepHeight');
  });

  it('backfills colorIndex by list position for drafts saved before stable colours', () => {
    const draft = {
      vehicle: { id: 'v', name: 'v', length: 1, width: 1, height: 1 },
      orders: [
        { key: 'a', orderId: 'SO-1', positions: [emptyPosition()] },
        { key: 'b', orderId: 'SO-2', positions: [emptyPosition()] },
      ],
    };
    globalThis.localStorage.setItem(SETUP_STORAGE_KEY, JSON.stringify(draft));
    expect(loadSetup()!.orders.map((o) => o.colorIndex)).toEqual([0, 1]);
  });

  it('keeps a well-formed trip reference and drops a corrupt one', () => {
    const base = {
      vehicle: { id: 'v', name: 'v', length: 1, width: 1, height: 1 },
      orders: [{ key: 'a', orderId: 'SO-1', colorIndex: 0, positions: [emptyPosition()] }],
    };
    const trip = { tripId: 'LKW-2026-00412', loadingDate: '2026-11-24' };
    globalThis.localStorage.setItem(SETUP_STORAGE_KEY, JSON.stringify({ ...base, trip }));
    expect(loadSetup()!.trip).toEqual(trip);
    globalThis.localStorage.setItem(SETUP_STORAGE_KEY, JSON.stringify({ ...base, trip: { tripId: 7 } }));
    expect(loadSetup()).not.toHaveProperty('trip');
  });

  it('returns null on a corrupt draft instead of throwing', () => {
    globalThis.localStorage.setItem(SETUP_STORAGE_KEY, '{not json');
    expect(loadSetup()).toBeNull();
  });
});

describe('toCargoList', () => {
  /** Позиция, пригодная к расчёту: `emptyPosition()` приходит без габаритов. */
  const p = (over: Partial<PositionState> = {}): PositionState => ({
    ...emptyPosition(), name: 'EPAL 1', length: 1200, width: 800, height: 144, quantity: 10, ...over,
  });

  it('собирает груз и адрес каждой позиции одним проходом', () => {
    const orders = [
      { ...emptyOrder(1), key: 'o1', orderId: 'SO-1', positions: [p({ id: 'p1' })] },
      { ...emptyOrder(2), key: 'o2', orderId: 'SO-2', positions: [p({ id: 'p2', quantity: 3 })] },
    ];
    const { cargo, addressOf } = toCargoList(orders);
    expect(cargo.map((c) => c.id)).toEqual(['p1', 'p2']);
    expect(cargo.map((c) => c.orderId)).toEqual(['SO-1', 'SO-2']);
    expect(addressOf.get('p2')).toEqual({ orderKey: 'o2', positionId: 'p2' });
  });

  // Обнуление количества — способ временно исключить строку из заявки (спека §6). Пока строка
  // попадала в груз, движок всё равно проверял её габариты, и обнулённый слишком крупный груз
  // МОЛЧА рвал расчёт: ERR_CARGO_EXCEEDS_VEHICLE → пустая раскладка без объяснения.
  it('исключает позиции с нулевым количеством — вместе с их адресом', () => {
    const orders = [{
      ...emptyOrder(1), key: 'o1', orderId: 'SO-1',
      positions: [p({ id: 'p1', quantity: 0 }), p({ id: 'p2' })],
    }];
    const { cargo, addressOf } = toCargoList(orders);
    expect(cargo.map((c) => c.id)).toEqual(['p2']);
    expect(addressOf.has('p1')).toBe(false);
  });

  it('все количества нулевые → груза нет (движок ответит ERR_EMPTY_LOAD)', () => {
    const orders = [{ ...emptyOrder(1), key: 'o1', orderId: 'SO-1', positions: [p({ quantity: 0 })] }];
    expect(toCargoList(orders).cargo).toEqual([]);
  });
});

describe('orderStateFromZone (s17)', () => {
  const zone = {
    orderId: 'SO-1234',
    positions: [
      {
        itemCode: 'ABB101',
        itemName: 'Einwegpalette',
        quantity: 12,
        length: 800,
        width: 600,
        height: 144,
        dimensionsSource: 'erpnext-field' as const,
      },
      {
        itemCode: 'X-9',
        itemName: 'Sonderteil',
        quantity: 3,
        dimensionsSource: 'manual' as const,
      },
    ],
  };

  it('переносит номер заказа, слот палитры и все позиции', () => {
    const o = orderStateFromZone(zone, 2);

    expect(o.orderId).toBe('SO-1234');
    expect(o.colorIndex).toBe(2);
    expect(o.positions).toHaveLength(2);
    expect(o.key).toBeTruthy();
  });

  it('переносит имя, количество и код артикула позиции', () => {
    const [p] = orderStateFromZone(zone, 0).positions;

    expect(p.name).toBe('Einwegpalette');
    expect(p.quantity).toBe(12);
    expect(p.articleCode).toBe('ABB101');
  });

  it('габариты из ERPNext переносятся числами', () => {
    const [p] = orderStateFromZone(zone, 0).positions;

    expect([p.length, p.width, p.height]).toEqual([800, 600, 144]);
  });

  it('позиция без габаритов даёт пустые поля, а не нули', () => {
    // Пустое поле — это «нужен ручной ввод»: setupValidation даёт по такой строке ошибку
    // «укажите размеры» с адресом. Ноль был бы ЗАПОЛНЕННЫМ неверным размером и прошёл бы мимо неё.
    const p = orderStateFromZone(zone, 0).positions[1];

    expect([p.length, p.width, p.height]).toEqual(['', '', '']);
  });

  it('правила остаются умолчаниями, поля не лочатся', () => {
    // locked описывает провенанс полей АРТИКУЛА из каталога (ADR 022), а не строку Sales Order:
    // залочить — значит лишить логиста возможности поправить размер, неверно заполненный в ERPNext.
    const [p] = orderStateFromZone(zone, 0).positions;
    const d = emptyPosition();

    expect(p.locked).toBeUndefined();
    expect(p.rotation).toBe(d.rotation);
    expect(p.state).toBe(d.state);
    expect(p.nestingMode).toBe(d.nestingMode);
  });

  it('у позиций разные id — иначе строки склеятся в адресации сообщений', () => {
    const [a, b] = orderStateFromZone(zone, 0).positions;

    expect(a.id).not.toBe(b.id);
  });

  it('заказ без позиций даёт пустую карточку, а не падение', () => {
    expect(orderStateFromZone({ orderId: 'SO-0', positions: [] }, 0).positions).toEqual([]);
  });
});

describe('isPristineDraft (F2, решение владельца: нетронутая заготовка замещается импортом)', () => {
  it('ровно один заказ с ровно одной нетронутой позицией — нетронутая заготовка', () => {
    expect(isPristineDraft([emptyOrder(1)])).toBe(true);
  });

  it('тронутое имя позиции — уже не заготовка', () => {
    const o = emptyOrder(1);
    o.positions[0].name = 'Palette';
    expect(isPristineDraft([o])).toBe(false);
  });

  it('введённый габарит — уже не заготовка', () => {
    const o = emptyOrder(1);
    o.positions[0].length = 800;
    expect(isPristineDraft([o])).toBe(false);
  });

  it('изменённый orderId — уже не заготовка', () => {
    const o = { ...emptyOrder(1), orderId: 'AB-77' };
    expect(isPristineDraft([o])).toBe(false);
  });

  it('две позиции в заказе — уже не заготовка', () => {
    const o = emptyOrder(1);
    o.positions.push(emptyPosition());
    expect(isPristineDraft([o])).toBe(false);
  });

  it('два заказа — уже не заготовка, даже если оба нетронуты', () => {
    expect(isPristineDraft([emptyOrder(1), emptyOrder(2)])).toBe(false);
  });

  it('пустой список заказов — не заготовка', () => {
    expect(isPristineDraft([])).toBe(false);
  });

  it('тронутое поле правила (не только габариты/имя) — уже не заготовка', () => {
    // Предикат сравнивает ВСЕ поля позиции с emptyPosition() программно, а не по списку — это
    // ловит правило (например, rotation), а не только габариты и имя.
    const o = emptyOrder(1);
    o.positions[0].rotation = 'full';
    expect(isPristineDraft([o])).toBe(false);
  });
});

describe('зона ERP → черновик: правила каталога, неразмещаемое, происхождение габаритов', () => {
  const vehicle: Vehicle = { id: 'v', name: 'LKW', length: 13600, width: 2450, height: 2450 };
  const zone = (p: Partial<OrderPosition>, z: Partial<OrderZone> = {}): OrderZone =>
    ({ orderId: 'PUR-ORD-2026-00871', partner: 'Muster Paletten Sp. z o.o.', ...z,
       positions: [{ itemCode: 'HAN0412', itemName: 'Einwegpalette 1200x800', quantity: 440, dimensionsSource: 'catalog', lineRef: 'a1b2c3d4e5', ...p }] });

  it('orderStateFromZone применяет правила каталога и шаги вложения', () => {
    const o = orderStateFromZone(zone({ length: 1200, width: 800, height: 144, nestStepSequential: 30,
      rules: { state: 'verschachtelt', nestingMode: 'sequential', rotation: 'none', maxTiers: 3 } }), 0);
    expect(o.positions[0]).toMatchObject({ state: 'verschachtelt', nestingMode: 'sequential', rotation: 'none', maxTiers: 3, nestStepSequential: 30, lineRef: 'a1b2c3d4e5', dimsFromCatalog: true });
    expect(o.partner).toBe('Muster Paletten Sp. z o.o.');
  });

  it('без rules — умолчания emptyPosition', () => {
    expect(orderStateFromZone(zone({}), 0).positions[0]).toMatchObject({ state: 'entschachtelt', rotation: 'yawOnly', nestingMode: 'pairwise' });
  });

  it('переносит покупателя прямой поставки', () => {
    expect(orderStateFromZone(zone({}, { customer: 'Musterkunde Logistik GmbH' }), 0).customer).toBe('Musterkunde Logistik GmbH');
  });

  it('количество рейса и точное количество переносятся как есть; единица на размещаемость не влияет', () => {
    const p = orderStateFromZone(zone({ quantity: 2598, sourceQuantity: 2597.361, uom: 'Cubic Meter' }), 0).positions[0];
    expect(p).toMatchObject({ quantity: 2598, sourceQuantity: 2597.361, uom: 'Cubic Meter' });
    expect(p.unplaceable).toBeUndefined();                                  // нет флага сервера — позиция размещаемая
    expect(toCargoList([orderStateFromZone(zone({ quantity: 440, length: 1200, width: 800, height: 144 }), 0)]).cargo[0].quantity).toBe(440);
  });

  it('неполная запись каталога: каталожные размеры есть, недостающие пусты, расчёт ловит пробел', () => {
    const o = orderStateFromZone(zone({ length: 1200, width: 800, dimensionsSource: 'catalog' }), 0);
    expect(o.positions[0]).toMatchObject({ dimsFromCatalog: true, length: 1200, width: 800, height: '' });
    expect(setupMessages([o], vehicle)).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'setup.msg.dimsMissing' })]));
  });

  it('неразмещаемая строка: причина, количество 0, габариты пусты, в груз не идёт', () => {
    const o = orderStateFromZone(zone({ quantity: 0, uom: 'Cubic Meter', dimensionsSource: 'manual', unplaceable: 'ERR_LINE_UNIT_NOT_PIECES' }), 0);
    expect(o.positions[0]).toMatchObject({ unplaceable: 'ERR_LINE_UNIT_NOT_PIECES', quantity: 0, length: '', uom: 'Cubic Meter' });
    const forced = { ...o, positions: [{ ...o.positions[0], quantity: 5, length: 1000, width: 1000, height: 1000 }] };
    expect(toCargoList([forced]).cargo).toHaveLength(0);
  });

  it('неразмещаемая строка с присланными габаритами: габариты не переносятся', () => {
    const p = orderStateFromZone(zone({ quantity: 0, length: 1200, width: 800, height: 144, unplaceable: 'ERR_LINE_QTY_UNKNOWN' }), 0).positions[0];
    expect([p.length, p.width, p.height, p.quantity]).toEqual(['', '', '', 0]);
  });

  it('размер из названия — предложение, высота пуста', () => {
    expect(orderStateFromZone(zone({ length: 1200, width: 800, dimensionsSource: 'name' }), 0).positions[0])
      .toMatchObject({ dimsFromName: true, length: 1200, width: 800, height: '' });
  });

  it('строка без ERP-дополнений не получает лишних полей', () => {
    const p = orderStateFromZone({ orderId: 'SO-1', positions: [{ itemCode: 'A', itemName: 'A', quantity: 1, dimensionsSource: 'erpnext-field' }] }, 0).positions[0];
    for (const k of ['lineRef', 'uom', 'unplaceable', 'sourceQuantity', 'dimsFromName', 'dimsFromCatalog'])
      expect(p).not.toHaveProperty(k);
  });
});

// ЗАМЕНА теста `rulesPatch переносит заданные правила…` (erp-y6tb9.19): он закреплял старую семантику
// «заданное замещает, незаданное НЕ трогается», то есть наследование необязательных правил от предыдущего
// артикула (баг erp-y6tb9.19). `rulesPatch` удалён; каталожный выбор идёт через `catalogRulesPatch`
// (полная перезапись), пресет `standard` — через `stepsPatch` (правила остаются введёнными). Блокировка не
// ослаблена: пропущенное обязательное правило теперь даёт `rulesMissing` и ошибку в setupMessages.
describe('applySuggestion: одна семантика правил (erp-y6tb9.19)', () => {
  const vehicle: Vehicle = { id: 'v', name: 'LKW', length: 13600, width: 2450, height: 2450 };
  const full = { state: 'entschachtelt', nestingMode: 'pairwise', rotation: 'yawOnly' } as const;
  const A = () => ({
    ...emptyPosition(),
    ...applySuggestion({
      itemCode: 'A', name: 'A', length: 1200, width: 800, height: 144, erpFields: [], origin: 'erp',
      rules: { ...full, maxTiers: 2, forkAccess: 'twoSides', forkAxis: 'width', maxNested: 5, allowUnpairedTop: true },
    }),
  } as PositionState);

  it('applySuggestion снимает пометки происхождения габаритов', () => {
    const patch = applySuggestion({ itemCode: 'A', name: 'A', length: 800, erpFields: [], origin: 'local' });
    expect(patch).toHaveProperty('dimsFromName', undefined);
    expect(patch).toHaveProperty('dimsFromCatalog', undefined);
  });

  it('каталожный B без необязательных правил после A: maxTiers/forkAccess/forkAxis не наследуются', () => {
    const b = { ...A(), ...applySuggestion({ itemCode: 'B', name: 'B', length: 1200, width: 800, height: 144, erpFields: [], origin: 'erp', rules: full }) };
    expect(b.rulesMissing).toBeUndefined();
    const c = toCargo(b, 'PO');
    expect(c.stacking).toEqual({ stackable: true });
    expect(c).not.toHaveProperty('forkAccess');
    expect(c).not.toHaveProperty('forkAxis');
    expect(b.maxNested).toBe('');
    expect(b.allowUnpairedTop).toBe(false);
  });

  // erp-twu1s (задача Е): «паллета ничего не требует» больше неправда — правила A остаются, но строка
  // под блоком переноса, пока их не подтвердят.
  it('пресет standard (EPAL) после A: правила A остаются, шаги пусты, строка под блоком переноса (rulesFrom A)', () => {
    const a = A();
    const e = { ...a, ...applySuggestion({ name: 'EPAL 1', length: 1200, width: 800, height: 144, erpFields: [], origin: 'standard' }) };
    for (const k of ['state', 'nestingMode', 'rotation', 'maxTiers', 'maxNested', 'forkAccess', 'forkAxis', 'allowUnpairedTop'] as const)
      expect(e[k]).toEqual(a[k]);
    expect(e.nestStepPairwise).toBe('');
    expect(e.nestStepSequential).toBe('');
    expect(e.rulesMissing).toBeUndefined();
    expect(e.rulesFrom).toBe('A');
    expect(rulesCarriedOver(e)).toBe(true);
    expect(rulesBlock(e)).toBe('rulesUnconfirmed');
  });

  // erp-y6tb9.17: тест выше стартует с артикула с ПОЛНЫМИ правилами — у него `rulesMissing` и так нет,
  // и признак, оставшийся от прежнего артикула, он не ловит. Здесь старт — каталожный артикул без `state`.
  // erp-twu1s (задача Е): rulesMissing снимается, но строка заблокирована другим кодом — rulesUnconfirmed.
  it('пресет standard после каталожного артикула с неполными правилами: rulesMissing снят, введённые правила остаются, блок — rulesUnconfirmed', () => {
    const { state: _drop, ...partial } = full;
    const b = { ...emptyPosition(), ...applySuggestion({ itemCode: 'B', name: 'B', length: 1200, width: 800, height: 144, erpFields: [], origin: 'erp', rules: partial }) } as PositionState;
    expect(b.rulesMissing).toEqual(['state']);
    expect(completenessIssues(b)).toContain('rulesMissing');
    // Пользователь сам задал правила в строке, затем выбрал стандартную паллету в той же строке —
    // слияние точно как в SetupScreen.patchPosition: `{ ...p, ...patch }`.
    const typed = { ...b, rotation: 'full', maxTiers: 3, forkAccess: 'twoSides', forkAxis: 'width' } as PositionState;
    const e = { ...typed, ...applySuggestion({ name: 'EPAL 1', length: 1200, width: 800, height: 144, erpFields: [], origin: 'standard' }) } as PositionState;
    expect(e.rulesMissing).toBeUndefined();
    expect(completenessIssues(e)).not.toContain('rulesMissing');
    expect(rulesBlock(e)).toBe('rulesUnconfirmed');
    const msgCodes = setupMessages([{ ...emptyOrder(1), positions: [e] }], vehicle).map((m) => m.code);
    expect(msgCodes).not.toContain('setup.msg.rulesMissing');
    expect(msgCodes).toContain('setup.msg.rulesUnconfirmed');
    for (const k of ['state', 'nestingMode', 'rotation', 'maxTiers', 'maxNested', 'forkAccess', 'forkAxis', 'allowUnpairedTop'] as const)
      expect(e[k]).toEqual(typed[k]);
  });

  it.each(['state', 'nestingMode', 'rotation'] as const)('каталожная запись без %s после A: rulesMissing, умолчание вместо значения A', (k) => {
    const { [k]: _drop, ...rules } = { ...full, state: 'verschachtelt', nestingMode: 'sequential', rotation: 'full' } as Record<string, string>;
    const a = A();
    const b = { ...a, ...applySuggestion({ itemCode: 'B', name: 'B', length: 1200, width: 800, height: 144, erpFields: [], origin: 'erp', rules }) } as PositionState;
    expect(b.rulesMissing).toEqual([k]);
    expect(b[k]).toBe(POSITION_RULE_DEFAULTS[k]);
    const ms = setupMessages([{ ...emptyOrder(1), positions: [b] }], vehicle);
    expect(ms).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'setup.msg.rulesMissing', level: 'error' })]));
  });

  it('импорт строки заказа без state: rulesMissing и ошибка в setupMessages', () => {
    const o = orderStateFromZone({ orderId: 'PO-1', positions: [{
      itemCode: 'HAN', itemName: 'HAN', quantity: 1, length: 1200, width: 800, height: 1000, dimensionsSource: 'catalog',
      rules: { nestingMode: 'pairwise', rotation: 'yawOnly' } as never,
    }] }, 0);
    expect(o.positions[0].rulesMissing).toEqual(['state']);
    expect(setupMessages([o], vehicle).map((m) => m.code)).toContain('setup.msg.rulesMissing');
  });

  it('ручная позиция: умолчания, без rulesMissing', () => {
    const p = emptyPosition();
    expect(p.rulesMissing).toBeUndefined();
    expect(setupMessages([{ ...emptyOrder(1), positions: [{ ...p, length: 1200, width: 800, height: 144 }] }], vehicle).map((m) => m.code))
      .not.toContain('setup.msg.rulesMissing');
  });

  it('строка заказа не из каталога: правила emptyPosition, без rulesMissing', () => {
    const p = orderStateFromZone({ orderId: 'PO-1', positions: [{ itemCode: 'A', itemName: 'A', quantity: 1, dimensionsSource: 'manual' }] }, 0).positions[0];
    expect(p.rulesMissing).toBeUndefined();
  });

  // Замки erp-y6tb9.17 (поведение, которое нужно при любом исходе развилки о пресете). Исходная строка —
  // строка заказа ERP с неполными правилами каталога (`orderStateFromZone`), а не `applySuggestion`:
  // так предусловие не зависит от той ветки `applySuggestion`, которую замки стерегут.
  const incompleteRow = (rules: Record<string, string>) => orderStateFromZone({ orderId: 'PO-1', positions: [{
    itemCode: 'X', itemName: 'X', quantity: 1, length: 1200, width: 800, height: 144, dimensionsSource: 'catalog',
    rules: rules as never,
  }] }, 0).positions[0];
  const codes = (p: PositionState) => setupMessages([{ ...emptyOrder(1), positions: [p] }], vehicle).map((m) => m.code);

  it('замок: неполный каталожный → полный каталожный артикул — прежний rulesMissing снят, ошибки правил нет', () => {
    const x = incompleteRow({ nestingMode: 'pairwise', rotation: 'yawOnly' });
    expect(x.rulesMissing).toEqual(['state']);
    const c = { ...x, ...applySuggestion({ itemCode: 'C', name: 'C', length: 1200, width: 800, height: 144, erpFields: [], origin: 'erp', rules: full }) } as PositionState;
    expect(c.rulesMissing).toBeUndefined();
    expect(completenessIssues(c)).not.toContain('rulesMissing');
    expect(codes(c)).not.toContain('setup.msg.rulesMissing');
  });

  it('замок: неполный каталожный → другой неполный каталожный — список заменён списком нового артикула', () => {
    const x = incompleteRow({ nestingMode: 'pairwise', rotation: 'yawOnly' });
    expect(x.rulesMissing).toEqual(['state']);
    // Новый артикул лишён других правил: «остался старый» = ['state'], «объединены» = все три, «заменён» = эти два.
    const d = { ...x, ...applySuggestion({ itemCode: 'D', name: 'D', length: 1200, width: 800, height: 144, erpFields: [], origin: 'erp', rules: { state: 'entschachtelt' } }) } as PositionState;
    expect(d.rulesMissing).toEqual(['nestingMode', 'rotation']);
    expect(codes(d)).toContain('setup.msg.rulesMissing');
  });

  it('замок: стандартная паллета после вложенного груза — шаги пусты, stepInvalid остаётся', () => {
    const n = { ...emptyPosition(), ...applySuggestion({
      itemCode: 'N', name: 'N', length: 1200, width: 800, height: 144, nestStepPairwise: 20, erpFields: [], origin: 'erp',
      rules: { state: 'verschachtelt', nestingMode: 'pairwise', rotation: 'yawOnly' },
    }) } as PositionState;
    expect(completenessIssues(n)).toEqual([]);
    const e = { ...n, ...applySuggestion({ name: 'EPAL 1', length: 1200, width: 800, height: 144, erpFields: [], origin: 'standard' }) } as PositionState;
    expect(e.state).toBe('verschachtelt');
    expect(e.nestStepPairwise).toBe('');
    expect(completenessIssues(e)).toContain('stepInvalid');
    expect(codes(e)).toContain('setup.msg.stepInvalid');
  });

  // (2в) :332–340 этого не закрепляет полностью: у A state/nestingMode/rotation — умолчания, шагов нет.
  // Решение владельца «в» (erp-twu1s): правила X остаются, но до подтверждения строка под блоком переноса;
  // «без пометки» больше неправда. Живой порядок «нажатие → выбор» — SetupScreen.paletteConfirm.test.tsx.
  it('замок (2в): полный каталожный X с неумолчательными правилами → стандартная паллета — все восемь правил X остаются, шаги очищены, блок переноса (rulesFrom X)', () => {
    const xRules = {
      state: 'verschachtelt', nestingMode: 'sequential', rotation: 'full', maxNested: 5, maxTiers: 3,
      allowUnpairedTop: true, forkAccess: 'twoSides', forkAxis: 'width',
    } as const;
    const x = { ...emptyPosition(), ...applySuggestion({
      itemCode: 'X', name: 'X', length: 1200, width: 800, height: 144, nestStepPairwise: 20, nestStepSequential: 30,
      erpFields: [], origin: 'erp', rules: xRules,
    }) } as PositionState;
    const keys = ['state', 'nestingMode', 'rotation', 'maxNested', 'maxTiers', 'allowUnpairedTop', 'forkAccess', 'forkAxis'] as const;
    for (const k of keys) {
      expect(x[k]).toEqual(xRules[k]);
      expect(x[k]).not.toEqual((POSITION_RULE_DEFAULTS as Record<string, unknown>)[k]);
    }
    expect([x.nestStepPairwise, x.nestStepSequential]).toEqual([20, 30]);
    expect(x.rulesMissing).toBeUndefined();
    const e = { ...x, ...applySuggestion({ name: 'EPAL 1', length: 1200, width: 800, height: 144, erpFields: [], origin: 'standard' }) } as PositionState;
    for (const k of keys) expect(e[k]).toEqual(xRules[k]);
    expect([e.nestStepPairwise, e.nestStepSequential]).toEqual(['', '']);
    expect(e.rulesMissing).toBeUndefined();
    expect(e.rulesFrom).toBe('X');
    expect(rulesBlock(e)).toBe('rulesUnconfirmed');
  });

  // Пресет без ручных правок снимает rulesMissing, недостававшее правило — умолчание; но в расчёт оно без
  // подтверждения не идёт: строка под блоком rulesUnconfirmed (решение владельца «в», erp-twu1s).
  it.each([
    ['только state', { nestingMode: 'sequential', rotation: 'full' }, ['state']],
    ['только nestingMode', { state: 'entschachtelt', rotation: 'full' }, ['nestingMode']],
    ['только rotation', { state: 'entschachtelt', nestingMode: 'sequential' }, ['rotation']],
    ['всех трёх', {}, ['state', 'nestingMode', 'rotation']],
    ['rules = undefined', undefined, ['state', 'nestingMode', 'rotation']],
  ] as const)('стандартная паллета после каталожного артикула без %s, без ручных правок: rulesMissing снят, правило = умолчание, блок rulesUnconfirmed до подтверждения', (_l, rules, missing) => {
    const b = { ...emptyPosition(), ...applySuggestion({ itemCode: 'B', name: 'B', length: 1200, width: 800, height: 144, erpFields: [], origin: 'erp', rules }) } as PositionState;
    expect(b.rulesMissing).toEqual(missing);
    const e = { ...b, ...applySuggestion({ name: 'EPAL 1', length: 1200, width: 800, height: 144, erpFields: [], origin: 'standard' }) } as PositionState;
    expect(e.rulesMissing).toBeUndefined();
    expect(codes(e)).not.toContain('setup.msg.rulesMissing');
    expect(codes(e)).toContain('setup.msg.rulesUnconfirmed');
    for (const k of missing) expect(e[k]).toBe(POSITION_RULE_DEFAULTS[k]);
  });
});

describe('loadSetup: старый черновик не получает отметку неполноты (решение 3)', () => {
  beforeEach(() => globalThis.localStorage?.clear());
  it('позиции без rulesMissing с умолчаниями возвращаются как есть, ошибки rulesMissing нет', () => {
    const vehicle: Vehicle = { id: 'v', name: 'LKW', length: 13600, width: 2450, height: 2450 };
    const positions = [{ ...emptyPosition(), name: 'Alt', articleCode: 'X', length: 1200, width: 800, height: 144, dimsFromCatalog: true }];
    const draft = { vehicle, orders: [{ key: 'k', orderId: 'SO-1', colorIndex: 0, positions }] };
    globalThis.localStorage.setItem(SETUP_STORAGE_KEY, JSON.stringify(draft));
    const loaded = loadSetup()!;
    expect(JSON.stringify(loaded.orders[0].positions)).toBe(JSON.stringify(positions));
    expect(setupMessages(loaded.orders, vehicle).map((m) => m.code)).not.toContain('setup.msg.rulesMissing');
  });
});

// erp-twu1s (план palette v3, задача В): `rulesFrom` — код артикула, чьи каталожные правила лежат в строке.
// Ставит его ЛЮБОЙ вызов `catalogRulesPatch`: каталожная подсказка и строка рейса по обоим плечам условия
// импорта (`dimensionsSource 'catalog'` или заданные `rules`), в том числе каталожная строка совсем без
// правил. Пресет `standard` и ветка `stepsPatch` ключа не несут: пресет оставляет `rulesFrom` прежнего
// артикула. Поле пока никто не читает (блок — задача Д), поэтому проверки — через имя свойства.
describe('rulesFrom — origin of catalogue rules on a position (erp-twu1s)', () => {
  const full = { state: 'entschachtelt', nestingMode: 'pairwise', rotation: 'yawOnly' } as const;
  const catalogue = (origin: 'erp' | 'local', rules?: typeof full) =>
    applySuggestion({ itemCode: 'A-1', name: 'Artikel A', length: 1200, width: 800, height: 144, erpFields: [], origin, rules });
  const preset = () => applySuggestion({ name: 'EPAL 1', length: 1200, width: 800, height: 144, erpFields: [], origin: 'standard' });
  const zone = (p: Partial<OrderPosition>): OrderZone =>
    ({ orderId: 'PUR-ORD-1', positions: [{ itemCode: 'K-1', itemName: 'Artikel K', quantity: 1, dimensionsSource: 'catalog', ...p }] });

  it.each(['erp', 'local'] as const)('catalogue pick (origin %s) sets rulesFrom = itemCode', (origin) => {
    expect(catalogue(origin, full)).toHaveProperty('rulesFrom', 'A-1');
  });

  it('catalogue pick WITHOUT any rules also sets rulesFrom = itemCode (all three rules missing)', () => {
    const patch = catalogue('erp');
    expect(patch.rulesMissing).toEqual(['state', 'nestingMode', 'rotation']);
    expect(patch).toHaveProperty('rulesFrom', 'A-1');
  });

  it('standard preset patch carries no rulesFrom key at all', () => {
    expect(preset()).not.toHaveProperty('rulesFrom');
  });

  it('preset after a catalogue article: rulesFrom of that article stays on the row', () => {
    const a = { ...emptyPosition(), ...catalogue('erp', full) } as PositionState;
    const e = { ...a, ...preset() };
    expect(e.articleCode).toBeUndefined();
    expect(e).toHaveProperty('rulesFrom', 'A-1');
  });

  it('orderStateFromZone: catalogue line with rules → rulesFrom = itemCode', () => {
    expect(orderStateFromZone(zone({ rules: full }), 0).positions[0]).toHaveProperty('rulesFrom', 'K-1');
  });

  it('orderStateFromZone: catalogue line WITHOUT any rules → rulesFrom = itemCode', () => {
    const p = orderStateFromZone(zone({}), 0).positions[0];
    expect(p.rulesMissing).toEqual(['state', 'nestingMode', 'rotation']);
    expect(p).toHaveProperty('rulesFrom', 'K-1');
  });

  it('orderStateFromZone: "manual" line WITH rules (second arm of the condition) → rulesFrom = itemCode', () => {
    expect(orderStateFromZone(zone({ dimensionsSource: 'manual', rules: full }), 0).positions[0]).toHaveProperty('rulesFrom', 'K-1');
  });

  it('orderStateFromZone: "manual" line without rules → no rulesFrom key', () => {
    expect(orderStateFromZone(zone({ dimensionsSource: 'manual' }), 0).positions[0]).not.toHaveProperty('rulesFrom');
  });
});

// erp-twu1s (план palette v3, задача Д): один предикат блока правил строки вне `cargoRules.ts`.
// `rulesCarriedOver` — в строке правила артикула, которого в ней больше нет; `rulesBlock` — один код на
// строку (`rulesMissing` приоритетнее, неразмещаемая строка — никогда); `positionPreviewFor` — превью
// только у строки без блока.
describe('rulesCarriedOver / rulesBlock / positionPreviewFor (erp-twu1s)', () => {
  const vehicle: Vehicle = { id: 'v', name: 'LKW', length: 13600, width: 2450, height: 2450 };
  const row = (p: Partial<PositionState> = {}): PositionState =>
    ({ ...emptyPosition(), name: 'EPAL 1', length: 1200, width: 800, height: 144, quantity: 10, ...p });

  it('rulesCarriedOver: rulesFrom set and different from articleCode', () => {
    expect(rulesCarriedOver(row({ rulesFrom: 'X', articleCode: undefined }))).toBe(true);
    expect(rulesCarriedOver(row({ rulesFrom: 'X', articleCode: 'Y' }))).toBe(true);
    expect(rulesCarriedOver(row({ rulesFrom: 'X', articleCode: 'X' }))).toBe(false);
    expect(rulesCarriedOver(row({ articleCode: 'X' }))).toBe(false);
    expect(rulesCarriedOver(row())).toBe(false);
  });

  it('rulesBlock: carried-over rules → rulesUnconfirmed; bound or own rules → null', () => {
    expect(rulesBlock(row({ rulesFrom: 'X', articleCode: undefined }))).toBe('rulesUnconfirmed');
    expect(rulesBlock(row({ rulesFrom: 'X', articleCode: 'X' }))).toBeNull();
    expect(rulesBlock(row())).toBeNull();
  });

  it('rulesBlock: rulesMissing wins over rulesUnconfirmed — one code per row', () => {
    expect(rulesBlock(row({ rulesMissing: ['state'], rulesFrom: 'X', articleCode: undefined }))).toBe('rulesMissing');
    expect(rulesBlock(row({ rulesMissing: ['state'], rulesFrom: 'X', articleCode: 'X' }))).toBe('rulesMissing');
    expect(rulesBlock(row({ rulesMissing: [] }))).toBeNull();
  });

  it('rulesBlock: an unplaceable row is never blocked (П-2)', () => {
    expect(rulesBlock(row({ unplaceable: 'ERR_LINE_UNIT_NOT_PIECES', rulesFrom: 'X', articleCode: undefined }))).toBeNull();
    expect(rulesBlock(row({ unplaceable: 'ERR_LINE_UNIT_NOT_PIECES', rulesMissing: ['state'] }))).toBeNull();
  });

  it('positionPreviewFor: no preview under a block, otherwise the stack preview', () => {
    const blocked = row({ rulesFrom: 'X', articleCode: undefined });
    expect(stackPreviewFor(blocked, vehicle)).not.toBeNull();
    expect(positionPreviewFor(blocked, vehicle)).toBeNull();
    const free = row({ rulesFrom: 'X', articleCode: 'X' });
    expect(positionPreviewFor(free, vehicle)).toEqual(stackPreviewFor(free, vehicle));
  });
});
