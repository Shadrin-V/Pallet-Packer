import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Vehicle } from '@shadrin-v/engine';
import { LocaleProvider } from '../../i18n/LocaleContext';
import { RulesPanel, type RulesPanelProps } from './RulesPanel';
import type { Article } from '@shadrin-v/contracts';
import { t } from '@shadrin-v/i18n';
import { emptyPosition, type PositionState } from './setupState';
import type { SetupMessage } from './setupValidation';

const vehicle: Vehicle = { id: 'v', name: 'v', length: 13620, width: 2480, height: 2700 };

// A plain vi.fn() onChange never updates `position`, so a controlled Measure/Select input snaps
// its DOM value back to the stale prop after every keystroke (React's controlled-input contract) —
// typing "80" would then read back as "1208"/"1200" instead of 80. This wrapper keeps a local
// `position` copy in sync (like the real SetupScreen state does) while still recording every patch
// on the same spy the tests assert against.
function renderPanel(
  initial: PositionState | null,
  onChange = vi.fn(),
  extra: Partial<RulesPanelProps> = {},
) {
  function Wrapper() {
    const [position, setPosition] = useState(initial);
    return (
      <RulesPanel
        position={position}
        orderId={position ? 'SO-1' : null}
        index={0}
        vehicle={vehicle}
        onChange={(patch) => {
          onChange(patch);
          setPosition((prev) => (prev ? { ...prev, ...patch } : prev));
        }}
        onSaveArticle={async () => undefined}
        {...extra}
      />
    );
  }
  render(
    <LocaleProvider initial="ru">
      <Wrapper />
    </LocaleProvider>,
  );
  return onChange;
}

const nested = (): PositionState => ({
  ...emptyPosition(), name: 'Gestell A', length: 2400, width: 1000, height: 1900,
  state: 'verschachtelt', nestingMode: 'sequential', nestStepSequential: 120,
});

describe('RulesPanel', () => {
  it('shows the empty hint when nothing is selected', () => {
    renderPanel(null);
    expect(screen.getByText('Выберите позицию, чтобы увидеть её правила.')).toBeInTheDocument();
  });

  it('explains sequential nesting in words, not only as a formula', () => {
    renderPanel(nested());
    expect(screen.getByTestId('rule-sentences')).toHaveTextContent('Нижняя — 1900 мм');
  });

  it('states the orientation as a sentence', () => {
    renderPanel({ ...nested(), rotation: 'none' });
    expect(screen.getByTestId('rule-sentences')).toHaveTextContent('Ориентация фиксирована');
  });

  it('edits the nesting step through the panel', async () => {
    const onChange = renderPanel(nested());
    const step = screen.getByLabelText('Прирост высоты на паллету (Δh)');
    await userEvent.clear(step);
    await userEvent.type(step, '80');
    expect(onChange).toHaveBeenCalledWith({ nestStepSequential: 80 });
  });

  it('switches orientation through the panel', async () => {
    const onChange = renderPanel(nested());
    await userEvent.selectOptions(screen.getByLabelText('Ориентация'), 'fixed');
    expect(onChange).toHaveBeenCalledWith({ rotation: 'none', forkAccess: 'all4' });
  });

  it('formats the stack height through formatLength, never a hardcoded unit', () => {
    renderPanel(nested());
    expect(screen.getByTestId('stack-result')).toHaveTextContent('мм');
    expect(screen.getByTestId('stack-result')).not.toHaveTextContent('mm');
  });
});

// Ревью, дефект 2: замена условия делегации на `if (false && ...)` оставляла оба файла тестов
// зелёными 11/11 — сама делегация оказалась ничем не покрыта. Эти тесты обязаны краснеть, если
// делегация отключена.
describe('RulesPanel — empty-state delegation to LoadSummary (5nb, задача 3)', () => {
  const summary = { orders: 1, positions: 2, units: 10, cargoVolume: 1_000_000, vehicleVolume: 2_000_000 };
  const messages: SetupMessage[] = [];

  it('shows the load summary instead of the old placeholder when summary/messages/onGoTo are given', () => {
    renderPanel(null, vi.fn(), { summary, messages, onGoTo: vi.fn() });
    expect(screen.queryByText('Выберите позицию, чтобы увидеть её правила.')).toBeNull();
    // 'Груз' — заголовок сводки LoadSummary (setup.summary.title, ru); он появляется только через
    // делегацию, старая заглушка его не знает.
    expect(screen.getByText('Груз')).toBeInTheDocument();
  });

  it('keeps the old placeholder when the empty-state props are not given', () => {
    renderPanel(null);
    expect(screen.getByText('Выберите позицию, чтобы увидеть её правила.')).toBeInTheDocument();
    expect(screen.queryByText('Груз')).toBeNull();
  });
});

// LKWkalk-clb: кнопка сохранения не блокировалась на время запроса, поэтому двойной клик слал две
// одинаковые записи. Upsert идемпотентен, так что последствия косметические, но вторая запись —
// лишний круг по сети и вторая возможность отрисовать ошибку.
describe('RulesPanel — сохранение артикула не дублируется (clb)', () => {
  const saveable = (): PositionState => ({
    ...emptyPosition(), name: 'Gitterbox', length: 1200, width: 800, height: 970,
  });

  it('не шлёт вторую запись, пока первая в полёте, и снова принимает клик после ответа', async () => {
    let settle!: () => void;
    const onSaveArticle = vi.fn(
      () => new Promise<undefined>((resolve) => { settle = () => resolve(undefined); }),
    );
    renderPanel(saveable(), vi.fn(), { onSaveArticle });

    const btn = screen.getByRole('button', { name: 'Сохранить артикул в базу' });
    await userEvent.click(btn);
    expect(onSaveArticle).toHaveBeenCalledTimes(1);
    expect(btn).toBeDisabled();

    await userEvent.click(btn); // второй клик по той же кнопке, ответа ещё нет
    expect(onSaveArticle).toHaveBeenCalledTimes(1);

    settle();
    await waitFor(() => expect(btn).toBeEnabled());
    await userEvent.click(btn);
    expect(onSaveArticle).toHaveBeenCalledTimes(2);
  });

  it('снимает блокировку и после неудачного сохранения — иначе повторить было бы нечем', async () => {
    const onSaveArticle = vi.fn(async () => { throw new Error('network'); });
    renderPanel(saveable(), vi.fn(), { onSaveArticle });

    const btn = screen.getByRole('button', { name: 'Сохранить артикул в базу' });
    await userEvent.click(btn);
    expect(await screen.findByText('Не удалось сохранить. Попробуйте ещё раз.')).toBeInTheDocument();
    expect(btn).toBeEnabled();
  });
});

// erp-y6tb9.19 / Task 7: каталожная позиция без обязательного правила — расчёт и превью заблокированы,
// пока пользователь не подтвердит правила (макет T, вариант б).
describe('RulesPanel — неполные правила каталога', () => {
  const incomplete = (): PositionState => ({
    ...emptyPosition(), name: 'HAN0412', articleCode: 'HAN0412', length: 1200, width: 800, height: 1000,
    rulesMissing: ['state'],
  });
  const HINT = 'В каталоге у этого артикула нет хотя бы одного правила (вложение, способ или ориентация). Значения ниже — умолчания.';

  it('до подтверждения: нет превью, формулы и высоты; сохранение недоступно; видны подсказка и кнопка', () => {
    renderPanel(incomplete());
    expect(screen.queryByTestId('stack-result')).toBeNull();
    expect(screen.queryByText(/Формула/)).toBeNull();
    expect(screen.getByText(HINT)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Подтвердить правила' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Обновить артикул' })).toBeDisabled();
  });

  it('подсказка начинается с декоративного ⚠ (макет T), скрытого от скринридера', () => {
    renderPanel(incomplete());
    const mark = screen.getByTestId('rules-incomplete-mark');
    expect(mark).toHaveTextContent('⚠');
    expect(mark).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText(HINT)).toBeInTheDocument();
  });

  it('после «Подтвердить правила»: превью с 2 в стопке, формула, сохранение доступно, подсказка ушла', async () => {
    const onChange = renderPanel(incomplete());
    await userEvent.click(screen.getByRole('button', { name: 'Подтвердить правила' }));
    expect(onChange).toHaveBeenCalledWith({ rulesMissing: undefined, rulesFrom: undefined });
    expect(screen.getByTestId('stack-result')).toHaveTextContent('2');
    expect(screen.getByText(/Формула/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Обновить артикул' })).toBeEnabled();
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it('обычная позиция без отметки: подсказки и кнопки нет', () => {
    renderPanel({ ...incomplete(), rulesMissing: undefined });
    expect(screen.queryByRole('button', { name: 'Подтвердить правила' })).toBeNull();
    expect(screen.getByTestId('stack-result')).toBeInTheDocument();
  });

  it('нецелый шаг вложения скрывает превью', () => {
    renderPanel({ ...nested(), rulesMissing: undefined, nestStepSequential: 120.5 });
    expect(screen.queryByTestId('stack-result')).toBeNull();
  });
});

// erp-twu1s (план palette v3, задача Г): «Regeln bestätigen» снимает и `rulesMissing`, и `rulesFrom` (правила
// приняты человеком — больше не «правила прежнего артикула»); привязка после сохранения ставит
// `rulesFrom = saved.itemCode` (строка теперь несёт правила этой записи каталога). Точные проверки: обычное
// `toHaveBeenCalledWith` не отличает отсутствующий ключ от ключа со значением undefined.
describe('RulesPanel — rulesFrom: confirm clears it, save-binding sets it (erp-twu1s)', () => {
  const carried = (): PositionState => ({
    ...emptyPosition(), name: 'EPAL 1', length: 1200, width: 800, height: 144,
    rulesMissing: ['state'], rulesFrom: 'X-100',
  });

  it('«Подтвердить правила» шлёт ровно один патч с обоими ключами: rulesMissing и rulesFrom снимаются', async () => {
    const onChange = renderPanel(carried());
    await userEvent.click(screen.getByRole('button', { name: 'Подтвердить правила' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.lastCall![0]).toStrictEqual({ rulesMissing: undefined, rulesFrom: undefined });
  });

  // Гейт кода 07.12, MUSS-1: свои неполные правила (rulesFrom = артикул строки) подтверждение не отвязывает —
  // иначе паллета, выбранная потом, считалась бы по ним без блока.
  it('«Подтвердить правила» у своих неполных правил: rulesMissing снимается, rulesFrom остаётся артикулом строки', async () => {
    const onChange = renderPanel({ ...carried(), name: 'Palette X', articleCode: 'X-100' });
    await userEvent.click(screen.getByRole('button', { name: 'Подтвердить правила' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.lastCall![0]).toStrictEqual({ rulesMissing: undefined, rulesFrom: 'X-100' });
  });

  it('после успешного сохранения патч привязки содержит rulesFrom = saved.itemCode', async () => {
    const saved: Article = {
      itemCode: 'NEU-1', name: 'EPAL 1', length: 1200, width: 800, height: 144,
      rules: { state: 'entschachtelt', nestingMode: 'pairwise', rotation: 'yawOnly' },
      source: 'local', erpFields: [], updatedAt: 'x',
    };
    const onChange = renderPanel({ ...carried(), rulesMissing: undefined, rulesFrom: undefined }, vi.fn(), {
      onSaveArticle: async () => saved,
    });
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить артикул в базу' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ articleCode: 'NEU-1' })));
    expect(onChange.mock.lastCall![0]).toHaveProperty('rulesFrom', 'NEU-1');
  });
});

// erp-twu1s (план palette v3, задача Д1 + Д2): плашка панели при правилах прежнего артикула — свой текст,
// кнопка «Regeln bestätigen», нет превью, сохранение в каталог закрыто; при `rulesMissing` — прежний текст.
describe('RulesPanel — carried-over rules block (erp-twu1s)', () => {
  const carried = (): PositionState => ({
    ...emptyPosition(), name: 'EPAL 1', length: 1200, width: 800, height: 144, rulesFrom: 'X-100',
  });

  it('rulesFrom ≠ articleCode: the unconfirmed hint, the confirm button, no stack-result, save disabled', () => {
    renderPanel(carried());
    expect(screen.getByText(t('setup.rules.unconfirmedHint', 'ru'))).toBeInTheDocument();
    expect(screen.queryByText(t('setup.rules.incompleteHint', 'ru'))).toBeNull();
    expect(screen.getByRole('button', { name: 'Подтвердить правила' })).toBeEnabled();
    expect(screen.queryByTestId('stack-result')).toBeNull();
    expect(screen.getByRole('button', { name: 'Сохранить артикул в базу' })).toBeDisabled();
  });

  it('rulesMissing and carried-over rules: the old incomplete hint only', () => {
    renderPanel({ ...carried(), rulesMissing: ['state'] });
    expect(screen.getByText(t('setup.rules.incompleteHint', 'ru'))).toBeInTheDocument();
    expect(screen.queryByText(t('setup.rules.unconfirmedHint', 'ru'))).toBeNull();
  });

  it('after the confirm button: preview back, save enabled, no hint', async () => {
    renderPanel(carried());
    await userEvent.click(screen.getByRole('button', { name: 'Подтвердить правила' }));
    expect(screen.getByTestId('stack-result')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Сохранить артикул в базу' })).toBeEnabled();
    expect(screen.queryByText(t('setup.rules.unconfirmedHint', 'ru'))).toBeNull();
  });
});
