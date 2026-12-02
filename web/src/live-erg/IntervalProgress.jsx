import { useLingui } from '@lingui/react/macro';
import { THEME } from '../constants/theme.js';
import { FONT } from '../constants/type.js';
import { RADIUS, SPACE, TYPE } from '../constants/tokens.js';
import { formatDuration, formatMetres } from './intervalModel.js';

// Where the athlete is in the current interval or phone rest (#881): the done
// figure against the planned length, a bar, and what is left. With no planned
// length only the done figure shows. Its own block, so the customisable live
// screen can place and size it later. Props come from pm5Splits' progressOf.
export default function IntervalProgress({
  kind = 'work',
  unit = 's',
  done = 0,
  length = null,
}) {
  const { t } = useLingui();
  const metres = unit === 'm';
  // Whole units, and the left figure from the same whole number, so done and
  // left always add up to the planned length.
  const whole = Math.max(0, Math.floor(done));
  const planned = length > 0 ? length : null;
  const left = planned != null ? Math.max(0, planned - whole) : null;
  const text = (v) => (metres ? formatMetres(v) : formatDuration(v));
  const doneText = text(whole);
  const lengthText = planned != null ? text(planned) : null;
  const leftText = left != null ? text(left) : null;
  const pct =
    planned != null ? Math.min(100, Math.max(0, (done / planned) * 100)) : null;

  let figure;
  if (kind === 'rest') {
    figure = t({
      message: `Rest ${leftText}`,
      comment: 'Live erg: the rest countdown, time left (m:ss)',
    });
  } else if (planned == null) {
    figure = metres
      ? t({
          message: `${doneText} m`,
          comment: 'Live erg: metres rowed in this interval, no planned length',
        })
      : doneText;
  } else if (metres) {
    figure = t({
      message: `${doneText} of ${lengthText} m`,
      comment: 'Live erg: metres rowed of the planned interval length',
    });
  } else {
    figure = t({
      message: `${doneText} of ${lengthText}`,
      comment: 'Live erg: time rowed of the planned interval length (m:ss)',
    });
  }

  let leftLine = null;
  if (kind !== 'rest' && planned != null) {
    leftLine = metres
      ? t({
          message: `${leftText} m left`,
          comment: 'Live erg: metres left in this interval',
        })
      : t({
          message: `${leftText} left`,
          comment: 'Live erg: time left in this interval (m:ss)',
        });
  }

  return (
    // Off the screen's polite live region: these figures change every sample
    // and every second, and would be read aloud without end. The bar keeps
    // its role, value and text for anyone who looks.
    <div
      data-testid="interval-progress"
      data-kind={kind}
      aria-live="off"
      style={{ display: 'flex', flexDirection: 'column', gap: SPACE.xs }}
    >
      <span
        data-testid="interval-progress-figure"
        style={{
          fontFamily: FONT.mono,
          fontSize: TYPE.display.size,
          fontWeight: 700,
          color: THEME.textStrong,
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {figure}
      </span>
      {pct != null && (
        <div
          role="progressbar"
          aria-label={
            kind === 'rest'
              ? t({ message: 'Rest progress', comment: 'Live erg bar name' })
              : t({
                  message: 'Interval progress',
                  comment: 'Live erg bar name',
                })
          }
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct * 10) / 10}
          aria-valuetext={leftLine ?? figure}
          style={{
            height: SPACE.sm,
            borderRadius: RADIUS.pill,
            background: THEME.raised,
            overflow: 'hidden',
          }}
        >
          <div
            data-testid="interval-progress-fill"
            style={{
              width: `${pct}%`,
              height: '100%',
              borderRadius: RADIUS.pill,
              background: THEME.accent,
            }}
          />
        </div>
      )}
      {leftLine && (
        <span
          style={{
            fontFamily: FONT.mono,
            fontSize: TYPE.body.size,
            color: THEME.muted,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {leftLine}
        </span>
      )}
    </div>
  );
}
