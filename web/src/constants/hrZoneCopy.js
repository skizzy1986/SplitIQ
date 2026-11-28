// Words for the heart-rate zone cards in Settings > Training (#819 S5), in
// English and Colombian Spanish (tú). Kept outside the lingui catalogues, as
// cpFormCopy.js is, so the Spanish dashboard budget is not raised (Gate 2
// decision 6). They describe how a zone feels; they never grade a number
// (scripts/__tests__/grading-word-scan.test.mjs checks that).
export const HR_ZONE_COPY = {
  en: {
    zonesTitle: 'Your heart-rate zones',
    zonesIntro:
      'Worked out from your heart-rate reserve: the gap between your resting and maximum heart rate.',
    zoneCol: 'Zone',
    rangeCol: 'Heart rate (bpm)',
    feelCol: 'How it feels',
    below: (n) => `below ${n}`,
    from: (n) => `${n} and above`,
    feels: {
      UT3: 'Very easy. Full conversation.',
      UT2: 'Easy. You can speak in full sentences. Base training sits here.',
      UT1: 'Steady. Short sentences.',
      AT: 'Hard. A few words at a time.',
      TR: 'Very hard. Single words.',
    },
    talkTest:
      'If you cannot speak in full sentences, ease off. Your own sense of effort counts more than the number.',
    trNote:
      'TR has no top here. Where it ends is a convention, not a measured limit.',
    guide: 'Heart-rate zones are a guide, not medical advice.',
    needsResting: 'Add your resting heart rate to see your zones.',
    needsMax:
      'Add your year of birth, or a maximum heart rate you know, to see your zones.',
    invalid:
      'Your resting and maximum heart rate are less than 20 beats apart, so zones cannot be worked out. Check both.',
    bpm: (n) => `${n} bpm`,
    notSet: 'Not set yet.',
    save: 'Save',
    saved: 'Saved.',
    error: 'Could not save that. Try again.',
    stale: 'This changed on another device. Check the value and save again.',
    locked: 'This value is locked, so it was not changed.',
    maxTitle: 'Maximum heart rate',
    basis: {
      estimate: 'Estimated from your year of birth',
      typed: 'Typed in by you',
      observed: 'Seen in a session',
      onboarding: 'From your three morning readings',
    },
    maxLabel: 'A maximum heart rate you know (bpm)',
    maxHint:
      'Only if you know it from a hard test. Otherwise the estimate is used.',
    maxInvalid: 'Enter a whole number from 120 to 220.',
    restTitle: 'Resting heart rate',
    restHow:
      'Take a reading with your strap first thing in the morning, before you get up. One a day, on three different days.',
    restCount: (n) => `${n} of 3 readings in the last 14 days.`,
    readingLabel: "This morning's resting heart rate (bpm)",
    readingSave: 'Save reading',
    readingSaved: 'Reading saved.',
    useMedian: (n) => `Use ${n} bpm, the middle of your last three readings`,
    medianOut:
      'The middle of your last three readings is outside 30 to 100 bpm, so it cannot be used. Check them, or type one you know.',
    restLabel: 'Or type a resting heart rate you know (bpm)',
    restInvalid: 'Enter a whole number from 30 to 100.',
  },
  es: {
    zonesTitle: 'Tus zonas de frecuencia cardiaca',
    zonesIntro:
      'Calculadas con tu reserva de frecuencia cardiaca: la diferencia entre tu frecuencia en reposo y tu máxima.',
    zoneCol: 'Zona',
    rangeCol: 'Frecuencia (lpm)',
    feelCol: 'Cómo se siente',
    below: (n) => `menos de ${n}`,
    from: (n) => `${n} o más`,
    feels: {
      UT3: 'Muy fácil. Conversación completa.',
      UT2: 'Fácil. Puedes decir frases completas. Aquí va el entrenamiento de base.',
      UT1: 'Constante. Frases cortas.',
      AT: 'Duro. Pocas palabras a la vez.',
      TR: 'Muy duro. Palabras sueltas.',
    },
    talkTest:
      'Si no puedes decir frases completas, afloja. Tu propia sensación de esfuerzo cuenta más que el número.',
    trNote:
      'TR no tiene tope aquí. Dónde termina es una convención, no un límite medido.',
    guide:
      'Las zonas de frecuencia cardiaca son una guía, no un consejo médico.',
    needsResting: 'Agrega tu frecuencia cardiaca en reposo para ver tus zonas.',
    needsMax:
      'Agrega tu año de nacimiento, o una frecuencia máxima que conozcas, para ver tus zonas.',
    invalid:
      'Tu frecuencia en reposo y tu máxima están a menos de 20 latidos, así que no se pueden calcular zonas. Revisa las dos.',
    bpm: (n) => `${n} lpm`,
    notSet: 'Aún no está definida.',
    save: 'Guardar',
    saved: 'Guardado.',
    error: 'No se pudo guardar. Intenta de nuevo.',
    stale:
      'Esto cambió en otro dispositivo. Revisa el valor y guarda de nuevo.',
    locked: 'Este valor está bloqueado, así que no se cambió.',
    maxTitle: 'Frecuencia cardiaca máxima',
    basis: {
      estimate: 'Estimada con tu año de nacimiento',
      typed: 'Escrita por ti',
      observed: 'Vista en una sesión',
      onboarding: 'De tus tres lecturas de la mañana',
    },
    maxLabel: 'Una frecuencia máxima que conozcas (lpm)',
    maxHint:
      'Solo si la conoces por una prueba exigente. Si no, se usa la estimación.',
    maxInvalid: 'Escribe un número entero de 120 a 220.',
    restTitle: 'Frecuencia cardiaca en reposo',
    restHow:
      'Toma una lectura con tu banda apenas despiertes, antes de levantarte. Una al día, en tres días distintos.',
    restCount: (n) => `${n} de 3 lecturas en los últimos 14 días.`,
    readingLabel: 'Tu frecuencia en reposo de esta mañana (lpm)',
    readingSave: 'Guardar lectura',
    readingSaved: 'Lectura guardada.',
    useMedian: (n) =>
      `Usar ${n} lpm, el valor del medio de tus tres últimas lecturas`,
    medianOut:
      'El valor del medio de tus tres últimas lecturas está fuera de 30 a 100 lpm, así que no se puede usar. Revísalas o escribe una que conozcas.',
    restLabel: 'O escribe una frecuencia en reposo que conozcas (lpm)',
    restInvalid: 'Escribe un número entero de 30 a 100.',
  },
};

export function hrZoneCopyFor(locale) {
  return /^es(-|$)/i.test(String(locale ?? ''))
    ? HR_ZONE_COPY.es
    : HR_ZONE_COPY.en;
}
