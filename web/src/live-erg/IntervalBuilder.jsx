import { THEME } from '../constants/theme.js';
import { FONT } from '../constants/type.js';
import { RADIUS, SPACE, TYPE } from '../constants/tokens.js';
import {
  COOLDOWN_DURATIONS_S,
  MAX_INTERVALS,
  WARMUP_DURATIONS_S,
  addInterval,
  cooldownDurationOf,
  formatDuration,
  formatMetres,
  intervalsOf,
  isWorkSegment,
  moveInterval,
  planCount,
  planLength,
  removeInterval,
  segmentMeta,
  setCooldown,
  setIntervalUnit,
  setWarmup,
  stepIntervalField,
  term,
  validateWorkout,
  warmupDurationOf,
} from './intervalModel.js';

const TAP = 44;

function labelStyle(extra) {
  return {
    fontFamily: FONT.sans,
    fontSize: TYPE.label.size,
    fontWeight: TYPE.label.weight,
    letterSpacing: TYPE.label.letterSpacing,
    lineHeight: TYPE.label.lineHeight,
    textTransform: 'uppercase',
    color: THEME.muted,
    marginBottom: SPACE.xs,
    ...extra,
  };
}

function StepButton({ children, ariaLabel, onClick, disabled }) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={disabled ? undefined : onClick}
      style={{
        width: TAP,
        height: TAP,
        minWidth: TAP,
        minHeight: TAP,
        padding: 0,
        border: 'none',
        borderRadius: RADIUS.md,
        background: THEME.raised,
        color: THEME.text,
        fontFamily: FONT.sans,
        fontSize: 20,
        fontWeight: 600,
        opacity: disabled ? 0.35 : 1,
        cursor: disabled ? 'default' : 'pointer',
      }}
    >
      {children}
    </button>
  );
}

function MiniStep({ label, value, ariaLabel, onDown, onUp, trailing }) {
  return (
    <div role="group" aria-label={ariaLabel} style={{ minWidth: 0 }}>
      <div
        style={labelStyle({
          display: 'flex',
          alignItems: 'baseline',
          gap: SPACE.xs,
          flexWrap: 'wrap',
        })}
      >
        <span>{label}</span>
        {trailing}
      </div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: SPACE.sm,
        }}
      >
        <StepButton ariaLabel={`${ariaLabel}, less`} onClick={onDown}>
          {'\u2212'}
        </StepButton>
        <div
          style={{
            fontFamily: FONT.mono,
            fontSize: 20,
            fontWeight: 700,
            color: THEME.textStrong,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {value}
        </div>
        <StepButton ariaLabel={`${ariaLabel}, more`} onClick={onUp}>
          +
        </StepButton>
      </div>
    </div>
  );
}

function Chip({ pressed, onClick, disabled, children }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={disabled ? undefined : onClick}
      style={{
        minHeight: TAP,
        padding: `0 ${SPACE.md}px`,
        border: 'none',
        borderRadius: RADIUS.md,
        background: pressed ? THEME.text : THEME.raised,
        color: pressed ? THEME.bg : THEME.text,
        fontFamily: FONT.sans,
        fontSize: TYPE.body.size,
        fontWeight: 600,
        opacity: disabled ? 0.35 : 1,
        cursor: disabled ? 'default' : 'pointer',
      }}
    >
      {children}
    </button>
  );
}

const DEFAULT_WORDS = {
  warmup: 'Warm-up',
  cooldown: 'Cool-down',
  none: 'None',
  min5: '5 min',
  min10: '10 min',
  wu: 'WU',
  cd: 'CD',
};

// Controlled list of variable intervals. Each card sets its own length,
// rest, watt target and phone-only rate. The parent owns the workout.
export function IntervalBuilder({
  workout,
  onChange,
  termsMode = 'rowing',
  words,
}) {
  const w = words ? { ...DEFAULT_WORDS, ...words } : DEFAULT_WORDS;
  const list = intervalsOf(workout);
  const errors = validateWorkout(workout);
  const count = planCount(workout);
  const warmupS = warmupDurationOf(workout);
  const cooldownS = cooldownDurationOf(workout);
  const durLabel = (s) => (s === 300 ? w.min5 : s === 600 ? w.min10 : w.none);
  const change = (next) => {
    if (onChange) onChange(next);
  };

  return (
    <div data-testid="live-erg-interval-builder">
      <section
        data-testid="live-erg-role-toggles"
        style={{
          background: THEME.surface,
          borderRadius: RADIUS.md,
          padding: `${SPACE.md}px ${SPACE.md + SPACE.xs}px`,
          margin: `0 0 ${SPACE.sm + SPACE.xs}px`,
          display: 'grid',
          gap: SPACE.sm + SPACE.xs,
        }}
      >
        <div role="group" aria-label={w.warmup}>
          <div style={labelStyle()}>{w.warmup}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: SPACE.sm }}>
            {WARMUP_DURATIONS_S.map((s) => (
              <Chip
                key={`wu-${s}`}
                pressed={warmupS === s}
                disabled={
                  s > 0 && warmupS === 0 && list.length >= MAX_INTERVALS
                }
                onClick={() => change(setWarmup(workout, s))}
              >
                {durLabel(s)}
              </Chip>
            ))}
          </div>
        </div>
        <div role="group" aria-label={w.cooldown}>
          <div style={labelStyle()}>{w.cooldown}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: SPACE.sm }}>
            {COOLDOWN_DURATIONS_S.map((s) => (
              <Chip
                key={`cd-${s}`}
                pressed={cooldownS === s}
                disabled={
                  s > 0 && cooldownS === 0 && list.length >= MAX_INTERVALS
                }
                onClick={() => change(setCooldown(workout, s))}
              >
                {durLabel(s)}
              </Chip>
            ))}
          </div>
        </div>
      </section>
      {list.map((iv, i) => {
        const work =
          iv.unit === 'm'
            ? `${formatMetres(iv.work)} m`
            : formatDuration(iv.work);
        const dn = iv.unit === 'm' ? -250 : -30;
        const up = iv.unit === 'm' ? 250 : 30;
        const meta = segmentMeta(list, i);
        const isWork = meta.role === 'work';
        const heading =
          meta.role === 'warmup'
            ? w.warmup
            : meta.role === 'cooldown'
              ? w.cooldown
              : `${term('interval', termsMode)} ${meta.workNo} of ${meta.workTotal}`;
        const prefix = isWork
          ? `Interval ${meta.workNo}`
          : meta.role === 'warmup'
            ? w.warmup
            : w.cooldown;
        const canMoveUp = isWork && i > 0 && isWorkSegment(list[i - 1]);
        const canMoveDown =
          isWork && i < list.length - 1 && isWorkSegment(list[i + 1]);
        const canRemove = isWork ? meta.workTotal > 1 : true;
        return (
          <section
            key={`${meta.role}-${i}-${iv.unit}-${iv.work}`}
            data-role={meta.role}
            aria-label={heading}
            style={{
              background: THEME.surface,
              borderRadius: RADIUS.md,
              padding: `${SPACE.md}px ${SPACE.md + SPACE.xs}px`,
              margin: `0 0 ${SPACE.sm + SPACE.xs}px`,
              boxSizing: 'border-box',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: SPACE.sm,
                marginBottom: SPACE.sm,
              }}
            >
              <div
                style={{
                  flex: 1,
                  fontFamily: FONT.sans,
                  fontSize: 16,
                  fontWeight: 700,
                  color: THEME.text,
                }}
              >
                {heading}
              </div>
              <StepButton
                ariaLabel="Move interval up"
                disabled={!canMoveUp}
                onClick={() => change(moveInterval(workout, i, -1))}
              >
                {'\u2191'}
              </StepButton>
              <StepButton
                ariaLabel="Move interval down"
                disabled={!canMoveDown}
                onClick={() => change(moveInterval(workout, i, 1))}
              >
                {'\u2193'}
              </StepButton>
              <StepButton
                ariaLabel="Remove interval"
                disabled={!canRemove}
                onClick={() => change(removeInterval(workout, i))}
              >
                {'\u00d7'}
              </StepButton>
            </div>
            <div
              role="group"
              aria-label={`${prefix} length unit`}
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: SPACE.sm,
                marginBottom: SPACE.sm + SPACE.xs,
              }}
            >
              <Chip
                pressed={iv.unit === 'm'}
                onClick={() => change(setIntervalUnit(workout, i, 'm'))}
              >
                By metres
              </Chip>
              <Chip
                pressed={iv.unit === 's'}
                onClick={() => change(setIntervalUnit(workout, i, 's'))}
              >
                By time
              </Chip>
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: SPACE.sm + SPACE.xs,
              }}
            >
              <MiniStep
                label="Work"
                value={work}
                ariaLabel={`${prefix} work`}
                onDown={() => change(stepIntervalField(workout, i, 'work', dn))}
                onUp={() => change(stepIntervalField(workout, i, 'work', up))}
              />
              <MiniStep
                label={term('rest', termsMode)}
                value={formatDuration(iv.rest)}
                ariaLabel={`${prefix} rest`}
                onDown={() =>
                  change(stepIntervalField(workout, i, 'rest', -15))
                }
                onUp={() => change(stepIntervalField(workout, i, 'rest', 15))}
              />
              <MiniStep
                label="Watts"
                value={`${iv.watts} W`}
                ariaLabel={`${prefix} watts`}
                onDown={() =>
                  change(stepIntervalField(workout, i, 'watts', -5))
                }
                onUp={() => change(stepIntervalField(workout, i, 'watts', 5))}
              />
              <MiniStep
                label={term('rate', termsMode)}
                trailing={
                  <span
                    style={{
                      fontSize: TYPE.label.size,
                      fontWeight: 600,
                      letterSpacing: '0.02em',
                      textTransform: 'none',
                      color: THEME.muted,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    phone only
                  </span>
                }
                value={`${iv.rate} ${term('spm', termsMode)}`}
                ariaLabel={`${prefix} rate`}
                onDown={() => change(stepIntervalField(workout, i, 'rate', -1))}
                onUp={() => change(stepIntervalField(workout, i, 'rate', 1))}
              />
            </div>
          </section>
        );
      })}
      <button
        type="button"
        disabled={list.length >= MAX_INTERVALS}
        onClick={() => change(addInterval(workout))}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '100%',
          minHeight: 56,
          padding: `0 ${SPACE.lg}px`,
          border: `1.5px solid ${THEME.border}`,
          borderRadius: RADIUS.lg,
          background: 'transparent',
          color: THEME.text,
          fontFamily: FONT.sans,
          fontSize: 17,
          fontWeight: 700,
          opacity: list.length >= MAX_INTERVALS ? 0.4 : 1,
          cursor: list.length >= MAX_INTERVALS ? 'default' : 'pointer',
        }}
      >
        + Add interval
      </button>
      <p
        style={{
          margin: `${SPACE.sm + SPACE.xs}px 0 0`,
          color: THEME.muted,
          fontFamily: FONT.sans,
          fontSize: TYPE.body.size,
          fontWeight: TYPE.body.weight,
          lineHeight: TYPE.body.lineHeight,
        }}
      >
        Each interval has one set watt target and a stroke-rate target. Rate is
        shown and cued on the phone; the PM5 has no command for it. The PM5
        takes each interval{'\u2019'}s length, rest and power goal once
        {' \u2014 '}they don{'\u2019'}t repeat.
      </p>
      {errors.map((err) => (
        <div
          key={err}
          role="alert"
          style={{
            marginTop: SPACE.sm + SPACE.xs,
            padding: `${SPACE.sm + SPACE.xs}px ${SPACE.md}px`,
            borderRadius: RADIUS.sm + 2,
            background: THEME.raised,
            borderLeft: `4px solid ${THEME.text}`,
            color: THEME.text,
            fontFamily: FONT.sans,
            fontSize: TYPE.body.size,
            fontWeight: TYPE.body.weight,
            lineHeight: TYPE.body.lineHeight,
          }}
        >
          {err}
        </div>
      ))}
      <div
        style={{
          marginTop: SPACE.md,
          padding: SPACE.lg,
          background: THEME.surface,
          borderRadius: RADIUS.md,
        }}
      >
        <div style={labelStyle({ marginBottom: SPACE.sm })}>
          {errors.length ? 'This would need' : 'The PM5 will show'} {count}{' '}
          {count === 1
            ? term('interval', termsMode).toLowerCase()
            : term('intervals', termsMode).toLowerCase()}
        </div>
        <div
          style={{
            fontFamily: FONT.mono,
            fontSize: TYPE.body.size,
            lineHeight: 1.9,
            color: THEME.text,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {list.map((iv, i) => {
            const len = planLength(workout, i);
            const meta = segmentMeta(list, i);
            const tag =
              meta.role === 'warmup'
                ? w.wu
                : meta.role === 'cooldown'
                  ? w.cd
                  : meta.workNo;
            return (
              <span
                key={`plan-${i}`}
                style={{ display: 'inline-block', minWidth: 160 }}
              >
                {tag}
                {'\u2002'}
                {len.text} {'\u00b7'} {iv.watts} W {'\u00b7'} {iv.rate}{' '}
                {term('spm', termsMode)}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default IntervalBuilder;
