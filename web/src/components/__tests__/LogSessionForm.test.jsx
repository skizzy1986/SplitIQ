import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { COMPLETED_STATUSES } from '../../constants/sessionStatus.js';
import { RPE_COPY } from '../../constants/rpeCopy.js';

// Mock the supabase client before importing the component under test.
const insertMock = vi.fn();
const getUserMock = vi.fn();

vi.mock('../../supabaseClient.js', () => ({
  supabase: {
    auth: { getUser: (...args) => getUserMock(...args) },
    from: () => ({ insert: (...args) => insertMock(...args) }),
  },
}));

import LogSessionForm from '../LogSessionForm.jsx';

function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function renderWithClient(ui, client) {
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>
  );
}

beforeEach(() => {
  insertMock.mockReset();
  getUserMock.mockReset();
  getUserMock.mockResolvedValue({ data: { user: { id: 'user-123' } } });
  insertMock.mockResolvedValue({ error: null });
});

describe('LogSessionForm', () => {
  it('renders the collapsed trigger button initially', () => {
    renderWithClient(<LogSessionForm />, makeClient());
    expect(screen.getByText(/LOG A STRENGTH SESSION/i)).toBeInTheDocument();
  });

  it('expands the form when the trigger is clicked', () => {
    renderWithClient(<LogSessionForm />, makeClient());
    fireEvent.click(screen.getByText(/LOG A STRENGTH SESSION/i));
    expect(screen.getByText('LOG STRENGTH SESSION')).toBeInTheDocument();
    expect(screen.getByText('SUBMIT SESSION')).toBeInTheDocument();
  });

  it('validates that a label is required before saving', () => {
    renderWithClient(<LogSessionForm />, makeClient());
    fireEvent.click(screen.getByText(/LOG A STRENGTH SESSION/i));
    fireEvent.click(screen.getByText('SUBMIT SESSION'));
    expect(screen.getByText(/Add a session label/i)).toBeInTheDocument();
    expect(insertMock).not.toHaveBeenCalled();
  });

  it('validates that at least one exercise is required', () => {
    renderWithClient(<LogSessionForm />, makeClient());
    fireEvent.click(screen.getByText(/LOG A STRENGTH SESSION/i));
    fireEvent.change(screen.getByPlaceholderText('Lower 2'), {
      target: { value: 'Lower 2' },
    });
    fireEvent.click(screen.getByText('SUBMIT SESSION'));
    expect(screen.getByText(/Add at least one exercise/i)).toBeInTheDocument();
    expect(insertMock).not.toHaveBeenCalled();
  });

  it('inserts a session and invalidates the sessions query on a successful save', async () => {
    const client = makeClient();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    const onSaved = vi.fn();
    renderWithClient(<LogSessionForm onSaved={onSaved} />, client);

    fireEvent.click(screen.getByText(/LOG A STRENGTH SESSION/i));
    fireEvent.change(screen.getByPlaceholderText('Lower 2'), {
      target: { value: 'Lower 2' },
    });
    fireEvent.change(screen.getByPlaceholderText('Exercise name'), {
      target: { value: 'Squat' },
    });
    fireEvent.click(screen.getByText('SUBMIT SESSION'));

    await waitFor(() => expect(insertMock).toHaveBeenCalledTimes(1));
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['sessions'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['erg-sessions'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['tss-history'] });
    expect(onSaved).toHaveBeenCalledTimes(1);

    const row = insertMock.mock.calls[0][0];
    expect(row.type).toBe('Strength');
    expect(row.label).toBe('Lower 2');
    expect(row.user_id).toBe('user-123');
    expect(row.exercises).toEqual([expect.objectContaining({ name: 'Squat' })]);
  });

  // The column is nullable with no default, so omitting status wrote NULL —
  // which is not in COMPLETED_STATUSES. The row showed up in the log and was
  // invisible to CTL/ATL/TSB and to the benchmark matcher. Assert membership of
  // the list the consumers actually gate on, not just the literal: a future
  // edit to either side has to keep them agreeing.
  it('saves a status the load and benchmark consumers count as completed', async () => {
    const client = makeClient();
    renderWithClient(<LogSessionForm />, client);

    fireEvent.click(screen.getByText(/LOG A STRENGTH SESSION/i));
    fireEvent.change(screen.getByPlaceholderText('Lower 2'), {
      target: { value: 'Lower 2' },
    });
    fireEvent.change(screen.getByPlaceholderText('Exercise name'), {
      target: { value: 'Squat' },
    });
    fireEvent.click(screen.getByText('SUBMIT SESSION'));

    await waitFor(() => expect(insertMock).toHaveBeenCalledTimes(1));
    const row = insertMock.mock.calls[0][0];
    expect(row.status).toBe('completed');
    expect(COMPLETED_STATUSES).toContain(row.status);
  });

  it('surfaces an error message and does not invalidate when the insert fails', async () => {
    insertMock.mockResolvedValue({ error: { message: 'db down' } });
    const client = makeClient();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    renderWithClient(<LogSessionForm />, client);

    fireEvent.click(screen.getByText(/LOG A STRENGTH SESSION/i));
    fireEvent.change(screen.getByPlaceholderText('Lower 2'), {
      target: { value: 'Lower 2' },
    });
    fireEvent.change(screen.getByPlaceholderText('Exercise name'), {
      target: { value: 'Squat' },
    });
    fireEvent.click(screen.getByText('SUBMIT SESSION'));

    await screen.findByText(/Save failed: db down/i);
    expect(invalidateSpy).not.toHaveBeenCalled();
  });
  // #819 S6 (H 18 and 19): the shared scale, nothing preselected, and an
  // unrated save stores no rating instead of a made-up 5.
  describe('session RPE (#819 S6)', () => {
    const open = () => {
      fireEvent.click(screen.getByText(/LOG A STRENGTH SESSION/i));
    };
    const fill = () => {
      fireEvent.change(screen.getByPlaceholderText('Lower 2'), {
        target: { value: 'Lower 2' },
      });
      fireEvent.change(screen.getByPlaceholderText('Exercise name'), {
        target: { value: 'Squat' },
      });
    };

    it('uses the shared 1 to 10 scale with nothing picked, and no slider', () => {
      renderWithClient(<LogSessionForm />, makeClient());
      open();
      const radios = screen.getAllByRole('radio');
      expect(radios).toHaveLength(10);
      expect(radios.some((r) => r.checked)).toBe(false);
      expect(screen.queryByRole('slider')).toBeNull();
      expect(document.querySelector('input[type="range"]')).toBeNull();
      expect(screen.getByText(RPE_COPY.en.noLoad)).toBeInTheDocument();
    });

    it('shows no anchor list in the form (guide off); the prompt shows it', () => {
      renderWithClient(<LogSessionForm />, makeClient());
      open();
      expect(screen.queryAllByRole('listitem')).toHaveLength(0);
      fireEvent.click(screen.getByRole('radio', { name: 'Effort 4' }));
      expect(screen.queryAllByRole('listitem')).toHaveLength(0);
      expect(
        screen.getByText(/^4 · easy · talk in sentences \(UT2\)$/)
      ).toBeInTheDocument();
    });

    it('saves an unrated session with srpe null, never 5', async () => {
      renderWithClient(<LogSessionForm />, makeClient());
      open();
      fill();
      fireEvent.click(screen.getByText('SUBMIT SESSION'));
      await waitFor(() => expect(insertMock).toHaveBeenCalledTimes(1));
      const row = insertMock.mock.calls[0][0];
      expect(row).toHaveProperty('srpe', null);
    });

    it('saves the picked value as that integer and shows its anchor', async () => {
      renderWithClient(<LogSessionForm />, makeClient());
      open();
      fill();
      fireEvent.click(screen.getByRole('radio', { name: 'Effort 8' }));
      expect(screen.queryByText(RPE_COPY.en.noLoad)).toBeNull();
      expect(
        screen.getByText(/^8 · hard · few words \(threshold\)$/)
      ).toBeInTheDocument();
      fireEvent.click(screen.getByText('SUBMIT SESSION'));
      await waitFor(() => expect(insertMock).toHaveBeenCalledTimes(1));
      expect(insertMock.mock.calls[0][0].srpe).toBe(8);
    });

    it('returns to unset after a save', async () => {
      renderWithClient(<LogSessionForm />, makeClient());
      open();
      fill();
      fireEvent.click(screen.getByRole('radio', { name: 'Effort 3' }));
      fireEvent.click(screen.getByText('SUBMIT SESSION'));
      await waitFor(() => expect(insertMock).toHaveBeenCalledTimes(1));
      await waitFor(() =>
        expect(screen.getAllByRole('radio').some((r) => r.checked)).toBe(false)
      );
      expect(screen.getByText(RPE_COPY.en.noLoad)).toBeInTheDocument();
    });
  });
});
