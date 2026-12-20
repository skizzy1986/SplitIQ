import { describe, expect, it, vi } from 'vitest';
import { i18n } from '@lingui/core';
import { I18nProvider } from '@lingui/react';
import { messages as viewsEs } from '../../locales/views/es.po';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PM5SendPanel from '../PM5SendPanel.jsx';
import { programKey } from '../../services/csafe/workoutProgram.js';

const plan = {
  type: 'int',
  ints: [{ work: 1000, unit: 'm', rest: 0, watts: 200, rate: 22 }],
};
const props = (overrides = {}) => ({
  send: vi.fn(),
  isSent: () => false,
  hasSent: false,
  blocked: null,
  ...overrides,
});

describe('PM5SendPanel', () => {
  it('hides absent or empty interval plans', () => {
    const { container, rerender } = render(
      <PM5SendPanel workout={null} pm5Send={props()} />
    );
    expect(container).toBeEmptyDOMElement();
    rerender(
      <PM5SendPanel workout={{ type: 'int', ints: [] }} pm5Send={props()} />
    );
    expect(container).toBeEmptyDOMElement();
  });
  it('shows progress and reflects edits during a send', async () => {
    let resolve;
    const send = vi.fn((workout, { onProgress }) => {
      onProgress({ interval: 1, intervals: 1 });
      return new Promise((done) => {
        resolve = done;
      });
    });
    const initial = props({ send });
    const { rerender } = render(
      <PM5SendPanel workout={plan} pm5Send={initial} />
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send to PM5' }));
    expect(
      screen.getByText(/Sending to the PM5: interval 1 of 1/)
    ).toBeInTheDocument();
    expect(screen.getByRole('button')).toBeDisabled();
    const edited = { ...plan, ints: [{ ...plan.ints[0], watts: 220 }] };
    rerender(
      <PM5SendPanel workout={edited} pm5Send={props({ send, hasSent: true })} />
    );
    resolve({ ok: true });
    await waitFor(() =>
      expect(
        screen.getByText(/changed the plan after sending/)
      ).toBeInTheDocument()
    );
    expect(screen.getByRole('button', { name: 'Send again' })).toBeEnabled();
  });
  it('clears a blocked running message when the state settles', () => {
    const { rerender } = render(
      <PM5SendPanel
        workout={plan}
        pm5Send={props({ blocked: 'workout-running', state: 3 })}
      />
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'workout-running · state 3'
    );
    expect(screen.getByRole('button')).toBeDisabled();
    rerender(<PM5SendPanel workout={plan} pm5Send={props({ state: 0 })} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button')).toBeEnabled();
  });
  it('shows a retryable failure and an unambiguous confirm code', async () => {
    const send = vi.fn().mockResolvedValue({
      ok: false,
      step: 'confirm',
      code: 'reply-timeout',
      retryable: true,
      frame: 11,
      frames: 10,
    });
    render(<PM5SendPanel workout={plan} pm5Send={props({ send })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Send to PM5' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Code: reply-timeout'
    );
    expect(screen.getByRole('alert')).not.toHaveTextContent('11/10');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });
});

it('renders the send action in Spanish', () => {
  i18n.load('es', viewsEs);
  act(() => i18n.activate('es'));
  try {
    render(
      <I18nProvider i18n={i18n}>
        <PM5SendPanel workout={plan} pm5Send={props()} />
      </I18nProvider>
    );
    expect(
      screen.getByRole('button', { name: 'Enviar al PM5' })
    ).toBeInTheDocument();
  } finally {
    act(() => i18n.activate('en'));
  }
});

it('retains a partial-send failure when the plan changes in flight', async () => {
  let resolve;
  const send = vi.fn(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  const pm5Send = props({ send });
  const { rerender } = render(
    <PM5SendPanel workout={plan} pm5Send={pm5Send} />
  );
  await userEvent.click(screen.getByRole('button', { name: 'Send to PM5' }));
  rerender(
    <PM5SendPanel
      workout={{ ...plan, ints: [{ ...plan.ints[0], watts: 220 }] }}
      pm5Send={pm5Send}
    />
  );
  resolve({
    ok: false,
    step: 'write-program',
    code: 'reply-timeout',
    retryable: true,
    interval: 1,
    intervals: 1,
  });
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'may hold part of the workout'
  );
});

it('offers a fresh send after a query-only running refusal', async () => {
  const send = vi.fn().mockResolvedValue({
    ok: false,
    step: 'check-state',
    code: 'workout-running',
    retryable: false,
    state: 2,
  });
  render(<PM5SendPanel workout={plan} pm5Send={props({ send, state: 0 })} />);
  await userEvent.click(screen.getByRole('button', { name: 'Send to PM5' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'workout-running · state 2'
  );
  expect(screen.getByRole('button', { name: 'Send to PM5' })).toBeEnabled();
});

it.each([
  ['validate', 'invalid-workout', false, /outside what the PM5 accepts/],
  ['open-control', 'no-control-service', false, /control channel/],
  ['subscribe-replies', 'subscribe-failed', true, /control channel/],
  ['check-state', 'pm5-finishing', true, /finishing the last piece/],
  ['check-state', 'unknown-state', true, /Couldn't check the PM5/],
  ['check-state', 'reply-timeout', true, /Couldn't check the PM5/],
  ['write-program', 'rejected', true, /Sending stopped at interval/],
  ['write-program', 'state-changed', false, /started a piece while sending/],
  ['start-workout', 'write-timeout', true, /didn't confirm it/],
  ['confirm', 'reply-timeout', true, /didn't confirm it/],
  ['write-program', 'callback-failed', false, /Couldn't check the PM5/],
  ['internal', 'internal-error', false, /Couldn't check the PM5/],
])(
  'shows failure %s / %s with recovery',
  async (step, code, retryable, message) => {
    const send = vi.fn().mockResolvedValue({
      ok: false,
      step,
      code,
      retryable,
      interval: 1,
      intervals: 1,
    });
    render(<PM5SendPanel workout={plan} pm5Send={props({ send })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Send to PM5' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('alert')).toHaveTextContent(`Code: ${code}`);
    expect(screen.getByText(/Or row without sending/)).toBeInTheDocument();
    expect(!!screen.queryByRole('button', { name: 'Try again' })).toBe(
      retryable
    );
  }
);

it('renders the running state code in Spanish', () => {
  i18n.load('es', viewsEs);
  act(() => i18n.activate('es'));
  try {
    render(
      <I18nProvider i18n={i18n}>
        <PM5SendPanel
          workout={plan}
          pm5Send={props({ blocked: 'workout-running', state: 2 })}
        />
      </I18nProvider>
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Código: workout-running · state 2'
    );
  } finally {
    act(() => i18n.activate('en'));
  }
});

it('clears a state-changed refusal when the live PM5 state changes', async () => {
  const send = vi.fn().mockResolvedValue({
    ok: false,
    step: 'write-program',
    code: 'state-changed',
    retryable: false,
  });
  const { rerender } = render(
    <PM5SendPanel workout={plan} pm5Send={props({ send, state: 0 })} />
  );
  await userEvent.click(screen.getByRole('button', { name: 'Send to PM5' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'started a piece while sending'
  );
  rerender(<PM5SendPanel workout={plan} pm5Send={props({ send, state: 1 })} />);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Send to PM5' })).toBeEnabled();
});

it.each(['time', 'dist', 'just-row'])(
  'hides a non-interval %s plan',
  (type) => {
    const { container } = render(
      <PM5SendPanel workout={{ ...plan, type }} pm5Send={props()} />
    );
    expect(container).toBeEmptyDOMElement();
  }
);

it('disables sending an invalid plan', async () => {
  const send = vi.fn();
  const invalid = { ...plan, ints: [{ ...plan.ints[0], work: 50 }] };
  render(<PM5SendPanel workout={invalid} pm5Send={props({ send })} />);
  expect(screen.getByRole('button', { name: 'Send to PM5' })).toBeDisabled();
  expect(screen.getByText(/Or row without sending/)).toBeInTheDocument();
  expect(send).not.toHaveBeenCalled();
});

it.each(['connecting', 'sending', 'simulated'])(
  'disables sending while blocked by %s',
  (blocked) => {
    render(<PM5SendPanel workout={plan} pm5Send={props({ blocked })} />);
    expect(screen.getByRole('button', { name: 'Send to PM5' })).toBeDisabled();
    if (blocked === 'simulated')
      expect(screen.getByText('Sending needs a real PM5.')).toBeInTheDocument();
    expect(screen.getByText(/Or row without sending/)).toBeInTheDocument();
  }
);

it('keeps sent after a rate edit and shows changed after a length edit', () => {
  const key = programKey(plan);
  expect(key).not.toBeNull();
  const pm5Send = props({
    hasSent: true,
    isSent: (workout) => programKey(workout) === key,
  });
  const { rerender } = render(
    <PM5SendPanel workout={plan} pm5Send={pm5Send} />
  );
  expect(screen.getByText(/Sent to the PM5/)).toBeInTheDocument();
  const rateEdit = { ...plan, ints: [{ ...plan.ints[0], rate: 25 }] };
  rerender(<PM5SendPanel workout={rateEdit} pm5Send={pm5Send} />);
  expect(screen.getByText(/Sent to the PM5/)).toBeInTheDocument();
  expect(screen.queryByText(/changed the plan/)).not.toBeInTheDocument();
  const lengthEdit = { ...plan, ints: [{ ...plan.ints[0], work: 1500 }] };
  rerender(<PM5SendPanel workout={lengthEdit} pm5Send={pm5Send} />);
  expect(
    screen.getByText(/changed the plan after sending/)
  ).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Send again' })).toBeEnabled();
  expect(screen.getByText(/Or row without sending/)).toBeInTheDocument();
});

it('offers a fresh send after state-changed even if the stream stays idle', async () => {
  const send = vi.fn().mockResolvedValue({
    ok: false,
    step: 'confirm',
    code: 'state-changed',
    retryable: false,
  });
  render(<PM5SendPanel workout={plan} pm5Send={props({ send, state: 0 })} />);
  await userEvent.click(screen.getByRole('button', { name: 'Send to PM5' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The PM5 started a piece while sending. Check the PM5 screen. SplitIQ keeps recording.'
  );
  expect(
    screen.queryByRole('button', { name: 'Try again' })
  ).not.toBeInTheDocument();
  expect(screen.getByText(/Or row without sending/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Send to PM5' })).toBeEnabled();
});
