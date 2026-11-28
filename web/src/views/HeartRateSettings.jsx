import { useQueryClient } from '@tanstack/react-query';
import { useLingui } from '@lingui/react';
import { THEME } from '../constants/theme.js';
import { TYPE } from '../constants/tokens.js';
import { hrZoneCopyFor } from '../constants/hrZoneCopy.js';
import HrZoneTable from '../components/HrZoneTable.jsx';
import MaxHrCard from '../components/MaxHrCard.jsx';
import RestingHrCard from '../components/RestingHrCard.jsx';
import { useAnchors } from '../hooks/useAnchors.js';
import {
  RESTING_READINGS_KEY,
  useRestingReadings,
} from '../hooks/useRestingReadings.js';
import { deriveHrZones, resolveMaxHr } from '../utils/hrZones.js';
import { medianOfLastThree } from '../utils/restingHr.js';
import { logRestingHr } from '../utils/logRestingHr.js';
import { saveRestingMedian, saveTypedHr } from '../utils/saveHrAnchor.js';

const text = { margin: 0, fontSize: TYPE.bodySm.size, color: THEME.muted };

const toInt = (v) => {
  const n = Number(v);
  return v != null && Number.isInteger(n) ? n : null;
};

const basisOf = (row) =>
  row?.source === 'observed'
    ? 'observed'
    : row?.source === 'onboarding'
      ? 'onboarding'
      : 'typed';

// Heart-rate zones in Settings > Training, strap path only (#819 S5). Mounted
// by TrainingSettingsSection, so its reads run only for a strap account.
export default function HeartRateSettings({ birthYear, cardStyle }) {
  const { i18n } = useLingui();
  const copy = hrZoneCopyFor(i18n.locale);
  const queryClient = useQueryClient();
  const anchors = useAnchors();
  const readingsQuery = useRestingReadings();
  if (!anchors.isSuccess) return null;

  const maxRow = anchors.anchors.max_hr ?? null;
  const restRow = anchors.anchors.resting_hr ?? null;
  const resting = toInt(restRow?.value);
  const typedMax = toInt(maxRow?.value);
  const max = resolveMaxHr({ typed: typedMax, birthYear });
  if (max.basis === 'typed') max.basis = basisOf(maxRow);
  const { status, zones } = deriveHrZones({
    maxHr: max.bpm,
    restingHr: resting,
  });
  const readings = readingsQuery.isSuccess
    ? medianOfLastThree(readingsQuery.readings)
    : null;

  // A stale answer means another device saved first, so refetch either way.
  const refresh = (keys) => async (result) => {
    if (result.ok || result.cause === 'stale') {
      await Promise.all(
        keys.map((queryKey) => queryClient.invalidateQueries({ queryKey }))
      );
    }
    return result;
  };
  const afterAnchor = refresh([['anchors']]);
  const afterReading = refresh([RESTING_READINGS_KEY, ['vitals']]);

  return (
    <>
      <div style={cardStyle}>
        <h3
          style={{
            margin: 0,
            fontSize: TYPE.body.size,
            fontWeight: TYPE.label.weight,
            color: THEME.text,
          }}
        >
          {copy.zonesTitle}
        </h3>
        {status === 'ok' ? (
          <>
            <p style={text}>{copy.zonesIntro}</p>
            <HrZoneTable copy={copy} zones={zones} />
            <p style={text}>{copy.talkTest}</p>
            <p style={text}>{copy.trNote}</p>
            <p style={text}>{copy.guide}</p>
          </>
        ) : (
          <>
            {status === 'invalid' && <p style={text}>{copy.invalid}</p>}
            {resting == null && <p style={text}>{copy.needsResting}</p>}
            {max.bpm == null && <p style={text}>{copy.needsMax}</p>}
          </>
        )}
      </div>
      <div style={cardStyle}>
        <RestingHrCard
          copy={copy}
          live={{
            bpm: resting,
            basis: basisOf(restRow),
            hasRow: restRow != null,
          }}
          readings={readings}
          onLogReading={async (raw) => afterReading(await logRestingHr(raw))}
          onSaveMedian={async (bpm) =>
            afterAnchor(await saveRestingMedian(bpm, restRow?.id))
          }
          onSaveTyped={async (raw) =>
            afterAnchor(await saveTypedHr('resting_hr', raw, restRow?.id))
          }
        />
      </div>
      <div style={cardStyle}>
        <MaxHrCard
          copy={copy}
          max={max}
          onSave={async (raw) =>
            afterAnchor(await saveTypedHr('max_hr', raw, maxRow?.id))
          }
        />
      </div>
    </>
  );
}
