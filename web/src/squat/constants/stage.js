// Where the squat stands in the 3D scene, handed to it through
// movements/squat/movement.js (stage): the model's extent, the camera's home
// view and target, the key light's aim and shadow box, and the ground. In
// metres and radians, +y up, the lifter facing +x.
//
// The same numbers stay in anatomy/constants/sceneStyle.js as the scene's
// default for a movement that passes no stage (a share link's camera limits
// and two scene tests read them there). They are repeated here by value, the
// same literals and the one expression, and movement.test.js compares every
// number with Object.is.
export const SQUAT_STAGE = Object.freeze({
  // The centre the camera orbits and frames, the radius it frames, and the
  // fixed bounding sphere of every set posed per frame.
  model: Object.freeze({ centre: [0, 0.8, 0], radius: 1.0, boundsRadius: 2.5 }),
  // A three-quarter front view from the lifter's right.
  camera: Object.freeze({
    target: [0, 0.8, 0],
    defaultAzimuth: Math.PI / 2 - 0.65,
    defaultPolar: 1.32,
    defaultDistance: 3.6,
  }),
  // Three targets on purpose: they coincide for the squat, not for a rower.
  light: Object.freeze({
    target: [0, 0.8, 0],
    shadowCamera: Object.freeze({
      left: -1.4,
      right: 1.4,
      top: 2.2,
      bottom: -0.5,
      near: 0.5,
      far: 10,
    }),
  }),
  // Side of the square ground plane that catches the shadow.
  groundSize: 8,
});
