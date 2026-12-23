"""The one registry of sources for the rowing dataset (#759): a key resolves to a citation, where to find it, how
much of it was read, and what this project quotes from it. row/targets.py and the erg table (row/model/erg.py)
name these keys, and a number without a key that resolves here is refused by their tests.

Every quote is a passage of the research record on #753 (the Gate 1 packet and its two research comments, fetched
2026-11-24) or of the stroke v2 amendment's reads (spec-759-stroke-v2.md §3), copied character for character. Where the record itself quotes a source the quotation marks are kept:
those words are the source's. Figures outside quotation marks are the record's own reading of the source. ``read``
is the record's label for how much of the source was read.

A source enters when a number or a label cites it. Two entries are this project's own documents, not outside
sources: ``gate1`` for the bands and tolerances the Gate 1 plan set, and ``spike754`` for erg dimensions the #754
spike estimated because no published figure was found.

Entries added after the record (the arm solve's shoulder rotation, spec-759 errata row 14; the upper body's
attachments, §2.9) quote the source itself, read in full by this project; each says so in its locator.

The arm's pose (#956) added the sources of the hand's, the wrist's and the thumb's ranges and two studies of rowers'
arms. Each locator says who was measured and how, and what the figures are (means, spreads, ranges). In these
entries words inside quotation marks are the source's own; a table's figures are given as the table prints them,
outside quotation marks. ``PART`` is a source of which only the parts its locator names were read: nothing else of
it is relied on.
"""

READ = ('FULL TEXT', 'FULL PAGE', 'data', 'ABSTRACT', 'PART')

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
        locator='ISBS 2012 proceedings; Concept2, 5 elite men and 5 novices; Table 1\'s peak handle force and the elite '
                'group as the slice\'s research D read the PDF\'s text layer on 2026-11-30 '
                '(ojs.ub.uni-konstanz.de/cpa/article/view/5293)', read='FULL PAGE',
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
            ('the elite group', '5 elite male rowers, National Team, mean 89.0 kg (range 84-100), 191.6 cm, age 30.4. '
                                'Concept II with a load cell on the handle, 10 consecutive strokes per rate.'),
            ('peak handle force, Table 1', '"Fp (N)", elite: 1,022 (74) at 20 spm, 1,088 (67) at 26, 1,162 (93) at 34.'),
            ('peak handle force, defined', 'Fp is "max absolute value of the handle pull force".'),
        )),
    'kleshnev2005': dict(
        citation='Kleshnev (2005), Comparison of on-water rowing with its simulation on Concept2 and RowPerfect '
                 'machines, 23rd International Symposium on Biomechanics in Sports, Beijing, pp. 130–133',
        locator='ISBS Conference Proceedings Archive, article 853: ojs.ub.uni-konstanz.de/cpa/article/view/853; Table 1 '
                '(p. 131) and the sentences quoted with it read first-hand from the PDF by this project on 2026-11-30 '
                '(the slice\'s handle-force record), each row as printed: boat, RowPerfect, Concept2, each at the '
                'training rate (T), then the racing rate (R)',
        read='FULL PAGE',
        quotes=(
            ('timing', 'C2 drive 1.21 s / rhythm 41.7 % at 20.7 spm; 0.97 s / 51.9 % at 32.1 spm → recovery 1.69 s / '
                       '0.90 s; ratio 1:1.40 / 1:0.93. (FULL PAGE, scanned)'),
            ('§1.2 table: rate, drive s, recovery s, drive : recovery',
             '20.7 / 32.1 spm | 1.21 / 0.97 | 1.69 / 0.90 | 1 : 1.40 / 1 : 0.93'),
            ('the subjects', 'Five female rowers participated in the study. The average height of the rowers was 1.80 ± '
                             '0.4 m, body mass 72.2 ± 3.6 kg.'),
            ('the handle force', 'On both rowing machines the handle force was measured using modified E-Row system '
                                 '(WEBA Sport, Austria).'),
            ('normalised in time', 'The collected data was normalized in time and typical biomechanical parameters were '
                                   'produced (Kleshnev, 1996).'),
            ('the force curve', 'Handle force curve was more rectangular in the boat and had a more peaky shape on both '
                                'machines. This can be quantified using ratio of average/maximal forces, which was higher '
                                'in the boat. Peak force at racing rate achieved earlier on water.'),
            ('Table 1', 'Derivative numerical values of rowing at training and racing stroke rates'),
            ('Table 1 row 1', 'Average Rate (str/min) 20.1 32.3 22.3 35.2 20.7 32.1'),
            ('Table 1 row 2', 'Rowing Power (W) 247 391 247 401 237 375'),
            ('Table 1 row 5', 'Drive Length (m) 1.60 1.59 1.42 1.43 1.44 1.41'),
            ('Table 1 row 6', 'Maximal Force (N) 634 602 803 806 826 840'),
            ('Table 1 row 7', 'Average Force (N) 331 342 404 427 394 430'),
            ('Table 1 row 8', 'Ratio Aver/Max Forces (%) 52.3 56.9 50.4 53.0 47.7 51.2'),
            ('Table 1 row 9', 'Position of Max. Force (%) 37.6 34.7 36.3 40.5 37.2 40.8'),
            ('Figure 1', 'Figure 1, "Average patterns of biomechanical parameters of five female rowers at racing stroke '
                         'rate": the handle-force panel\'s horizontal axis is labelled "Length (%)".'),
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
            ('the page itself, read by this project on 2026-12-01',
             '"The handle measures 19.5" long and features an ergonomic 10-degree bend."'),
        )),
    'concept2Grip': dict(
        citation='Concept2, Improve your rowing technique (training page) and Get a grip! On your indoor rower (news, '
                 '2015-06-22)',
        locator='concept2.com/training/improve-your-rowing-technique and concept2.com/news/get-grip-your-indoor-rower, '
                'read in full by this project on 2026-12-01, not from the #753 record',
        read='FULL PAGE',
        quotes=(
            ('the grip', '"Wrap your fingers comfortably around the handle with your thumbs underneath."'),
            ('the wrists', '"Wrists should stay flat and relaxed throughout the entire stroke."'),
            ('the drive', '"On the drive, the hands “hang” on the handle, similar to the starting hang position of a '
                          'pull-up."'),
            ('the width, which the owner\'s rule replaces (errata row 23)',
             '"Hands should be approximately shoulder-width apart."'),
        )),
    'c2Model3d': dict(
        citation='"Rowing machine Concept 2", a third-party 3D model on 3D Warehouse, under 3D Warehouse\'s General '
                 'Model License; measured for this project on 2026-12-01, its chain on 2026-12-03 (parsed as data; its '
                 'mesh is never committed or shipped)',
        locator='3dwarehouse.sketchup.com/model/e707ef4e-3f38-46e2-96c4-69248839ae77/Rowing-machine-Concept-2; measured '
                'with the slice\'s scripts dae_measure.py and dae_parts.py, the chain also with dae_chain.py and '
                'dae_section.py run on them; the chain\'s figures as the slice\'s errata row 40 records them', read='data',
        quotes=(
            ('scale', 'overall length 2.48 m against Concept2\'s published 2.44 m; width 0.52 m against 0.61 m'),
            ('footrests', 'two parallel footrest boards, no splay, centres 0.240 m apart, each 0.133 m wide, the board '
                          'plane 54.1° from horizontal'),
            ('handle, not used', 'its handle is 0.515 m and much more curved than Concept2\'s published 10° bend'),
            ('chain', 'the third-party model draws the chain (26 links, at rest, rising 23.79°) but no exit, sprocket '
                      'or flywheel'),
            ('chain exit, height', 'the drawn chain\'s frontmost link, 0.7101 m'),
            ('chain exit, fore and aft', 'the model\'s footboard box centre placed on the stroke\'s footplate centre (as '
                                         'the footrests were), the drawn end 0.7956 m ahead of it'),
            ('beside the chain exit, not fitted', 'the cover-centre reading (0.687–0.695 m) and the forum\'s axle (29.2 '
                                                  'cm above the rail, Models B and C, 0.5868 m on the model\'s rail) '
                                                  'reported beside it, not fitted'),
        )),
    'laiUhlrich2022': dict(
        citation='LaiUhlrich2022.osim, the OpenSim model file of OpenCap (stanfordnmbl/opencap-core), the copy this '
                 'project pins by commit and sha256 (row/inputs.py): its subtalar coordinate\'s range, a model\'s '
                 'range, not a measured norm (spec-759 errata row 26)',
        locator='github.com/stanfordnmbl/opencap-core at the commit pinned in row/inputs.py, '
                'opensimPipeline/Models/LaiUhlrich2022.osim, read by this project on 2026-12-01',
        read='data',
        quotes=(
            ('the subtalar coordinate', '<Coordinate name="subtalar_angle_r">'),
            ('its range, in radians', '<range>-0.61086523819801497 0.61086523819801497</range>'),
            ('clamped', '<clamped>true</clamped>'),
        )),
    'soucie2011': dict(
        citation='Soucie, Wang, Forsyth, Funk, Denney, Roach, Boone & the Hemophilia Treatment Center Network (2011), '
                 'Range of motion measurements: reference values and a database for comparison studies, Haemophilia '
                 '17: 500–507 (e-pub 2010-11-11); the reference values as CDC publishes them',
        locator='archive.cdc.gov/www_cdc_gov/ncbddd/jointrom/index.html (CDC, Normal Joint Range of Motion Study), read '
                'in full by this project on 2026-12-01',
        read='FULL PAGE',
        quotes=(
            ('the study', 'From November 2003 to July 2006, CDC collected range of motion (ROM) measurements of the '
                          'elbow, shoulder, hip, knee and ankle from a sample of individuals without known medical or '
                          'physical conditions affecting the joint mobility.'),
            ('the table', 'The following table provides the reference values along with 95% confidence intervals for '
                          'normal range of motion for 11 measurements taken on 5 joints. Values are provided separately '
                          'by sex and age.'),
            ('ages 20 to 44, columns', 'Reference Values for Normal Joint Range of Motion- ages 20 – 44 Motion Females '
                                       'Males'),
            ('ages 20 to 44, pronation', 'Elbow pronation 82.0 (81.0 – 83.0) 76.9 (75.6 – 78.2)'),
            ('ages 20 to 44, supination', 'Elbow supination 90.6 (89.2 – 92.0) 85.0 (83.8 – 86.2)'),
            ('ages 20 to 44, shoulder flexion', 'Shoulder flexion 172.0 (170.9 – 173.1) 168.8 (167.3 – 170.3)'),
            ('ages 20 to 44, elbow flexion', 'Elbow flexion 150.0 (149.1 – 150.9) 144.6 (143.6 – 145.6)'),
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
    'gray1918': dict(
        citation='Gray (1918), Anatomy of the Human Body, 20th edition, thoroughly revised and re-edited by Warren H. '
                 'Lewis, Philadelphia: Lea & Febiger (public domain)',
        locator='archive.org/details/anatomyofhumanbo1918gray: its full OCR text, read in full by this project on '
                '2026-12-01, not from the #753 record. Quoted as the text reads, whitespace collapsed and words broken '
                'at a line end joined (so the OCR\'s "vertebrse" stands in one quote); one quote per muscle of '
                'row/model/upper.py:ATTACH, and one per muscle of its NO_SHARE, read in the same text on 2026-12-19 '
                '(#956: the trapezius\'s transverse part, p. 432) and on 2026-12-21 (#998: scalenus anterior, p. 396, '
                'whose quote serves both tables; iliocostalis lumborum, iliocostalis cervicis and longissimus '
                'thoracis, which Gray names Longissimus dorsi, p. 399; serratus posterior superior, p. 404)',
        read='FULL TEXT',
        quotes=(
            ('Trapezius (descending part)', 'It arises from the external occipital protuberance and the medial third '
                                            'of the superior nuchal line of the occipital bone … the superior fibers are '
                                            'inserted into the posterior border of the lateral third of the clavicle'),
            ('Trapezius (transverse part)', 'the middle fibers into the medial margin of the acromion, and into the '
                                            'superior lip of the posterior border of the spine of the scapula'),
            ('Rhomboid major', 'The Rhomboideus major (Fig. 409) arises by tendinous fibers from the spinous processes '
                               'of the second, third, fourth, and fifth thoracic vertebrae and the supraspinal ligament, '
                               'and is inserted into a narrow tendinous arch, attached above to the lower part of the '
                               'triangular surface at the root of the spine of the scapula'),
            ('Rhomboid minor', 'from the spinous processes of the seventh cervical and first thoracic vertebrae. It is '
                               'inserted into the base of the triangular smooth surface at the root of the spine of the '
                               'scapula'),
            ('Subclavius', 'It arises by a short, thick tendon from the first rib and its cartilage at their junction, in '
                           'front of the costoclavicular ligament; the fleshy fibers proceed obliquely upward and '
                           'lateralward, to be inserted into the groove on the under surface of the clavicle between the '
                           'costoclavicular and conoid ligaments.'),
            ('Scalenus anterior', 'It arises from the anterior tubercles of the transverse processes of the third, '
                                  'fourth, fifth, and sixth cervical vertebrae, and descending, almost vertically, is '
                                  'inserted by a narrow, flat tendon into the scalene tubercle on the inner border of the '
                                  'first rib, and into the ridge on the upper surface of the rib in front of the '
                                  'subclavian groove.'),
            ('Teres major', 'which arises from the oval area on the dorsal surface of the inferior angle of the scapula '
                            '… end in a flat tendon, about 5 cm. long, which is inserted into the crest of the lesser '
                            'tubercle of the humerus.'),
            ('Teres minor', 'The Teres minor (Fig. 412) is a narrow, elongated muscle, which arises from the dorsal '
                            'surface of the axillary border of the scapula for the upper two-thirds of its extent … the '
                            'upper ones end in a tendon which is inserted into the lowest of the three impressions on the '
                            'greater tubercle of the humerus'),
            ('Infraspinatus', 'The Infraspinatus (Fig. 412) is a thick triangular muscle, which occupies the chief part '
                              'of the infraspinatous fossa; it arises by fleshy fibers from its medial two-thirds … is '
                              'inserted into the middle impression on the greater tubercle of the humerus.'),
            ('Supraspinatus', 'The Supraspinatus (Fig. 412) occupies the whole of the supraspinatous fossa, arising from '
                              'its medial two-thirds, and from the strong supraspinatous fascia. … is inserted into the '
                              'highest of the three impressions on the greater tubercle of the humerus'),
            ('Coracobrachialis', 'It arises from the apex of the coracoid process, in common with the short head of the '
                                 'Biceps brachii, and from the intermuscular septum between the two muscles; it is '
                                 'inserted by means of a flat tendon into an impression at the middle of the medial '
                                 'surface and border of the body of the humerus'),
            ('Biceps brachii (long head)', 'The long head arises from the supraglenoid tuberosity at the upper margin of '
                                           'the glenoid cavity … a flattened tendon, which is inserted into the rough '
                                           'posterior portion of the tuberosity of the radius'),
            ('Biceps brachii (short head)', 'from the apex of the coracoid process, in common with the Coracobrachialis. '
                                            '… a flattened tendon, which is inserted into the rough posterior portion of '
                                            'the tuberosity of the radius'),
            ('Triceps brachii (long head)', 'The long head arises by a flattened tendon from the infraglenoid tuberosity '
                                            'of the scapula … Some of the fibers are directed downward to the olecranon, '
                                            'while others converge to the tendon of insertion.'),
            ('Triceps brachii (medial head)', 'The medial head arises from the posterior surface of the body of the '
                                              'humerus, below the groove for the radial nerve … Some of the fibers are '
                                              'directed downward to the olecranon'),
            ('Anconeus', 'It arises by a separate tendon from the back part of the lateral epicondyle of the humerus ; its '
                         'fibers diverge and are inserted into the side of the olecranon, and upper fourth of the dorsal '
                         'surface of the body of the ulna.'),
            ('Flexor carpi radialis', 'It arises from the medial epicondyle by the common tendon … The tendon is inserted '
                                      'into the base of the second metacarpal bone'),
            ('Flexor digitorum superficialis (radial head)', 'The radial head arises from the oblique line of the radius, '
                                                             'extending from the radial tuberosity to the insertion of the '
                                                             'Pronator teres. … the tendon divides and is inserted into '
                                                             'the sides of the second phalanx about its middle.'),
            ('Pronator teres (humeral head)', 'The humeral head, the larger and more superficial, arises immediately '
                                              'above the medial epicondyle … ends in a flat tendon, which is inserted '
                                              'into a rough impression at the middle of the lateral surface of the body '
                                              'of the radius.'),
            ('Pronator teres (ulnar head)', 'The ulnar head is a thin fasciculus, which arises from the medial side of '
                                            'the coronoid process of the ulna … inserted into a rough impression at the '
                                            'middle of the lateral surface of the body of the radius.'),
            ('Supinator', 'The two planes arise in common — the superficial one by tendinous and the deeper by muscular '
                          'fibers— from the lateral epicondyle of the humerus … The superficial fibers surround the '
                          'upper part of the radius, and are inserted into the lateral edge of the radial tuberosity and '
                          'the oblique line of the radius'),
            ('Abductor pollicis longus', 'It arises from the lateral part of the dorsal surface of the body of the ulna '
                                         '… and is inserted into the radial side of the base of the first metacarpal '
                                         'bone.'),
            ('Extensor pollicis longus', 'It arises from the lateral part of the middle third of the dorsal surface of '
                                         'the body of the ulna below the origin of the Abductor pollicis longus … and is '
                                         'finally inserted into the base of the last phalanx of the thumb.'),
            ('External oblique', 'It arises, by eight fleshy digitations, from the external surfaces and inferior '
                                 'borders of the lower eight ribs … Those from the lowest ribs pass nearly vertically '
                                 'downward, and are inserted into the anterior half of the outer lip of the iliac crest'),
            ('Internal oblique', 'It arises, by fleshy fibers, from the lateral half of the grooved upper surface of the '
                                 'inguinal ligament, from the anterior two-thirds of the middle lip of the iliac crest, '
                                 'and from the posterior lamella of the lumbodorsal fascia. … The most posterior fibers '
                                 'pass almost vertically upward, to be inserted into the inferior borders of the '
                                 'cartilages of the three lower ribs'),
            ('Quadratus lumborum', 'It arises by aponeurotic fibers from the iliolumbar ligament and the adjacent portion '
                                   'of the iliac crest for about 5 cm., and is inserted into the lower border of the last '
                                   'rib for about half its length'),
            ('Iliocostalis thoracis', 'The Iliocostalis dorsi (Musculus accessorius) arises by flattened tendons from the '
                                      'upper borders of the angles of the lower six ribs … and are inserted into the '
                                      'upper borders of the angles of the upper six ribs and into the back of the '
                                      'transverse process of the seventh cervical vertebra.'),
            ('Iliocostalis lumborum', 'The Sacrospinalis arises from the anterior surface of a broad and thick tendon, '
                                      'which is attached to the medial crest of the sacrum, to the spinous processes of '
                                      'the lumbar and the eleventh and twelfth thoracic vertebrae, and the supraspinal '
                                      'ligament, to the back part of the inner lip of the iliac crests and to the '
                                      'lateral crests of the sacrum … The muscular fibers form a large fleshy mass which '
                                      'splits, in the upper lumbar region into three columns, viz., a lateral, the '
                                      'Iliocostalis, an intermediate, the Longissimus, and a medial, the Spinalis. … The '
                                      'Iliocostalis lumborum (Iliocostalis muscle; Sacrolumbalis muscle) is inserted, by '
                                      'six or seven flattened tendons, into the inferior borders of the angles of the '
                                      'lower six or seven ribs.'),
            ('Iliocostalis cervicis', 'The Iliocostalis cervicis (Cervicalis ascendens) arises from the angles of the '
                                      'third, fourth, fifth, and sixth ribs, and is inserted into the posterior tubercles '
                                      'of the transverse processes of the fourth, fifth, and sixth cervical vertebrse.'),
            ('Longissimus thoracis', 'The Longissimus dorsi is the intermediate and largest of the continuations of the '
                                     'Sacrospinalis. In the lumbar region, where it is as yet blended with the '
                                     'Iliocostalis lumborum, some of its fibers are attached to the whole length of the '
                                     'posterior surfaces of the transverse processes and the accessory processes of the '
                                     'lumbar vertebrae, and to the anterior layer of the lumbodorsal fascia. In the '
                                     'thoracic region it is inserted, by rounded tendons, into the tips of the transverse '
                                     'processes of all the thoracic vertebrae, and by fleshy processes into the lower '
                                     'nine or ten ribs between their tubercles and angles.'),
            ('Serratus posterior superior', 'It arises by a thin and broad aponeurosis from the lower part of the '
                                            'ligamentum nuchae, from the spinous processes of the seventh cervical and '
                                            'upper two or three thoracic vertebrae and from the supraspinal ligament. '
                                            'Inclining downward and lateralward it becomes muscular, and is inserted, by '
                                            'four fleshy digitations, into the upper borders of the second, third, '
                                            'fourth, and fifth ribs, a little beyond their angles.'),
            ('Latissimus dorsi', 'It arises by tendinous fibers from the spinous processes of the lower six thoracic '
                                 'vertebrae and from the posterior layer of the lumbodorsal fascia … and is inserted into '
                                 'the bottom of the intertubercular groove of the humerus'),
            ('Pectoralis minor', 'It arises from the upper margins and outer surfaces of the third, fourth, and fifth ribs, '
                                 'near their cartilage … which is inserted into the medial border and upper surface of the '
                                 'coracoid process of the scapula.'),
            ('Deltoid (acromial part)', 'from the lateral margin and upper surface of the acromion … which is inserted into '
                                        'the deltoid prominence on the middle of the lateral side of the body of the '
                                        'humerus.'),
            ('Deltoid (clavicular part)', 'It arises from the anterior border and upper surface of the lateral third of '
                                          'the clavicle … which is inserted into the deltoid prominence on the middle of '
                                          'the lateral side of the body of the humerus.'),
            ('Pectoralis major (clavicular part)', 'It arises from the anterior surface of the sternal half of the clavicle '
                                                   '… which is inserted into the crest of the greater tubercle of the '
                                                   'humerus.'),
            ('Pectoralis major (sternocostal part)', 'from half the breadth of the anterior surface of the sternum, as low '
                                                     'down as the attachment of the cartilage of the sixth or seventh rib; '
                                                     'from the cartilages of all the true ribs … which is inserted into '
                                                     'the crest of the greater tubercle of the humerus.'),
            ('Pectoralis major (abdominal part)', 'and from the aponeurosis of the Obliquus externus abdominis. … which is '
                                                  'inserted into the crest of the greater tubercle of the humerus.'),
            ('Subscapularis', 'arises from its medial two-thirds and from the lower two-thirds of the groove on the axillary '
                              'border of the bone. … end in a tendon which is inserted into the lesser tubercle of the '
                              'humerus and the front of the capsule of the shoulder-joint.'),
            ('Brachialis', 'It arises from the lower half of the front of the humerus … Its fibers converge to a thick '
                           'tendon, which is inserted into the tuberosity of the ulna and the rough depression on the '
                           'anterior surface of the coronoid process.'),
            ('Triceps brachii (lateral head)', 'The lateral head arises from the posterior surface of the body of the '
                                               'humerus, between the insertion of the Teres minor and the upper part of the '
                                               'groove for the radial nerve … Some of the fibers are directed downward to '
                                               'the olecranon'),
            ('Brachioradialis', 'It arises from the upper two-thirds of the lateral supracondylar ridge of the humerus … a '
                                'flat tendon, which is inserted into the lateral side of the base of the styloid process '
                                'of the radius.'),
            ('Extensor digitorum', 'The Extensor digitorum communis arises from the lateral epicondyle of the humerus, by '
                                   'the common tendon … The tendons then diverge on the back of the hand, and are inserted '
                                   'into the second and third phalanges of the fingers'),
            ('Extensor carpi ulnaris (humeral head)', 'It arises from the lateral epicondyle of the humerus, by the common '
                                                      'tendon … and is inserted into the prominent tubercle on the ulnar '
                                                      'side of the base of the fifth metacarpal bone.'),
            ('Extensor carpi ulnaris (ulnar head)', 'by an aponeurosis from the dorsal border of the ulna in common with the '
                                                    'Flexor carpi ulnaris and the Flexor digitorum profundus … and is '
                                                    'inserted into the prominent tubercle on the ulnar side of the base of '
                                                    'the fifth metacarpal bone.'),
            ('Palmaris longus', 'It arises from the medial epicondyle of the humerus by the common tendon … and is inserted '
                                'into the central part of the transverse carpal ligament and lower part of the palmar '
                                'aponeurosis'),
            ('Flexor carpi ulnaris (ulnar head)', 'arises from the medial margin of the olecranon and from the upper '
                                                  'two-thirds of the dorsal border of the ulna … and is inserted into the '
                                                  'pisiform bone'),
            ('Flexor digitorum superficialis (humeroulnar head)', 'The humeral head arises from the medial epicondyle of '
                                                                  'the humerus by the common tendon … the tendon divides '
                                                                  'and is inserted into the sides of the second phalanx '
                                                                  'about its middle.'),
            ('Flexor digitorum profundus', 'It arises from the upper three-fourths of the volar and medial surfaces of the '
                                           'body of the ulna … and are finally inserted into the bases of the last '
                                           'phalanges.'),
            ('Extensor indicis', 'It arises, from the dorsal surface of the body of the ulna below the origin of the '
                                 'Extensor pollicis longus … joins the ulnar side of the tendon of the Extensor digitorum '
                                 'communis which belongs to the index finger.'),
            ('Extensor carpi radialis longus', 'It arises from the lower third of the lateral supracondylar ridge of the '
                                               'humerus … It is inserted into the dorsal surface of the base of the '
                                               'second metacarpal bone, on its radial side.'),
            ('Extensor carpi radialis brevis', 'It arises from the lateral epicondyle of the humerus, by a tendon common '
                                               'to it and the three following muscles … and is inserted into the dorsal '
                                               'surface of the base of the third metacarpal bone on its radial side.'),
            ('Flexor carpi ulnaris (humeral head)', 'The humeral head arises from the medial epicondyle of the humerus by '
                                                    'the common tendon … and is inserted into the pisiform bone'),
            ('Flexor pollicis longus', 'It arises from the grooved volar surface of the body of the radius … is inserted '
                                       'into the base of the distal phalanx of the thumb.'),
            ('Pronator quadratus', 'It arises from the pronator ridge on the lower part of the volar surface of the body '
                                   'of the ulna … to be inserted into the lower fourth of the lateral border and the volar '
                                   'surface of the body of the radius.'),
            ('Rectus abdominis', 'It is much broader, but thinner, above than below, and arises by two tendons; the '
                                 'lateral or larger is attached to the crest of the pubis … The muscle is inserted by '
                                 'three portions of unequal size into the cartilages of the fifth, sixth, and seventh '
                                 'ribs.'),
        )),
    'sheehan2010': dict(
        citation='Sheehan (2010), J Foot Ankle Res 3: 13 (CC BY 2.0), n = 25',
        locator='PMC2912255 (Europe PMC), read in full for the stroke v2 amendment (spec-759-stroke-v2.md §3)',
        read='FULL TEXT',
        quotes=(
            ('Table 1, talocrural, "Current"', 'Cor 84.5° (SD 12.9°), Sag 22.0° (SD 41.7°), Ax 105.8° (SD 12.2°), Rot '
                                              '31.7° (SD 11.3°), Trans −0.5 mm'),
            ('its tibial z axis', '"The temporary tibial z-axis (~ tz ) was defined as the unit vector connecting the most '
                                  'lateral and medial tibial points on the axial image. These points were identified by '
                                  'finding the point at the greatest concavity on medial malleolus and on the edge of the '
                                  'tibia just anterior to the fibula, respectively."'),
            ('Ax', 'Its text gives no zero or sign for Ax'),
        )),
    'fassbind2011': dict(
        citation='Fassbind et al. (2011), J Biomech Eng 133(10): 104502, a US Government work',
        locator='PMC3705894, read through a fetch tool for the stroke v2 amendment (spec-759-stroke-v2.md §3): the '
                'quotes as the tool returned them',
        read='FULL PAGE',
        quotes=(
            ('Table 3, "External rotation in transverse plane, relative to coronal plane (deg)"',
             '"Sheehan (2010): 15.8 ± 12.2"; "Current study (FHA 1→8): 16.1 ± 6.2"'),
            ('its planes', '"These planes are coincident with the MRI scanner coordinate system and not specific to a '
                           'subject\'s anatomy."'),
        )),
    'almquist2011': dict(
        citation='Almquist et al. (2011), BMC Musculoskelet Disord 12: 291 (CC BY 2.0)',
        locator='BMC Musculoskeletal Disorders 12: 291, read in full for the stroke v2 amendment '
                '(spec-759-stroke-v2.md §3)',
        read='FULL TEXT',
        quotes=(
            ('Table 1, total rotation', '"30°/3 Nm 28 ± 8 29 ± 7" and "30°/End-feel 78 ± 11"'),
            ('the zero', '"The neutral position of "zero degree" rotation was defined as each individual subject\'s '
                         'resting position of the knee at each flexion angle."'),
        )),
    'chen2014': dict(
        citation='Chen et al. (2014), J Orthop Surg Res 9: 65 (CC BY 4.0)',
        locator='Journal of Orthopaedic Surgery and Research 9: 65, read in full for the stroke v2 amendment '
                '(spec-759-stroke-v2.md §3)',
        read='FULL TEXT',
        quotes=(
            ('the study', '"Thirty volunteers with healthy knees", kinematic MRI'),
            ('Table 4, internal rotation over 0–8°', '3.14° ± 0.85° (0–40°: 11.40 ± 3.0)'),
            ('Table 5, external rotation over 40–0°', '11.55 ± 3.2'),
        )),
    'menadue2006': dict(
        citation='Menadue et al. (2006), BMC Musculoskelet Disord 7: 60 (CC BY)',
        locator='PMC1550229, read in full for the stroke v2 amendment (spec-759-stroke-v2.md §3)',
        read='FULL TEXT',
        quotes=(
            ('the study', '"Active inversion and eversion range of motion was therefore measured in both ankles of 30 '
                          'subjects (N = 60 ankles)."'),
            ('day 1, all observers', 'sitting, eversion 11.1 ± 7.4° and inversion 31.5 ± 8.8°; prone, 8.3 ± 3.6° and '
                                     '15.0 ± 6.1°'),
        )),
    'fisaKorner': dict(
        citation='Körner, "A Comparative Analysis of the GDR and Adam Styles", FISA Coaching Development Programme '
                 'Course, Level III, section 2 (water rowing; it reports 1976–77 work)',
        locator='worldrowing.com, 3Chapter2_English-1.pdf: pp. 27–28 and 30–31 read first-hand, as page images, for '
                'the stroke v2 amendment (spec-759-stroke-v2.md §3, V9)',
        read='FULL PAGE',
        quotes=(
            ('p. 31, item 2', '"2. Legs and trunk should move simultaneously after the catch."'),
            ('p. 31, item 3', '"3. The leg push should be combined with a long upper body swing. The arm pull should '
                              'begin when the hands are about at the level of the knees."'),
            ('p. 31, item 4', '"4. Legs and trunk should continue their full range of motion until the finish at which '
                              'point they stabilise the increasingly strong arm pull."'),
            ('p. 31, item 6', '"6. After the blade leaves the water and the hands swing away with the oarhandle, the '
                              'trunk moves out of the bow and is followed by the seat in an easy and controlled manner."'),
            ('p. 30', '"the arm pull begins only when the upper body and legs have overcome the greatest resistance, '
                      'approximately when the hands are just in front of the knees."'),
        )),
    'fisaL3Technique': dict(
        citation='FISA Coaching Development Programme: Handbook – Level III, chapter 3, "Intermediate Rowing '
                 'Technique"; its photographs are of a Concept2 erg',
        locator='worldrowing.com (PDF): pp. 40–45 read first-hand, as page images, for the stroke v2 amendment '
                '(spec-759-stroke-v2.md §3, V9)',
        read='FULL PAGE',
        quotes=(
            ('p. 41, the drive', '"Although the first half of the drive relies primarily on the legs, the upper body has '
                                 'also been initiated but lags behind the leg thrust. During the drive, the back muscles '
                                 'accelerate to catch up to the leg drive with the shoulders and arms finishing."'),
            ('p. 40, the drive\'s caption', '"E – During the drive the order is legs-body-arms."'),
            ('p. 41, the recovery', '"The hands execute a quick and fluid movement of pushing the oars away from the '
                                    'body which will be followed by the forward swing of the upper body."'),
            ('p. 40, the recovery\'s captions', '"B – Arm starts the recovery", "C – followed by the body", "D – and the '
                                                'gliding starts (arm-body-legs)"'),
        )),
    'jensen2023': dict(
        citation='Jensen et al. (2023), Mach. Learn. Knowl. Extr. 5: 237–251 (CC BY)',
        locator='doi:10.3390/make5010015: pp. 237–245 read first-hand, as page images, for the stroke v2 amendment '
                '(spec-759-stroke-v2.md §3, V9); pp. 246–251 not read',
        read='FULL PAGE',
        quotes=(
            ('the study', '12 elite heavyweight men from the Canadian national team; an RP3 sliding erg at 20, 24, 28, '
                          '32 and 36 spm; electrogoniometers at the elbow, hip and knee'),
            ('p. 243', '"This is followed by a rapid and consistent increase in elbow flexion angular velocity beginning '
                       'at ~35% of the drive and reaching a peak at 75% of the drive."'),
            ('Figure 6 (p. 245), read by eye', 'the elbow\'s reconstructed flexion speed peaks just above the 400 deg/s '
                                               'gridline. It is a PCA reconstruction of the top and bottom 100 strokes '
                                               'over all five rates, not a tabulated mean'),
        )),
    'elliottIsbs': dict(
        citation='Elliott, Schneider, Zebas & Layne, Electromyographic responses and force application associated '
                 'with two land rowing modes, International Symposium on Biomechanics in Sports (ISBS); its year is '
                 'not printed in the text this project read (no open licence: the archive states that its authors can '
                 'retain copyright, granting ISBS the right of first publication; cited for facts only)',
        locator='ISBS Conference Proceedings Archive: ojs.ub.uni-konstanz.de/cpa/article/view/2625/2467; the PDF\'s '
                'text layer (an OCR, garbled in places; Figure 1 unreadable) read by the slice\'s research L on '
                '2026-12-04 (research-L-knee-demand.md), for the activation\'s knee and elbow demands (errata row 41)',
        read='FULL TEXT',
        quotes=(
            ('the study', '11 experienced lightweight men on a Concept II (static, old model) and a Gjessing, 30-31 '
                          'spm.'),
            ('the quadriceps (Discussion, citing Lamb, and Daireaux and Pottier)',
             '"The majority of the quadriceps\' involvement including onset and burst duration occurred in the first '
             'half of the drive phase."'),
            ('the biceps brachii and the arms (Results, Discussion and Conclusion)',
             '"The biceps brachii were the last muscles activated." and "The biceps brachii activation onset occurred '
             'following force initiation in all subjects across both machines." and "The arm muscles are used '
             'minimally to initiate force at the beginning of the rowing motion."'),
        )),
    'shaharudin2014': dict(
        citation='Shaharudin, Zanotto & Agrawal (2014), J Sports Sci Med 13: 793–800 (© Journal of Sports Science and '
                 'Medicine, as the article prints it; the journal\'s site names CC BY-NC-ND 4.0 and allows personal, '
                 'non-commercial use; cited for facts only)',
        locator='jssm.org/13-4-793.p_d_f (PMC4234948); the text read by the slice\'s research L on 2026-12-04 '
                '(research-L-knee-demand.md), its Figure 1\'s EMG curves not viewed, for the activation\'s elbow '
                'demand (errata row 41)',
        read='FULL TEXT',
        quotes=(
            ('the study', 'Untrained subjects, 6 min maximal, on "slides" (SE) and fixed (FE) ergometers; the text says '
                          'only that a Concept 2 interface was used.'),
            ('the fixed ergometer (Results)', '"Synergy #2 was active during the second half of the drive phase and was '
                                              'contributed by BR and DM" (FE; BR brachioradialis, DM medius deltoid)'),
            ('the slides ergometer (Results), reported beside it',
             '"Synergy #2 comprised upper limb muscles (BR, TR and DM) and was activated during first half of the '
             'recovery phase" (SE)'),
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
    'errata759': dict(
        citation='The owner\'s decisions on spec-759 (the slice\'s errata), this project\'s own record',
        locator='the slice\'s errata table, row 23 (2026-12-01)', read='FULL TEXT',
        quotes=(
            ('row 23', 'i only want the model to row with correct form to the machine that the rower sits on. if there '
                       'are minor differences to the concept 2 i can live with it'),
            ('row 23, the grip', 'set hands as wide as possible while fully gripping the handle'),
            ('row 23, the feet', 'a straighter foot angle seems better'),
        )),
    'strokeV2': dict(
        citation='The stroke v2 amendment to spec-759 (spec-759-stroke-v2.md), approved by the owner at the slice\'s '
                 'second Gate 2 (2026-12-02), this project\'s own record',
        locator='the amendment\'s V5, "Bounds, read first-hand", from its probe p1; tests/row/test_row_fk.py holds the '
                'committed hinge\'s axis to p1\'s at yaw 20', read='FULL TEXT',
        quotes=(
            ('V5, the yaw', 'Our hinge reads 30.7° at yaw 0 and 10.6° at yaw 20, measured against the tibia-only '
                            'distal line, our stand-in for Sheehan\'s tibial z axis (quoted in §3).'),
        )),
    'armPose956': dict(
        citation='SplitIQ #956, the rowing arm\'s pose: the numbers this project set where no source gives one, each '
                 'named a design number where it is used and printed with its value in docs/row/REFERENCES.md, "The '
                 'arm and the hand"',
        locator='issue #956 of this repository; row/model/armrow.py, row/model/rowarm.py and row/model/erg.py',
        read='FULL TEXT', quotes=()),
    'ertel2023': dict(
        citation='Ertel, Mornieux, Simon & Gauchard (2023), Characterizing the effects of an ergonomic handle on upper '
                 'limbs kinematics and neuromuscular activity, comfort, and performance during ergometer rowing, '
                 'Applied Ergonomics 113: 104093 (CC BY-NC 4.0, non-commercial: cited for numbers read from its '
                 'graphs and one short quote)',
        locator='doi:10.1016/j.apergo.2023.104093; the authors\' manuscript on HAL (hal-04187983), read in full by '
                'this project on 2026-12-12. 29 rowers of national or international level (6 women, 23 men), the '
                'left arm, four inertial units, a mobile ergometer with the regular circular handle; the group\'s '
                'mean and SD at the rowers\' competitive rate are what is used. The curves of its Figure 3 are read '
                'off the graphs by eye at nine points of the stroke cycle (row/model/ertelgraphs.py): graph '
                'readings, not figures the paper prints',
        read='FULL TEXT',
        quotes=(
            ('the licence', 'Distributed under a Creative Commons CC BY-NC 4.0 - Attribution - Non-commercial use - '
                            'International License'),
            ('the angles', '"elbow (flexion-extension with 0° at full extension), and shoulder '
                           '(antepulsion-retropulsion in the sagittal plane and abduction-adduction in the frontal '
                           'plane with 0° corresponding to a neutral hanging arm)"'),
        )),
    'urbanczyk2021': dict(
        citation='Urbanczyk (2021), Using biomechanics to define the role of the upper extremity in rowing '
                 'performance, PhD thesis, Imperial College London (its repository page lists it as open access under '
                 'CC BY-NC 4.0; that was read through a summarising fetch, not as the licence\'s own text)',
        locator='spiral.imperial.ac.uk/entities/publication/28f32891-62d1-43c7-b89d-4ceddf6d506c; read in part by '
                'this project, first-hand from the thesis\'s text: Table 6.3 (the angles\' conventions), Figure 6.3 '
                '(the forearm\'s rotation over the stroke, read off the graph at the catch, good to about 3°) and '
                'Table 6.4 (the maxima). 36 rowers (20 women, 16 men) on a Concept 2 Model D, the right arm, optical '
                'motion capture; group means. Cited for where measured rowers hold the forearm on straight arms, '
                'beside the anchor of row/model/armrow.py (docs/SIMPLIFICATIONS.md)',
        read='PART',
        quotes=(
            ('the elbow\'s zero (Table 6.3)', '"fully extended and supinated"'),
            ('the forearm at the catch (Figure 6.3, a graph reading)', 'about 93° of pronation from that zero'),
            ('the forearm at the finish (Table 6.4)', '"Max Supination 56.4 to 57.5"'),
        )),
    'holzbauer2021': dict(
        citation='Holzbauer, Hopfner, Haslhofer, Kwasny, Duscher & Froschauer (2021), Radial and palmar active range '
                 'of motion measurement: reliability of six methods in healthy adults, J Plast Surg Hand Surg 55(1): '
                 '41–47 (open access)',
        locator='doi:10.1080/2000656X.2020.1828899; read in full by this project on 2026-12-13. 29 healthy adults (16 '
                'women, 13 men, median age 24, 20 to 34), the dominant hand, active movement, three examiners. The '
                'figures used are the angle between the first and second metacarpals: means and SDs, with the least '
                'and the most of all three examiners\' readings in brackets. The paper finds the palmar reading\'s '
                'agreement between examiners poor (ICC 0.339)',
        read='FULL TEXT',
        quotes=(
            ('the planes', '"\'Radial\' indicates a measurement plane parallel to the palm, and \'palmar\' a plane '
                           'perpendicular to the palm."'),
            ('the angle between the two bones',
             '"the Moeltgen goniometer\'s pivot was placed over the thumb CMC joint and the 2 branches were aligned '
             'to the mid-dorsal points of the first and second metacarpal heads in maximal adduction ... and '
             'abduction"'),
            ('Table 1, the intermetacarpal angle, mean ± SD (range), degrees',
             'radial adduction 23.0 ± 4.9 (0–35); radial abduction 51.5 ± 7.7 (30–72); palmar abduction 47.2 ± 7.3 '
             '(34–70)'),
        )),
    'ifssh': dict(
        citation='International Federation of Societies for Surgery of the Hand (2001), Terminology for Hand Surgery, '
                 'chapter 5, Atlas of surface anatomy and joint motion (the Federation\'s web copy)',
        locator='ifssh.info/terminology_hand_surgery.php, the chapter\'s PDF; its pages on the thumb (10 to 12) read '
                'first-hand by this project on 2026-12-13. A terminology, not a measured sample: it gives its arcs '
                'as an orientation. Cited for which angle the thumb base\'s range is measured as. The misprints in '
                'the quotes are the source\'s',
        read='PART',
        quotes=(
            ('palmar abduction', '"the movement in wich the thumb metacarpal moves away from the index metacarpal at '
                                 'right angle to the plane of the palm. It is measured by the angle formed between the '
                                 'thumb and the index metacarpals, averaging about 40º."'),
            ('radial abduction', '"the movement in which the thumb metacarpal moves away from the index finger '
                                 'metacarpal in the plane of the palm. It is measured by the angle formed between the '
                                 'thumb and index metacarpals, averaging about 40º."'),
            ('adduction', '"the opposite of radial abduction. The thumb metacarpal moves towards the center of the '
                          'palm. The thumb al the T-MC joint is limited to about 15º"'),
        )),
    'barakat2013': dict(
        citation='Barakat, Field & Taylor (2013), The range of movement of the thumb, HAND 8: 179–182',
        locator='doi:10.1007/s11552-013-9492-y; all four pages read by this project on 2026-12-13. 100 consecutive '
                'people without thumb pathology (62 women, 38 men, mean age 26, 18 to 37), the right thumb, two '
                'examiners; the paper does not say whether the movement was active or passive. The figures are means '
                'and SDs, with the least and the most measured in brackets',
        read='FULL TEXT',
        quotes=(
            ('the knuckle (metacarpophalangeal joint), mean ± SD (range), degrees',
             'flexion 60 ± 5.5 (43–70); extension 8.1 ± 4.4 (0–15)'),
            ('the end joint (interphalangeal joint), mean ± SD (range), degrees',
             'flexion 88 ± 2.3 (80–90); extension 12 ± 9.2 (0–45)'),
            ('the end joint\'s extension', '"The variability of the IPJ extension is markedly greater than any other '
                                           'range of movement"'),
        )),
    'mohamedIbrahim2024': dict(
        citation='Mohamed Ibrahim et al. (2024), The Normal Active Range of Motion of the Index, Middle, Ring, and '
                 'Little Fingers in a Sample of Indian Population, Indian J Plast Surg 57(4): 248–255 (CC BY-NC-ND: '
                 'cited for one table\'s figures and one short quote)',
        locator='doi:10.1055/s-0044-1788593 (PMC11436331); the Methods, Tables 1 and 2 and the Results read '
                'first-hand by this project on 2026-12-12, the rest not read. 195 volunteers (116 men, 79 women), both '
                'hands (390), active movement, a goniometer. The figures are the national means and SDs; the national '
                'SD pools four centres whose means differ',
        read='PART',
        quotes=(
            ('how the angles are given', '"all flexion ROM and hyperextension ROM as a positive value measured from '
                                         'the neutral position"'),
            ('Table 2, National (mean ± SD), degrees: flexion, hyperextension at the knuckle / the middle joint / the '
             'end joint',
             'index 86.0 ± 9.2, 25.7 ± 6.8 / 97.2 ± 16.9, 13.7 ± 7.8 / 81.6 ± 13.9, 6.0 ± 6.0; middle 86.6 ± 10.4, 24.7 '
             '± 6.7 / 96.2 ± 15.8, 15.6 ± 8.1 / 84.5 ± 13.1, 8.4 ± 6.7; ring 84.2 ± 8.6, 22.3 ± 7.1 / 96.0 ± 15.9, 16.2 '
             '± 8.0 / 82.1 ± 14.6, 8.1 ± 6.8; little 85.0 ± 8.4, 26.3 ± 6.2 / 91.8 ± 12.7, 13.2 ± 8.4 / 84.6 ± 12.9, 6.8 '
             '± 6.7'),
        )),
    'fan2019': dict(
        citation='Fan, Cepek, Symonette, Ross, Chinchalkar & Grant (2019), Variation of Grip Strength and Wrist Range '
                 'of Motion with Forearm Rotation in Healthy Young Volunteers Aged 23 to 30, J Hand Microsurg 11(2): '
                 '88–93 (© Thieme, no open licence on the page: cited for four figures and one line)',
        locator='doi:10.1055/s-0038-1676134 (PMC6692155); read in part by this project on 2026-12-16: the abstract, '
                'and Table 1 as the public PMC page shows it. The rest of the paper was not read, so how the wrist '
                'was measured (the instrument, active or passive) is not known here. The figures are means of the '
                'men, the forearm in pronation; the table gives each with an SD and for both hands, and each figure '
                'used is the smaller of the two hands\' means',
        read='PART',
        quotes=(
            ('the sample (abstract)', '"a convenience sample of 30 healthy male and female volunteers between 23 and '
                                      '30 years of age"'),
            ('Table 1, men, the forearm in pronation: the smaller of the two hands\' means, degrees',
             'ulnar deviation 28 (the nondominant hand); radial deviation 23.9, extension 62.7 and flexion 70.3 (the '
             'dominant hand)'),
        )),
}


def resolve(key):
    """The registry's entry for ``key``. An unknown key is an error: a number never gets an empty citation."""
    if key not in REFS:
        raise KeyError(f'no reference {key!r} in row/references.py')
    return REFS[key]
