import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { i18n } from '@lingui/core';
import { messages as viewsEn } from '../../locales/views/en.po';
import { messages as viewsEs } from '../../locales/views/es.po';
import { TYPE } from '../../constants/tokens.js';
import IntervalProgress from '../IntervalProgress.jsx';

// Progress within an interval (#881 addendum, AB1-AB6), at the component.
describe('IntervalProgress', () => {
  it('shows time done of the planned length, time left and a bar', () => {
    render(<IntervalProgress kind="work" unit="s" done={28} length={1200} />);
    expect(screen.getByText('0:28 of 20:00')).toBeInTheDocument();
    expect(screen.getByText('19:32 left')).toBeInTheDocument();
    const bar = screen.getByRole('progressbar', { name: 'Interval progress' });
    expect(Number(bar.getAttribute('aria-valuenow'))).toBeCloseTo(2.3, 1);
    expect(bar).toHaveAttribute('aria-valuemin', '0');
    expect(bar).toHaveAttribute('aria-valuemax', '100');
  });

  it('keeps done and left adding up to the length on a part second', () => {
    render(<IntervalProgress kind="work" unit="s" done={28.6} length={1200} />);
    expect(screen.getByText('0:28 of 20:00')).toBeInTheDocument();
    expect(screen.getByText('19:32 left')).toBeInTheDocument();
  });

  it('shows metres done of the planned length, metres left and a bar', () => {
    render(<IntervalProgress kind="work" unit="m" done={312} length={1000} />);
    expect(screen.getByText('312 of 1,000 m')).toBeInTheDocument();
    expect(screen.getByText('688 m left')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '31.2'
    );
    expect(screen.getByTestId('interval-progress-fill').style.width).toBe(
      '31.2%'
    );
  });

  it('never draws the bar past 100 %', () => {
    render(<IntervalProgress kind="work" unit="m" done={1040} length={1000} />);
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '100'
    );
    expect(screen.getByTestId('interval-progress-fill').style.width).toBe(
      '100%'
    );
    expect(screen.getByText('0 m left')).toBeInTheDocument();
  });

  it('shows only the done figure, with no bar, when there is no planned length', () => {
    const { rerender } = render(
      <IntervalProgress kind="work" unit="s" done={75} length={null} />
    );
    expect(screen.getByTestId('interval-progress-figure')).toHaveTextContent(
      /^1:15$/
    );
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByText(/left/)).not.toBeInTheDocument();
    rerender(<IntervalProgress kind="work" unit="m" done={312} />);
    expect(screen.getByText('312 m')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('counts a rest down, with its own bar', () => {
    render(<IntervalProgress kind="rest" unit="s" done={15} length={60} />);
    expect(screen.getByText('Rest 0:45')).toBeInTheDocument();
    expect(
      screen.getByRole('progressbar', { name: 'Rest progress' })
    ).toHaveAttribute('aria-valuenow', '25');
  });

  it('sets the figure on the watts figure’s type scale, in theme colours', () => {
    render(<IntervalProgress kind="work" unit="s" done={28} length={1200} />);
    const figure = screen.getByTestId('interval-progress-figure');
    expect(figure.style.fontSize).toBe(`${TYPE.display.size}px`);
    expect(figure.style.fontWeight).toBe('700');
    expect(figure.style.color).toBe('var(--color-text-strong)');
    expect(screen.getByTestId('interval-progress-fill').style.background).toBe(
      'var(--color-accent)'
    );
  });

  it('reads in Spanish from the views catalog', () => {
    i18n.load('es', { ...viewsEn, ...viewsEs });
    i18n.activate('es');
    const { rerender } = render(
      <IntervalProgress kind="work" unit="m" done={312} length={1000} />
    );
    expect(screen.getByText('312 de 1,000 m')).toBeInTheDocument();
    expect(screen.getByText('Quedan 688 m')).toBeInTheDocument();
    expect(
      screen.getByRole('progressbar', { name: 'Progreso del intervalo' })
    ).toBeInTheDocument();
    rerender(<IntervalProgress kind="rest" unit="s" done={15} length={60} />);
    expect(screen.getByText('Descanso 0:45')).toBeInTheDocument();
  });
});
