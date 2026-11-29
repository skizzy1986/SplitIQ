import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { i18n } from '@lingui/core';
import { RPE_COPY } from '../../constants/rpeCopy.js';
import { SRPE_GUIDE } from '../../constants/trainingConfig.js';
import { SRPE_GUIDE_MESSAGES } from '../../constants/srpeGuideMessages.js';
import RpeScale from '../RpeScale.jsx';

const copy = RPE_COPY.en;

function Controlled({ onChange = () => {}, ...rest }) {
  const [value, setValue] = useState(null);
  return (
    <RpeScale
      value={value}
      onChange={(n) => {
        setValue(n);
        onChange(n);
      }}
      copy={copy}
      {...rest}
    />
  );
}

describe('RpeScale (#819 S6)', () => {
  it('is one radio group of ten choices, 1 to 10, with none picked', () => {
    render(<Controlled />);
    const group = screen.getByRole('group', { name: copy.scaleLegend });
    expect(group.tagName).toBe('FIELDSET');
    const radios = screen.getAllByRole('radio');
    expect(radios.map((r) => r.value)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
    ]);
    expect(radios.filter((r) => r.checked)).toHaveLength(0);
    expect(new Set(radios.map((r) => r.name)).size).toBe(1);
    expect(screen.getByRole('radio', { name: 'Effort 1' })).toBeInTheDocument();
  });

  it('one tap picks a value and reports it', () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Effort 7' }));
    expect(onChange).toHaveBeenCalledWith(7);
    expect(screen.getByRole('radio', { name: 'Effort 7' })).toBeChecked();
    expect(screen.getAllByRole('radio').filter((r) => r.checked)).toHaveLength(
      1
    );
  });

  it('arrow keys move the choice, as a native radio group does', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    await user.click(screen.getByRole('radio', { name: 'Effort 4' }));
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Effort 5' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Effort 5' })).toHaveFocus();
    expect(onChange).toHaveBeenLastCalledWith(5);
  });

  it('each target is at least 44 px and shows a ring on focus', () => {
    render(<Controlled />);
    const radio = screen.getByRole('radio', { name: 'Effort 3' });
    const box = radio.closest('label');
    expect(parseInt(box.style.minWidth, 10)).toBeGreaterThanOrEqual(44);
    expect(parseInt(box.style.minHeight, 10)).toBeGreaterThanOrEqual(44);
    expect(box.style.boxShadow).toBe('');
    fireEvent.focus(radio);
    expect(box.style.boxShadow).toMatch(/0 0 0 2px/);
    fireEvent.blur(radio);
    expect(box.style.boxShadow).toBe('');
  });

  it('0 is explained as rest and is never a choice', () => {
    render(<Controlled />);
    expect(screen.getByText(copy.zeroNote)).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Effort 0' })).toBeNull();
    expect(screen.getAllByRole('radio').map((r) => r.value)).not.toContain('0');
  });

  it('shows the five talk-test anchors and marks the picked one', () => {
    render(<Controlled />);
    const items = screen.getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual(
      SRPE_GUIDE.map(
        (g) =>
          `${g.range.replace('-', '–')} · ${i18n._(SRPE_GUIDE_MESSAGES[g.range].anchor)}`
      )
    );
    expect(items).toHaveLength(5);
    expect(items.every((li) => li.style.fontWeight === '400')).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Effort 6' }));
    expect(screen.getAllByRole('listitem')[2].style.fontWeight).toBe('700');
  });

  it('guide={false} leaves the anchor list out', () => {
    render(<Controlled guide={false} />);
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  });

  it('colours a picked value the same whatever it is', () => {
    const { rerender } = render(
      <RpeScale value={2} onChange={() => {}} copy={copy} />
    );
    const low = screen.getByRole('radio', { name: 'Effort 2' }).closest('label')
      .style.background;
    rerender(<RpeScale value={9} onChange={() => {}} copy={copy} />);
    const high = screen
      .getByRole('radio', { name: 'Effort 9' })
      .closest('label').style.background;
    expect(low).toBe(high);
  });
});
