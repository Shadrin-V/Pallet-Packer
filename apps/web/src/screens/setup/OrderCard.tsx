// Карточка заказа (LKWkalk-5nb, спека §2): худые строки позиций + шапка колонок. Разбор правил
// живёт в RulesPanel (Task 4), выбранной панелью управляет SetupScreen — здесь только выбор строки.
// Извлечено из SetupScreen.tsx: аккордеон `openId` удалён целиком, его роль перешла к выбору строки.
import type { Vehicle } from '@shadrin-v/engine';
import { ArmedDelete } from '../components/ArmedDelete';
import { fillTemplate } from '../components/stackFormula';
import { OrderSwatch } from '../../lib/swatch';
import { TextField } from '../../ui/primitives';
import { useT } from '../../i18n/LocaleContext';
import { useHost } from '../../host/HostContext';
import { PositionRow } from './PositionRow';
import type { OrderState, PositionState } from './setupState';
import type { DimField } from './setupValidation';

export interface OrderCardProps {
  order: OrderState;
  index: number; // палитра заказа
  vehicle: Vehicle;
  reorderable: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (dir: -1 | 1) => void;
  onOrderIdChange: (v: string) => void;
  /** Номер заказа только для чтения (сборка для ERP: номер приходит из ERP, макет). */
  orderIdReadOnly?: boolean;
  onPositionChange: (pid: string, patch: Partial<PositionState>) => void;
  onAddPosition: () => void;
  armed: { kind: 'position' | 'order'; key: string } | null;
  onArm: (a: { kind: 'position' | 'order'; key: string }) => void;
  onRemoveOrder: () => void;
  onRemovePosition: (pid: string) => void;
  /** Позиция, чей разбор сейчас открыт в RulesPanel (или ничьей, если панель показывает пустое
   *  состояние либо разбирается позиция другого заказа). */
  selectedPositionId: string | null;
  /** Стоит ли панель разбора рядом со списком постоянно (широкий режим), а не появляется drawer'ом
   *  только у выбранной строки. Нужно чипу для `aria-controls` — см. PositionRow.panelMounted. */
  panelDocked: boolean;
  onSelectPosition: (pid: string) => void;
  /** Закрыть разбор (повторный клик по чипу выбранной строки) — см. PositionRow.onDeselect. */
  onDeselectPosition: () => void;
  /** Registers/unregisters a position's chip button with the parent, keyed by position id — Task 6
   *  uses this to return focus to the chip that opened the narrow-screen drawer when it closes. */
  onChipRef?: (pid: string, el: HTMLButtonElement | null) => void;
  /** Same registration, for the row's article-name input — Task 7 (LKWkalk-78x) uses this to return
   *  focus to a sibling row after a position delete instead of evicting it from the card. */
  onNameRef?: (pid: string, el: HTMLInputElement | null) => void;
  /** То же для полей размеров строки (фокус при заблокированном расчёте в ERP). */
  onDimRef?: (pid: string, field: DimField, el: HTMLInputElement | null) => void;
  /** erp-twu1s, Д3: строка, в поле артикула которой сейчас набирается название (только показ блока). */
  editingPositionId?: string | null;
  onEditStart?: (pid: string) => void;
  onEditEnd?: () => void;
}

export function OrderCard({
  order,
  index,
  vehicle,
  reorderable,
  canMoveUp,
  canMoveDown,
  onMove,
  onOrderIdChange,
  orderIdReadOnly = false,
  onPositionChange,
  onAddPosition,
  armed,
  onArm,
  onRemoveOrder,
  onRemovePosition,
  selectedPositionId,
  panelDocked,
  onSelectPosition,
  onDeselectPosition,
  onChipRef,
  onNameRef,
  onDimRef,
  editingPositionId = null,
  onEditStart,
  onEditEnd,
}: OrderCardProps) {
  const tt = useT();
  const erp = useHost().kind === 'erp';
  // Неразмещаемые строки ERP строкой карточки не рисуются: экран показывает их отдельным списком
  // (UnplaceableList). Обычная сборка рисует все строки, как раньше.
  const rows = erp ? order.positions.filter((p) => !p.unplaceable) : order.positions;
  const colorVar = `var(--s${((index % 8) + 1)})`;
  return (
    <section className="overflow-hidden rounded-card bg-card shadow-card" style={{ borderLeft: `4px solid ${colorVar}` }}>
      {/* flex-wrap (Finding 6, final review wave): this header only survived unwrapped because the
          order-ID field carries min-w-0 — an accident, not a guarantee. Wrap explicitly so the wide
          armed confirm button (ArmedDelete) has somewhere to go instead of overflowing the
          overflow-hidden section, same fix already applied to the position row below. */}
      <div className="flex flex-wrap items-center gap-3 bg-sub px-4 py-2.5">
        <OrderSwatch index={index} title={`${tt('setup.order')} ${order.orderId}`} />
        {orderIdReadOnly ? (
          // Поле, а не текст: номер остаётся выделяемым и копируемым, скринридер называет его так же.
          <input
            type="text"
            readOnly
            aria-label={tt('field.orderId')}
            value={order.orderId}
            className="min-w-0 rounded-ctl border border-transparent bg-transparent px-2 py-1.5 text-body font-bold text-ink outline-none focus-visible:border-brand"
          />
        ) : (
          <TextField ariaLabel={tt('field.orderId')} value={order.orderId} onChange={onOrderIdChange} weight={700} />
        )}
        {/* Шапка заказа ERP (макет, блок 3): поставщик и, при прямой поставке, покупатель. */}
        {erp && order.partner && <span className="text-caption text-muted">{order.partner}</span>}
        {erp && order.customer && (
          <span className="text-caption text-muted">
            {fillTemplate(tt('erp.order.directTo'), { customer: order.customer })}
          </span>
        )}
        {/* Счётчик — целиком из словаря (LKWkalk-5gi п.3): конкатенация в коде отдавала переводчику
            только слово, а порядок и разделитель зашивала намертво. */}
        <span className="ml-auto text-caption text-muted">
          {fillTemplate(tt('setup.positionCount'), {
            count: rows.length,
            label: tt('cargoType.label'),
          })}
        </span>
        {/* Reorder the order queue — list order = priority (4bj.11). Hidden when there is nothing
            to reorder; ends are disabled. Only UI: moving a card reorders the semantic cargo list. */}
        {reorderable && (
          <div className="flex items-center">
            <button
              type="button"
              aria-label={tt('setup.moveOrderUp')}
              disabled={!canMoveUp}
              onClick={() => onMove(-1)}
              className="px-1 text-muted hover:text-brand disabled:opacity-30 disabled:hover:text-muted"
            >
              ↑
            </button>
            <button
              type="button"
              aria-label={tt('setup.moveOrderDown')}
              disabled={!canMoveDown}
              onClick={() => onMove(1)}
              className="px-1 text-muted hover:text-brand disabled:opacity-30 disabled:hover:text-muted"
            >
              ↓
            </button>
          </div>
        )}
        {/* Remove the whole order from THIS calculation — the catalogue is untouched (ADR 022). */}
        <ArmedDelete
          armed={armed?.kind === 'order' && armed.key === order.key}
          onArm={() => onArm({ kind: 'order', key: order.key })}
          onConfirm={onRemoveOrder}
          label={tt('setup.deleteOrder')}
          confirmLabel={tt('action.confirmDelete')}
        />
      </div>

      {/* Column headings for the position fields (rgv.6, спека §2: видны всегда, не только на
          широком экране — раньше aria-labels на полях несли смысл ниже xl, теперь у экрана всегда
          есть вторая колонка с панелью, так что заголовки нужны на любой ширине). Widths mirror
          PositionRow exactly; the sixth column names the rule chip at the row's trailing edge. */}
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 border-b border-line bg-sub px-4 pb-1 pt-2 text-label uppercase tracking-wide text-faint">
        <span className="w-3 shrink-0" />
        <span className="min-w-0 flex-1 basis-64">{tt('article.label')}</span>
        <span className="w-24">{tt('field.length')}</span>
        <span className="w-24">{tt('field.width')}</span>
        <span className="w-24">{tt('field.height')}</span>
        <span className="w-20">{tt('field.quantity')}</span>
        <span className="ml-auto">{tt('setup.col.rules')}</span>
      </div>

      <div className="divide-y divide-line">
        {rows.map((p) => (
          <PositionRow
            key={p.id}
            position={p}
            index={index}
            vehicle={vehicle}
            selected={selectedPositionId === p.id}
            panelMounted={panelDocked || selectedPositionId === p.id}
            onSelect={() => onSelectPosition(p.id)}
            onDeselect={onDeselectPosition}
            onChange={(patch) => onPositionChange(p.id, patch)}
            armed={armed?.kind === 'position' && armed.key === p.id}
            onArm={() => onArm({ kind: 'position', key: p.id })}
            onRemove={() => onRemovePosition(p.id)}
            chipRef={onChipRef ? (el) => onChipRef(p.id, el) : undefined}
            nameRef={onNameRef ? (el) => onNameRef(p.id, el) : undefined}
            dimRef={onDimRef ? (field, el) => onDimRef(p.id, field, el) : undefined}
            editing={editingPositionId === p.id}
            onEditStart={onEditStart && (() => onEditStart(p.id))}
            onEditEnd={onEditEnd}
          />
        ))}
      </div>

      <button
        type="button"
        onClick={onAddPosition}
        className="w-full border-t border-dashed border-line-strong bg-sub py-2 text-caption font-semibold text-muted hover:text-brand"
      >
        + {tt('setup.addPosition')}
      </button>
    </section>
  );
}
