"""The Gate 1 acceptance table of #753 as data (#759): what the rowing stroke is checked against, every figure
with the key of its source in row/references.py.

GATE1 is the table as the issue has it, cell for cell: quantity, the target the model is checked against, the
expert-depth range shown beside it, how much of the source was read, and the type. TARGETS are the same rows as
records, one per figure the model is checked against, in the shape the manifest's meta.stroke.targets takes
(id, low, high, value, sd, unit, type, refs, convention), plus ``row`` (the GATE1 row it comes from), ``tol`` (a
band stated as value ± tol) and ``shown`` (the row's expert-depth figures, each with its own source). check()
refuses a record whose reference does not resolve, or that states a figure its own row does not have: no number
enters here from anywhere but the table.

Conventions, as the table gives them: trunk angles are from vertical, positive back; knee is shank-to-thigh
flexion; hip is pelvis-to-femur. A row marked "≈" is judged as the cited mean ± 1 SD (#759 Gate 2, D8).
"""
import re

from row import references

TYPES = ('measured', 'coaching standard', 'inferred')

GATE1 = (
    ('Trunk at the catch', '25–36° forward; model within ±3° of its chosen value',
     'Rios 2024 thorax −25.7 ± 5.2° (20 spm), −27.9 ± 5.8° (29); Černe 2012 −33 to −36°; Kleshnev 2024 (boat) 24.5 ± 4.5°',
     'FULL TEXT', 'measured'),
    ('Trunk at the finish',
     'Coaching: 5–10° back (Concept2); ceiling ≈ 30° (British Rowing). Measured: 26–40° back',
     'Rios +27.5 ± 6.9° (20), +26.6 ± 6.9° (29); Černe +37.0 ± 3.9° (20) to +39.9° (34); Kleshnev (boat) 26.3 ± 4.4°',
     'FULL TEXT / FULL PAGE', 'coaching standard and measured'),
    ('Shin at the catch', 'vertical, never past perpendicular toward the flywheel; model 90° ± 3° from horizontal',
     'Kleshnev 2024 (boat) 91.6 ± 6.7°', 'FULL PAGE', 'coaching standard (Concept2); measured (boat)'),
    ('Knee flexion at the catch', '125–137°',
     'Rios 136.5 ± 5.4° (20), 134.6 ± 6.8° (29); Engstrom 129.8 ± 9.5° (22), 121.8 ± 10.7° (32)', 'FULL TEXT / data',
     'measured'),
    ('Knee flexion at the finish', '≤ 10°', 'Engstrom 4.6 ± 6.5° (22), 8.8 ± 6.5° (32)', 'data', 'measured'),
    ('Hip flexion range', '80–85° through the stroke (absolute values carry marker offsets; use the range)',
     'Engstrom 84.1 ± 8.2° (22), 81.5 ± 7.9° (32)', 'data', 'measured'),
    ('Elbow', 'catch ≤ 10° flexion ("arms are straight"); finish ≈ 125°; range ≈ 120°',
     'Engstrom finish 124.7 ± 24.1°, range 120.6–122.3°', 'data', 'coaching standard; measured'),
    ('Handle path and height',
     'straight, at the chain line, within ± 8 cm through the stroke; height labelled inferred',
     'Černe 2012: inclined loop, 15–30 cm vertical, ≈ 5° incline, drive above recovery; axle 29.2 cm above the rail '
     '(Models B/C, third party)', 'FULL PAGE', 'inferred; measured (approximate)'),
    ('Knee clearance',
     'the handle passes above the knees at both crossings; clearance reported, no published minimum',
     'Concept2 "knees are below the level of your hands"; Instructor\'s Manual "arms must pass over the knees before '
     'the knees bend"', 'FULL PAGE', 'coaching standard'),
    ('Drive and recovery at 20 spm', 'drive 1.05–1.20 s; recovery 1.7–2.0 s; ratio about 1 : 1.6–1 : 1.9',
     'table in 1.2', 'FULL TEXT / data', 'measured'),
    ('Drive and recovery at 32 spm', 'drive 0.89–0.97 s; recovery 0.90–1.05 s; ratio about 1 : 1.0–1 : 1.2',
     'table in 1.2', 'FULL TEXT / data', 'measured'),
    ('Catch position in the cycle', '60.6 ± 1.7 % (22 spm), 57.0 % (26), 53.2 % (32) of finish-to-finish', 'Engstrom',
     'FULL TEXT', 'measured'),
    ('Stroke (handle) length', '1.35–1.60 m', 'Rios 1.42 ± 0.07 m; Černe 1.59 m (0.83 of height)', 'FULL TEXT',
     'measured'),
    ('Sequence',
     'legs, then trunk once the legs are nearly flat, then arms; reverse on the recovery; hands clear the knees '
     'before the knees bend', 'Concept2, British Rowing (verbatim above)', 'FULL PAGE', 'coaching standard'),
)

TIMING = ('gate1', 'engstromData', 'rios2024', 'kleshnev2005', 'cerne2012', 'benson2011')     # the table in §1.2
BACK = 'from vertical, + back'

TARGETS = (
    dict(id='trunkCatch', row=0, low=-36, high=-25, unit='°', type='measured',
         refs=('rios2024', 'cerne2012', 'kleshnev2024'),
         convention=f'the hip-centre to shoulder-centre line {BACK}: 25 to 36° forward',
         shown=(dict(value=-25.7, sd=5.2, at='20 spm', ref='rios2024'), dict(value=-27.9, sd=5.8, at='29 spm', ref='rios2024'),
                dict(low=-36, high=-33, ref='cerne2012'), dict(value=-24.5, sd=4.5, at='on water', ref='kleshnev2024'))),
    dict(id='trunkCatchFit', row=0, value=0, tol=3, unit='°', type='measured', refs=('gate1', 'engstromData'),
         convention='the model\'s trunk line (iliac crest to acromion) minus its own target at the catch, which is '
                    'one subject\'s measured line'),
    dict(id='trunkFinishCoaching', row=1, low=5, high=10, unit='°', type='coaching standard', refs=('concept2Irf',),
         convention=f'the hip-centre to shoulder-centre line {BACK}'),
    dict(id='trunkFinishCeiling', row=1, high=30, unit='°', type='coaching standard', refs=('britishRowing',),
         convention=f'the hip-centre to shoulder-centre line {BACK}; "about 11 o\'clock", our conversion'),
    dict(id='trunkFinish', row=1, low=26, high=40, unit='°', type='measured',
         refs=('rios2024', 'cerne2012', 'kleshnev2024'),
         convention=f'the hip-centre to shoulder-centre line {BACK}',
         shown=(dict(value=27.5, sd=6.9, at='20 spm', ref='rios2024'), dict(value=26.6, sd=6.9, at='29 spm', ref='rios2024'),
                dict(value=37.0, sd=3.9, at='20 spm', ref='cerne2012'), dict(value=39.9, at='34 spm', ref='cerne2012'),
                dict(value=26.3, sd=4.4, at='on water', ref='kleshnev2024'))),
    dict(id='shinCatch', row=2, value=90, tol=3, unit='°', type='coaching standard', refs=('concept2Technique', 'gate1'),
         convention='ankle to knee from horizontal; 90 is vertical, and the shin never passes it toward the flywheel',
         shown=(dict(value=91.6, sd=6.7, at='on water', ref='kleshnev2024'),)),
    dict(id='kneeCatch', row=3, low=125, high=137, unit='°', type='measured', refs=('rios2024', 'engstromData'),
         convention='shank-to-thigh flexion',
         shown=(dict(value=136.5, sd=5.4, at='20 spm', ref='rios2024'), dict(value=134.6, sd=6.8, at='29 spm', ref='rios2024'),
                dict(value=129.8, sd=9.5, at='22 spm', ref='engstromData'),
                dict(value=121.8, sd=10.7, at='32 spm', ref='engstromData'))),
    dict(id='kneeFinish', row=4, high=10, unit='°', type='measured', refs=('engstromData',),
         convention='shank-to-thigh flexion',
         shown=(dict(value=4.6, sd=6.5, at='22 spm', ref='engstromData'), dict(value=8.8, sd=6.5, at='32 spm', ref='engstromData'))),
    dict(id='hipRange', row=5, low=80, high=85, unit='°', type='measured', refs=('engstromData',),
         convention='pelvis-to-femur flexion, largest minus smallest through the stroke (absolute values carry '
                    'marker offsets)',
         shown=(dict(value=84.1, sd=8.2, at='22 spm', ref='engstromData'), dict(value=81.5, sd=7.9, at='32 spm', ref='engstromData'))),
    dict(id='elbowCatch', row=6, high=10, unit='°', type='coaching standard', refs=('concept2Technique',),
         convention='elbow flexion; "arms are straight"'),
    dict(id='elbowFinish', row=6, value=124.7, sd=24.1, unit='°', type='measured', refs=('engstromData',),
         convention='elbow flexion; the plan\'s "≈ 125°", judged as the cited mean ± 1 SD'),
    dict(id='elbowRange', row=6, value=120, unit='°', type='measured', refs=('engstromData',),
         convention='elbow flexion, largest minus smallest; the plan\'s "≈ 120°": the table cites no SD for it',
         shown=(dict(low=120.6, high=122.3, ref='engstromData'),)),
    dict(id='handleHeight', row=7, value=0, tol=8, unit='cm', type='inferred', refs=('gate1', 'concept2Technique'),
         convention='handle height minus the chain-line height, through the stroke; the height itself is inferred '
                    'from one subject',
         shown=(dict(low=15, high=30, at='vertical travel of the measured loop, cm', ref='cerne2012'),
                dict(value=5, at='incline of the measured loop, °', ref='cerne2012'),
                dict(value=29.2, at='axle above the rail, cm, Models B and C', ref='c2forum2017'))),
    dict(id='kneeClearance', row=8, low=0, unit='mm', type='coaching standard', refs=('concept2Blog', 'concept2Irf'),
         convention='handle underside minus the highest leg bone under it, at both crossings; no published minimum'),
    dict(id='drive20', row=9, low=1.05, high=1.20, unit='s', type='measured', refs=TIMING,
         convention='catch to finish at 20 strokes a minute'),
    dict(id='recovery20', row=9, low=1.7, high=2.0, unit='s', type='measured', refs=TIMING,
         convention='finish to catch at 20 strokes a minute'),
    dict(id='ratio20', row=9, low=1.6, high=1.9, unit='ratio', type='measured', refs=TIMING,
         convention='recovery time over drive time at 20 strokes a minute'),
    dict(id='drive32', row=10, low=0.89, high=0.97, unit='s', type='measured', refs=TIMING,
         convention='catch to finish at 32 strokes a minute'),
    dict(id='recovery32', row=10, low=0.90, high=1.05, unit='s', type='measured', refs=TIMING,
         convention='finish to catch at 32 strokes a minute'),
    dict(id='ratio32', row=10, low=1.0, high=1.2, unit='ratio', type='measured', refs=TIMING,
         convention='recovery time over drive time at 32 strokes a minute'),
    dict(id='catchPosition22', row=11, value=60.6, sd=1.7, unit='%', type='measured', refs=('engstromData', 'engstrom2023'),
         convention='where the catch falls in the finish-to-finish cycle, at 22 strokes a minute'),
    dict(id='catchPosition26', row=11, value=57.0, unit='%', type='measured', refs=('engstromData', 'engstrom2023'),
         convention='where the catch falls in the finish-to-finish cycle, at 26 strokes a minute'),
    dict(id='catchPosition32', row=11, value=53.2, unit='%', type='measured', refs=('engstromData', 'engstrom2023'),
         convention='where the catch falls in the finish-to-finish cycle, at 32 strokes a minute'),
    dict(id='strokeLength', row=12, low=1.35, high=1.60, unit='m', type='measured', refs=('rios2024', 'cerne2012'),
         convention='fore-aft travel of the handle, catch to finish',
         shown=(dict(value=1.42, sd=0.07, ref='rios2024'), dict(value=1.59, at='0.83 of height', ref='cerne2012'))),
    dict(id='sequence', row=13, unit='', type='coaching standard', refs=('concept2Technique', 'britishRowing'),
         convention='the order of the stroke\'s events; described, not graded'),
)

FIGURES = ('low', 'high', 'value', 'sd', 'tol')


def band(t):
    """(low, high) of a target; either may be None. A value ± tol is a band; so is a cited mean ± 1 SD."""
    spread = t.get('tol', t.get('sd'))
    if 'value' in t and spread is not None:
        return t['value'] - spread, t['value'] + spread
    return t.get('low'), t.get('high')


def figures(t):
    """Every figure a record states, its shown entries' included."""
    return [e[k] for e in (t, *t.get('shown', ())) for k in FIGURES if k in e]


def row_figures(row):
    """The figures printed in a GATE1 row's target and shown cells."""
    return {float(m) for cell in GATE1[row][1:3] for m in re.findall(r'\d+(?:\.\d+)?', cell)}


def check(targets=TARGETS):
    """Refuse a record with no reference, a reference the registry does not hold, a type that is not one of the
    three, or a figure its GATE1 row does not print (zero, a bound by meaning, is the one exception)."""
    seen = set()
    for t in targets:
        if not re.fullmatch(r'[a-z][A-Za-z0-9]*', t['id']) or t['id'] in seen:
            raise ValueError(f'target id {t["id"]!r} is not a unique camel-case name')
        seen.add(t['id'])
        if t['type'] not in TYPES:
            raise ValueError(f'target {t["id"]}: type {t["type"]!r} is not one of {", ".join(TYPES)}')
        if not t.get('refs'):
            raise ValueError(f'target {t["id"]} has no reference')
        for key in (*t['refs'], *(e.get('ref') for e in t.get('shown', ()))):
            if key not in references.REFS:
                raise ValueError(f'target {t["id"]}: no reference {key!r} in row/references.py')
        printed = row_figures(t['row'])
        for x in figures(t):
            if x != 0 and abs(x) not in printed:
                raise ValueError(f'target {t["id"]}: {x} is not a figure of its Gate 1 row ({GATE1[t["row"]][0]})')
    return targets
