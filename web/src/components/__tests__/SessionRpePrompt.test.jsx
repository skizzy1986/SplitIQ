import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { i18n } from '@lingui/core';

const rpcMock = vi.fn();
vi.mock('../../supabaseClient.js', () => ({
  supabase: { rpc: (...a) => rpcMock(...a) },
}));
vi.mock('../../utils/sentry.js', () => ({ captureError: vi.fn() }));

import { RPE_COPY } from '../../constants/rpeCopy.js';
import { SRPE_GUIDE } from '../../constants/trainingConfig.js';
import { SRPE_GUIDE_MESSAGES } from '../../constants/srpeGuideMessages.js';
import SessionRpePrompt from '../SessionRpePrompt.jsx';

const copy = RPE_COPY.en;
const answer = (status) => ({ data: { status }, error: null });

function renderPrompt(props = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const onDone = vi.fn();
  const onCancel = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <SessionRpePrompt
        session={{ id: 31 }}
        onDone={onDone}
        onCancel={onCancel}
        {...props}
      />
    </QueryClientProvider>
  );
  return { onDone, onCancel };
}

const save = () => screen.getByRole('button', { name: copy.save });
const pick = (n) =>
  fireEvent.click(screen.getByRole('radio', { name: `Effort ${n}` }));
const hr = () => screen.getByLabelText(copy.hrLabel);

beforeEach(() => {
  rpcMock.mockReset();
  rpcMock.mockResolvedValue(answer('saved'));
});

describe('SessionRpePrompt (#819 S6)', () => {
  it('starts with nothing picked, an empty heart rate and Save disabled', () => {
    renderPrompt();
    expect(screen.getAllByRole('radio').some((r) => r.checked)).toBe(false);
    expect(hr()).toHaveValue(null);
    expect(save()).toBeDisabled();
    expect(hr()).toHaveAttribute('min', '30');
    expect(hr()).toHaveAttribute('max', '230');
  });

  it('shows the five talk-test anchors beside the scale', () => {
    renderPrompt();
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(items.map((li) => li.textContent)).toEqual(
      SRPE_GUIDE.map(
        (g) =>
          `${g.range.replace('-', '–')} · ${i18n._(SRPE_GUIDE_MESSAGES[g.range].anchor)}`
      )
    );
    pick(8);
    expect(screen.getAllByRole('listitem')[3].style.fontWeight).toBe('700');
  });

  it('enables Save once a value is picked and saves it with no heart rate', async () => {
    const { onDone } = renderPrompt();
    pick(6);
    expect(save()).toBeEnabled();
    fireEvent.click(save());
    await waitFor(() => expect(onDone).toHaveBeenCalledWith({ ok: true }));
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith('rate_my_session', {
      p_id: 31,
      p_srpe: 6,
      p_avg_hr: null,
    });
  });

  it('sends an optional average heart rate', async () => {
    const { onDone } = renderPrompt();
    pick(4);
    fireEvent.change(hr(), { target: { value: '148' } });
    fireEvent.click(save());
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(rpcMock.mock.calls[0][1].p_avg_hr).toBe(148);
  });

  it('refuses a heart rate outside 30 to 230 without calling', async () => {
    const { onDone } = renderPrompt();
    pick(4);
    fireEvent.change(hr(), { target: { value: '255' } });
    fireEvent.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.hrInvalid);
    expect(rpcMock).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('ignores a form submit (Enter) with nothing picked, and while saving', async () => {
    const settle = () => new Promise((r) => setTimeout(r, 20));
    let finish;
    const { onDone } = renderPrompt();
    const form = screen.getByRole('form', { name: copy.promptTitle });
    fireEvent.submit(form);
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(rpcMock).not.toHaveBeenCalled();
    rpcMock.mockReturnValue(new Promise((r) => (finish = r)));
    pick(2);
    fireEvent.submit(form);
    await screen.findByRole('button', { name: copy.saving });
    fireEvent.submit(form);
    await settle();
    expect(rpcMock).toHaveBeenCalledTimes(1);
    finish(answer('saved'));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  });

  it('"Not now" writes nothing', () => {
    const { onCancel } = renderPrompt();
    pick(8);
    fireEvent.click(screen.getByRole('button', { name: copy.notNow }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('keeps the imported heart rate on a Strava-linked session and says so', async () => {
    rpcMock
      .mockResolvedValueOnce(answer('linked'))
      .mockResolvedValueOnce(answer('saved'));
    const { onDone } = renderPrompt();
    pick(5);
    fireEvent.change(hr(), { target: { value: '150' } });
    fireEvent.click(save());
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith({ ok: true, hrKept: true })
    );
    expect(rpcMock).toHaveBeenCalledTimes(2);
  });

  it.each(['not_found', 'not_completed'])(
    "says it could not save on '%s' and stays open",
    async (status) => {
      rpcMock.mockResolvedValue(answer(status));
      const { onDone } = renderPrompt();
      pick(3);
      fireEvent.click(save());
      expect(await screen.findByRole('alert')).toHaveTextContent(copy.gone);
      expect(onDone).not.toHaveBeenCalled();
    }
  );

  it('says to try again, and leaves nothing unhandled, when the call rejects', async () => {
    rpcMock.mockRejectedValue(new Error('network down'));
    const { onDone } = renderPrompt();
    pick(3);
    fireEvent.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.error);
    expect(onDone).not.toHaveBeenCalled();
    expect(save()).toBeEnabled();
  });

  it('says to try again on an error', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { code: 'X' } });
    renderPrompt();
    pick(3);
    fireEvent.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.error);
  });

  it('shows "Saving…" and stays disabled while the call is out, one call per tap', async () => {
    let finish;
    rpcMock.mockReturnValue(new Promise((r) => (finish = r)));
    const { onDone } = renderPrompt();
    pick(7);
    fireEvent.click(save());
    const busy = await screen.findByRole('button', { name: copy.saving });
    expect(busy).toBeDisabled();
    fireEvent.click(busy);
    expect(rpcMock).toHaveBeenCalledTimes(1);
    finish(answer('saved'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it('speaks Spanish when the locale is Spanish', () => {
    i18n.loadAndActivate({ locale: 'es-CO', messages: {} });
    try {
      renderPrompt();
      expect(screen.getByText(RPE_COPY.es.promptTitle)).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: RPE_COPY.es.notNow })
      ).toBeInTheDocument();
    } finally {
      act(() => i18n.activate('en'));
    }
  });
});
