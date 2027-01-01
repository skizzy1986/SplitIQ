import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import SessionExitBar from '../SessionExitBar.jsx';

describe('SessionExitBar save interlock', () => {
  it('blocks Back while saving and enables it when settled', () => {
    const exit = vi.fn();
    const { rerender } = render(
      <SessionExitBar onExit={exit} exitDisabled exitDisabledReason="Saving" />
    );
    expect(
      screen.getByRole('button', { name: /Back to Train/ })
    ).toBeDisabled();
    rerender(<SessionExitBar onExit={exit} />);
    fireEvent.click(screen.getByRole('button', { name: /Back to Train/ }));
    expect(exit).toHaveBeenCalledOnce();
  });

  it('keeps Stay first and disables confirmed Leave while saving', () => {
    const exit = vi.fn();
    const { rerender } = render(
      <SessionExitBar onExit={exit} confirm="Leave?" />
    );
    fireEvent.click(screen.getByRole('button', { name: /Back to Train/ }));
    rerender(<SessionExitBar onExit={exit} confirm="Leave?" exitDisabled />);
    expect(screen.getAllByRole('button')[0]).toHaveTextContent('Stay');
    expect(screen.getByRole('button', { name: 'Leave' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Stay' }));
    expect(exit).not.toHaveBeenCalled();
  });
});
