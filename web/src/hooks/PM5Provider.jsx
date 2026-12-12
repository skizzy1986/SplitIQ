import { createContext } from 'react';
import { usePM5 } from './usePM5';

// The app's one PM5 connection (#882). Each shell lazy-loads this on the
// first Train or Live visit and keeps it mounted above its screens, so moving
// between tabs, the planner and the live session does not drop the link.
export const PM5Context = createContext(null);

// With no provider above it, usePM5() here runs the connection itself; every
// usePM5() below reads this one.
export default function PM5Provider({ children }) {
  const pm5 = usePM5();
  return <PM5Context.Provider value={pm5}>{children}</PM5Context.Provider>;
}
