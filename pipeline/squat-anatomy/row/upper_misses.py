"""The upper body's misses of D11 that this slice accepts (spec-759 errata row 21, Scott 2026-12-01): after D10's
repair, run in full, these 34 muscles still miss a rule at some of the stroke's samples (43 rows: nine miss both).
Each is pinned with its figure as measured (the parietal bone judged on its stricter normal side, collide.py):
(muscle, rule, worst, sample), the rule 'depth' (its deepest judged vertex inside bone, mm;
the limit is 3.0) or 'volume' (|volume change - length change|, points; the limit is 10). The stage upper passes
only when every miss is on this list and its worst, rounded to 2 dp as the judge compares, is no higher than the
figure here; a new miss, or a worse one, refuses. A follow-up issue carries the real fix.
"""

MISSES = (
    ('Anconeus', 'depth', 3.53, 1),
    ('Biceps brachii (long head)', 'depth', 4.38, 0),
    ('Biceps brachii (long head)', 'volume', 116.60, 9),
    ('Biceps brachii (short head)', 'depth', 12.04, 26),
    ('Biceps brachii (short head)', 'volume', 118.45, 0),
    ('Brachialis', 'depth', 5.44, 26),
    ('Brachioradialis', 'depth', 4.33, 31),
    ('Coracobrachialis', 'depth', 11.09, 4),
    ('Coracobrachialis', 'volume', 14.13, 4),
    ('Deltoid (acromial part)', 'depth', 4.69, 2),
    ('Deltoid (clavicular part)', 'depth', 4.70, 15),
    ('Extensor carpi ulnaris (humeral head)', 'depth', 6.76, 28),
    ('Extensor carpi ulnaris (ulnar head)', 'depth', 3.15, 5),
    ('Extensor digitorum', 'depth', 7.32, 26),
    ('Extensor indicis', 'depth', 5.51, 26),
    ('Extensor pollicis longus', 'depth', 4.00, 23),
    ('External oblique', 'depth', 5.31, 10),
    ('External oblique', 'volume', 14.60, 2),
    ('Flexor carpi radialis', 'depth', 3.18, 19),
    ('Flexor carpi radialis', 'volume', 23.35, 23),
    ('Flexor carpi ulnaris (ulnar head)', 'depth', 8.78, 38),
    ('Flexor digitorum profundus', 'depth', 4.07, 10),
    ('Flexor digitorum superficialis (humeroulnar head)', 'depth', 3.32, 19),
    ('Iliocostalis thoracis', 'volume', 10.05, 43),
    ('Infraspinatus', 'depth', 6.69, 30),
    ('Infraspinatus', 'volume', 19.88, 2),
    ('Internal oblique', 'depth', 4.48, 2),
    ('Palmaris longus', 'depth', 3.16, 19),
    ('Pectoralis major (sternocostal part)', 'depth', 3.31, 16),
    ('Pectoralis minor', 'depth', 3.08, 33),
    ('Pronator teres (humeral head)', 'depth', 5.27, 23),
    ('Pronator teres (humeral head)', 'volume', 37.82, 23),
    ('Quadratus lumborum', 'volume', 22.38, 2),
    ('Rhomboid major', 'volume', 92.66, 0),
    ('Rhomboid minor', 'volume', 46.18, 9),
    ('Subclavius', 'volume', 48.03, 0),
    ('Subscapularis', 'depth', 3.38, 11),
    ('Supraspinatus', 'volume', 62.63, 23),
    ('Teres minor', 'volume', 31.03, 12),
    ('Triceps brachii (long head)', 'depth', 10.69, 16),
    ('Triceps brachii (long head)', 'volume', 93.81, 2),
    ('Triceps brachii (medial head)', 'depth', 5.65, 1),
    ('Triceps brachii (medial head)', 'volume', 12.46, 1),
)
