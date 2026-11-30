"""The one registry of sources for the rowing dataset (#759): a key resolves to a citation, where to find it, how
much of it was read, and what this project quotes from it. row/targets.py and the erg table (row/model/erg.py)
name these keys, and a number without a key that resolves here is refused by their tests.

Every quote is a passage of the research record on #753 (the Gate 1 packet and its two research comments, fetched
2026-11-24), copied character for character. Where the record itself quotes a source the quotation marks are kept:
those words are the source's. Figures outside quotation marks are the record's own reading of the source. ``read``
is the record's label for how much of the source was read.

A source enters when a number or a label cites it. Two entries are this project's own documents, not outside
sources: ``gate1`` for the bands and tolerances the Gate 1 plan set, and ``spike754`` for erg dimensions the #754
spike estimated because no published figure was found.

Entries added after the record (the arm solve's shoulder rotation, spec-759 errata row 14) quote the source
itself, read in full by this project; each says so in its locator.
"""

READ = ('FULL TEXT', 'FULL PAGE', 'data', 'ABSTRACT')

REFS = {
    'engstrom2023': dict(
        citation='Engstrom, Anderson, Bez, Agresta & Telfer (2023), PLOS ONE 18(5): e0285676',
        locator='doi:10.1371/journal.pone.0285676', read='FULL TEXT',
        quotes=(
            ('the study', 'Concept2 Model D (modified foot-stretcher). 11 collegiate rowers (6 F, 5 M), height 1.91 m '
                          'mean (1.75–1.99), mass 82.4 kg. 7 foot positions × 22/26/32 spm, 60 s each.'),
            ('catch and finish', 'Catch = hand marker starts moving −Z; finish = it stops (paper, verbatim).'),
        )),
    'engstromData': dict(
        citation='Telfer/Rowing_Biomechanics: the data of Engstrom et al. (2023), MIT licence; figures derived from it '
                 'by this project',
        locator='github.com/Telfer/Rowing_Biomechanics at the commit pinned in row/inputs.py', read='data',
        quotes=(
            ('contents', 'each stroke time-normalised to 101 points finish→finish; events.txt (finish/catch frames at '
                         '100 Hz); testtarget.txt = 3-D marker paths for one subject'),
            ('drive and recovery', 'Engstrom (derived from events, n=11, neutral foot position): drive 1.08±0.04 / '
                                   '1.00±0.04 / 0.89±0.04 s; recovery 1.67±0.06 / 1.35±0.04 / 1.02±0.04 s at 21.9 / '
                                   '25.5 / 31.5 spm actual'),
            ('§1.2 table: rate, drive s, recovery s, drive : recovery',
             '21.9 / 25.5 / 31.5 spm | 1.08 / 1.00 / 0.89 | 1.67 / 1.35 / 1.02 | 1 : 1.55 / 1 : 1.35 / 1 : 1.15'),
            ('catch position', 'Catch at 60.6±1.7 % / 57.0 % / 53.2 % of the finish→finish cycle.'),
            ('knee flexion at the catch', 'Engstrom 129.8±9.5° (22), 121.8±10.7° (32)'),
            ('knee flexion at the finish', '4.6±6.5° (22), 8.8±6.5° (32)'),
            ('hip flexion range', '84.1±8.2° (22), 81.5±7.9° (32) (absolute values carry offsets: use ranges)'),
            ('elbow', 'finish 124.7±24.1°, catch 7.3±23.0°; range ≈121°'),
            ('elbow, as the Gate 1 table prints it', 'Engstrom finish 124.7 ± 24.1°, range 120.6–122.3°'),
            ('shoulder range', '97.2±20.6°'),
            ('trunk line, one subject', 'catch 45.4° fwd / finish 28.5° back (22); 50.0° fwd / 27.7° back (32)'),
            ('one subject\'s travel', '≈177–180 mm; fore-aft 1.47–1.52 m; seat fore-aft 0.57–0.64 m'),
        )),
    'rios2024': dict(
        citation='Rios et al. (2024), Sensors 24: 5686', locator='doi:10.3390/s24175686', read='FULL TEXT',
        quotes=(
            ('the study', '16 intl rowers, C2 Model D + PM5, Theia markerless'),
            ('thorax at the catch', '−25.7±5.2° (20 spm), −27.9±5.8° (29 spm), −34.0±5.9° (41 spm)'),
            ('thorax at the finish', '+27.5±6.9° (20), +26.6±6.9° (29), +15.7±7.1° (41)'),
            ('convention', 'thorax vs global; + = lean back'),
            ('knee flexion at the catch', '136.5±5.4° (20), 134.6±6.8° (29)'),
            ('drive', 'drive 1.04±0.13 / 0.97 / 0.95 / 0.87±0.06 / 0.70 s at 20.4 / 23.1 / 25.7 / 28.9 / 41.4 spm; '
                      'drive÷recovery 0.55 / 0.61 / 0.69 / 0.76 / 1.00; drive length 1.42±0.07 m (1.21 all-out)'),
            ('§1.2 table: rate, drive s, recovery s, drive : recovery',
             '20.4 / 28.9 / 41.4 spm | 1.04 / 0.87 / 0.70 | by ratio ≈ 1.89 / 1.14 / 0.70 | 1 : 1.8 / 1 : 1.3 / 1 : 1.0'),
        )),
    'cerne2012': dict(
        citation='Černe et al. (2012), International Symposium on Biomechanics in Sports (ISBS)',
        locator='ISBS 2012 proceedings; Concept2, 5 elite men and 5 novices', read='FULL PAGE',
        quotes=(
            ('the study', 'Černe et al. 2012 ISBS (C2, 5 elite men 191.6 cm + 5 novices)'),
            ('trunk', 'trunk at catch −33.2±3.2° (20), −33.4 (26), −36.1±4.3° (34); finish +37.0±3.9°, +39.8, +39.9 '
                      '(from vertical; our reading of "trunk to coronal plane")'),
            ('trunk at the catch, as the Gate 1 table rounds it', 'Černe 2012 −33 to −36°'),
            ('stroke length', 'stroke length 1.59 m = 0.83 H'),
            ('handle path', 'elite handle paths are closed, slightly inclined loops, the drive along the upper edge and '
                            'the recovery along the lower, about 15 to 30 cm of vertical travel and about 5° of '
                            'incline over 1.65 m'),
            ('§1.2 table: rate, drive s, recovery s, drive : recovery',
             '20 / 26 / 34 spm | 0.99 / — / 0.76 | 2.01 / — / 1.00 | 1 : 2.04 / 1 : 1.66 / 1 : 1.31'),
        )),
    'kleshnev2005': dict(
        citation='Kleshnev (2005), Comparison of on-water rowing with its simulation on Concept2 and RowPerfect '
                 'machines, 23rd International Symposium on Biomechanics in Sports, Beijing, pp. 130–133',
        locator='ISBS Conference Proceedings Archive, article 853: ojs.ub.uni-konstanz.de/cpa/article/view/853',
        read='FULL PAGE',
        quotes=(
            ('timing', 'C2 drive 1.21 s / rhythm 41.7 % at 20.7 spm; 0.97 s / 51.9 % at 32.1 spm → recovery 1.69 s / '
                       '0.90 s; ratio 1:1.40 / 1:0.93. (FULL PAGE, scanned)'),
            ('§1.2 table: rate, drive s, recovery s, drive : recovery',
             '20.7 / 32.1 spm | 1.21 / 0.97 | 1.69 / 0.90 | 1 : 1.40 / 1 : 0.93'),
        )),
    'kleshnev2024': dict(
        citation='Kleshnev (2024), row2k: on-water measurements of 60 medallists', locator='row2k.com, 2024',
        read='FULL PAGE',
        quotes=(
            ('on water', 'Kleshnev row2k 2024 (ON WATER, 60 medallists): shin 91.6±6.7° from horizontal; knee included '
                         '47.3±8.7° (≈132.7° flexion); trunk catch 24.5±4.5°, finish 26.3±4.4°; swing 50.8±5.5°.'),
        )),
    'benson2011': dict(
        citation='Benson et al. (2011), Journal of Sports Science and Medicine 10: 267', locator='JSSM 10: 267',
        read='FULL TEXT',
        quotes=(
            ('drive by a force threshold', 'recovery÷drive F 2.08±0.20, M 2.25±0.25 at ~28.5 spm with drive ≈0.67 s'),
            ('§1.2 table: rate, drive s, recovery s, drive : recovery', '≈ 28.5 spm | ≈ 0.67 | — | 1 : 2.1–2.25'),
        )),
    'concept2Technique': dict(
        citation='Concept2, Rowing technique (training page)', locator='concept2.com/training/rowing-technique',
        read='FULL PAGE',
        quotes=(
            ('catch', '"Arms are straight; head is neutral; shoulders are level and not hunched."'),
            ('catch', '"Upper body is leaning forward from the hips with the shoulders in front of the hips."'),
            ('catch', '"Shins are vertical, or as close to vertical as is comfortable for you. Shins should not move '
                      'beyond perpendicular."'),
            ('drive', '"Start the drive by pressing with your legs, and then swing the back through the vertical '
                      'position before finally adding the arm pull."'),
            ('drive', '"Hands move in a straight line to and from the flywheel."'),
            ('finish', '"Upper body is leaning back slightly, using good support from the core muscles."'),
            ('finish', '"Legs are extended and handle is held lightly below your ribs."'),
            ('recovery', '"Extend your arms until they straighten before leaning from the hips towards the flywheel."'),
            ('recovery', '"Once your hands have cleared your knees, allow your knees to bend and gradually slide the '
                         'seat forward on the monorail."'),
        )),
    'concept2Faults': dict(
        citation='Concept2, Improve your rowing technique (training page)',
        locator='concept2.com/training/improve-your-rowing-technique', read='FULL PAGE',
        quotes=(
            ('faults', '"An extreme layback is a weak position"'),
            ('faults', '"Bending Knees Early … Hands clear the knees before the knees bend on the recovery."'),
        )),
    'concept2Harder': dict(
        citation='Concept2, How to go harder (training article)',
        locator='concept2.com/training/articles/how-to-go-harder', read='FULL PAGE',
        quotes=(
            ('ratio', '"Overall, your drive-recovery ratio should be 1:2. In other words, your recovery should take '
                      'twice as long as your drive."'),
        )),
    'concept2Irf': dict(
        citation='Concept2 Indoor Rowing Foundation, Instructor\'s Manual (2024-05)',
        locator='cms.concept2.com/sites/default/files/2024-05/IRF_Manual.pdf', read='FULL PAGE',
        quotes=(
            ('p. 21', 'The torso should then swing back to a 100-degree angle with the seat.'),
            ('p. 21, our conversion', '(100° to a horizontal seat = 10° past vertical — conversion ours)'),
            ('p. 22', 'The arms must pass over the knees before the knees bend.'),
            ('p. 24', '"Wrists should be flat. Carry the handle parallel to the floor on drive and recovery."'),
            ('p. 25', '"The handle should be pulled to within one inch of the abdomen, halfway between the lap and the '
                      'chest. The upper body should have a 5–10 degree backward lean."'),
        )),
    'concept2Blog': dict(
        citation='Concept2 blog, Find your optimal foot position on the RowErg',
        locator='concept2.com/blog/find-your-optimal-foot-position-on-the-rowerg', read='FULL PAGE',
        quotes=(
            ('catch', '"The ideal catch position has your shins vertical."'),
            ('clearance', '"your knees are below the level of your hands as you pull straight through on the stroke."'),
        )),
    'concept2Specs': dict(
        citation='Concept2, RowErg specifications', locator='concept2.com/ergs/rowerg; RowErg_Specs.pdf',
        read='FULL PAGE',
        quotes=(
            ('published', 'length 96 in (244 cm); width 24 in (61 cm); seat height standard 14 in (36 cm) / tall 20 in '
                          '(51 cm); monorail 54 in (137 cm), inseam to 38 in (96.5 cm)'),
            ('not published', 'flywheel housing diameter; chain exit height.'),
        )),
    'concept2Handle': dict(
        citation='Concept2, RowErg handle (product page)', locator='concept2.com/product/99', read='FULL PAGE',
        quotes=(
            ('published', 'handle "19.5 in long … ergonomic 10-degree bend" (concept2.com/product/99)'),
        )),
    'britishRowing': dict(
        citation='British Rowing, indoor rowing technique page',
        locator='archived copy of 2026-05-14 (the live site refuses automated fetches)', read='FULL PAGE',
        quotes=(
            ('sequence', '"The Drive — The body movement sequence is – Legs, Body, Arms." "The Recovery — … Arms, '
                         'Body, Legs."'),
            ('drive', '"There should be no movement in the back or shoulders until the legs are nearly straight"'),
            ('layback', '"No need to lean back more than about 11 o\'clock at the end of the drive" (≈30° past '
                        'vertical, ceiling — conversion ours)'),
            ('recovery', '"otherwise the handle has to be lifted over the knees"'),
            ('ratio', '"Ideally, the recovery should take twice as long as the explosive drive phase"'),
        )),
    'soperHume2005': dict(
        citation='Soper & Hume (2005), International Symposium on Biomechanics in Sports (ISBS)',
        locator='ISBS 2005 proceedings (abstract)', read='ABSTRACT',
        quotes=(
            ('footplate angle', 'Soper & Hume ISBS 2005 ABSTRACT used 36°/41° "currently used angle"/46° on a Concept '
                                'II → 41° MEASURED third party, ambiguous'),
        )),
    'c2forum2017': dict(
        citation='Concept2 forum (2017): a third party\'s measurement on Models B and C',
        locator='Concept2 forum, 2017', read='FULL PAGE',
        quotes=(
            ('axle height', 'axle centre 11.5 in (29.2 cm) above monorail top on Models B/C (C2 forum 2017, MEASURED '
                            'third party)'),
        )),
    'mccully2005': dict(
        citation='McCully, Kumar, Lazarus & Karduna (2005), Internal and external rotation of the shoulder: effects '
                 'of plane, end-range determination, and scapular motion, J Shoulder Elbow Surg 14: 602–610',
        locator='pages.uoregon.edu/biomech/obl/articles/2005_mccully_jses.pdf (the authors\' laboratory), read in '
                'full by this project on 2026-11-30, not from the #753 record',
        read='FULL TEXT',
        quotes=(
            ('the study', 'Sixteen subjects participated in this study (age range, 20-32 years). All indicated that '
                          'they had no history of cervical or shoulder pain or pathology'),
            ('the subjects', 'The subjects comprised 8 women and 8 men, with a mean age of 23 ± 3 years, a mean height '
                             'of 171 ± 10 cm, and a mean mass of 68 ± 10 kg. The dominant shoulder of each subject was '
                             'tested.'),
            ('positions', 'Subjects were asked to perform both active and passive shoulder rotation in 4 conditions: '
                          '90° of humeral elevation in the coronal, scapular, and sagittal planes and with the arm at '
                          'the side.'),
            ('the angles', 'Humeral rotations were represented by use of a standard Euler angle sequence, where the '
                           'first rotation defined the plane of elevation, the second rotation defined the amount of '
                           'elevation, and the last rotation represented the amount of internal and external '
                           'rotation.'),
            ('the zero', 'the zero point (0°) of neutral rotation was defined as the point when the subject’s forearm '
                         'was essentially parallel to the floor.'),
            ('the arm at the side', 'Because of physical contact between the forearm and abdomen, only external '
                                    'rotation was assessed with the arm at the side.'),
            ('Table I', 'Humerothoracic motion by plane, rotation, and muscle activity'),
            ('Table I, columns', 'Arm at side (°) Coronal (°) Scapular (°) Sagittal (°)'),
            ('Table I, active', 'ER 67 ± 17 107 ± 19 103 ± 14 113 ± 11 IR N/A –73 ± 18 –65 ± 11 –41 ± 14'),
            ('Table I, passive', 'ER 72 ± 17 118 ± 21 117 ± 15 120 ± 12 IR N/A –90 ± 22 –75 ± 20 –49 ± 19'),
            ('Table I, note', 'Data are presented as mean ± SD.'),
        )),
    'gate1': dict(
        citation='SplitIQ #753, the Gate 1 packet of 2026-11-24, section 3, "Acceptance numbers": the bands and '
                 'tolerances this project\'s plan set from the sources beside them (approved by the owner)',
        locator='issue #753 of this repository; the table is row/targets.py:GATE1', read='FULL TEXT',
        quotes=(
            ('conventions', 'trunk angles below are the thorax or trunk segment from vertical, positive back; knee is '
                            'shank-to-thigh flexion; hip is pelvis-to-femur.'),
        )),
    'spike754': dict(
        citation='SplitIQ #754, the rowing feasibility spike (2026-11-24): erg dimensions this project estimated '
                 'where no published figure was found, each labelled estimated or inferred',
        locator='issue #754 of this repository; row/model/erg.py', read='FULL TEXT', quotes=()),
}


def resolve(key):
    """The registry's entry for ``key``. An unknown key is an error: a number never gets an empty citation."""
    if key not in REFS:
        raise KeyError(f'no reference {key!r} in row/references.py')
    return REFS[key]
