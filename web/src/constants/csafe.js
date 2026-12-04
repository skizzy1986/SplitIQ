// CSAFE protocol constants for sending a workout to a Concept2 PM5. Page
// numbers are Concept2's "PM CSAFE Communication Definition", Revision 0.34
// (the page footers say 0.31). Plain data: services/csafe/ holds the code.

export const CSAFE_FLAG = {
  EXTENDED_START: 0xf0,
  START: 0xf1,
  STOP: 0xf2,
  STUFF: 0xf3,
};

// Whole frame, start and stop flags, checksum and stuffing included (p.10).
export const CSAFE_MAX_FRAME = 120;
// 0x0021 takes "up to 20 bytes" per write (p.16).
export const BLE_MAX_WRITE = 20;
// Minimum inter-frame gap (Table 10, p.12).
export const MIN_FRAME_GAP_MS = 50;

// Tables 11 and 12 (pp.11-12). Any proprietary wrapper reaches any
// proprietary command; sets go in 0x76, the state query in 0x1A (p.98).
export const CSAFE_WRAPPER = {
  SETUSERCFG1: 0x1a,
  SETPMCFG: 0x76,
  SETPMDATA: 0x77,
  GETPMCFG: 0x7e,
  GETPMDATA: 0x7f,
};

// C2 proprietary long set configuration commands (pp.77-78) and the one get.
export const PM_CMD = {
  SET_WORKOUTTYPE: 0x01,
  SET_WORKOUTDURATION: 0x03,
  SET_RESTDURATION: 0x04,
  SET_SPLITDURATION: 0x05,
  SET_TARGETPACETIME: 0x06,
  SET_SCREENSTATE: 0x13,
  CONFIGURE_WORKOUT: 0x14,
  SET_TARGETAVGWATTS: 0x15,
  SET_INTERVALTYPE: 0x17,
  SET_WORKOUTINTERVALCOUNT: 0x18,
  GET_WORKOUTSTATE: 0x8d,
};

// Workout types (p.103).
export const WORKOUT_TYPE = {
  JUSTROW_SPLITS: 1,
  FIXED_DIST_SPLITS: 3,
  FIXED_TIME_SPLITS: 5,
  VARIABLE_INTERVAL: 8,
};

// Interval types (p.103).
export const INTERVAL_TYPE = {
  TIME: 0,
  DIST: 1,
};

// Duration type byte of SET_WORKOUTDURATION and SET_SPLITDURATION: time in
// 0.01 s, distance in whole metres (pp.88-95).
export const DURATION_TYPE = {
  TIME: 0x00,
  DIST: 0x80,
};

// SET_SCREENSTATE: screen type 1 (workout), values 1 prepare to row and 2
// terminate (p.107).
export const SCREEN = {
  TYPE_WORKOUT: 1,
  PREPARE_TO_ROW: 1,
  TERMINATE: 2,
};

// Response status byte (Table 9, p.11).
export const REPLY_STATUS = {
  TOGGLE: 0x80,
  PREV_MASK: 0x30,
  STATE_MASK: 0x0f,
  PREV_OK: 0x00,
  PREV_REJECT: 0x10,
  PREV_BAD: 0x20,
  PREV_NOT_READY: 0x30,
};

// What the PM5 accepts, checked before anything is written. Work, rest, total
// and split ranges are Table 19 (pp.50-51); 50 intervals is p.98; the watt
// range is the builder's clamp, since the PDF gives none.
export const PM5_LIMITS = {
  MAX_INTERVALS: 50,
  WORK_TIME_MIN_S: 20,
  WORK_TIME_MAX_S: 359999,
  WORK_DIST_MIN_M: 100,
  WORK_DIST_MAX_M: 999999,
  REST_MIN_S: 0,
  REST_MAX_S: 595,
  WATTS_MIN: 50,
  WATTS_MAX: 800,
  TIME_TOTAL_MIN_S: 20,
  TIME_TOTAL_MAX_S: 35999,
  TIME_SPLIT_MIN_S: 20,
  TIME_SPLIT_MAX_S: 5400,
  DIST_TOTAL_MIN_M: 100,
  DIST_TOTAL_MAX_M: 999999,
  DIST_SPLIT_MIN_M: 100,
  DIST_SPLIT_MAX_M: 60000,
  MAX_SPLITS: 50,
};

// Workout states (p.103) by what a send does in each. A piece is running in
// 1-9 (2 CountdownPause included), 10 and 11 pass on their own to 12 and 0,
// and any other value is unknown and refused.
export const PM5_SEND_STATES = {
  allow: [0, 12, 13],
  running: [1, 2, 3, 4, 5, 6, 7, 8, 9],
  finishing: [10, 11],
};

// PM5 control service and its two CSAFE characteristics (p.16; base UUID
// p.14).
export const PM5_CONTROL_SERVICE = 'ce060020-43e5-11e4-916c-0800200c9a66';
export const PM5_CSAFE_TO_PM = 'ce060021-43e5-11e4-916c-0800200c9a66';
export const PM5_CSAFE_FROM_PM = 'ce060022-43e5-11e4-916c-0800200c9a66';
