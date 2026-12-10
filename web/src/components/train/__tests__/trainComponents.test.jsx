import React, { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({ native: false, testers: true }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => mocks.native },
}));
vi.mock('../../../utils/testersBuild.js', () => ({
  isTestersBuild: () => mocks.testers,
}));

import SportChips from '../SportChips.jsx';
import StartPanel from '../StartPanel.jsx';
import WeekStrip from '../WeekStrip.jsx';
import UpNextList from '../UpNextList.jsx';
import ToolsRow from '../ToolsRow.jsx';
import EmptyPlanCue from '../EmptyPlanCue.jsx';

beforeEach(() => {
  mocks.native = false;
  mocks.testers = true;
});

const OPTIONS = [
  { id: 'erg', label: 'Erg' },
  { id: 'strength', label: 'Strength' },
];

function Chips({ initial = 'erg', onChange = () => {} }) {
  const [value, setValue] = useState(initial);
  return (
    <SportChips
      label="Choose a sport"
      options={OPTIONS}
      value={value}
      onChange={(v) => {
        setValue(v);
        onChange(v);
      }}
    />
  );
}

describe('SportChips', () => {
  it('is a labelled group of two toggle buttons at least 56 px tall', () => {
    render(<Chips />);
    const group = screen.getByRole('group', { name: 'Choose a sport' });
    const chips = within(group).getAllByRole('button');
    expect(chips.map((c) => c.textContent)).toEqual(['Erg✓', 'Strength']);
    for (const c of chips) expect(parseInt(c.style.minHeight, 10)).toBe(56);
  });

  it('tracks the selection in aria-pressed, with a tick and a heavier border', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Chips onChange={onChange} />);
    const erg = screen.getByRole('button', { name: 'Erg' });
    const strength = screen.getByRole('button', { name: 'Strength' });
    expect(erg).toHaveAttribute('aria-pressed', 'true');
    expect(strength).toHaveAttribute('aria-pressed', 'false');
    await user.click(strength);
    expect(onChange).toHaveBeenCalledWith('strength');
    expect(strength).toHaveAttribute('aria-pressed', 'true');
    expect(erg).toHaveAttribute('aria-pressed', 'false');
    // Not colour alone: the tick and the border width move with it.
    expect(strength.textContent).toContain('✓');
    expect(erg.textContent).not.toContain('✓');
    expect(strength.style.border).toMatch(/^2px/);
    expect(erg.style.border).toMatch(/^1px/);
  });
});

const ENTRIES = [
  { mode: 'erg', label: 'Erg session', detail: 'Connect the PM5' },
  { mode: 'plan', label: 'Plan a session', detail: 'No PM5 needed' },
];

describe('StartPanel', () => {
  it('starts each entry with its mode, every button at least 44 px', async () => {
    const user = userEvent.setup();
    const onStart = vi.fn();
    render(<StartPanel entries={ENTRIES} onStart={onStart} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(2);
    for (const b of buttons) expect(parseInt(b.style.minHeight, 10)).toBe(44);
    await user.click(screen.getByRole('button', { name: /Erg session/ }));
    await user.click(screen.getByRole('button', { name: /Plan a session/ }));
    expect(onStart.mock.calls).toEqual([['erg'], ['plan']]);
  });

  it("shows today's planned session, its note and its sample badge above the start", () => {
    render(
      <StartPanel
        planned={{
          id: 1,
          label: 'Steady row 45 min',
          type: 'Z2 Aerobic',
          coach_note: 'Keep it conversational',
          source: 'sample',
        }}
        plannedEyebrow="TODAY · PLANNED"
        entries={ENTRIES.slice(0, 1)}
        onStart={() => {}}
        locale="en"
      />
    );
    const panel = screen.getByTestId('train-start-panel');
    const text = panel.textContent;
    expect(text.indexOf('TODAY · PLANNED')).toBe(0);
    expect(text.indexOf('Steady row 45 min')).toBeLessThan(
      text.indexOf('Erg session')
    );
    expect(text.indexOf('Keep it conversational')).toBeLessThan(
      text.indexOf('Erg session')
    );
    expect(within(panel).getByText('Sample data')).toBeInTheDocument();
  });

  it('titles a planned session by its type when it has no label', () => {
    render(
      <StartPanel
        planned={{ id: 2, label: null, type: 'Upper Strength' }}
        plannedEyebrow="TODAY · PLANNED"
        entries={ENTRIES.slice(0, 1)}
        onStart={() => {}}
        locale="en"
      />
    );
    expect(screen.getByTestId('train-start-panel').textContent).toMatch(
      /^TODAY · PLANNEDUpper StrengthErg session/
    );
  });

  it('shows no planned block when nothing is planned', () => {
    render(
      <StartPanel
        plannedEyebrow="TODAY · PLANNED"
        entries={ENTRIES}
        onStart={() => {}}
      />
    );
    expect(screen.queryByText('TODAY · PLANNED')).toBeNull();
  });
});

const MARKS = { done: 'Done', planned: 'Planned', none: 'Nothing planned' };
const days = (marks) =>
  marks.map((mark, i) => ({ iso: `2026-12-0${i + 1}`, mark }));

describe('WeekStrip', () => {
  it('shows seven days with a shape and a word for each mark', () => {
    render(
      <>
        <h2 id="wk">THIS WEEK</h2>
        <WeekStrip
          labelledBy="wk"
          days={days([
            'done',
            'planned',
            'none',
            'none',
            'planned',
            'none',
            'done',
          ])}
          markText={MARKS}
          locale="en"
        />
      </>
    );
    const list = screen.getByRole('list', { name: 'THIS WEEK' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(7);
    expect(items.map((li) => li.dataset.mark)).toEqual([
      'done',
      'planned',
      'none',
      'none',
      'planned',
      'none',
      'done',
    ]);
    expect(items[0]).toHaveTextContent('Tue');
    expect(items[0]).toHaveTextContent('1');
    expect(items[0]).toHaveTextContent('✓');
    expect(items[0]).toHaveTextContent('Done');
    expect(items[1]).toHaveTextContent('○');
    expect(items[1]).toHaveTextContent('Planned');
    expect(items[2]).toHaveTextContent('Nothing planned');
  });

  it('names the days in Spanish when the locale is es', () => {
    render(
      <WeekStrip
        days={days(['none'])}
        markText={{ ...MARKS, none: 'Nada planificado' }}
        locale="es"
      />
    );
    expect(screen.getByRole('listitem')).toHaveTextContent(/mar/i);
    expect(screen.getByRole('listitem')).toHaveTextContent('Nada planificado');
  });
});

describe('UpNextList', () => {
  const rows = [
    { id: 1, iso: '2026-12-02', label: 'Steady row', type: 'Z2 Aerobic' },
    { id: 2, iso: '2026-12-03', label: null, type: 'Test' },
    {
      id: 3,
      iso: '2026-12-04',
      label: 'Day off',
      type: 'Rest',
      source: 'sample',
    },
  ];

  it('lists day, label and type, with no start button on any row', () => {
    render(
      <UpNextList
        rows={rows}
        today="2026-12-02"
        todayLabel="Today"
        locale="en"
      />
    );
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('Today');
    expect(items[0]).toHaveTextContent('Steady row');
    expect(items[0]).toHaveTextContent('Z2 Aerobic');
    expect(items[1]).toHaveTextContent('Thu 3');
    expect(items[1]).toHaveTextContent('TestTest');
    expect(items[2]).toHaveTextContent('Rest');
    expect(within(items[2]).getByText('Sample data')).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('keeps the sample badge off an official build', () => {
    mocks.testers = false;
    render(<UpNextList rows={rows} today="2026-12-02" todayLabel="Today" />);
    expect(screen.queryByText('Sample data')).toBeNull();
  });
});

describe('ToolsRow', () => {
  it('links to /squat in the same tab on the web', () => {
    render(
      <ToolsRow heading="TOOLS" label="Squat" note="Modelled reference" />
    );
    const link = screen.getByRole('link', { name: /Squat/ });
    expect(link).toHaveAttribute('href', '/squat');
    expect(link).not.toHaveAttribute('target');
    expect(parseInt(link.style.minHeight, 10)).toBe(44);
    expect(
      screen.getByRole('heading', { level: 2, name: 'TOOLS' })
    ).toBeInTheDocument();
  });

  it('is absent on native, where the APK has no /squat', () => {
    mocks.native = true;
    const { container } = render(
      <ToolsRow heading="TOOLS" label="Squat" note="Modelled reference" />
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('EmptyPlanCue', () => {
  it('shows its heading, text and guide', () => {
    render(
      <EmptyPlanCue heading="Nothing planned" text="Easy." guide="Talk." />
    );
    const cue = screen.getByTestId('empty-plan-cue');
    expect(cue).toHaveTextContent('Nothing planned');
    expect(cue).toHaveTextContent('Easy.');
    expect(cue).toHaveTextContent('Talk.');
  });

  it('gives way to a planned session in its slot', () => {
    render(
      <EmptyPlanCue
        slot={<p>PLANNED CARD</p>}
        heading="Nothing planned"
        text="Easy."
      />
    );
    expect(screen.getByText('PLANNED CARD')).toBeInTheDocument();
    expect(screen.queryByTestId('empty-plan-cue')).toBeNull();
  });
});
