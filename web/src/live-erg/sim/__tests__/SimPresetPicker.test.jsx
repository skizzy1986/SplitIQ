import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '../../../i18n/views.js';

vi.mock('../../../supabaseClient.js', () => ({ supabase: {} }));

// Counts loads of the lazy sim chunk, so "not requested" is checked, not assumed.
const chunk = vi.hoisted(() => ({ loads: 0 }));
vi.mock('../SimPresetPicker.jsx', async (importOriginal) => {
  chunk.loads += 1;
  return importOriginal();
});

import { LiveErgPlannerView } from '../../LiveErgSession.jsx';
import { LIVE_ERG_WORKOUT_KEY } from '../../liveErgFlag.js';
import { SIM_FLAG_KEY, simAvailable } from '../simFlag.js';
import { SIM_PRESETS } from '../simPresets.js';

function memory(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Simulate (no PM5) on the planner', () => {
  // First, so the chunk counter has not been touched by any other test.
  it('is not rendered, and its chunk not requested, with the switch off in a production build', async () => {
    vi.stubEnv('DEV', false);
    render(<LiveErgPlannerView storage={memory()} onSimulate={vi.fn()} />);
    await act(async () => {});
    expect(screen.getByTestId('live-erg-planner')).toBeInTheDocument();
    expect(screen.queryByTestId('sim-presets')).toBeNull();
    expect(chunk.loads).toBe(0);
  });

  it('lists P1 to P5, each badged Simulated, with the Labs switch on', async () => {
    vi.stubEnv('DEV', false);
    const storage = memory({ [SIM_FLAG_KEY]: 'on' });
    render(<LiveErgPlannerView storage={storage} onSimulate={vi.fn()} />);
    const list = await screen.findByTestId('sim-presets');
    expect(chunk.loads).toBe(1);
    expect(list.querySelectorAll('[data-preset]')).toHaveLength(5);
    expect(screen.getAllByTestId('sim-badge')).toHaveLength(5);
    for (const badge of screen.getAllByTestId('sim-badge')) {
      expect(badge).toHaveTextContent('Simulated');
    }
    expect(
      screen.getByRole('heading', { name: 'Simulate (no PM5)' })
    ).toBeVisible();
  });

  it('is always there under vite dev', async () => {
    vi.stubEnv('DEV', true);
    render(<LiveErgPlannerView storage={memory()} onSimulate={vi.fn()} />);
    expect(await screen.findByTestId('sim-presets')).toBeVisible();
  });

  it('is not offered where the planner has no simulated connect', async () => {
    vi.stubEnv('DEV', true);
    render(<LiveErgPlannerView storage={memory()} />);
    await act(async () => {});
    expect(screen.queryByTestId('sim-presets')).toBeNull();
  });

  it('one tap saves the preset’s plan, then asks for a simulated connect', async () => {
    vi.stubEnv('DEV', true);
    const user = userEvent.setup();
    const storage = memory();
    const onSimulate = vi.fn();
    render(<LiveErgPlannerView storage={storage} onSimulate={onSimulate} />);
    await user.click(
      await screen.findByRole('button', { name: /3 × 1,000 m, 2:00 rest/ })
    );
    expect(JSON.parse(storage.getItem(LIVE_ERG_WORKOUT_KEY))).toEqual(
      SIM_PRESETS[0].plan
    );
    expect(onSimulate).toHaveBeenCalledTimes(1);
    expect(onSimulate).toHaveBeenCalledWith(SIM_PRESETS[0]);
  });

  it('P2 keeps the plan already saved and still connects', async () => {
    vi.stubEnv('DEV', true);
    const user = userEvent.setup();
    const saved = JSON.stringify(SIM_PRESETS[2].plan);
    const storage = memory({ [LIVE_ERG_WORKOUT_KEY]: saved });
    const onSimulate = vi.fn();
    render(<LiveErgPlannerView storage={storage} onSimulate={onSimulate} />);
    await user.click(
      await screen.findByRole('button', { name: /Just Row, 15 s pause/ })
    );
    expect(storage.getItem(LIVE_ERG_WORKOUT_KEY)).toBe(saved);
    expect(onSimulate).toHaveBeenCalledWith(SIM_PRESETS[1]);
  });
});

describe('simFlag', () => {
  it('is off by default and on only under its own key', () => {
    expect(simAvailable(memory(), false)).toBe(false);
    expect(simAvailable(memory({ [SIM_FLAG_KEY]: 'on' }), false)).toBe(true);
    expect(simAvailable(memory({ 'splitiq.liveErg': 'v10' }), false)).toBe(
      false
    );
    expect(simAvailable(memory(), true)).toBe(true);
  });
});
