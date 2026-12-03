"""Muscle activation over the stroke (spec-759 §2.11), modelled: an estimate from the modelled joint demands, never
EMG. act_m(u) = clip(b_m + g_m · D_m(u) · mf_m(u) + r_m · ρ(u), 0, 1).

- The leg and lower-trunk muscles keep the squat's expressions and constants (squat/model/activation.py,
  activation_tables3; copied in legs_trunk() and checked against it), with the row's demands in place of the squat's
  (kinetics.demands: the knee's from its extension speed, errata row 41) and the squat's depth factor d replaced by
  knee / knee_max. Where the squat's constants differ by phase, the drive takes its rising ones and the recovery its
  lowering ones.
- The upper body: UPPER, {muscle: (demand, class)}, class gains prime 0.6, synergist 0.3, stabiliser 0.15 on a base
  of 0.05. Latissimus dorsi leaves the squat's lower-trunk block for this table, a prime mover on shoulder extension
  (errata row 40).
- mf: the squat's contraction-mode factors (shortening 1.0, lengthening 0.62, near-isometric 0.82; Enoka 1996), from
  the sign of the muscle's length change between its neighbouring samples, round the closed cycle, where the motion
  stage tracks its length and the squat trusts it (not in NOLEN); else 1.
- ρ: 1 where the seat moves toward the flywheel, smoothed over ± 2 samples; r_m per SEAT.
"""
import numpy as np

from squat.model.activation import NOLEN

BASE = 0.05
GAIN = dict(prime=0.6, synergist=0.3, stabiliser=0.15)
MODE = dict(shortening=1.0, lengthening=0.62, isometric=0.82)
SMOOTH = 2
DRIVE = 19

# demand letters: S shoulder extension, E elbow flexion (its speed), G the handle force, L trunk extension
# (kinetics.demands)
UPPER = {
    'Latissimus dorsi': ('S', 'prime'),
    'Trapezius (descending part)': ('G', 'stabiliser'),
    'Trapezius (transverse part)': ('S', 'synergist'),
    'Trapezius (ascending part)': ('S', 'stabiliser'),
    'Rhomboid major': ('S', 'synergist'),
    'Rhomboid minor': ('S', 'synergist'),
    'Levator scapulae': ('G', 'stabiliser'),
    'Serratus anterior': ('G', 'stabiliser'),
    'Pectoralis minor': ('G', 'stabiliser'),
    'Subclavius': ('G', 'stabiliser'),
    'Sternocleidomastoid': ('G', 'stabiliser'),
    'Scalenus anterior': ('G', 'stabiliser'),
    'Scalenus medius': ('G', 'stabiliser'),
    'Scalenus posterior': ('G', 'stabiliser'),
    'Splenius capitis': ('L', 'stabiliser'),
    'Splenius cervicis': ('L', 'stabiliser'),
    'Semispinalis capitis': ('L', 'stabiliser'),
    'Semispinalis cervicis': ('L', 'stabiliser'),
    'Longissimus capitis': ('L', 'stabiliser'),
    'Longissimus cervicis': ('L', 'stabiliser'),
    'Iliocostalis cervicis': ('L', 'stabiliser'),
    'Spinalis cervicis': ('L', 'stabiliser'),
    'Serratus posterior superior': ('G', 'stabiliser'),
    'Deltoid (acromial part)': ('S', 'stabiliser'),
    'Deltoid (clavicular part)': ('S', 'stabiliser'),
    'Deltoid (spinal part)': ('S', 'prime'),
    'Pectoralis major (clavicular part)': ('S', 'stabiliser'),
    'Pectoralis major (sternocostal part)': ('S', 'synergist'),
    'Pectoralis major (abdominal part)': ('S', 'synergist'),
    'Teres major': ('S', 'prime'),
    'Teres minor': ('S', 'stabiliser'),
    'Infraspinatus': ('S', 'stabiliser'),
    'Supraspinatus': ('S', 'stabiliser'),
    'Subscapularis': ('S', 'stabiliser'),
    'Coracobrachialis': ('S', 'stabiliser'),
    'Biceps brachii (long head)': ('E', 'synergist'),
    'Biceps brachii (short head)': ('E', 'synergist'),
    'Brachialis': ('E', 'prime'),
    'Triceps brachii (long head)': ('S', 'synergist'),
    'Triceps brachii (lateral head)': ('E', 'stabiliser'),
    'Triceps brachii (medial head)': ('E', 'stabiliser'),
    'Anconeus': ('E', 'stabiliser'),
    'Brachioradialis': ('E', 'prime'),
    'Extensor carpi radialis longus': ('G', 'stabiliser'),
    'Extensor carpi radialis brevis': ('G', 'stabiliser'),
    'Extensor digitorum': ('G', 'stabiliser'),
    'Extensor carpi ulnaris (humeral head)': ('G', 'stabiliser'),
    'Extensor carpi ulnaris (ulnar head)': ('G', 'stabiliser'),
    'Flexor carpi radialis': ('G', 'synergist'),
    'Palmaris longus': ('G', 'synergist'),
    'Flexor carpi ulnaris (humeral head)': ('G', 'synergist'),
    'Flexor carpi ulnaris (ulnar head)': ('G', 'synergist'),
    'Flexor digitorum superficialis (humeroulnar head)': ('G', 'prime'),
    'Flexor digitorum superficialis (radial head)': ('G', 'prime'),
    'Flexor digitorum profundus': ('G', 'prime'),
    'Flexor pollicis longus': ('G', 'synergist'),
    'Pronator teres (humeral head)': ('E', 'stabiliser'),
    'Pronator teres (ulnar head)': ('E', 'stabiliser'),
    'Supinator': ('G', 'stabiliser'),
    'Abductor pollicis longus': ('G', 'stabiliser'),
    'Extensor pollicis longus': ('G', 'stabiliser'),
    'Extensor indicis': ('G', 'stabiliser'),
    'Pronator quadratus': ('G', 'stabiliser'),
    'External intercostals': ('G', 'stabiliser'),
}

# r_m: the seat's slide toward the flywheel (the recovery) brings in the hip flexors, the hamstrings and the
# dorsiflexors, the abdominals, the triceps and the anterior deltoid
SEAT = {
    'Iliacus': 0.15, 'Psoas major': 0.15,
    'Biceps femoris (long head)': 0.12, 'Biceps femoris (short head)': 0.12, 'Semitendinosus': 0.12,
    'Semimembranosus': 0.12,
    'Tibialis anterior': 0.12, 'Extensor digitorum longus': 0.12, 'Extensor hallucis longus': 0.12,
    'Fibularis tertius': 0.12,
    'Rectus abdominis': 0.10, 'External oblique': 0.10, 'Internal oblique': 0.10,
    'Triceps brachii (long head)': 0.10, 'Triceps brachii (lateral head)': 0.10, 'Triceps brachii (medial head)': 0.10,
    'Deltoid (clavicular part)': 0.10,
}


def legs_trunk(hp, kn, an, lm, hflex, lflex, d, ph, mf, deep):
    """The squat's expressions for the leg and lower-trunk muscles (squat/model/activation.py, activation_tables3),
    with their constants, before the clip: {muscle: array}. ``hp``, ``kn``, ``an``, ``lm``: the hip-extension,
    knee-extension, plantarflexion and trunk-extension demands; ``hflex``, ``lflex``: the absolute flexor demands;
    ``d``: the depth factor; ``ph``: 'desc' or 'asc', the squat's phase whose constants apply; ``mf(name, default=0)``:
    a muscle's contraction-mode factor; ``deep``: the deep hip rotators' factor. Latissimus dorsi is left out (it is
    in UPPER)."""
    A = {}
    for n in ['Vastus lateralis', 'Vastus medialis']:
        A[n] = 0.04+0.68*kn*mf(n)
    A['Vastus intermedius'] = 0.04+0.64*kn*mf('Vastus intermedius')
    A['Rectus femoris'] = 0.03+0.33*kn*mf('Rectus femoris')
    A['Gluteus maximus'] = 0.03+0.52*hp*(0.55+0.45*d)*mf('Gluteus maximus')
    am = 0.50*hp*(0.25+0.75*d**1.5)
    A['Adductor magnus'] = 0.03+am*mf('Adductor magnus')
    A['Adductor minimus'] = 0.03+0.9*am*mf('Adductor minimus')
    A['Adductor longus'] = 0.05+0.28*hp*d**2*mf('Adductor longus')
    A['Adductor brevis'] = 0.04+0.24*hp*d**2*mf('Adductor brevis')
    A['Gracilis'] = 0.03+0.10*d*mf('Gracilis')
    for n, s_ in [('Biceps femoris (long head)', 0.17), ('Semitendinosus', 0.16), ('Semimembranosus', 0.17)]:
        A[n] = 0.06+(0.06*d+s_*hp)*mf(n)
    A['Biceps femoris (short head)'] = 0.03+0.05*kn*mf('Biceps femoris (short head)')
    A['Gluteus medius'] = 0.07+0.23*hp*mf('Gluteus medius')
    A['Gluteus minimus'] = 0.05+0.16*hp*mf('Gluteus minimus')
    A['Piriformis'] = 0.05+0.15*hp*mf('Piriformis', 1)
    for n in ['Obturator internus', 'Obturator externus', 'Gemellus superior', 'Gemellus inferior', 'Quadratus femoris']:
        A[n] = 0.05+0.13*hp*deep
    A['Tensor fasciae latae'] = 0.05+0.10*hp*mf('Tensor fasciae latae')
    A['Sartorius'] = 0.04+0.04*d
    ip = 0.04+0.22*np.clip(hflex, 0, 1)+0.03*d
    A['Iliacus'] = ip
    A['Psoas major'] = ip
    A['Pectineus'] = 0.04+0.10*d
    A['Popliteus'] = 0.06+0.10*kn
    A['Soleus'] = 0.06+(0.22*an+0.06*d)*mf('Soleus')
    A['Gastrocnemius (medial head)'] = 0.05+(0.18*an+0.05*d)*mf('Gastrocnemius (medial head)')
    A['Gastrocnemius (lateral head)'] = 0.04+(0.14*an+0.05*d)*mf('Gastrocnemius (lateral head)')
    A['Plantaris'] = A['Gastrocnemius (lateral head)']
    A['Tibialis anterior'] = (0.08+0.14*d) if ph == 'desc' else (0.05+0.08*d)
    A['Tibialis posterior'] = 0.08+(0.10*an+0.08*d)*mf('Tibialis posterior')
    A['Flexor hallucis longus'] = 0.06+(0.08*an+0.08*d)*mf('Flexor hallucis longus')
    A['Flexor digitorum longus'] = 0.05+(0.06*an+0.06*d)*mf('Flexor digitorum longus')
    A['Fibularis longus'] = 0.06+(0.08*an+0.08*d)*mf('Fibularis longus')
    A['Fibularis brevis'] = 0.05+(0.07*an+0.07*d)*mf('Fibularis brevis')
    for n in ['Extensor digitorum longus', 'Extensor hallucis longus', 'Fibularis tertius']:
        A[n] = (0.04+0.06*d) if ph == 'desc' else (0.03+0.04*d)
    iso = 0.85 if ph == 'desc' else 1.0
    ers = 0.10+0.50*lm*iso
    for n in ['Iliocostalis lumborum', 'Iliocostalis thoracis', 'Longissimus thoracis', 'Spinalis thoracis',
              'Multifidus', 'Semispinalis thoracis']:
        A[n] = ers
    A['Quadratus lumborum'] = 0.06+0.30*lm*iso
    A['Rectus abdominis'] = 0.08+(0.04*lm+0.10*np.clip(lflex, 0, 1))*iso
    A['External oblique'] = 0.18+(0.10*lm+0.06*np.clip(lflex, 0, 1))*iso
    A['Internal oblique'] = 0.22+(0.12*lm+0.06*np.clip(lflex, 0, 1))*iso
    A['Serratus posterior inferior'] = 0.08+0.06*lm*iso
    return A


def mode_factors(mlen, ids, names):
    """{muscle index: (49,)}: each tracked muscle's contraction-mode factor from the sign of its length change
    between its neighbouring samples, a central difference round the closed cycle (``mlen`` (m, 49), sample 48 the
    copy of 0, rows for the muscles ``ids``). A muscle the squat does not trust (NOLEN) is left out: its factor is 1."""
    out = {}
    for row, i in zip(np.asarray(mlen, float), ids):
        if names[int(i)] in NOLEN:
            continue
        L = row[:-1]
        dL = np.roll(L, -1) - np.roll(L, 1)
        f = np.where(dL < 0, MODE['shortening'], np.where(dL > 0, MODE['lengthening'], MODE['isometric']))
        out[int(i)] = np.r_[f, f[0]]
    return out


def toward_flywheel(seat_x):
    """ρ (49,): 1 where the seat moves toward the flywheel (+x; a central difference round the closed cycle), 0
    elsewhere, smoothed over ± SMOOTH samples."""
    x = np.asarray(seat_x, float)[:-1]
    r = (np.roll(x, -1) - np.roll(x, 1) > 0).astype(float)
    r = sum(np.roll(r, k) for k in range(-SMOOTH, SMOOTH + 1)) / (2 * SMOOTH + 1)
    return np.r_[r, r[0]]


def activation(dem, knee, factors, rho, names, tendons):
    """{muscle index: (49,) in 0..1, or None for a tendon}, sample 48 the copy of sample 0. ``dem``: the demands of
    row.model.kinetics.demands; ``knee`` (49,): knee flexion; ``factors``: mode_factors(); ``rho``: toward_flywheel();
    ``names``: the squat's 118 muscles in order; ``tendons``: the indices whose act is null."""
    one = np.ones(len(knee))
    d = np.asarray(knee, float) / np.max(knee)
    by_name = {n: i for i, n in enumerate(names)}
    mf = lambda n, default=0: factors.get(by_name[n], one)
    phases = {ph: legs_trunk(dem['H'], dem['K'], dem['A'], dem['L'], dem['hflex'], dem['lflex'], d, ph, mf, one)
              for ph in ('asc', 'desc')}
    drive = np.arange(len(knee)) <= DRIVE
    out = {}
    for i, n in enumerate(names):
        if i in tendons:
            out[i] = None
            continue
        if n in UPPER:
            demand, cls = UPPER[n]
            a = BASE + GAIN[cls] * dem[demand] * mf(n)
        else:
            a = np.where(drive, phases['asc'][n], phases['desc'][n])
        a = np.clip(a + SEAT.get(n, 0.0) * rho, 0.0, 1.0)
        a[-1] = a[0]
        out[i] = a
    return out


def quantise(series):
    """A series in 0..1 as the integers 0..255 the manifest stores (the squat's rounding)."""
    return [int(round(255 * float(v))) for v in series]
