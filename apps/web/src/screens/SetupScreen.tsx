// Setup screen (LKWkalk-gxp, пересобран в мастер-деталь LKWkalk-5nb) — эталон
// docs/lovable/setup-reference.html, палитра/компоненты по docs/design/design-system.md
// (Direction D). Token-only, i18n de/ru, движок для предпросмотра штабеля.
// Тонкий координатор: состояние, выбор строки, персистентность, сборка Load, раскладка в две
// колонки от xl. Собственно строка (PositionRow), карточка заказа (OrderCard) и разбор правил
// (RulesPanel) живут в ./setup/ — здесь их только соединяют.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Load, LoadingMode, OrderGrouping, Vehicle } from '@shadrin-v/engine';
import { fillTemplate } from './components/stackFormula';
import { useLocale, useT } from '../i18n/LocaleContext';
import { Button } from '../ui/primitives';
import { HeroHeader } from '../ui/HeroHeader';
import { useHost } from '../host/HostContext';
import { VEHICLE_PRESETS, vehicleFromPreset } from '../data/presets';
import { DEMO_VARIANTS } from '../data/demo';
import { useOptionalDataProvider } from '../data/DataProviderContext';
import { removeStored } from '../lib/draftStorage';
import { orderParam, urlWithoutOrderParam } from './setup/orderDeepLink';
import type { Article, OrderZone } from '@shadrin-v/contracts';
import { draftLineRefs, mergeZonesIntoDraft } from '../erp/zoneDraft';
import { formatIsoDate } from '../erp/dateFormat';
import { draftTrip, planContextFrom, type PlanContext } from '../erp/planContext';
import { ErpEmptyState, focusTripInput } from '../erp/ErpEmptyState';
import { ERP_STEP_ANCHORS } from '../erp/ErpSteps';
import { OrderCard } from './setup/OrderCard';
import { LoadSummary } from './setup/LoadSummary';
import { RulesPanel } from './setup/RulesPanel';
import { SetupHeader } from './setup/SetupHeader';
import { RULES_PANEL_ID } from './setup/PositionRow';
import { useIsWide } from './setup/useIsWide';
import { useStickyCompact } from './setup/useStickyCompact';
import { UnplaceableList } from './setup/UnplaceableList';
import { allMessages, firstError, missingDims, setupSummary, type SetupMessageWhere } from './setup/setupValidation';

import {
  activeStep, applySuggestion, buildOrderColors, dimsComplete, emptyOrder,
  emptyPosition, isPristineDraft, loadSetup, lockedFieldsFrom, nextColorIndex, nextOrderNumber, numOr0,
  orderStateFromZone, rulesBlock, saveSetup, SETUP_STORAGE_KEY, toCargo, toCargoList,
  type LockedFields, type OrderState, type PositionState, type TripRef,
} from './setup/setupState';

export {
  activeStep, applySuggestion, lockedFieldsFrom, toCargo,
  type LockedFields, type OrderState, type PositionState,
};

/** Дверь шага выбора груза (сборка для ERP) в черновик экрана. */
export interface DraftImportApi {
  /** Дописать зоны ответа ERP в черновик (`mergeZonesIntoDraft` от текущего состояния); `trip` —
   *  рейс, из которого они пришли: сохраняется с черновиком, им помечаются добавленные позиции
   *  (`fromTrip`). Строки, уже бывшие в черновике,
   *  пропускаются — их `lineRef` в `skippedLineRefs`. */
  addZones(zones: OrderZone[], trip?: TripRef): { addedPositions: number; skippedLineRefs: string[] };
  /** `lineRef` строк, которые уже в черновике. */
  draftLineRefs: ReadonlySet<string>;
}

export interface SetupScreenProps {
  initialVehicle?: Vehicle;
  initialOrders?: OrderState[];
  /** `persist: false` computes a throwaway preview (Demo) that must not overwrite the saved plan.
   *  `orderColors` maps orderId → stable palette slot so plan colours match Setup after reorder.
   *  Возвращает, принят ли результат: раскладку с ошибками валидации или геометрии App отвергает
   *  (p3p.16). Объявлять расчёт выполненным можно только по `true`. */
  onCalculate: (
    load: Load,
    opts?: { persist?: boolean; orderColors?: Record<string, number>; context?: PlanContext },
  ) => boolean;
  /** Called by the reset button, so the parent can also clear the computed Ladeplan. */
  onReset?: () => void;
  /** Стратегия расчёта (5nb этап 2, решение владельца 3): одно состояние на два экрана, владеет им
   *  `App`. Здесь её только ВЫБИРАЮТ — пересчёта отсюда нет, потому что плана может ещё не быть;
   *  выбранное значение уходит в `Load` при нажатии «Рассчитать». */
  loadingMode: LoadingMode;
  orderGrouping: OrderGrouping;
  onLoadingModeChange: (m: LoadingMode) => void;
  onOrderGroupingChange: (g: OrderGrouping) => void;
  /** Есть ли на показанном ладеплане ручные правки раскладки. «Рассчитать» строит план заново и
   *  потому их выбрасывает — единственное действие, которое их теряет, с тех пор как переключатели
   *  стратегии перестали пересчитывать (5nb этап 2). Отсюда предупреждение перед расчётом. */
  hasManualEdits?: boolean;
  /** Секция плана (LadeplanScreen или EmptyPlan) — LKWkalk-9tq. Sticky прижимает элемент только в
   *  пределах родителя: пока план был соседом этого экрана, прокрутка в ладеплан увозила шапку за
   *  экран вопреки спеке §6 «всегда на виду». План рендерится ВНУТРИ корневой обёртки экрана —
   *  общий родитель и делает sticky сквозным; setup-части несут print:hidden сами. */
  children?: ReactNode;
  /** Шаг выбора груза над заказами (сборка для ERP); без пропа его нет. */
  importSlot?: (api: DraftImportApi) => ReactNode;
  /** Оболочка экранов сборки для ERP (макет; App ставит при хосте ERP): без Demo и ручного номера
   *  заказа, кнопка «Positionen ändern», пустое состояние вместо нетронутой заготовки. */
  erpMode?: boolean;
  /** Сколько размещаемых позиций в черновике (нетронутая заготовка — ноль) — для полосы шагов. */
  onDraftStats?: (s: { positions: number }) => void;
}

/** Причина блокировки расчёта в сборке для ERP — цель `aria-describedby` обеих кнопок расчёта. */
const CALC_BLOCKED_ID = 'setup-calc-blocked';

/** How long an armed delete waits before disarming itself (ADR 022). */
const ARM_TIMEOUT_MS = 4000;

/**
 * Guard for the document-level disarm listener: `true` means this event must NOT disarm the armed
 * delete. Exported only so a test can pin the detached-target case (LKWkalk-yxn) without having to
 * reach into a closure.
 *
 * Two ways an event is exempt:
 *  - it landed inside an armed-delete control (`[data-armed-delete]`) — same `closest(...)` idiom as
 *    the rootRef checks in PositionRow and ArticleCombobox;
 *  - its target is no longer connected to the document. A node detached mid-dispatch (React 18
 *    flushes discrete-event updates synchronously, so the trash button unmounts while its own click
 *    is still bubbling) carries no usable ancestry: `closest` walks the orphan subtree only and
 *    returns null, which would read as "clicked outside" and disarm. A detached target never proves
 *    an outside press, so the safe answer is to keep the control armed.
 */
export function keepsArmed(target: EventTarget | null): boolean {
  const el = target as (Element & { isConnected?: boolean }) | null;
  if (!el || typeof el.closest !== 'function') return true;
  if (el.isConnected === false) return true;
  return el.closest('[data-armed-delete]') !== null;
}

/** Which position is being examined in the rules panel: a slot in the plan, not part of it — the
 *  same view/content boundary already drawn for `bayOrder` (LKWkalk-36f). Never persisted; if the
 *  row it names disappears (deleted, or an order it belonged to was replaced), the panel simply
 *  shows its empty state instead of crashing (spec §7). */
interface Selection {
  orderKey: string;
  positionId: string;
}

// ---- component ------------------------------------------------------------
export function SetupScreen({
  initialVehicle, initialOrders, onCalculate, onReset,
  loadingMode, orderGrouping, onLoadingModeChange, onOrderGroupingChange, hasManualEdits = false,
  children, importSlot, erpMode = false, onDraftStats,
}: SetupScreenProps) {
  const tt = useT();
  const { locale } = useLocale();
  // В ERP баннера нет (макет): логотип и имя пользователя — в верхней полосе хоста, язык и палитру
  // задаёт хост, поэтому и переключателей тоже нет.
  const host = useHost();
  // Через vehicleFromPreset (финальное ревью, находка 1): собранный вручную объект молча терял бы
  // `compartments`, если бы дефолтный пресет когда-нибудь стал многосоставным.
  const defaultVehicle = (): Vehicle => vehicleFromPreset(VEHICLE_PRESETS[0]);
  const [vehicle, setVehicle] = useState<Vehicle>(() => initialVehicle ?? loadSetup()?.vehicle ?? defaultVehicle());
  const [orders, setOrders] = useState<OrderState[]>(() => initialOrders ?? loadSetup()?.orders ?? [emptyOrder(1)]);
  // Рейс ERP, из которого пришли заказы черновика: сохраняется вместе с ним, «Zurücksetzen» его
  // сбрасывает. Переданный извне `initialOrders` — не сохранённый черновик, рейса у него нет.
  const [trip, setTrip] = useState<TripRef | undefined>(() => (initialOrders ? undefined : loadSetup()?.trip));
  // Последнее состояние заказов для `addZones`: ответ ERP приходит позже клика, а логист мог за это
  // время править черновик — слияние обязано идти от того, что на экране сейчас, а не в момент клика.
  const ordersRef = useRef(orders);
  ordersRef.current = orders;
  // Article catalogue (Task 8): saving a row's article goes through the DataProvider seam, so it
  // must tolerate rendering outside a provider (existing tests do this).
  const dp = useOptionalDataProvider();

  // Which position's rules are open in the panel. View state only — not persisted, not part of the
  // saved draft (see the Selection doc comment above).
  const [selection, setSelection] = useState<Selection | null>(null);
  // erp-twu1s, Д3: строка, в поле артикула которой сейчас набирается название. Только состояние
  // экрана — не в `orders`, не в черновике, не в позиции: прячет лишь ПОКАЗ блока (значок, ⓘ,
  // плашку) до выхода из поля; блок, превью, сообщения и замок сохранения его не читают. Снимают:
  // уход фокуса из поля, выбор подсказки и клик по чипу (onSelect / onDeselect), переход `goTo`.
  const [editingPositionId, setEditingPositionId] = useState<string | null>(null);
  const selectedOrder = orders.find((o) => o.key === selection?.orderKey) ?? null;
  const selectedPosition = selectedOrder?.positions.find((p) => p.id === selection?.positionId) ?? null;

  // Below the two-column threshold (spec §7) the panel becomes a drawer over the list instead of a
  // sticky sidebar. `wide` picks the layout; `chipRefs` remembers each row's chip button so closing
  // the drawer can return focus to it — otherwise a keyboard user is dropped onto <body> (the same
  // class of bug fixed for ArmedDelete in LKWkalk-yxn). The Esc handler itself is wired up further
  // down (after `armed` exists — see the comment there for why the two must coordinate).
  const wide = useIsWide();
  const chipRefs = useRef(new Map<string, HTMLButtonElement>());
  // Same idea, keyed the same way, for each row's article-name input — Task 7 (LKWkalk-78x) uses
  // this to return focus to a sibling row after a position delete instead of evicting it onto
  // "+ Auftrag hinzufügen" (see removePosition below).
  const nameRefs = useRef(new Map<string, HTMLInputElement>());
  // Поля размеров строк, ключ `${positionId}:${field}`: в ERP заблокированный расчёт ведёт фокус в
  // первое пустое из них (круг исправлений 1).
  const dimRefs = useRef(new Map<string, HTMLInputElement>());
  // Сам drawer: фокус после «Рассчитать» с ошибкой должен уезжать ВНУТРЬ него (спека §7). На 375px
  // панель занимает весь экран, и прежний фокус в поле артикула строки оставлял каретку и системную
  // клавиатуру за непрозрачной панелью — набранное уходило в невидимое поле (финальное ревью, I3).
  const drawerRef = useRef<HTMLDivElement>(null);
  const closePanel = () => {
    const id = selection?.positionId;
    setSelection(null);
    if (id) chipRefs.current.get(id)?.focus();
  };
  /** Панель разбора открыта в любом из двух режимов — колонкой (wide) или drawer (иначе). */
  const panelOpen = !!selectedPosition;

  // Demo is a transient preview: it loads the demo into state but must NOT persist over the user's
  // saved draft (QA). This one-shot flag skips the very next save (the demo state change); any later
  // edit the user makes clears it implicitly and persists as normal.
  const skipNextSaveRef = useRef(false);
  // Demo carousel position (rgv.5). Not persisted — the demo itself is transient.
  const [demoIndex, setDemoIndex] = useState(0);
  /** Which variant the form currently holds (index into DEMO_VARIANTS), or null for the user's own
   *  input. Drives the caption; cleared as soon as the user edits anything. */
  const [loadedDemo, setLoadedDemo] = useState<number | null>(null);

  // Exactly one delete may be armed at a time — one value for the whole screen, so that invariant
  // holds by construction instead of by keeping a flag per row in step (ADR 022).
  const [armed, setArmed] = useState<{ kind: 'position' | 'order'; key: string } | null>(null);

  /** Заказ, который не удалось импортировать по ссылке (LKWkalk-s17). `code` — из конверта
   *  {code, details}, который бросает HttpDataProvider; его может не быть вовсе (см. эффект).
   *  Читается заметкой об ошибке ниже в разметке. */
  const [importFailure, setImportFailure] = useState<{ orderId: string; code?: string } | null>(null);

  // Announced result of the LAST successful calculation (Task 7). `null` before the first one, so
  // the live region below the bottom "Berechnen" starts empty rather than claiming a result that
  // does not exist yet. Set only on the branch of handleCalculate that actually calls onCalculate —
  // the error-redirect and discard-confirm branches leave it untouched, since neither produced a
  // new result to report (announcing summary counts there would claim a calculation that a
  // screen-reader user was, at that moment, blocked from getting).
  //
  // `seq` (финальное ревью, находка 7): a bare `string | null` went silent on a screen reader when
  // a recalculation produced the SAME text as last time (unchanged quantities, only a dimension
  // edited) — React's host-text reconciliation (`updateHostText` in
  // ReactFiberCompleteWork) skips the DOM commit when the new string is value-equal to the old
  // one, so the `role="status"` paragraph's text node was never touched and nothing was
  // re-announced. `seq` increments on every successful calculation regardless of the text, and is
  // used as the paragraph's React `key` below — a key change always unmounts and remounts the
  // element, which recreates the text node from scratch and is picked up as a fresh live-region
  // update even when its content happens to read the same as before.
  const [lastResult, setLastResult] = useState<{ text: string; seq: number } | null>(null);

  // Esc закрывает панель разбора — в ОБОИХ режимах (финальное ревью, I2: в широком режиме выхода из
  // панели не было вовсе, и сводка загрузки становилась одноразовой — видной только до первого
  // выбора строки). A document-level listener (not onKeyDown on the dialog element) because
  // opening the drawer does not move focus into it — the chip that opened it keeps focus, so a
  // handler scoped to the dialog's own subtree would never see the keydown bubble through it.
  // Depends on `selection` (not just the open/closed flag) so switching to a different row while
  // the drawer stays open still returns focus to THAT row's chip, not a stale one.
  //
  // Review finding (Task 6): below xl the drawer has no backdrop, so the list (and its per-row
  // ArmedDelete controls, see the `armed` effect right below) stays fully interactive while the
  // drawer is open. Without a guard, arming a delete on one row and pressing Esc to cancel it would
  // ALSO close the drawer for an unrelated row — one keypress undoing two different things the user
  // did not both ask to undo. `armed` is the more recent, more dangerous state (a slip here deletes
  // data), so it must win: while something is armed, Esc only disarms (via the effect below) and this
  // handler no-ops; the drawer only closes on a later Esc once nothing is armed.
  useEffect(() => {
    if (!panelOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || armed) return;
      closePanel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // `closePanel` closes over `selection`, so it must be treated as reactive: the effect is
    // re-established (with a fresh closePanel closure) whenever selection changes, so switching to a
    // different row while the drawer stays open still returns focus to THAT row's chip.
  }, [panelOpen, selection, armed]);

  useEffect(() => {
    if (!armed) return;
    const disarm = () => setArmed(null);
    const timer = setTimeout(disarm, ARM_TIMEOUT_MS);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') disarm();
    };
    const onOutside = (e: Event) => {
      if (keepsArmed(e.target)) return;
      disarm();
    };
    // LKWkalk-yxn: disarm on POINTERDOWN, not on click. In a real browser the click that arms a
    // trash button carries the <svg> as its target; React 18 flushes discrete-event state updates
    // synchronously, so the trash (and its <svg>) is already unmounted by the time the click
    // reaches this document listener — the guard saw a detached node, `closest` found nothing, and
    // the very gesture that armed the control disarmed it again. Nobody could ever arm it outside
    // jsdom, where `act()` defers the re-render until after dispatch. A pointerdown is evaluated
    // before that re-render (and, for the arming press, before `armed` is even set — so this
    // listener does not exist yet). The click listener stays as a keyboard-activation fallback
    // (Enter on some other button fires click but no pointerdown); `keepsArmed` makes both safe.
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('click', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('click', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [armed]);

  // Persist the working draft on every change so a page refresh does not lose input.
  useEffect(() => {
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }
    // A save means the user edited the form: what is on screen is their draft, not the demo.
    setLoadedDemo(null);
    saveSetup({ vehicle, orders, ...(trip ? { trip } : {}) });
  }, [vehicle, orders, trip]);

  // Deep-link импорта заказа (LKWkalk-s17): ссылка из ERPNext срабатывает ОДИН раз. Караулит ref, а
  // не пустой список зависимостей: StrictMode монтирует эффекты дважды, и без него разработочная
  // сборка импортировала бы заказ дважды. Отмены запроса нет намеренно — она бы и сработала как раз
  // на этом двойном монтировании и отменила единственную настоящую попытку; setState после
  // размонтирования в React 18 безвреден.
  //
  // Ref нужен и в проде, не только против StrictMode (F1, финальное ревью): зависимости эффекта —
  // `[orders, dp]`, а `orders` меняется на КАЖДОЕ действие в форме (правка позиции, добавление
  // заказа). ERPNext отвечает медленно, логист правит черновик, пока запрос ещё в полёте, — без
  // ref каждая такая правка перезапускала бы эффект и звала `importOrder` заново поверх ещё не
  // завершённого первого вызова. Доказано мутацией: тест
  // `SetupScreen.deepLink.test.tsx` "deepLinkDoneRef защищает от повторного импорта…" красный без
  // этой строки (importOrder вызывается дважды) и зелёный с ней.
  const deepLinkDoneRef = useRef(false);
  useEffect(() => {
    if (deepLinkDoneRef.current) return;
    const orderId = orderParam(globalThis.location?.search ?? '');
    if (!orderId) {
      deepLinkDoneRef.current = true;
      return;
    }
    const stripParam = () =>
      globalThis.history?.replaceState(null, '', urlWithoutOrderParam(globalThis.location.href));
    // Дубль отсекается ДО запроса: незачем ходить в ERPNext, чтобы выбросить ответ. Повторный
    // приход по той же ссылке не должен ни плодить копий, ни затирать вписанные руками габариты.
    // trim (F3, финальное ревью): setupValidation.ts:95 уже считает « SO-1234 » и «SO-1234» одним
    // заказом для дубль-предупреждения — deep-link обязан рассуждать так же, иначе черновик с
    // лишним пробелом в номере получит вторую карточку того же заказа. `orderId` сюда приходит уже
    // обрезанным (`orderParam` тримит сам), обрезать нужно только сторону черновика.
    if (orders.some((o) => o.orderId.trim() === orderId)) {
      deepLinkDoneRef.current = true;
      stripParam();
      return;
    }
    // Провайдера нет (экран отрендерен вне DataProviderProvider) — импортировать нечем. Ref НЕ
    // взводим: провайдер может приехать следующим рендером, и тогда попытка состоится.
    if (!dp) return;
    deepLinkDoneRef.current = true;
    void dp
      .importOrder(orderId)
      .then((zone) => {
        setOrders((os) => {
          if (os.some((o) => o.orderId === zone.orderId)) return os;
          // F2 (решение владельца 2026-08-06): ровно одна НЕТРОНУТАЯ стартовая заготовка (пустая
          // позиция даёт блокирующую ошибку «укажите размеры» — «Рассчитать» упёрлось бы в неё
          // из-за карточки, которую логист не создавал) ЗАМЕЩАЕТСЯ импортированным заказом вместо
          // того, чтобы получить соседа. Любой реальный черновик по-прежнему дополняется. Слот
          // палитры заготовки переиспользуется — она единственная, `nextColorIndex` тут просто
          // вернул бы её же слот следующим свободным.
          return isPristineDraft(os)
            ? [orderStateFromZone(zone, os[0].colorIndex)]
            : [...os, orderStateFromZone(zone, nextColorIndex(os))];
        });
        stripParam();
      })
      .catch((e: unknown) => {
        // Параметр НЕ вычищаем: F5 обязан повторить попытку. Тело ошибки — то, что бросил
        // HttpDataProvider; поля `code` в нём может не быть вовсе (неизвестный заказ приходит как
        // дефолтная 500 Fastify — LKWkalk-w0k), поэтому читаем его осторожно.
        const code = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
        setImportFailure({ orderId, code: typeof code === 'string' ? code : undefined });
      });
  }, [orders, dp]);

  /** Fill a demo plan and compute it right away (build the Load from the demo data directly —
   *  setState is async, so we must not read it back in this tick). Transient: neither the demo setup
   *  nor its computed plan is persisted, so a reload returns to the user's pre-demo state (QA).
   *  Each click advances the carousel by one and wraps (rgv.5) — a fixed cycle, not a random pick. */
  const handleDemo = () => {
    const d = DEMO_VARIANTS[demoIndex].build();
    setDemoIndex((i) => (i + 1) % DEMO_VARIANTS.length);
    setLoadedDemo(demoIndex);
    skipNextSaveRef.current = true; // don't overwrite the saved draft with the demo
    setVehicle(d.vehicle);
    setOrders(d.orders);
    // Демо замещает черновик целиком: рейс прежнего черновика к нему не относится.
    setTrip(undefined);
    // Pin the strategy so the showcase is deterministic (4bj.12); rear loading makes the two-sided
    // fork-access position an effective constraint, so the feature is visible (4bj.13).
    onCalculate(
      {
        vehicle: d.vehicle,
        cargo: toCargoList(d.orders).cargo,
        loadingMode: 'rear',
        orderGrouping: 'strict',
      },
      { persist: false, orderColors: buildOrderColors(d.orders) },
    );
  };

  const handleReset = () => {
    if (typeof window !== 'undefined' && !window.confirm(tt('setup.resetConfirm'))) return;
    setVehicle(defaultVehicle());
    setOrders([emptyOrder(1)]);
    setTrip(undefined);
    try {
      removeStored(SETUP_STORAGE_KEY);
    } catch {
      /* ignore */
    }
    onReset?.();
  };

  const patchOrder = (key: string, patch: Partial<OrderState>) =>
    setOrders((os) => os.map((o) => (o.key === key ? { ...o, ...patch } : o)));
  const patchPosition = (okey: string, pid: string, patch: Partial<PositionState>) =>
    setOrders((os) =>
      os.map((o) =>
        o.key === okey
          ? { ...o, positions: o.positions.map((p) => (p.id === pid ? { ...p, ...patch } : p)) }
          : o,
      ),
    );

  /** Рисуется ли заказ карточкой. В ERP заказ, все строки которого неразмещаемые, карточки не
   *  получает (макет, блок 3): его строки — в списке неразмещаемого, и каждая сама называет заказ и
   *  поставщика. Пустой заказ в обычной сборке рисуется как раньше. */
  const shownAsCard = (o: OrderState) =>
    host.kind !== 'erp' || o.positions.length === 0 || o.positions.some((p) => !p.unplaceable);
  const cards = orders.filter(shownAsCard);

  const addOrder = () =>
    setOrders((os) => [...os, emptyOrder(nextOrderNumber(os), nextColorIndex(os))]);

  // Полоса шагов (ERP): нетронутая заготовка — не позиция, неразмещаемые строки в план не идут.
  const pristine = isPristineDraft(orders);
  const placeablePositions = pristine
    ? 0
    : orders.reduce((n, o) => n + o.positions.filter((p) => !p.unplaceable).length, 0);
  useEffect(() => {
    onDraftStats?.({ positions: placeablePositions });
  }, [placeablePositions, onDraftStats]);

  // Шаг выбора груза (ERP): слияние считается синхронно — вызывающему нужны счётчики сразу.
  const lineRefs = useMemo(() => draftLineRefs(orders), [orders]);
  const addZones: DraftImportApi['addZones'] = (zones, nextTrip) => {
    const merged = mergeZonesIntoDraft(ordersRef.current, zones, nextTrip?.tripId);
    if (merged.orders !== ordersRef.current) {
      ordersRef.current = merged.orders;
      setOrders(merged.orders);
    }
    if (nextTrip) setTrip(nextTrip);
    return { addedPositions: merged.addedPositions, skippedLineRefs: merged.skippedLineRefs };
  };
  // Reorder an order in the list. List order = order priority → zones (strict) and packing queue
  // (densityFirst) follow it; the engine/contract are untouched (ADR 017). 4bj.11.
  // Скрытые карточки (ERP: заказ только из неразмещаемых строк) перескакиваются: иначе шаг на
  // невидимого соседа выглядел бы как «ничего не произошло». В обычной сборке скрытых нет.
  const moveOrder = (key: string, dir: -1 | 1) =>
    setOrders((os) => {
      const i = os.findIndex((o) => o.key === key);
      let j = i + dir;
      while (j >= 0 && j < os.length && !shownAsCard(os[j])) j += dir;
      if (i < 0 || j < 0 || j >= os.length) return os;
      const next = [...os];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const addPosition = (okey: string) =>
    patchOrder(okey, {
      positions: [...(orders.find((o) => o.key === okey)?.positions ?? []), emptyPosition()],
    });

  // Finding 5 (final review wave): ArmedDelete focuses its confirm button while armed, but that
  // button unmounts the instant a delete is confirmed — nothing claimed focus afterwards, so it
  // fell to <body> and a keyboard user lost their place. The "+ Auftrag hinzufügen" button above
  // the order list (`addOrderRef`) is the target for whichever outcome leaves no row of the same
  // card behind: a whole-order delete, or the cascade that replaces the last order/position with a
  // fresh empty one. When a sibling row survives (removePosition below, ordinary case), focus stays
  // inside the card instead — riding out to this button would make a keyboard user tab back through
  // the Auftrags-ID, the reorder buttons and every surviving row just to resume editing (LKWkalk-78x).
  const addOrderRef = useRef<HTMLButtonElement>(null);
  /** Куда уходит фокус, когда карточки больше нет. В ERP кнопки «+ Auftrag hinzufügen» нет — фокус
   *  уходит в поле рейса шага выбора груза, а не на <body>. */
  const focusAfterCardGone = () => {
    if (erpMode) focusTripInput();
    else addOrderRef.current?.focus();
  };

  /** Remove one position from the calculation. The catalogue article is untouched — this says
   *  "not on this truck", not "no such article". An order that loses its last position goes too:
   *  an order with no positions is a state nothing can compute (ADR 022).
   *
   *  Focus (LKWkalk-78x): a sibling row of the SAME card is the natural landing spot — the next
   *  one, or the previous one if the last row was deleted. Only when the deleted position was the
   *  order's last (so the whole card disappears with it) does focus fall back to "+ Auftrag
   *  hinzufügen", same as removeOrder. `order`/`neighbour` are computed from the pre-delete state,
   *  since the position being removed is still in it at this point. */
  const removePosition = (okey: string, pid: string) => {
    setArmed(null);
    // The panel must never name a row that no longer exists, even though the derived
    // selectedPosition already resolves to null once the row is gone (belt-and-suspenders: the
    // `selection` value itself should not go on carrying a stale positionId either).
    if (selection?.positionId === pid) setSelection(null);
    const order = orders.find((o) => o.key === okey);
    // Соседи — только строки карточки: неразмещаемые строки ERP живут в отдельном списке, поля имени у
    // них нет. Убранная из того списка строка соседа в карточке не ищет — фокус уходит на кнопку ниже.
    const removed = order?.positions.find((p) => p.id === pid);
    const rows = removed && !removed.unplaceable ? (order?.positions.filter((p) => !p.unplaceable) ?? []) : [];
    const i = rows.findIndex((p) => p.id === pid);
    const neighbour = rows.length > 1 ? (rows[i + 1] ?? rows[i - 1]) : undefined;
    setOrders((os) => {
      // Drop-if-now-empty applies only to the order being edited (`okey`) — filtering ALL orders
      // would also delete an unrelated order that happened to already be empty (Finding 4; not
      // reachable through the UI today, since the screen never lets an order go empty).
      const next = os
        .map((o) => (o.key === okey ? { ...o, positions: o.positions.filter((p) => p.id !== pid) } : o))
        .filter((o) => o.key !== okey || o.positions.length > 0);
      return next.length > 0 ? next : [emptyOrder(1)];
    });
    if (neighbour) nameRefs.current.get(neighbour.id)?.focus();
    else focusAfterCardGone();
  };

  /** Remove a whole order. The last one is replaced by a fresh empty order, never left empty. */
  const removeOrder = (okey: string) => {
    setArmed(null);
    setOrders((os) => {
      const next = os.filter((o) => o.key !== okey);
      return next.length > 0 ? next : [emptyOrder(1)];
    });
    focusAfterCardGone();
  };

  // Save (or update) a position's dimensions/rules as a catalogue article. No-op outside a
  // provider. Returns the saved Article so the caller (RulesPanel) can bind the row to it —
  // otherwise the row stays unbound after a successful save and the button never flips to
  // "update" (Finding 1).
  const saveArticle = async (p: PositionState): Promise<Article | undefined> => {
    if (!dp) return undefined;
    // Замок сохранения — и на границе записи в ERP, не только в `disabled` кнопки (П-5, erp-twu1s): под
    // блоком правил строки обработчик ничего не шлёт.
    if (rulesBlock(p) !== null) return undefined;
    const itemCode = (p.articleCode ?? p.name).trim();
    if (!itemCode || !dimsComplete(p)) return undefined;
    return dp.upsertArticle({
      itemCode,
      name: p.name.trim(),
      length: numOr0(p.length),
      width: numOr0(p.width),
      height: numOr0(p.height),
      ...(numOr0(p.nestStepPairwise) > 0 ? { nestStepPairwise: numOr0(p.nestStepPairwise) } : {}),
      ...(numOr0(p.nestStepSequential) > 0 ? { nestStepSequential: numOr0(p.nestStepSequential) } : {}),
      rules: {
        state: p.state,
        nestingMode: p.nestingMode,
        rotation: p.rotation,
        ...(p.forkAccess ? { forkAccess: p.forkAccess } : {}),
        ...(p.forkAxis ? { forkAxis: p.forkAxis } : {}),
        ...(numOr0(p.maxNested) > 0 ? { maxNested: numOr0(p.maxNested) } : {}),
        ...(numOr0(p.maxTiers) > 0 ? { maxTiers: numOr0(p.maxTiers) } : {}),
        ...(p.nestingMode === 'pairwise' ? { allowUnpairedTop: p.allowUnpairedTop } : {}),
      },
    });
  };

  // §6: сводка и сообщения — чистые функции от того же состояния, что уходит в Load, поэтому
  // показанное в шапке и в панели не может разойтись с тем, что реально посчитается.
  const summary = setupSummary(orders, vehicle);
  const messages = allMessages(orders, vehicle);
  const errorCount = messages.filter((m) => m.level === 'error').length;
  // Сборка для ERP (макет, блок 3; спека программы §6): расчёт недоступен с причиной рядом с кнопкой —
  // пока у размещаемых позиций нет габаритов или размещаемых позиций нет вовсе (рейс только из строк
  // в м³). Кнопка не гаснет (`aria-disabled`, а не `disabled`): остаётся в порядке фокуса и
  // объявляется скринридером. В обычной сборке блокировки нет — там правит прежний гейт сообщений.
  const erp = host.kind === 'erp';
  // Номер рейса над заказами — только если весь черновик пришёл из этого рейса (`draftTrip`).
  const shownTrip = erp ? draftTrip(orders, trip) : undefined;
  const gaps = erp ? missingDims(orders) : [];
  const noPlaceable = erp && !orders.some((o) => o.positions.some((p) => !p.unplaceable));
  const calcBlocked = erp && (gaps.length > 0 || noPlaceable);
  const [compact, sentinelRef] = useStickyCompact();
  // Куда уводить фокус, когда «Рассчитать» отказал по причине без адреса строки (p3p.16): ошибки
  // кузова, отсеков и пустой заявки строкой не адресуются, панель — единственная поверхность,
  // которая их перечисляет.
  const summaryRef = useRef<HTMLElement>(null);

  /** Открыть строку по адресу из сообщения — общий путь для клика по сообщению и для «Рассчитать»
   *  с ошибками: выбрать строку, открыть её панель, увести туда фокус. */
  const goTo = (where: SetupMessageWhere) => {
    // Переход к строке (сообщение, «Berechnen» с ошибкой) заканчивает набор: блок должен стать виден.
    setEditingPositionId(null);
    setSelection({ orderKey: where.orderKey, positionId: where.positionId });
    // requestAnimationFrame, потому что в режиме drawer панель монтируется только после этого
    // setState, а в режиме колонки строка может быть за пределами вьюпорта — к моменту кадра
    // React уже применил выбор.
    requestAnimationFrame(() => {
      // В широком режиме фокус — в поле артикула строки: это её первое поле, строка и панель видны
      // одновременно, и с него естественно продолжить правку.
      if (wide) {
        nameRefs.current.get(where.positionId)?.focus();
        return;
      }
      // В режиме drawer панель на телефоне закрывает экран целиком, и та же строка оказывается ЗА
      // ней: каретка и системная клавиатура — в невидимом поле, набранное уходит в никуда
      // (финальное ревью, I3). Спека §7 требует уводить фокус внутрь панели, поэтому фокус получает
      // сам drawer (tabIndex −1); Esc и крестик по-прежнему вернут его на чип.
      drawerRef.current?.focus();
    });
  };

  /** Показать причины отказа, когда вести некуда: ошибки кузова, отсеков и пустой заявки строкой не
   *  адресуются. Выбор снимается, чтобы панель разбора вернулась к сводке со списком причин — в
   *  широком режиме иначе на её месте были бы правила выбранной строки. */
  const showReasons = () => {
    setSelection(null);
    requestAnimationFrame(() => summaryRef.current?.focus());
  };

  const handleCalculate = () => {
    // ERP, не хватает размеров: фокус — в первое пустое поле размера первой такой позиции (длина,
    // ширина, высота), а не в поле артикула. Набор в поле артикула отвязал бы строку от артикула ERP.
    // Фокус переводится сразу, без кадра ожидания: поле уже на экране. Drawer (узкий экран) закрываем,
    // чтобы он не закрыл собой поле.
    if (calcBlocked && gaps.length > 0) {
      const g = gaps[0];
      if (!wide) setSelection(null);
      dimRefs.current.get(`${g.positionId}:${g.missing[0]}`)?.focus();
      return;
    }
    // Кнопка не гаснет (§6): погашенная не фокусируется и не объявляется скринридером, то есть
    // молча прячет и причину, и адрес ошибки. Нажатие при ошибках не считает, а ведёт к первой
    // ошибочной строке; предупреждения (количество 0, объём, высота) расчёт не блокируют.
    const first = firstError(messages);
    if (first?.where) {
      goTo(first.where);
      return;
    }
    // Ошибки движка про кузов, отсеки и пустую заявку адреса не имеют: вести некуда, но и молчать
    // нельзя — иначе нажатие снова выглядит как «ничего не произошло» (p3p.16).
    if (messages.some((m) => m.level === 'error')) {
      showReasons();
      return;
    }
    // Причина блокировки ERP уже стоит рядом с кнопкой; расчёта нет.
    if (calcBlocked) return;
    // Пересчёт строит раскладку с нуля и выбрасывает ручные правки стопок. Спрашиваем только когда
    // терять действительно есть что — и только после гейта: переспрашивать о потере правок, когда
    // расчёт всё равно запрещён, бессмысленно.
    if (hasManualEdits && typeof window !== 'undefined' && !window.confirm(tt('ladeplan.discardEditsConfirm')))
      return;
    const { cargo } = toCargoList(orders);
    // Стратегия кладётся в Load ЯВНО: сама по себе она ничего не пересчитывает (решение владельца
    // 1), выбор из шапки применяется именно здесь.
    // Сборка для ERP: экрану плана нужен ещё контекст черновика (рейс, заказы, коды артикулов,
    // неразмещаемые строки). Обычной сборке он не нужен и в хранилище не пишется.
    const accepted = onCalculate(
      { vehicle, cargo, loadingMode, orderGrouping },
      { orderColors: buildOrderColors(orders), ...(erp ? { context: planContextFrom(orders, trip) } : {}) },
    );
    // App отверг ввод (ошибки валидации или геометрии) — объявлять нечего.
    if (!accepted) return;
    // Task 7: announce the result of THIS calculation. Объявляем числа ПРИНЯТОГО груза, а не сводки
    // черновика: сводка описывает, сколько строк заведено, а посчитано может быть меньше — нулевые
    // строки в заявку не входят (p3p.16).
    setLastResult((prev) => ({
      text: fillTemplate(tt('setup.calcDone'), {
        orders: new Set(cargo.map((c) => c.orderId)).size,
        positions: cargo.length,
        units: cargo.reduce((a, c) => a + c.quantity, 0),
      }),
      seq: (prev?.seq ?? 0) + 1,
    }));
  };

  return (
    // Общая обёртка шапки, setup-контента И плана ({children}) — LKWkalk-9tq: sticky прижимает
    // элемент только в пределах родителя, и пока план был соседом, шапка уезжала за экран, как
    // только прокрутка уходила в ладеплан (спека §6 требует «всегда на виду»). print:hidden несут
    // setup-части сами (шапка, маячок, <main>): план печатается, а обёртка ничего не прячет.
    <div>
      {host.kind !== 'erp' && <HeroHeader />}
      {/* Маячок ПЕРЕД шапкой: пока он виден, шапка полная; уехал за верх — ужимается (§6).
          Наблюдаем за элементом, а не за скроллом — см. useStickyCompact. mt-6 воспроизводит
          прежний верхний паддинг <main> над шапкой; на печати маячок скрыт, чтобы его отступ не
          сдвигал одностраничный ладеплан (7hx). */}
      <div ref={sentinelRef} aria-hidden className="mt-6 h-px print:hidden" />
      <SetupHeader
        vehicle={vehicle}
        summary={summary}
        errorCount={errorCount}
        compact={compact}
        loadingMode={loadingMode}
        orderGrouping={orderGrouping}
        onLoadingModeChange={onLoadingModeChange}
        onOrderGroupingChange={onOrderGroupingChange}
        onVehicleChange={setVehicle}
        onDemo={erpMode ? undefined : handleDemo}
        onChangePositions={erpMode ? focusTripInput : undefined}
        onReset={handleReset}
        onCalculate={handleCalculate}
        calcBlocked={calcBlocked}
        calcBlockedReasonId={calcBlocked ? CALC_BLOCKED_ID : undefined}
      />
      <main className="mx-auto max-w-[1120px] px-5 pb-6 sm:px-6 print:hidden">
      {importSlot?.({ addZones, draftLineRefs: lineRefs })}
      {/* Якорь шага «Einrichten» (ERP) и цель ссылки «Zur Eingabe» из подсказки плана — в обеих сборках. */}
      <div id={ERP_STEP_ANCHORS.setup} className="scroll-mt-24" />
      {/* Orders. «Демо» уехало в шапку экрана (§6) — там же, где «Сброс» и «Рассчитать».
          В ERP номера заказов приходят из ERP: ручного «+ Auftrag hinzufügen» нет (макет). */}
      {!(erpMode && pristine) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-eyebrow uppercase font-semibold text-faint">{tt('setup.orders')}</span>
          {!erpMode && <Button ref={addOrderRef} variant="ghost" onClick={addOrder}>+ {tt('setup.addOrder')}</Button>}
        </div>
      )}
      {loadedDemo !== null && (
        // What this demo IS comes first; how to get the next one is an aside at the end (QA).
        <p className="mb-3 text-caption text-muted" data-testid="demo-caption">
          {fillTemplate(tt('setup.demoLoaded'), {
            n: loadedDemo + 1,
            total: DEMO_VARIANTS.length,
            name: tt(DEMO_VARIANTS[loadedDemo].nameKey),
          })}{' '}
          {tt(DEMO_VARIANTS[loadedDemo].hintKey)}{' '}
          <span className="text-faint">{tt('setup.demoNext')}</span>
        </p>
      )}

      {/* Неудачный импорт по ссылке (LKWkalk-s17) не мешает работать: черновик не тронут, экран
          обычный, причина — заметкой. role="status", а не "alert": логист не обязан бросать ввод
          ради неё, и вежливое объявление не перебивает то, что он печатает. */}
      {importFailure && (
        <div
          role="status"
          data-testid="import-failure-notice"
          className="mb-4 flex items-start gap-3 rounded-lg border border-danger bg-sub p-3"
        >
          <p className="min-w-0 flex-1 text-caption text-danger">
            {importFailure.code === 'ERR_ERPNEXT_UNCONFIGURED'
              ? tt('setup.import.unconfigured')
              : fillTemplate(tt('setup.import.failed'), { orderId: importFailure.orderId })}
          </p>
          <button
            type="button"
            aria-label={tt('setup.import.dismiss')}
            onClick={() => setImportFailure(null)}
            className="px-1 text-muted hover:text-brand"
          >
            ✕
          </button>
        </div>
      )}

      {/* Строка рейса над карточками (макет, блок 3): сколько заказов, штучных и неразмещаемых позиций.
          Заказы считаются все, включая те, что карточки не получили (только неразмещаемые строки):
          их строки видны в списке неразмещаемого ниже. */}
      {erp && shownTrip && (
        <p data-testid="trip-line" className="mb-3 text-caption text-muted">
          {fillTemplate(tt('setup.tripLine'), {
            tripId: shownTrip.tripId,
            date: shownTrip.loadingDate ? formatIsoDate(shownTrip.loadingDate, locale) : '—',
            orders: orders.length,
            pieces: orders.reduce((n, o) => n + o.positions.filter((p) => !p.unplaceable).length, 0),
            other: orders.reduce((n, o) => n + o.positions.filter((p) => p.unplaceable).length, 0),
          })}
        </p>
      )}

      {/* Master-detail (spec §7): order cards + the selected position's rules panel. From xl
          (1280px) side by side, panel ≈320px and sticky. Below that threshold (`!wide`) the list
          keeps the full width and the panel becomes a drawer over it instead — there simply isn't
          room for two columns (useIsWide). */}
      <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
        {/* gap-8 between order cards, not gap-4 (LKWkalk-9u7): a card ends with the dashed
            "+ position" strip, which reads as one more row, so at 16px two orders ran together into
            a single list. The gap between the ORDERS must beat the densest rhythm INSIDE an order
            (row divider ≈ 0, header 10px) by enough to be seen without counting — 32px does, 16px
            did not. Scale value, not a hand-picked number. */}
        <div className="flex min-w-0 flex-1 flex-col gap-8">
          {/* ERP, нетронутая заготовка: вместо пустой карточки — пустое состояние макета (блок 5). */}
          {erpMode && pristine && <ErpEmptyState />}
          {!(erpMode && pristine) && cards.map((o, oi) => (
            <OrderCard
              key={o.key}
              order={o}
              index={o.colorIndex}
              vehicle={vehicle}
              reorderable={cards.length > 1}
              canMoveUp={oi > 0}
              canMoveDown={oi < cards.length - 1}
              onMove={(dir) => moveOrder(o.key, dir)}
              onOrderIdChange={(orderId) => patchOrder(o.key, { orderId })}
              orderIdReadOnly={erpMode}
              onPositionChange={(pid, patch) => patchPosition(o.key, pid, patch)}
              onAddPosition={() => addPosition(o.key)}
              armed={armed}
              onArm={(a) => setArmed(a)}
              onRemoveOrder={() => removeOrder(o.key)}
              onRemovePosition={(pid) => removePosition(o.key, pid)}
              selectedPositionId={selection?.orderKey === o.key ? selection.positionId : null}
              panelDocked={wide}
              onSelectPosition={(pid) => {
                setEditingPositionId(null);
                setSelection({ orderKey: o.key, positionId: pid });
              }}
              onDeselectPosition={() => {
                setEditingPositionId(null);
                closePanel();
              }}
              editingPositionId={editingPositionId}
              onEditStart={setEditingPositionId}
              onEditEnd={() => setEditingPositionId(null)}
              onChipRef={(pid, el) => {
                if (el) chipRefs.current.set(pid, el);
                else chipRefs.current.delete(pid);
              }}
              onNameRef={(pid, el) => {
                if (el) nameRefs.current.set(pid, el);
                else nameRefs.current.delete(pid);
              }}
              onDimRef={(pid, field, el) => {
                if (el) dimRefs.current.set(`${pid}:${field}`, el);
                else dimRefs.current.delete(`${pid}:${field}`);
              }}
            />
          ))}
          {erp && (
            <UnplaceableList
              orders={orders}
              armed={armed}
              onArm={(a) => setArmed(a)}
              onRemove={removePosition}
            />
          )}
        </div>
        {wide && (
          // `id` (review finding 3, final wave): stable target for the chip's `aria-controls`
          // (PositionRow.tsx) so assistive tech can relate the two, even though the panel sits after
          // the whole order list in DOM order. `<aside>` names the landmark; `w-80` replaces the
          // arbitrary `xl:w-[20rem]` with the equivalent step already on the scale (design-system.md).
          // `aria-label` (LKWkalk-bab): `<aside>` — это landmark complementary, и без имени он
          // объявлен, но не назван. Имя то же, что у узкого drawer'а ниже: для пользователя это
          // одна и та же панель разбора, просто в двух раскладках.
          <aside
            id={RULES_PANEL_ID}
            aria-label={tt('setup.panel.rules')}
            className="w-full shrink-0 xl:sticky xl:top-4 xl:w-80"
          >
            <RulesPanel
              // Review finding (Task 5, round 2): RulesPanel keeps its own `saveError` state, and this
              // is now a SINGLE persistent instance (unlike the old per-row accordion, which unmounted
              // with the row). Without a `key` tied to the selected row, a failed save on row A would
              // still show "Speichern fehlgeschlagen…" once the user selected row B, though B was never
              // saved. Keying on the selection forces React to remount (and so reset saveError) on
              // every row change, and on entering/leaving the empty state.
              key={selection ? `${selection.orderKey}/${selection.positionId}` : 'empty'}
              position={selectedPosition}
              orderId={selectedOrder?.orderId ?? null}
              index={selectedOrder?.colorIndex ?? 0}
              vehicle={vehicle}
              onChange={(patch) => selection && patchPosition(selection.orderKey, selection.positionId, patch)}
              onSaveArticle={() => (selectedPosition ? saveArticle(selectedPosition) : Promise.resolve(undefined))}
              editing={!!selection && editingPositionId === selection.positionId}
              // Крестик есть и в широком режиме (финальное ревью, I2): без него из разбора правил
              // нельзя было вернуться к сводке загрузки и списку предупреждений — а «Рассчитать» с
              // ошибкой сам выбирает строку, так что попасть в панель можно было и не желая того.
              onClose={selectedPosition ? closePanel : undefined}
              summary={summary}
              messages={messages}
              onGoTo={goTo}
              summaryRef={summaryRef}
            />
          </aside>
        )}
        {/* Ниже порога двух колонок сводка живёт В ПОТОКЕ под списком заказов (финальное ревью, I1).
            Раньше на узком экране её не было вовсе: колонка рендерилась только при `wide`, а drawer —
            только при выбранной строке, и у предупреждений (количество 0, позиция выше кузова, объём
            больше кузова) не оставалось никакой поверхности. Рендерится всегда, а не только при
            пустом выборе: drawer накрывает её сверху, и список не прыгает при открытии-закрытии. */}
        {!wide && (
          <LoadSummary summary={summary} messages={messages} onGoTo={goTo} summaryRef={summaryRef} />
        )}
      </div>

      {/* Drawer mode (Task 6, spec §7): below the two-column threshold the panel opens over the list
          on selection instead of sitting beside it. Esc closes it (via the document-level effect
          above, which fires regardless of where focus is — see that effect's comment for why) and
          focus returns to the chip that opened it (closePanel / the effect's own handler). */}
      {!wide && selectedPosition && (
        // `id` (review finding 3, final wave): lets the chip's `aria-controls` (PositionRow.tsx)
        // point at this panel too, same as the wide `<aside>` above.
        // `aria-modal` removed (review finding 4, final wave): it asserts everything else on the
        // page is inert, but focus is deliberately left wherever it was (the Esc listener on
        // `document` depends on that — see the effect above) and there is no focus trap or `inert`
        // on the list behind it. Keeping the claim without the behavior actively misleads assistive
        // tech; full modality is tracked separately (LKWkalk-tn9).
        <div
          id={RULES_PANEL_ID}
          ref={drawerRef}
          // tabIndex −1: панель не попадает в Tab-порядок, но её можно сфокусировать программно —
          // так «Рассчитать» с ошибкой уводит фокус ВНУТРЬ панели, а не в поле строки за ней (I3).
          tabIndex={-1}
          role="dialog"
          aria-label={tt('setup.panel.rules')}
          className="fixed inset-y-0 right-0 z-30 w-full max-w-sm overflow-y-auto bg-card shadow-pop"
        >
          <RulesPanel
            key={selection ? `${selection.orderKey}/${selection.positionId}` : 'empty'}
            position={selectedPosition}
            orderId={selectedOrder?.orderId ?? null}
            index={selectedOrder?.colorIndex ?? 0}
            vehicle={vehicle}
            onChange={(patch) => selection && patchPosition(selection.orderKey, selection.positionId, patch)}
            onSaveArticle={() => (selectedPosition ? saveArticle(selectedPosition) : Promise.resolve(undefined))}
            editing={!!selection && editingPositionId === selection.positionId}
            onClose={closePanel}
            summary={summary}
            messages={messages}
            onGoTo={goTo}
          />
        </div>
      )}

      {/* Duplicate add-order action below the last order (E10). «Сброс» и «Рассчитать» отсюда
          уехали в липкую шапку (§6): под шестью заказами до них надо было домотать. */}
      {!erpMode && (
        <div className="mt-3 flex justify-center">
          <Button variant="ghost" onClick={addOrder}>+ {tt('setup.addOrder')}</Button>
        </div>
      )}
      {/* Second "Berechnen", next to the plan it produces (Task 7). Not a duplication oversight: it
          used to live exactly here, was moved into the sticky header (§6) because under six orders
          you had to scroll a long way to reach it, and is back now for the opposite reason — the
          header button is off-screen by the time the plan renders below, so pressing it looks like
          nothing happened. The two buttons fix different problems (header = reachable from
          anywhere, this one = adjacent to the result) and call the SAME handleCalculate; removing
          either one reintroduces the complaint the other was added to fix. `variant="primary"`
          matches the header button — both are primary by the owner's explicit call, not "the real
          one plus a secondary echo". */}
      <div className="mt-3 flex flex-col items-center gap-2">
        <Button
          variant="primary"
          onClick={handleCalculate}
          ariaDisabled={calcBlocked || undefined}
          ariaDescribedBy={calcBlocked ? CALC_BLOCKED_ID : undefined}
        >
          {tt('action.calculate')}
        </Button>
        {calcBlocked && (
          <div id={CALC_BLOCKED_ID} data-testid="calc-blocked" className="max-w-prose text-center text-caption text-warning">
            {gaps.length > 0 ? (
              <>
                <p className="font-semibold">
                  {gaps.length === 1 ? tt('setup.blockedOne') : fillTemplate(tt('setup.blocked'), { n: gaps.length })}
                </p>
                <ul>
                  {gaps.map((g) => (
                    <li key={g.positionId}>
                      {fillTemplate(tt('setup.blockedItem'), {
                        name: g.name.trim() || fillTemplate(tt('setup.blockedUnnamed'), { n: g.ordinal }),
                        fields: g.missing.map((f) => tt(`field.${f}`)).join(', '),
                      })}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="font-semibold">{tt('setup.blockedEmpty')}</p>
            )}
          </div>
        )}
      </div>
      {/* Live region for the result (Task 7): proximity to the plan only helps a sighted user — a
          keyboard/screen-reader press is otherwise silent, since the plan updates further down the
          DOM with no announcement of its own. `role="status"` mirrors the precedent already used for
          the header's error count (SetupHeader.tsx): polite, does not interrupt, read after whatever
          the user was doing. Filled from the actual summary in handleCalculate — never a hardcoded
          sentence — and left empty here (not e.g. "0 Positionen") so a screen reader says nothing
          before the first real calculation instead of announcing a false result.

          `key={lastResult?.seq ?? 0}` (финальное ревью, находка 7): recalculating with unchanged
          counts produces text identical to last time, and React skips the DOM text-node commit
          for value-equal strings — silently, with no re-announcement. Keying on the monotonically
          increasing `seq` forces React to unmount and remount this paragraph on every successful
          calculation, so there is always a fresh text node for the live region to pick up, even
          when its content reads the same as before. */}
      <p
        role="status"
        key={lastResult?.seq ?? 0}
        data-testid="calc-announce"
        className="mt-2 text-center text-caption text-muted"
      >
        {lastResult?.text ?? ''}
      </p>
      </main>
      {/* План (LadeplanScreen/EmptyPlan) — внутри той же обёртки, что и липкая шапка (9tq). */}
      {children}
    </div>
  );
}
