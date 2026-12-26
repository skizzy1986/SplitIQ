import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { i18n } from '@lingui/core';
import { messages as viewsEn } from '../../../locales/views/en.po';
import { messages as viewsEs } from '../../../locales/views/es.po';
import { GRADING } from '../../../../scripts/gradingWords.mjs';
import '../../../i18n/views.js';

// Train's landing (#869, phone Option C), one block per acceptance criterion.

const mocks = vi.hoisted(() => ({
  sessions: [],
  isLoading: undefined,
  isError: false,
  band: null,
  native: false,
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => mocks.native },
}));
vi.mock('../../../utils/testersBuild.js', () => ({
  isTestersBuild: () => true,
}));
vi.mock('../../../hooks/useSessions.js', () => ({
  useSessions: () => ({
    data: mocks.sessions,
    isLoading: mocks.isLoading,
    isError: mocks.isError,
  }),
}));
vi.mock('../../../hooks/useEasyBand.js', () => ({
  useEasyBand: () => mocks.band,
}));
vi.mock('../../ErgLiveView.jsx', () => ({ default: () => <p>ERG LIVE</p> }));
vi.mock('../../../StrengthLogger.jsx', () => ({
  default: () => <p>STRENGTH LOGGER</p>,
}));

import MobileTrain from '../MobileTrain.jsx';
import {
  LIVE_ERG_FLAG_KEY,
  LIVE_ERG_FLAG_ON,
} from '../../../live-erg/liveErgFlag.js';

// Wednesday 2 December 2026, mid-morning, local time.
const NOW = new Date(2026, 11, 2, 10, 0, 0);
const TODAY = '2026-12-02';
let id = 1;
const planned = (iso, type, extra = {}) => ({
  id: id++,
  date_iso: iso,
  type,
  label: `${type} on ${iso}`,
  status: 'planned',
  ...extra,
});

const inSpanish = () => {
  i18n.load('es', { ...viewsEn, ...viewsEs });
  act(() => i18n.activate('es'));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  mocks.sessions = [];
  mocks.isLoading = undefined;
  mocks.isError = false;
  mocks.band = null;
  mocks.native = false;
  window.localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  act(() => i18n.activate('en'));
  window.localStorage.clear();
});

const renderTrain = (props = {}) =>
  render(<MobileTrain mode={null} onMode={() => {}} {...props} />);

describe('AC 1: the same header as the other destinations', () => {
  it('is the h1 "Train" with a date meta line, and START A SESSION is gone', () => {
    renderTrain();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Train' })
    ).toBeInTheDocument();
    expect(screen.getByRole('banner')).toHaveTextContent(/^Wed,? 2 DecTrain$/);
    expect(document.body.textContent).not.toMatch(/START A SESSION/i);
  });

  it('in Spanish too', () => {
    inSpanish();
    renderTrain();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Entrenar' })
    ).toBeInTheDocument();
    expect(screen.getByRole('banner')).toHaveTextContent(
      /^mié.*2.*dic.*Entrenar$/i
    );
    expect(document.body.textContent).not.toMatch(/INICIA UNA SESIÓN/i);
  });
});

describe('AC 2: sport chips', () => {
  const chips = () => screen.getByRole('group', { name: 'Choose a sport' });

  it('are a labelled group of Erg and Strength, Erg by default', () => {
    mocks.sessions = [planned(TODAY, 'Threshold')];
    renderTrain();
    const [erg, strength] = within(chips()).getAllByRole('button');
    expect(erg).toHaveAccessibleName('Erg');
    expect(strength).toHaveAccessibleName('Strength');
    expect(erg).toHaveAttribute('aria-pressed', 'true');
    expect(strength).toHaveAttribute('aria-pressed', 'false');
  });

  it("default to Strength when today's planned session is strength", () => {
    mocks.sessions = [planned(TODAY, 'Upper Strength')];
    renderTrain();
    expect(
      within(chips()).getByRole('button', { name: 'Strength' })
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('keep the choice through a strength session and back', async () => {
    const user = userEvent.setup();
    const onMode = vi.fn();
    const { rerender } = renderTrain({ onMode });
    await user.click(within(chips()).getByRole('button', { name: 'Strength' }));
    await user.click(screen.getByRole('button', { name: /Strength session/ }));
    expect(onMode).toHaveBeenCalledWith('strength');
    rerender(<MobileTrain mode="strength" onMode={onMode} />);
    expect(screen.getByText('STRENGTH LOGGER')).toBeInTheDocument();
    rerender(<MobileTrain mode={null} onMode={onMode} />);
    expect(
      within(chips()).getByRole('button', { name: 'Strength' })
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('leave the Tools row out of the group', () => {
    renderTrain();
    expect(within(chips()).queryByRole('link')).toBeNull();
    expect(within(chips()).getAllByRole('button')).toHaveLength(2);
    expect(screen.getByRole('link', { name: /Squat/ })).toBeInTheDocument();
  });
});

describe('AC 3: a start panel per chip, behaviour unchanged', () => {
  it('Erg starts erg; Plan a session only with the v10 flag; Strength starts strength', async () => {
    const user = userEvent.setup();
    const onMode = vi.fn();
    const { unmount } = renderTrain({ onMode });
    expect(screen.queryByRole('button', { name: /Plan a session/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: /Erg session/ }));
    await user.click(screen.getByRole('button', { name: 'Strength' }));
    await user.click(screen.getByRole('button', { name: /Strength session/ }));
    unmount();
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, LIVE_ERG_FLAG_ON);
    renderTrain({ onMode });
    await user.click(screen.getByRole('button', { name: /Plan a session/ }));
    expect(onMode.mock.calls).toEqual([['erg'], ['strength'], ['plan']]);
  });

  it("shows today's planned label and coach note above the start button", () => {
    mocks.sessions = [
      planned(TODAY, 'Z2 Aerobic', {
        label: 'Steady row 45 min',
        coach_note: 'Stay conversational',
      }),
    ];
    renderTrain();
    const panel = screen.getByTestId('train-start-panel').textContent;
    expect(panel).toMatch(
      /^TODAY · PLANNEDSteady row 45 minStay conversationalErg session/
    );
  });

  it("shows today's planned strength session on the Strength chip, not on Erg", async () => {
    const user = userEvent.setup();
    mocks.sessions = [
      planned(TODAY, 'Upper Strength', {
        label: 'Squat day',
        coach_note: 'Last set at 8',
      }),
    ];
    renderTrain();
    const panel = () => screen.getByTestId('train-start-panel').textContent;
    expect(screen.getByRole('button', { name: 'Strength' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(panel()).toMatch(
      /^TODAY · PLANNEDSquat dayLast set at 8Strength session/
    );
    await user.click(screen.getByRole('button', { name: 'Erg' }));
    expect(panel()).toMatch(/^Erg session/);
    expect(panel()).not.toMatch(/Squat day|Last set at 8/);
  });

  it('every start button is at least 44 px tall', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(LIVE_ERG_FLAG_KEY, LIVE_ERG_FLAG_ON);
    renderTrain();
    const starts = () =>
      within(screen.getByTestId('train-start-panel')).getAllByRole('button');
    expect(starts()).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Strength' }));
    expect(starts()).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Erg' }));
    for (const b of starts())
      expect(parseInt(b.style.minHeight, 10)).toBeGreaterThanOrEqual(44);
  });
});

describe('AC 4: the plan is always visible', () => {
  const upNext = () => screen.getByRole('list', { name: 'UP NEXT' });
  const week = () => screen.getByRole('list', { name: 'THIS WEEK' });

  it('shows the next three of four planned sessions, whichever chip is selected', async () => {
    const user = userEvent.setup();
    mocks.sessions = [
      planned('2026-12-05', 'Rest'),
      planned('2026-12-03', 'Upper Strength', { source: 'sample' }),
      planned('2026-12-04', 'Test'),
      planned('2026-12-09', 'Threshold'),
      {
        id: 99,
        date_iso: TODAY,
        type: 'erg',
        label: 'Done today',
        status: 'completed',
      },
    ];
    renderTrain();
    for (const chip of ['Erg', 'Strength']) {
      await user.click(screen.getByRole('button', { name: chip }));
      const rows = within(upNext()).getAllByRole('listitem');
      expect(rows.map((r) => r.textContent)).toEqual([
        expect.stringMatching(
          /Thu 3Upper Strength on 2026-12-03Sample dataUpper Strength/
        ),
        expect.stringMatching(/Fri 4Test on 2026-12-04Test/),
        expect.stringMatching(/Sat 5Rest on 2026-12-05Rest/),
      ]);
      expect(within(upNext()).queryAllByRole('button')).toHaveLength(0);
      const days = within(week()).getAllByRole('listitem');
      expect(days).toHaveLength(7);
      expect(days.map((d) => d.dataset.mark)).toEqual([
        'done',
        'planned',
        'planned',
        'planned',
        'none',
        'none',
        'none',
      ]);
      expect(days[0]).toHaveTextContent('Done');
      expect(days[1]).toHaveTextContent('Planned');
      expect(days[4]).toHaveTextContent('Nothing planned');
    }
    expect(screen.queryByTestId('empty-plan-cue')).toBeNull();
  });

  it('lists one planned session on its own', () => {
    mocks.sessions = [planned(TODAY, 'Sharpener', { label: 'Sharpener' })];
    renderTrain();
    const rows = within(upNext()).getAllByRole('listitem');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('Today');
  });
});

describe('AC 5: an honest empty-plan cue', () => {
  const cue = () => screen.getByTestId('empty-plan-cue');
  const FORBIDDEN = [
    /your plan/i,
    /this week'?’?s plan/i,
    /will be generated/i,
    /\bCP\b/,
    /watts?\b/i,
    /\bW\b/,
    /tu plan/i,
    /plan de (esta|la) semana/i,
    /se generar/i,
    /vatios?/i,
    /programa/i,
    // AC 5: never says a plan, a week or a programme is coming.
    /programme/i,
    /\bweek\b/i,
    /\bcoming\b/i,
    /on (its|the) way/i,
    /semana/i,
    /en camino|llegar/i,
  ];
  const scan = (text) => [
    ...FORBIDDEN.filter((re) => re.test(text)).map(String),
    ...GRADING.filter((re) => re.test(text)).map(String),
  ];

  it('uses effort words on an RPE or no-path account', () => {
    renderTrain();
    expect(cue()).toHaveTextContent('Nothing planned');
    expect(cue()).toHaveTextContent(
      'Keep the effort easy enough to speak in full sentences.'
    );
    expect(cue().textContent).not.toMatch(/bpm/);
  });

  it('names a bpm band only when useEasyBand has one', () => {
    mocks.band = { low: 133, high: 143 };
    renderTrain();
    expect(cue()).toHaveTextContent(
      'Keep your heart rate between 133 and 143 bpm.'
    );
    expect(cue().textContent).not.toMatch(/full sentences/);
  });

  it('gives way to the plan once anything is planned', () => {
    mocks.sessions = [planned('2026-12-06', 'Threshold')];
    renderTrain();
    expect(screen.queryByTestId('empty-plan-cue')).toBeNull();
  });

  it('never promises a plan, and has no CP, watts or grade, in English and Spanish', () => {
    const seen = [];
    for (const band of [null, { low: 133, high: 143 }]) {
      mocks.band = band;
      const en = renderTrain();
      seen.push(cue().textContent);
      en.unmount();
      inSpanish();
      const es = renderTrain();
      seen.push(cue().textContent);
      es.unmount();
      act(() => i18n.activate('en'));
    }
    expect(seen).toHaveLength(4);
    expect(seen[1]).toMatch(/Mantén un esfuerzo/);
    expect(seen[3]).toMatch(/entre 133 y 143 bpm/);
    expect(seen.flatMap(scan)).toEqual([]);
  });

  it('the scan catches a programme, a week or anything coming', () => {
    for (const text of [
      'Your programme is coming soon.',
      'A week of sessions is on its way.',
      'Tu programa llegará pronto.',
      'Una semana de sesiones está en camino.',
    ])
      expect(scan(text).length).toBeGreaterThan(0);
  });
});

describe('AC 6: movement tools are findable', () => {
  it('links to /squat in the same tab, with the modelled wording', () => {
    renderTrain();
    const link = screen.getByRole('link', { name: /Squat/ });
    expect(link).toHaveAttribute('href', '/squat');
    expect(link).not.toHaveAttribute('target');
    expect(link).toHaveTextContent(
      'Modelled reference, not a measurement of you'
    );
  });

  it('is hidden on native', () => {
    mocks.native = true;
    renderTrain();
    expect(screen.queryByRole('link', { name: /Squat/ })).toBeNull();
    expect(screen.queryByText('TOOLS')).toBeNull();
  });

  it('MobileTrain.jsx and the new files import nothing from the tools', () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), '../../..');
    const files = [
      'views/mobile/MobileTrain.jsx',
      'utils/trainPlan.js',
      'hooks/useEasyBand.js',
      ...[
        'WeekStrip',
        'UpNextList',
        'SportChips',
        'StartPanel',
        'ToolsRow',
        'EmptyPlanCue',
      ].map((c) => `components/train/${c}.jsx`),
    ];
    const bad = [];
    let imports = 0;
    for (const f of files) {
      const text = readFileSync(join(src, f), 'utf8');
      for (const m of text.matchAll(
        /\b(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g
      )) {
        imports += 1;
        // The tools, sessionLog.js (kept out of the shell chunk) and Today.
        if (
          /(^|\/)(squat|anatomy|tool|movements|row)\/|sessionLog\.js|MobileToday\.jsx/.test(
            m[1]
          )
        )
          bad.push(`${f}: ${m[1]}`);
      }
    }
    expect(files).toHaveLength(9);
    expect(imports).toBeGreaterThan(40);
    expect(bad).toEqual([]);
  });
});

describe('AC 12: the landing in Colombian Spanish', () => {
  it('reads the chips, start panel, week strip, Up next and tools from the catalogue', async () => {
    const user = userEvent.setup();
    inSpanish();
    mocks.sessions = [
      planned(TODAY, 'Upper Strength', {
        label: 'Día de sentadilla',
        coach_note: 'Última serie a 8',
      }),
      planned('2026-12-04', 'Threshold', { label: 'Umbral' }),
      {
        id: 98,
        date_iso: TODAY,
        type: 'erg',
        label: 'Hecho hoy',
        status: 'completed',
      },
    ];
    renderTrain();

    const chips = screen.getByRole('group', { name: 'Elige un deporte' });
    const [erg, strength] = within(chips).getAllByRole('button');
    expect(erg).toHaveAccessibleName('Ergómetro');
    expect(strength).toHaveAccessibleName('Fuerza');
    expect(strength).toHaveAttribute('aria-pressed', 'true');

    const panel = () => screen.getByTestId('train-start-panel').textContent;
    expect(panel()).toMatch(
      /^HOY · PLANIFICADADía de sentadillaÚltima serie a 8Sesión de fuerza/
    );
    await user.click(erg);
    expect(panel()).toMatch(/^Sesión de ergómetro/);

    const days = within(
      screen.getByRole('list', { name: 'ESTA SEMANA' })
    ).getAllByRole('listitem');
    expect(days).toHaveLength(7);
    expect(days[0]).toHaveTextContent('Hecho');
    expect(days[1]).toHaveTextContent('Nada planificado');
    expect(days[2]).toHaveTextContent('Planificado');

    const rows = within(
      screen.getByRole('list', { name: 'PRÓXIMAS' })
    ).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/^Hoy.*Día de sentadilla/),
      expect.stringMatching(/Umbral/),
    ]);

    expect(screen.getByText('HERRAMIENTAS')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /Sentadilla/ });
    expect(link).toHaveAttribute('href', '/squat');
    expect(link).toHaveTextContent('Referencia modelada, no una medición tuya');

    expect(document.body.textContent).not.toMatch(
      /TODAY|PLANNED|THIS WEEK|UP NEXT|TOOLS|Choose a sport|Squat\b|Modelled|Nothing planned/
    );
  });

  it('reads the empty-plan cue from the catalogue', () => {
    inSpanish();
    renderTrain();
    const cue = screen.getByTestId('empty-plan-cue');
    expect(cue).toHaveTextContent('Nada planificado');
    expect(cue).toHaveTextContent(
      'El trabajo de base suave es remar a un ritmo constante que podrías mantener durante mucho tiempo.'
    );
    expect(cue).toHaveTextContent(
      'Mantén un esfuerzo tan suave que puedas hablar en oraciones completas.'
    );
  });
});

describe('#978: the empty-plan cue waits until sessions finish loading', () => {
  const cue = () => screen.queryByTestId('empty-plan-cue');
  const chips = () => screen.getByRole('group', { name: 'Choose a sport' });
  const week = () => screen.getByRole('list', { name: 'THIS WEEK' });

  const expectLandingIntact = () => {
    expect(
      screen.getByRole('heading', { level: 1, name: 'Train' })
    ).toBeInTheDocument();
    expect(
      within(chips()).getByRole('button', { name: 'Erg' })
    ).toBeInTheDocument();
    expect(within(week()).getAllByRole('listitem')).toHaveLength(7);
    expect(
      screen.getByRole('heading', { level: 2, name: 'UP NEXT' })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Squat/ })).toBeInTheDocument();
  };

  it('does not show the empty-plan cue while sessions are loading', () => {
    mocks.isLoading = true;
    mocks.sessions = undefined;
    renderTrain();
    expect(cue()).toBeNull();
    expectLandingIntact();
  });

  it('does not show the empty-plan cue while loading with an empty list', () => {
    mocks.isLoading = true;
    mocks.sessions = [];
    renderTrain();
    expect(cue()).toBeNull();
    expectLandingIntact();
  });

  it('shows the empty-plan cue once loading has finished with no sessions', () => {
    mocks.isLoading = false;
    mocks.sessions = [];
    renderTrain();
    expect(cue()).toBeInTheDocument();
    expect(cue()).toHaveTextContent('Nothing planned');
    expectLandingIntact();
  });

  it('keeps the empty-plan cue when the load fails and there are no rows', () => {
    mocks.isLoading = false;
    mocks.isError = true;
    mocks.sessions = undefined;
    renderTrain();
    expect(cue()).toBeInTheDocument();
    expect(cue()).toHaveTextContent('Nothing planned');
    expectLandingIntact();
  });
});
