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

Entries added after the record (the arm solve's shoulder rotation, spec-759 errata row 14; the upper body's
attachments, §2.9) quote the source itself, read in full by this project; each says so in its locator.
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
                 'Model License; measured for this project on 2026-12-01 (parsed as data; its mesh is never committed '
                 'or shipped)',
        locator='3dwarehouse.sketchup.com/model/e707ef4e-3f38-46e2-96c4-69248839ae77/Rowing-machine-Concept-2; measured '
                'with the slice\'s scripts dae_measure.py and dae_parts.py', read='data',
        quotes=(
            ('scale', 'overall length 2.48 m against Concept2\'s published 2.44 m; width 0.52 m against 0.61 m'),
            ('footrests', 'two parallel footrest boards, no splay, centres 0.240 m apart, each 0.133 m wide, the board '
                          'plane 54.1° from horizontal'),
            ('handle, not used', 'its handle is 0.515 m and much more curved than Concept2\'s published 10° bend'),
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
                'at a line end joined; one quote per muscle of row/model/upper.py:ATTACH',
        read='FULL TEXT',
        quotes=(
            ('Trapezius (descending part)', 'It arises from the external occipital protuberance and the medial third '
                                            'of the superior nuchal line of the occipital bone … the superior fibers are '
                                            'inserted into the posterior border of the lateral third of the clavicle'),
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
                                  'first rib'),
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
}


def resolve(key):
    """The registry's entry for ``key``. An unknown key is an error: a number never gets an empty citation."""
    if key not in REFS:
        raise KeyError(f'no reference {key!r} in row/references.py')
    return REFS[key]
