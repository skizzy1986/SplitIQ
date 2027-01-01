import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { act, render, screen, fireEvent } from '@testing-library/react';

const mutate = vi.fn();
let mutation;
vi.mock('../../hooks/useConcept2Push.js', () => ({
  useConcept2Push: () => ({ ...mutation, mutate }),
}));

import { i18n } from '@lingui/core';
import { messages as concept2Es } from '../../locales/concept2/es.po';
import { catalogNames } from '../../i18n/locale.js';
import Concept2PushControl from '../Concept2PushControl.jsx';
import { CONCEPT2_LEASE_MS } from '../../constants/concept2.js';

const idle = () => ({
  isPending: false,
  isError: false,
  isSuccess: false,
  data: undefined,
});
const live = (over = {}) => ({
  id: 7,
  isErg: true,
  source: 'bluetooth',
  status: 'logged',
  distance_m: 5000,
  duration: '20:31',
  ...over,
});
const sendButton = () =>
  screen.queryByRole('button', { name: 'Send to Concept2' });

beforeEach(() => {
  mutate.mockReset();
  mutation = idle();
});

describe('Concept2PushControl', () => {
  it('AC2: an eligible session reads Not sent and sends on a tap', () => {
    render(<Concept2PushControl session={live()} push={null} />);
    expect(screen.getByRole('status')).toHaveTextContent('Concept2: Not sent');
    fireEvent.click(sendButton());
    expect(mutate).toHaveBeenCalledWith(7);
  });

  it('AC2: imported history shows nothing', () => {
    const { container } = render(
      <Concept2PushControl session={live({ source: 'portal' })} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('AC3, AC5: a sent session says Sent and offers no button', () => {
    render(
      <Concept2PushControl
        session={live()}
        push={{ session_id: 7, status: 'sent', c2_result_id: 1 }}
      />
    );
    expect(screen.getByRole('status')).toHaveTextContent('Concept2: Sent');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('AC6: a duplicate answer reads Sent at once', () => {
    mutation = {
      ...idle(),
      isSuccess: true,
      data: { status: 'sent', result_id: null, duplicate: true },
    };
    render(<Concept2PushControl session={live()} push={null} />);
    expect(screen.getByRole('status')).toHaveTextContent('Concept2: Sent');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('AC9: disabled while the send is pending', () => {
    mutation = { ...idle(), isPending: true };
    render(<Concept2PushControl session={live()} push={null} />);
    expect(screen.getByRole('status')).toHaveTextContent('Concept2: Sending…');
    expect(sendButton()).toBeDisabled();
    fireEvent.click(sendButton());
    expect(mutate).not.toHaveBeenCalled();
  });

  it('AC9: a live claim on another device is disabled; a stale one offers Retry', () => {
    const recent = new Date(Date.now() - 1000).toISOString();
    const { rerender } = render(
      <Concept2PushControl
        session={live()}
        push={{ status: 'sending', attempt_started_at: recent }}
      />
    );
    expect(sendButton()).toBeDisabled();
    const stale = new Date(Date.now() - CONCEPT2_LEASE_MS - 1000).toISOString();
    rerender(
      <Concept2PushControl
        session={live()}
        push={{ status: 'sending', attempt_started_at: stale }}
      />
    );
    expect(screen.getByRole('status')).toHaveTextContent('Concept2: Failed');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
  });

  it('AC9: a timeout is a retryable failure, never Sent', () => {
    mutation = {
      ...idle(),
      isSuccess: true,
      data: { status: 'failed', reason: 'timeout', retryable: true },
    };
    render(
      <Concept2PushControl
        session={live()}
        push={{ status: 'failed', last_error_code: 'timeout' }}
      />
    );
    expect(screen.getByRole('status')).toHaveTextContent('Concept2: Failed');
    expect(screen.getByText(/did not answer in time/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mutate).toHaveBeenCalledWith(7);
  });

  it('a rejected answer is permanent: no Retry, no "try again"', () => {
    mutation = {
      ...idle(),
      isSuccess: true,
      data: {
        status: 'failed',
        reason: 'rejected',
        retryable: false,
        fields: ['distance'],
      },
    };
    render(<Concept2PushControl session={live()} push={null} />);
    expect(screen.getByRole('status')).toHaveTextContent('Concept2: Failed');
    expect(screen.queryByRole('button')).toBeNull();
    expect(
      screen.getByText(/Concept2 refused this result/)
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/try again|distance/i);
  });

  it('a non-retryable upstream answer is permanent too', () => {
    mutation = {
      ...idle(),
      isSuccess: true,
      data: { status: 'failed', reason: 'upstream', retryable: false },
    };
    render(
      <Concept2PushControl
        session={live()}
        push={{ status: 'failed', last_error_code: 'upstream' }}
      />
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(
      screen.getByText(/Concept2 did not accept this result/)
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/try again/i);
  });

  it('a retryable upstream answer keeps Retry', () => {
    mutation = {
      ...idle(),
      isSuccess: true,
      data: { status: 'failed', reason: 'upstream', retryable: true },
    };
    render(<Concept2PushControl session={live()} push={null} />);
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
    expect(screen.getByText(/Try again later/)).toBeInTheDocument();
  });

  it('a stored rejected row is permanent; a stored upstream row keeps Retry', () => {
    const { rerender } = render(
      <Concept2PushControl
        session={live()}
        push={{ status: 'failed', last_error_code: 'rejected' }}
      />
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(
      screen.getByText(/Concept2 refused this result/)
    ).toBeInTheDocument();
    rerender(
      <Concept2PushControl
        session={live()}
        push={{ status: 'failed', last_error_code: 'upstream' }}
      />
    );
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
  });

  it('AC9: a request that never reached the server says so', () => {
    mutation = { ...idle(), isError: true };
    render(<Concept2PushControl session={live()} push={null} />);
    expect(screen.getByText(/Could not reach SplitIQ/)).toBeInTheDocument();
    expect(sendButton()).toBeEnabled();
  });

  it('AC10: no distance disables the send with the reason', () => {
    render(<Concept2PushControl session={live({ distance_m: 0 })} />);
    expect(sendButton()).toBeDisabled();
    expect(
      screen.getByText('Cannot send: this session has no distance.')
    ).toBeInTheDocument();
  });

  it('AC10: an unreadable duration disables the send with the reason', () => {
    render(<Concept2PushControl session={live({ duration: '60min' })} />);
    expect(sendButton()).toBeDisabled();
    expect(
      screen.getByText("Cannot send: this session's time could not be read.")
    ).toBeInTheDocument();
  });

  it('AC4: a refused date reads plainly and nothing is sent', () => {
    mutation = {
      ...idle(),
      isSuccess: true,
      data: { status: 'refused', reason: 'date_unparseable' },
    };
    render(<Concept2PushControl session={live()} push={null} />);
    expect(screen.getByRole('status')).toHaveTextContent('Concept2: Not sent');
    expect(
      screen.getByText(/date or time of day could not be read/)
    ).toBeInTheDocument();
  });

  it('AC8: reconnect_required leaves it Not sent and points to Settings', () => {
    mutation = {
      ...idle(),
      isSuccess: true,
      data: { status: 'reconnect_required' },
    };
    render(<Concept2PushControl session={live()} push={null} />);
    expect(screen.getByRole('status')).toHaveTextContent('Concept2: Not sent');
    expect(
      screen.getByText('Reconnect Concept2 in Settings.')
    ).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();
  });

  it('AC8: a connection flagged for reconnect disables the send', () => {
    render(<Concept2PushControl session={live()} push={null} needsReconnect />);
    expect(sendButton()).toBeDisabled();
    expect(
      screen.getByText('Reconnect Concept2 in Settings.')
    ).toBeInTheDocument();
  });
});

// Its words are in the lazy concept2 catalog (#1002), registered when the
// control's module loads, so LanguageProvider can hold a Spanish visitor
// until the Spanish arrives.
describe('Concept2PushControl catalog', () => {
  it('registers the concept2 catalog on load', () => {
    expect(catalogNames('dashboard').split(',')).toContain('concept2');
  });

  it('renders in Spanish from that catalog', () => {
    i18n.load('es', concept2Es);
    act(() => i18n.activate('es'));
    render(<Concept2PushControl session={live()} push={null} />);
    expect(
      screen.getByRole('button', { name: 'Enviar a Concept2' })
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('No enviado');
  });
});
