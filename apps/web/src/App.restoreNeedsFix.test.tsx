import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Load } from '@shadrin-v/engine';
import { App } from './App';

// Сохранённый ранее план, который текущий движок отвергает: «verschachtelt» без валидного шага
// вложения (контракт 0.20.0, ADR 028). Открытие страницы не вправе его удалять.
const incompatible: Load = {
  vehicle: { id: 'v', name: 'LKW Standard', length: 13600, width: 2450, height: 2700 },
  cargo: [
    { id: 'p1', name: 'Box', length: 1200, width: 800, height: 144, quantity: 2, rotation: 'none', stacking: { stackable: true }, nesting: { nestable: false }, state: 'verschachtelt' },
  ],
};
const KEYS = {
  load: JSON.stringify(incompatible),
  orderColors: JSON.stringify({ A: 1 }),
  planContext: JSON.stringify({ trip: { tripId: 'LKW-1', loadingDate: '2026-11-24' }, orders: {}, items: {}, positionOrder: [], unplaceable: [] }),
  // Валидный черновик «Настройки»: SetupScreen пишет его же обратно, значит побайтно прежним.
  setup: JSON.stringify({"vehicle":{"id":"lkw-standard","name":"LKW Standard","length":13600,"width":2450,"height":2450},"orders":[{"key":"k1","orderId":"SO-1","colorIndex":0,"positions":[{"id":"q1","name":"","length":"","width":"","height":"","quantity":1,"state":"entschachtelt","rotation":"yawOnly","forkAxis":"length","nestStepPairwise":"","nestStepSequential":"","nestingMode":"pairwise","maxNested":"","allowUnpairedTop":false,"maxTiers":""}]}]}),
};
const seed = () => {
  for (const [k, v] of Object.entries(KEYS)) localStorage.setItem(`ladungsplaner.${k}`, v);
};
const snapshot = () => Object.fromEntries(Object.keys(KEYS).map((k) => [k, localStorage.getItem(`ladungsplaner.${k}`)]));

beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

describe('несовместимый сохранённый план не удаляется при открытии', () => {
  it('показывает подсказку вместо пустого плана; все четыре ключа побайтно прежние', () => {
    seed();
    render(<App />);
    expect(screen.getByTestId('plan-needs-fix')).toBeInTheDocument();
    expect(screen.queryByTestId('empty-plan')).toBeNull();
    expect(screen.getByRole('link', { name: 'Zur Eingabe' })).toHaveAttribute('href', '#lp-setup');
    expect(document.getElementById('lp-setup')).not.toBeNull();
    expect(snapshot()).toEqual(KEYS);
  });

  it('успешный расчёт заменяет Load и убирает подсказку', async () => {
    seed();
    render(<App />);
    fireEvent.change(screen.getAllByLabelText('Länge')[1], { target: { value: '1200' } });
    fireEvent.change(screen.getAllByLabelText('Breite')[1], { target: { value: '800' } });
    fireEvent.change(screen.getAllByLabelText('Höhe')[1], { target: { value: '144' } });
    await userEvent.click(screen.getAllByRole('button', { name: 'Berechnen' })[0]);
    expect(screen.queryByTestId('plan-needs-fix')).toBeNull();
    expect(localStorage.getItem('ladungsplaner.load')).not.toBe(KEYS.load);
    expect(JSON.parse(localStorage.getItem('ladungsplaner.load') ?? '{}').cargo[0].state).not.toBe('verschachtelt');
  });

  it('«Сброс» в состоянии needsFix удаляет load, orderColors, planContext', async () => {
    seed();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<App />);
    await userEvent.click(screen.getAllByRole('button', { name: 'Zurücksetzen' })[0]);
    expect(localStorage.getItem('ladungsplaner.load')).toBeNull();
    expect(localStorage.getItem('ladungsplaner.orderColors')).toBeNull();
    expect(localStorage.getItem('ladungsplaner.planContext')).toBeNull();
    expect(screen.queryByTestId('plan-needs-fix')).toBeNull();
    expect(screen.getByTestId('empty-plan')).toBeInTheDocument();
  });

  it('битый JSON в load — прежнее поведение: empty-plan', () => {
    localStorage.setItem('ladungsplaner.load', '{not json');
    render(<App />);
    expect(screen.getByTestId('empty-plan')).toBeInTheDocument();
    expect(screen.queryByTestId('plan-needs-fix')).toBeNull();
  });

  it('Load парсится, но calculateLayout бросает — needsFix, три ключа плана на месте', () => {
    // vehicle: null — валидный JSON, но движок на нём падает исключением (не errors[]).
    const broken = JSON.stringify({ vehicle: null, cargo: [] });
    localStorage.setItem('ladungsplaner.load', broken);
    localStorage.setItem('ladungsplaner.orderColors', KEYS.orderColors);
    localStorage.setItem('ladungsplaner.planContext', KEYS.planContext);
    render(<App />);
    expect(screen.getByTestId('plan-needs-fix')).toBeInTheDocument();
    expect(localStorage.getItem('ladungsplaner.load')).toBe(broken);
    expect(localStorage.getItem('ladungsplaner.orderColors')).toBe(KEYS.orderColors);
    expect(localStorage.getItem('ladungsplaner.planContext')).toBe(KEYS.planContext);
  });
});
