// Words for the shared session-effort (RPE) control and the rate-later prompt
// (#819 S6), in English and Colombian Spanish (tú). Kept outside the lingui
// catalogues, as hrZoneCopy.js and cpFormCopy.js are, so the Spanish dashboard
// budget does not move (Gate 2 decision 7). The talk-test anchors under the
// scale reuse SRPE_GUIDE_MESSAGES, which are already translated. The words ask
// and describe; they never grade a rating
// (scripts/__tests__/rpe-word-scan.test.mjs checks that).
export const RPE_COPY = {
  en: {
    scaleLegend: 'How hard did the whole session feel? Pick 1 to 10.',
    zeroNote: '0 means rest: there is no session to rate.',
    pick: (n) => `Effort ${n}`,
    noLoad:
      'No rating yet. This session adds no training load until it is rated.',
    addRpe: 'Add RPE',
    promptTitle: 'Rate this session',
    hrLabel: 'Average heart rate (bpm, optional)',
    hrInvalid: 'Enter a whole number from 30 to 230, or leave it blank.',
    save: 'Save rating',
    saving: 'Saving…',
    notNow: 'Not now',
    saved: 'Rating saved.',
    hrKept: 'Rating saved. The imported heart rate was kept.',
    gone: 'Could not save the rating. This session may have changed.',
    error: 'Could not save that. Try again.',
  },
  es: {
    scaleLegend: '¿Qué tan duro se sintió toda la sesión? Elige de 1 a 10.',
    zeroNote: '0 es descanso: no hay sesión que calificar.',
    pick: (n) => `Esfuerzo ${n}`,
    noLoad:
      'Aún sin calificación. Esta sesión no suma carga de entrenamiento hasta que la califiques.',
    addRpe: 'Agregar RPE',
    promptTitle: 'Califica esta sesión',
    hrLabel: 'Frecuencia cardiaca promedio (lpm, opcional)',
    hrInvalid: 'Escribe un número entero de 30 a 230, o déjalo vacío.',
    save: 'Guardar calificación',
    saving: 'Guardando…',
    notNow: 'Ahora no',
    saved: 'Calificación guardada.',
    hrKept:
      'Calificación guardada. Se mantuvo la frecuencia cardiaca importada.',
    gone: 'No se pudo guardar la calificación. Puede que la sesión haya cambiado.',
    error: 'No se pudo guardar. Intenta de nuevo.',
  },
};

export function rpeCopyFor(locale) {
  return /^es(-|$)/i.test(String(locale ?? '')) ? RPE_COPY.es : RPE_COPY.en;
}
