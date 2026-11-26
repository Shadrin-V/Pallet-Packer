# Реестр архитектурных решений (ADR)

По одному файлу на решение: контекст → решение → последствия. Формат — облегчённый
[MADR](https://adr.github.io/madr/). Номер — порядковый, статус — в заголовке.

| №   | Решение                                                            | Статус   |
|-----|-------------------------------------------------------------------|----------|
| 001 | [Headless изоморфный TS-движок, расчёт в браузере](001-headless-ts-engine-in-browser.md) | Принято |
| 002 | [Внутреннее представление размеров — целые миллиметры](002-integer-millimeters.md)       | Принято |
| 003 | [Модель расчёта 2.5D: пол + вертикаль вложения](003-2p5d-computation-model.md)            | Принято |
| 004 | [Упаковка за интерфейсом Packer; MVP — shelf-эвристика](004-packer-interface-shelf-heuristic.md) | Принято |
| 005 | [Основной режим — «Размести заявку» (список)](005-order-fulfillment-mode.md)              | Принято |
| 006 | [i18n de/ru; движок возвращает коды ошибок](006-i18n-de-ru-error-codes.md)                | Принято |
| 007 | [Хранение справочников — браузер + пресеты](007-browser-local-storage.md)                 | Принято |
| 008 | [Интеграция @shadrin-v/engine в Lovable](008-lovable-engine-integration.md)                  | Решено (ADR 010) |
| 009 | [Модель вложения — pairwise (парами)](009-pairwise-nesting-model.md)                      | Принято |
| 010 | [Интеграция в Lovable — приватный npm-пакет](010-lovable-private-npm.md)                  | Принято |
| 011 | [Группировка по заказам (без LIFO-очередности)](011-order-grouping.md)                    | Принято |
| 012 | [Режимы загрузки (rear/side/combined)](012-loading-modes.md)                              | Принято |
| 013 | [Вращение в MVP: full ≈ yaw в упаковщике](013-rotation-mvp-yaw.md)                        | Принято |
| 014 | [Геометрия вложенных/штабельных колонок (column-aware)](014-nested-column-geometry.md)    | Принято |
| 015 | [Полноценное приложение + интеграция ERPNext (B→A)](015-fullstack-app-erpnext.md)         | Принято |
| 016 | [Ослабление смежности зон заказов (orderGrouping)](016-order-grouping-density-toggle.md)  | Принято |
| 017 | [Плотная напольная эвристика: best-fit + backfill](017-dense-floor-heuristic.md)          | Принято |
| 018 | [Доступ погрузчика как ограничение ориентации (forkAccess)](018-fork-access-orientation.md) | Принято |
| 019 | [Ручная правка раскладки: операции в ядре, причина отказа в контракте](019-manual-layout-editing-api.md) | Принято |
| 020 | [Магнит постановки: поиск места в ядре, строгие операции остаются строгими](020-magnet-drop-resolution.md) | Принято |
| 021 | [Групповые правки раскладки: жёсткий перенос и групповой магнит](021-group-layout-edits.md) | Принято |
| 022 | [Имя артикула в провенансе ERPNext; два паттерна подтверждения](022-article-name-provenance-and-confirm-patterns.md) | Принято |
| 023 | [Continuous deployment из ветки `main`](023-continuous-deploy-from-main.md)                             | Принято |
| 024 | [Прижать к упору: запрос `resolveSlide`, а не флаг у `moveStacks`](024-slide-to-stop.md)  | Принято |
| 025 | [Две фирменные палитры: `forest` и `warm`](025-two-brand-palettes.md)                    | Принято |
| 026 | [Транспорт с несколькими отсеками: интервалы на общей оси](026-multi-compartment-vehicle.md) | Принято |
| 027 | [Встройка в ERP готовым артефактом; палитра хоста; черновик по учётке](027-erp-embedded-artifact.md) | Принято |
| 028 | [Шаг вложения проверяется по `state`, а не по `nestable`](028-nesting-step-keyed-on-state.md) | Принято |
