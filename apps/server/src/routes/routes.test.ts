import { describe, it, expect } from 'vitest';
import { buildApp } from '../app';
import { openDb } from '../db/schema';

const V = { id: 'v1', name: 'LKW', length: 2000, width: 2000, height: 2000 };

describe('REST routes', () => {
  it('PUT then GET /api/vehicles', async () => {
    const app = buildApp({ db: openDb(':memory:') });
    const put = await app.inject({ method: 'PUT', url: '/api/vehicles', payload: V });
    expect(put.statusCode).toBe(200);
    const res = await app.inject({ method: 'GET', url: '/api/vehicles' });
    expect(res.json()).toEqual([V]);
    await app.close();
  });

  it('POST /api/plans computes the layout via the engine and persists it', async () => {
    const app = buildApp({ db: openDb(':memory:') });
    const load = {
      vehicle: V,
      cargo: [
        {
          id: 'c1',
          name: 'Box',
          length: 1000,
          width: 1000,
          height: 1000,
          quantity: 8,
          rotation: 'none',
          stacking: { stackable: true },
          nesting: { nestable: false },
          state: 'entschachtelt',
        },
      ],
    };
    const res = await app.inject({
      method: 'POST',
      url: '/api/plans',
      payload: { name: 'P', load, erpnextOrderIds: [] },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    // 2×2×2 m hold, 1×1×1 m boxes → exactly 8 placed.
    expect(body.layout.metrics.totalPlaced).toBe(8);
    expect(typeof body.id).toBe('string');

    const got = await app.inject({ method: 'GET', url: `/api/plans/${body.id}` });
    expect(got.statusCode).toBe(200);
    expect(got.json().name).toBe('P');

    const list = await app.inject({ method: 'GET', url: '/api/plans' });
    expect(list.json().map((p: { id: string }) => p.id)).toContain(body.id);
    await app.close();
  });

  // LKWkalk-559: calculateLayout сигнализирует доменную ошибку ЗНАЧЕНИЕМ (layout.errors), а не
  // исключением, и роут это значение не читал — невалидная заявка ложилась в SQLite как обычный
  // план и раздавалась через GET /api/plans/:id. Инвариант «раскладка с ошибками — не план» держит
  // экран (предохранитель App, p3p.16); он обязан держаться и на серверной границе.
  it('POST /api/plans отвергает доменно-невалидный Load и НИЧЕГО не сохраняет (559)', async () => {
    const app = buildApp({ db: openDb(':memory:') });
    // Тело синтаксически валидно — JSON-схема роута его пропускает; отвергает движок: груз
    // 5000 мм не влезает в кузов 2000 мм ни в одной ориентации.
    const load = {
      vehicle: V,
      cargo: [
        {
          id: 'c1',
          name: 'Riesenbox',
          length: 5000,
          width: 5000,
          height: 5000,
          quantity: 1,
          rotation: 'none',
          stacking: { stackable: false },
          nesting: { nestable: false },
          state: 'entschachtelt',
        },
      ],
    };

    const res = await app.inject({
      method: 'POST',
      url: '/api/plans',
      payload: { name: 'P', load, erpnextOrderIds: [] },
    });

    expect(res.statusCode).toBe(400);
    // Отдельный код, не ERR_VALIDATION: кривое тело и невыполнимая заявка — разные сценарии для
    // клиента. details.errors несёт EngineError[] дословно — SPA локализует коды через i18n.
    expect(res.json()).toMatchObject({
      code: 'ERR_INVALID_LOAD',
      details: { errors: [{ code: 'ERR_CARGO_EXCEEDS_VEHICLE', details: { cargoTypeId: 'c1' } }] },
    });
    // Главное: в БД не осталось следа. Без этой проверки роут мог бы сохранить и всё равно ответить
    // 400 — отказ клиенту без отката записи не является выполнением инварианта.
    expect((await app.inject({ method: 'GET', url: '/api/plans' })).json()).toEqual([]);
    await app.close();
  });

  it('POST /api/plans: verschachtelt без шага → 400 ERR_INVALID_LOAD с ERR_INVALID_NESTING (ADR 028)', async () => {
    const app = buildApp({ db: openDb(':memory:') });
    const load = {
      vehicle: V,
      cargo: [
        {
          id: 'c1', name: 'Nested', length: 800, width: 600, height: 500, quantity: 1,
          rotation: 'none', stacking: { stackable: false }, nesting: { nestable: false }, state: 'verschachtelt',
        },
      ],
    };
    const res = await app.inject({ method: 'POST', url: '/api/plans', payload: { name: 'P', load, erpnextOrderIds: [] } });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.code).toBe('ERR_INVALID_LOAD');
    expect(body.details.errors.map((e: { code: string }) => e.code)).toContain('ERR_INVALID_NESTING');
    await app.close();
  });

  it('GET /api/plans/:id returns 404 JSON for a missing plan', async () => {
    const app = buildApp({ db: openDb(':memory:') });
    const res = await app.inject({ method: 'GET', url: '/api/plans/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'ERR_NOT_FOUND' });
    await app.close();
  });

  it('PUT then GET /api/articles searches the catalogue', async () => {
    const app = buildApp({ db: openDb(':memory:') });
    const put = await app.inject({
      method: 'PUT',
      url: '/api/articles/ABB101',
      payload: {
        itemCode: 'ABB101',
        name: 'Einwegpalette',
        length: 800,
        width: 600,
        height: 144,
        nestStepPairwise: 22,
        rules: { state: 'verschachtelt', nestingMode: 'pairwise', rotation: 'yawOnly' },
      },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ itemCode: 'ABB101', source: 'local' });

    const res = await app.inject({ method: 'GET', url: '/api/articles?q=abb' });
    expect(res.statusCode).toBe(200);
    expect(res.json().map((a: { itemCode: string }) => a.itemCode)).toEqual(['ABB101']);
    await app.close();
  });

  it('the path param wins over the body itemCode (no smuggling a different article)', async () => {
    const app = buildApp({ db: openDb(':memory:') });
    await app.inject({
      method: 'PUT',
      url: '/api/articles/REAL',
      payload: { itemCode: 'FAKE', name: 'n', rules: { state: 'entschachtelt', nestingMode: 'pairwise', rotation: 'yawOnly' } },
    });
    const res = await app.inject({ method: 'GET', url: '/api/articles?q=' });
    expect(res.json().map((a: { itemCode: string }) => a.itemCode)).toEqual(['REAL']);
    await app.close();
  });

  it('client cannot set article provenance (source, syncedAt, updatedAt, erpFields) over HTTP', async () => {
    const app = buildApp({ db: openDb(':memory:') });
    const bogusUpdatedAt = '1970-01-01T00:00:00.000Z';
    const bogusSyncedAt = '1999-12-31T23:59:59.999Z';
    // Legitimate payload with hostile server-owned fields mixed in
    const put = await app.inject({
      method: 'PUT',
      url: '/api/articles/HOSTILE',
      payload: {
        itemCode: 'HOSTILE',
        name: 'Malicious Box',
        length: 500,
        width: 400,
        height: 300,
        nestStepPairwise: 10,
        rules: { state: 'verschachtelt', nestingMode: 'pairwise', rotation: 'yawOnly' },
        // Hostile values that client should never be able to set
        source: 'erp',
        syncedAt: bogusSyncedAt,
        updatedAt: bogusUpdatedAt,
        erpFields: ['length', 'width', 'height'],
      },
    });
    expect(put.statusCode).toBe(200);
    const response = put.json();
    // Server owns these four fields; client cannot override them
    expect(response).toMatchObject({ itemCode: 'HOSTILE', source: 'local' });
    expect(response.erpFields).toEqual([]);
    expect(response.syncedAt).toBeUndefined();
    expect(response.updatedAt).not.toBe(bogusUpdatedAt); // Must be current server time, not 1970
    await app.close();
  });

  // LKWkalk-5zy: роуты кастовали req.body без проверки формы — отсутствующие name/rules доходили
  // до слоя БД (или движка) и падали как 500. Кривое тело — ошибка клиента: 400 с конвертом
  // ApiError ({code, details}), как остальные ошибки API.
  describe('runtime-валидация тел запросов (5zy)', () => {
    const badBodies: [string, 'PUT' | 'POST', string, unknown][] = [
      ['пустой объект вместо Vehicle', 'PUT', '/api/vehicles', {}],
      ['Vehicle с нечисловой длиной', 'PUT', '/api/vehicles', { ...V, length: 'long' }],
      ['пустой объект вместо ArticleInput', 'PUT', '/api/articles/A1', {}],
      ['ArticleInput без rules', 'PUT', '/api/articles/A1', { itemCode: 'A1', name: 'Box' }],
      ['пустой объект вместо LoadingPlanInput', 'POST', '/api/plans', {}],
      ['LoadingPlanInput без load.cargo', 'POST', '/api/plans', { name: 'P', load: { vehicle: V }, erpnextOrderIds: [] }],
    ];

    for (const [label, method, url, payload] of badBodies) {
      it(`${method} ${url}: ${label} → 400, не 500`, async () => {
        const app = buildApp({ db: openDb(':memory:') });
        const res = await app.inject({ method, url, payload: payload as object });
        expect(res.statusCode).toBe(400);
        expect(res.json()).toMatchObject({ code: 'ERR_VALIDATION' });
        await app.close();
      });
    }

    it('валидное тело по-прежнему проходит (страховка от чрезмерной строгости схемы)', async () => {
      const app = buildApp({ db: openDb(':memory:') });
      const ok = await app.inject({ method: 'PUT', url: '/api/vehicles', payload: V });
      expect(ok.statusCode).toBe(200);
      await app.close();
    });
  });
});
