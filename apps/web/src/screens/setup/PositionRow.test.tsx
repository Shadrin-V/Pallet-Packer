import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Vehicle } from '@shadrin-v/engine';
import type { ErpSession } from '@shadrin-v/contracts';
import { t } from '@shadrin-v/i18n';
import { LocaleProvider } from '../../i18n/LocaleContext';
import { HostProvider, type Host } from '../../host/HostContext';
import type { ErpSource } from '../../data/ErpSource';
import { PositionRow } from './PositionRow';
import { applySuggestion, emptyOrder, emptyPosition, rulesBlock, type PositionState } from './setupState';
import { POSITION_RULE_DEFAULTS, completenessIssues } from '../../cargo/cargoRules';
import { RulesPanel } from './RulesPanel';
import { setupMessages } from './setupValidation';

const vehicle: Vehicle = { id: 'v', name: 'v', length: 13620, width: 2480, height: 2700 };

const ERP_HOST: Host = {
  kind: 'erp',
  session: { user: 'anna@firma.de', fullName: 'Anna Muster', language: 'de', csrfToken: 't', appVersion: '0.0.0' } satisfies ErpSession,
  source: {} as ErpSource,
};

function renderRow(over: Partial<PositionState> = {}, props: Partial<Parameters<typeof PositionRow>[0]> = {}, host?: Host) {
  const onSelect = vi.fn();
  const onChange = vi.fn();
  const row = (
    <PositionRow
      position={{ ...emptyPosition(), name: 'Gestell A', length: 2400, width: 1000, height: 1900, ...over }}
      index={0} vehicle={vehicle} selected={false} panelMounted
      onSelect={onSelect} onDeselect={() => {}} onChange={onChange} armed={false} onArm={() => {}} onRemove={() => {}}
      {...props}
    />
  );
  render(<LocaleProvider initial="de">{host ? <HostProvider value={host}>{row}</HostProvider> : row}</LocaleProvider>);
  return { onSelect, onChange };
}

describe('PositionRow', () => {
  it('shows the plain stacking chip and the units per stack', () => {
    renderRow();
    const chip = screen.getByTestId('rule-chip');
    expect(chip).toHaveTextContent('Stapel');
    expect(chip).toHaveTextContent('1');           // 2700 / 1900 → 1
  });

  it('names the nesting step on the chip', () => {
    renderRow({ state: 'verschachtelt', nestingMode: 'sequential', nestStepSequential: 120 });
    expect(screen.getByTestId('rule-chip')).toHaveTextContent('120');
  });

  it('omits the count while dimensions are incomplete', () => {
    renderRow({ height: '' });
    // The per-stack count only renders as a dedicated element carrying an aria-label built from
    // `setup.chip.perStack` ("{count} pro Stapel"); asserting `not.toHaveTextContent('0')` would
    // also pass if the badge rendered as "1" (or any non-zero count) — it doesn't prove the badge is
    // absent. Query the marker itself instead.
    expect(screen.queryByLabelText(/pro Stapel$/)).toBeNull();
  });

  it('selects the position when the chip is pressed', async () => {
    const { onSelect } = renderRow();
    await userEvent.click(screen.getByTestId('rule-chip'));
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('no longer renders the orientation select or the state toggle', () => {
    renderRow();
    // `renderRow` wraps in `<LocaleProvider initial="de">`, so accessible names are the real German
    // dictionary values ("Ausrichtung" / "Verschachtelung" — de.ts), never the raw translation keys.
    // Querying by key here would never match regardless of what the component renders, making these
    // assertions vacuous (see review finding 2: proven with a temporary revert, see task report).
    expect(screen.queryByRole('combobox', { name: 'Ausrichtung' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Verschachtelung' })).toBeNull();
  });

  it('has no hardcoded English label left', () => {
    renderRow();
    expect(screen.queryByLabelText('details')).toBeNull();
  });

  // LKWkalk-0il п.2: хинты запертых полей носили имя самого комбобокса ('Artikel') — скринридер
  // объявлял кнопки и поле ввода одним именем, а getByRole(..., { name: 'Artikel' }) становился
  // неоднозначным (SetupScreen.test.tsx даже строил фикстуры в обход). Тот же приём, что 2tp и
  // lu6: у подсказки собственный ключ.
  it('lock hints carry their own name, distinct from the combobox (0il)', () => {
    renderRow({
      articleCode: 'ABB101',
      locked: { name: true, length: true, width: true, height: true },
    });
    // Комбобокс по имени находится однозначно, несмотря на четыре открытых хинта.
    expect(screen.getByRole('combobox', { name: 'Artikel' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Artikel' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Erklärung zur Artikelbindung' })).toHaveLength(4);
  });

  describe('происхождение габаритов (сборка для ERP)', () => {
    it('каталог и полные габариты → «Maße am Artikel gespeichert»', () => {
      renderRow({ dimsFromCatalog: true }, {}, ERP_HOST);
      expect(screen.getByTestId('dims-hint')).toHaveTextContent('Maße am Artikel gespeichert');
    });

    it('из названия без высоты → «aus dem Namen» и «Höhe fehlt»', () => {
      renderRow({ dimsFromName: true, height: '' }, {}, ERP_HOST);
      const hint = screen.getByTestId('dims-hint');
      expect(hint).toHaveTextContent('Länge und Breite aus dem Namen, bitte prüfen');
      expect(hint).toHaveTextContent('Höhe fehlt');
    });

    it('каталог при неполных габаритах → не «gespeichert», а «Maße fehlen»', () => {
      renderRow({ dimsFromCatalog: true, height: '' }, {}, ERP_HOST);
      const hint = screen.getByTestId('dims-hint');
      expect(hint).not.toHaveTextContent('Maße am Artikel gespeichert');
      expect(hint).toHaveTextContent('Maße fehlen');
    });

    it('правка любого размера снимает метку каталога', async () => {
      const { onChange } = renderRow({ dimsFromCatalog: true }, {}, ERP_HOST);
      await userEvent.type(screen.getByLabelText('Höhe'), '1');
      expect(onChange).toHaveBeenLastCalledWith({ height: 19001, dimsFromCatalog: undefined });
      expect(Object.keys(onChange.mock.lastCall![0])).toEqual(['height', 'dimsFromCatalog']);
    });

    it('без габаритов и без метки названия → «Maße fehlen» с пояснением', () => {
      renderRow({ length: '', width: '', height: '' }, {}, ERP_HOST);
      expect(screen.getByTestId('dims-hint')).toHaveTextContent('Maße fehlen');
      expect(screen.getByTestId('dims-hint')).toHaveTextContent('Im Namen steht kein Maß.');
    });

    it('правка длины снимает метку «aus dem Namen»; без метки патч прежний', async () => {
      const { onChange } = renderRow({ dimsFromName: true }, {}, ERP_HOST);
      await userEvent.type(screen.getByLabelText('Länge'), '1');
      expect(onChange).toHaveBeenLastCalledWith({ length: 24001, dimsFromName: undefined });
      expect(Object.keys(onChange.mock.lastCall![0])).toContain('dimsFromName');
    });

    it('обычная сборка: тех же меток нет', () => {
      renderRow({ dimsFromName: true, height: '', sourceQuantity: 2.5, uom: 'Nos' });
      expect(screen.queryByTestId('dims-hint')).toBeNull();
      expect(screen.queryByTestId('source-quantity')).toBeNull();
    });

    it('обычная сборка: правка длины даёт прежний патч без новых ключей', async () => {
      const { onChange } = renderRow();
      await userEvent.type(screen.getByLabelText('Länge'), '1');
      expect(Object.keys(onChange.mock.lastCall![0])).toEqual(['length']);
    });
  });
});

// erp-y6tb9.19 / Task 7: превью строки идёт через stackPreviewFor — без подтверждения правил числа нет.
describe('PositionRow — неполные правила каталога', () => {
  const incomplete: Partial<PositionState> = {
    name: 'HAN0412', articleCode: 'HAN0412', length: 1200, width: 800, height: 1000, rulesMissing: ['state'],
  };

  it('до подтверждения: в чипе «—» вместо числа штук', () => {
    renderRow(incomplete);
    expect(screen.queryByLabelText(/pro Stapel$/)).toBeNull();
    expect(screen.getByTestId('rule-chip')).toHaveTextContent('↕ —');
  });

  it('строка помечена ⚠ и несёт строку ⓘ с текстом ошибки; без отметки их нет', () => {
    renderRow(incomplete);
    expect(screen.getByTestId('rules-missing-mark')).toHaveTextContent('⚠');
    expect(screen.getByTestId('rules-missing-hint')).toHaveTextContent(
      'ⓘ Regeln aus dem Katalog unvollständig – bitte prüfen und bestätigen',
    );
  });

  it('после подтверждения маркера и строки нет', () => {
    renderRow({ ...incomplete, rulesMissing: undefined });
    expect(screen.queryByTestId('rules-missing-mark')).toBeNull();
    expect(screen.queryByTestId('rules-missing-hint')).toBeNull();
  });

  it('после подтверждения: число штук 2', () => {
    renderRow({ ...incomplete, rulesMissing: undefined });
    expect(screen.getByLabelText(/pro Stapel$/)).toHaveTextContent('2');
  });

  // Патч строит сама строка (поле артикула), поэтому тест — компонентный: патч из onChange сливается
  // со строкой так же, как в SetupScreen (`{ ...p, ...patch }`), и проверяется общим слоем setupMessages.
  const row = (): PositionState => ({ ...emptyPosition(), ...incomplete } as PositionState);
  const codes = (p: PositionState) => setupMessages([{ ...emptyOrder(1), positions: [p] }], vehicle).map((m) => m.code);

  it('свой текст в поле артикула после неполного каталожного: rulesMissing остаётся (осознанное расхождение с пресетом до ответа владельца, бид erp-twu1s)', async () => {
    const before = row();
    const { onChange } = renderRow(before);
    await userEvent.type(screen.getByRole('combobox', { name: 'Artikel' }), 'X');
    const patch = onChange.mock.lastCall![0] as Partial<PositionState>;
    expect(patch.name).toBe('HAN0412X');
    const after = { ...before, ...patch };
    expect(after.rulesMissing).toEqual(['state']);
    expect(codes(after)).toContain('setup.msg.rulesMissing');
  });

  // Замок проводки onPick (erp-y6tb9.17), пять случаев без ручных правок, как в setupState.test.ts. Решение
  // владельца «в» (erp-twu1s): rulesMissing снимается, но строка под блоком rulesUnconfirmed до подтверждения.
  // Тест статичный — в момент выбора у строки ещё `articleCode 'B'`; живой порядок «нажатие → выбор»
  // проверяет SetupScreen.paletteConfirm.test.tsx. Мутант М-м («блок решается в onPick по articleCode»)
  // здесь ЗЕЛЁНЫЙ — так задумано, его убивает Б1 того файла.
  it.each([
    ['только state', { nestingMode: 'sequential', rotation: 'full' }, ['state']],
    ['только nestingMode', { state: 'entschachtelt', rotation: 'full' }, ['nestingMode']],
    ['только rotation', { state: 'entschachtelt', nestingMode: 'sequential' }, ['rotation']],
    ['всех трёх', {}, ['state', 'nestingMode', 'rotation']],
    ['rules = undefined', undefined, ['state', 'nestingMode', 'rotation']],
  ] as const)('выбор стандартной паллеты в поле артикула после каталожного без %s, без ручных правок: rulesMissing снят, правило = умолчание, блок rulesUnconfirmed', async (_l, rules, missing) => {
    const before = { ...emptyPosition(), ...applySuggestion({ itemCode: 'B', name: 'B', length: 1200, width: 800, height: 144, erpFields: [], origin: 'erp', rules }), name: '' } as PositionState;
    expect(before.rulesMissing).toEqual(missing);
    const { onChange } = renderRow(before);
    await userEvent.type(screen.getByRole('combobox', { name: 'Artikel' }), 'E');
    await userEvent.click(await screen.findByRole('option', { name: /EPAL 1/ }));
    const patch = onChange.mock.lastCall![0] as Partial<PositionState>;
    expect(patch.name).toBe('EPAL 1');
    expect(patch).not.toHaveProperty('rulesFrom');
    const after = { ...before, ...patch };
    expect(after.rulesMissing).toBeUndefined();
    expect(after.rulesFrom).toBe('B');
    expect(codes(after)).not.toContain('setup.msg.rulesMissing');
    expect(codes(after)).toContain('setup.msg.rulesUnconfirmed');
    for (const k of missing) expect(after[k]).toBe(POSITION_RULE_DEFAULTS[k]);
  });

  const fullX = (): PositionState => ({ ...emptyPosition(), ...applySuggestion({
    itemCode: 'X', name: 'X', length: 1200, width: 800, height: 144, nestStepPairwise: 20, nestStepSequential: 30,
    erpFields: [], origin: 'erp',
    rules: { state: 'verschachtelt', nestingMode: 'sequential', rotation: 'full', maxNested: 5, maxTiers: 3, allowUnpairedTop: true, forkAccess: 'twoSides', forkAxis: 'width' },
  }) } as PositionState);
  const RULE_KEYS = ['state', 'nestingMode', 'rotation', 'maxNested', 'maxTiers', 'allowUnpairedTop', 'forkAccess', 'forkAxis'] as const;

  // Слово владельца «а» (erp-twu1s): свой текст тоже просит подтверждения. Здесь — состояние после нажатия;
  // значок — только после выхода из поля (Б16 / Т7 в SetupScreen.paletteConfirm.test.tsx).
  it('замок (2г): полный каталожный X → свой текст в поле артикула — правила, шаги и размеры X остаются, rulesMissing нет, блок переноса rulesUnconfirmed', async () => {
    const before = fullX();
    expect(before.rulesMissing).toBeUndefined();
    const { onChange } = renderRow(before);
    await userEvent.type(screen.getByRole('combobox', { name: 'Artikel' }), 'Y');
    const patch = onChange.mock.lastCall![0] as Partial<PositionState>;
    expect(patch.name).toBe('XY');
    expect(patch).not.toHaveProperty('rulesFrom');
    const after = { ...before, ...patch };
    for (const k of RULE_KEYS) expect(after[k]).toEqual(before[k]);
    expect([after.nestStepPairwise, after.nestStepSequential]).toEqual([20, 30]);
    expect([after.length, after.width, after.height]).toEqual([1200, 800, 144]);
    expect(after.rulesMissing).toBeUndefined();
    expect(after.rulesFrom).toBe('X');
    expect(rulesBlock(after)).toBe('rulesUnconfirmed');
  });

  it('замок (4г): вложенный груз с шагами > 0 → свой текст — шаги остаются, stepInvalid нет', async () => {
    const before = fullX();
    expect(completenessIssues(before)).not.toContain('stepInvalid');
    const { onChange } = renderRow(before);
    await userEvent.type(screen.getByRole('combobox', { name: 'Artikel' }), 'Y');
    const after = { ...before, ...(onChange.mock.lastCall![0] as Partial<PositionState>) };
    expect(after.state).toBe('verschachtelt');
    expect([after.nestStepPairwise, after.nestStepSequential]).toEqual([20, 30]);
    expect(completenessIssues(after)).not.toContain('stepInvalid');
    expect(codes(after)).not.toContain('setup.msg.stepInvalid');
  });

  // Правка в панели не трогает ни rulesMissing, ни rulesFrom (снимает только кнопка «Regeln bestätigen»).
  // Решение владельца «в» (erp-twu1s): после паллеты rulesMissing снят, но строка под блоком rulesUnconfirmed.
  it('замок (3в-ручная): недостающее state поправлено в панели — признак остаётся; затем стандартная паллета — rulesMissing снят, ручное значение осталось, блок rulesUnconfirmed', async () => {
    const b = { ...emptyPosition(), ...applySuggestion({
      itemCode: 'B', name: 'B', length: 1200, width: 800, height: 144, nestStepPairwise: 20, erpFields: [], origin: 'erp',
      rules: { nestingMode: 'pairwise', rotation: 'yawOnly' },
    }) } as PositionState;
    expect(b.rulesMissing).toEqual(['state']);
    expect(b.state).toBe(POSITION_RULE_DEFAULTS.state);
    const panelChange = vi.fn();
    render(<LocaleProvider initial="de"><RulesPanel position={b} orderId="SO-1" index={0} vehicle={vehicle} onChange={panelChange} onSaveArticle={async () => undefined} /></LocaleProvider>);
    await userEvent.click(within(screen.getByRole('group', { name: 'Verschachtelung' })).getByRole('button', { name: 'Ver' }));
    const panelPatch = panelChange.mock.lastCall![0] as Partial<PositionState>;
    expect(panelPatch).not.toHaveProperty('rulesMissing');
    expect(panelPatch).not.toHaveProperty('rulesFrom');
    const edited = { ...b, ...panelPatch };
    expect(edited.state).toBe('verschachtelt');
    expect(edited.rulesMissing).toEqual(['state']);
    expect(codes(edited)).toContain('setup.msg.rulesMissing');
    const e = { ...edited, ...applySuggestion({ name: 'EPAL 1', length: 1200, width: 800, height: 144, erpFields: [], origin: 'standard' }) } as PositionState;
    expect(e.rulesMissing).toBeUndefined();
    expect(e.state).toBe('verschachtelt');
    expect(codes(e)).not.toContain('setup.msg.rulesMissing');
    expect(rulesBlock(e)).toBe('rulesUnconfirmed');
    expect(codes(e)).toContain('setup.msg.rulesUnconfirmed');
  });

  it('нецелый шаг вложения скрывает число штук', () => {
    renderRow({ state: 'verschachtelt', nestingMode: 'sequential', nestStepSequential: 120.5 });
    expect(screen.queryByLabelText(/pro Stapel$/)).toBeNull();
  });
});

// erp-twu1s (план palette v3, задача Д2): правила прежнего артикула (`rulesFrom ≠ articleCode`) — значок,
// строка ⓘ с ключом по коду блока, «↕ —» без числа. Один код на строку: при `rulesMissing` — его текст.
describe('PositionRow — carried-over rules (erp-twu1s)', () => {
  it('rulesFrom ≠ articleCode: mark, ⓘ line with the rulesUnconfirmed text, "↕ —" and no count', () => {
    renderRow({ rulesFrom: 'X', articleCode: undefined });
    expect(screen.getAllByTestId('rules-missing-mark')).toHaveLength(1);
    expect(screen.getByTestId('rules-missing-hint')).toHaveTextContent(`ⓘ ${t('setup.msg.rulesUnconfirmed', 'de')}`);
    const chip = screen.getByTestId('rule-chip');
    expect(within(chip).getByText('↕ —')).toBeInTheDocument();
    expect(screen.queryByLabelText(/pro Stapel$/)).toBeNull();
  });

  it('rulesMissing and carried-over rules: one ⓘ line, with the rulesMissing text', () => {
    renderRow({ rulesMissing: ['state'], rulesFrom: 'X', articleCode: undefined });
    expect(screen.getAllByTestId('rules-missing-hint')).toHaveLength(1);
    expect(screen.getByTestId('rules-missing-hint')).toHaveTextContent(`ⓘ ${t('setup.msg.rulesMissing', 'de')}`);
  });

  it('row bound to the article its rules came from: no mark, the count is shown', () => {
    renderRow({ rulesFrom: 'X', articleCode: 'X' });
    expect(screen.queryByTestId('rules-missing-mark')).toBeNull();
    expect(screen.queryByTestId('rules-missing-hint')).toBeNull();
    expect(screen.getByLabelText(/pro Stapel$/)).toBeInTheDocument();
  });
});
