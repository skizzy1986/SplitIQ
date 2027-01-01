import React, {
  Component,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import '../../i18n/views.js';
import MobileToday from './MobileToday.jsx';
import MobileTopBar from '../../components/mobile/MobileTopBar.jsx';
import BottomTabBar, {
  TAB_BAR_HEIGHT,
} from '../../components/mobile/BottomTabBar.jsx';
import { useLingui } from '@lingui/react';
import { useLingui as useLinguiMacro } from '@lingui/react/macro';
import { useHashRoute } from '../../hooks/useHashRoute.js';
import { useHashSessionId } from '../../hooks/useHashSessionId.js';
import {
  focusSessionLink,
  sessionIdFromHash,
} from '../../utils/sessionPage.js';
import {
  DEFAULT_DESTINATION,
  DESTINATIONS,
  isDestination,
} from '../../constants/destinations.js';
import { readLiveErgFlag } from '../../live-erg/liveErgFlag.js';
import { THEME } from '../../constants/theme.js';
import { FONT } from '../../constants/type.js';
import { RADIUS, SPACE, TYPE } from '../../constants/tokens.js';
import {
  readStravaCallback,
  stravaCallbackMessage,
  clearStravaCallbackFromUrl,
} from '../../utils/stravaCallback.js';
import { readConcept2Callback } from '../../utils/concept2Return.js';
import { isConcept2Enabled } from '../../utils/concept2Flag.js';
import { captureError } from '../../utils/sentry.js';

// Screens the shell shows that are not destinations: no tab of their own, so
// the tab bar shows none active while one is open.
const SCREENS = ['settings', 'session'];

// Lazy, so the session page and its charts never join the shell's chunk.
const SessionView = lazy(() => import('../SessionView.jsx'));
// Lazy too (#857), so phone first load is the shell and Today only.
// A failed pane chunk is tagged, so PaneErrorBoundary handles only those.
const tagChunkLoad = (e) => {
  e.chunkLoad = true;
  throw e;
};
const MobileSettings = lazy(() =>
  import('./MobileSettings.jsx').catch(tagChunkLoad)
);
const MobileTrain = lazy(() => import('./MobileTrain.jsx').catch(tagChunkLoad));
const MobileProgress = lazy(() =>
  import('./MobileProgress.jsx').catch(tagChunkLoad)
);
const MobileRecovery = lazy(() =>
  import('./MobileRecovery.jsx').catch(tagChunkLoad)
);
// The app's PM5 connection (#882), loaded on the first Train visit and kept
// mounted after it. If its chunk cannot load, screens fall back to their own
// connection, as before #882, rather than losing the shell.
const PM5Provider = lazy(() =>
  import('../../hooks/PM5Provider.jsx').catch(() => ({
    default: ({ children }) => children,
  }))
);

function PaneLoadError() {
  const { t } = useLinguiMacro();
  return (
    <div
      role="alert"
      style={{
        padding: SPACE.lg,
        color: THEME.text,
        fontSize: TYPE.body.size,
        lineHeight: TYPE.body.lineHeight,
      }}
    >
      <p style={{ margin: `0 0 ${SPACE.md}px` }}>
        {t({
          message: "This screen didn't load. Check your connection.",
          comment: 'Shown in place of a phone screen whose code failed to load',
        })}
      </p>
      {/* A re-render is not enough: React.lazy caches the rejected load. */}
      <button
        type="button"
        onClick={() => window.location.reload()}
        style={{
          minHeight: 44,
          padding: `0 ${SPACE.lg}px`,
          borderRadius: RADIUS.pill,
          border: `1px solid ${THEME.border}`,
          background: THEME.surface,
          color: THEME.text,
          fontFamily: FONT.sans,
          fontSize: TYPE.body.size,
          fontWeight: TYPE.label.weight,
          cursor: 'pointer',
        }}
      >
        {t({ message: 'Retry', comment: 'Button: load again' })}
      </button>
    </div>
  );
}

// Keeps a failed pane chunk inside <main>, so the tab bar stays and the whole
// app's error screen does not take over. Navigating away clears it.
class PaneErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { failed: true, error };
  }
  componentDidCatch(error, info) {
    // Any other error goes to the root boundary, which reports it itself.
    if (!error?.chunkLoad) return;
    captureError(error, {
      componentStack: info?.componentStack,
      pane: this.props.pane,
    });
  }
  componentDidUpdate(prev) {
    if (this.state.failed && prev.pane !== this.props.pane)
      this.setState({ failed: false, error: null });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    // Not a failed chunk load: rethrow, so it reaches the root boundary as on main.
    if (!this.state.error?.chunkLoad) throw this.state.error;
    return <PaneLoadError />;
  }
}

export default function MobileApp() {
  const { _ } = useLingui();
  // The Strava OAuth callback returns to the app root with the outcome in the
  // query string (`/?strava=connected`), not in the hash, so the hash cannot
  // route it. Read it once, in a state initialiser rather than useMemo — React
  // may discard a memo, and this must not be re-read after the URL is cleaned.
  // While it is present Settings is the first screen painted, as on desktop.
  const [stravaCallback] = useState(() => readStravaCallback(window.location));
  // The Concept2 return (#1002) opens Settings the same way; its panel reads
  // and clears its own params.
  const [concept2Callback] = useState(
    () => isConcept2Enabled() && readConcept2Callback(window.location)
  );
  const [route, navigate] = useHashRoute(
    SCREENS,
    stravaCallback || concept2Callback ? 'settings' : null
  );
  const [stravaNotice, setStravaNotice] = useState(() =>
    stravaCallbackMessage(stravaCallback)
  );
  // Strip the params so a refresh does not replay the outcome, and point the
  // hash at the screen actually showing so a reload stays on it.
  useEffect(() => {
    if (!stravaCallback && !concept2Callback) return;
    if (stravaCallback) clearStravaCallbackFromUrl(window);
    const { pathname, search } = window.location;
    window.history.replaceState(null, '', `${pathname}${search}#/settings`);
  }, [stravaCallback, concept2Callback]);
  // The notice reports one OAuth return. Once you leave Settings it is spent,
  // so Back then Settings again does not announce "Strava connected" again. Route
  // changes also arrive from hashchange (browser back), so this is adjusted
  // during render rather than in each handler.
  if (stravaNotice && route !== 'settings') setStravaNotice(null);
  // Where Settings returns to: the destination it was opened from. Today when
  // it was reached some other way (a #/settings reload, the Strava callback).
  const [returnTo, setReturnTo] = useState(DEFAULT_DESTINATION);
  // Returning from Settings by Back puts focus on the bar's Settings button
  // that opened it; any other way of reaching a destination does not.
  const [focusSettings, setFocusSettings] = useState(false);
  const settingsRef = useRef(null);
  const openSettings = () => {
    setReturnTo(isDestination(route) ? route : DEFAULT_DESTINATION);
    setFocusSettings(false);
    navigate('settings');
  };
  const leaveSettings = () => {
    setFocusSettings(true);
    navigate(returnTo);
  };
  // Which session Train is running, if any. Held here rather than inside Train
  // because it decides whether the tab bar exists.
  const [trainMode, setTrainMode] = useState(null);
  // Today > Plan intervals opened the planner, so Back should return to
  // Today, not the Train list.
  const [planFromToday, setPlanFromToday] = useState(false);

  // The session page: its id lives in the hash after `#/session/`.
  const sessionId = useHashSessionId();
  // Progress's pane is Progress's own. The shell only remembers the pane a
  // session was opened from, and hands it to Progress once, for the landing
  // after Back; then it lets go, so opening Progress later starts as on main.
  const lastProgressPane = useRef(null);
  const [landingPane, setLandingPane] = useState(null);
  // Progress reads it once, on mount; leaving Progress (or never reaching
  // it) releases it. Adjusted during render, like the Strava notice above.
  if (landingPane && route !== 'session' && route !== 'progress')
    setLandingPane(null);
  const sessionFromApp = useRef(false);
  const previousRoute = useRef(route);
  const lastSession = useRef(null);
  useEffect(() => {
    const from = previousRoute.current;
    // Read the hash itself, not `sessionId`: the route and the id follow two
    // separate hashchange listeners, and React can render between them, so
    // for one render the route is 'session' while the id state still lags.
    const liveId = sessionIdFromHash(window.location.hash);
    if (route === 'session' && liveId == null) {
      // A malformed session link canonicalises to Today, as on desktop.
      const { pathname, search } = window.location;
      window.history.replaceState(null, '', `${pathname}${search}#/today`);
      navigate(DEFAULT_DESTINATION);
    } else if (route === 'session') {
      // Only a real in-app navigation counts (StrictMode's double mount run
      // sees no change); a trip to Settings and back keeps the flag.
      if (from !== route && from !== 'settings') sessionFromApp.current = true;
      lastSession.current = liveId;
    } else if (route !== 'settings') {
      if (lastSession.current != null) focusSessionLink(lastSession.current);
      lastSession.current = null;
      sessionFromApp.current = false;
    }
    if (route !== 'progress' && route !== 'session' && route !== 'settings') {
      lastProgressPane.current = null;
    }
    previousRoute.current = route;
  }, [route, sessionId, navigate]);
  const leaveSession = () => {
    setLandingPane(lastProgressPane.current ?? 'history');
    if (sessionFromApp.current) {
      window.history.back();
      return;
    }
    navigate('progress');
  };

  // A live session hides the top bar but keeps the tab bar (#882), so you can
  // step over to Body mid-piece. The mode is deliberately not cleared when you
  // leave Train, and the PM5 connection lives above the screens, so coming
  // back returns you to the session, still connected.
  const live = route === 'train' && trainMode != null;
  // Mounted on the first Train visit, never before: the BLE code stays off
  // phone first load. Adjusted during render, like the flags below.
  const [pm5Mounted, setPm5Mounted] = useState(route === 'train');
  if (route === 'train' && !pm5Mounted) setPm5Mounted(true);
  const mainRef = useRef(null);
  // Spent once the bar unmounts, so it cannot refocus when it next mounts.
  if (focusSettings && (route === 'settings' || live)) setFocusSettings(false);

  // Android back in a session takes the session's own way out (#882, AC3):
  // the exit bar at its top, which asks first when leaving would drop the PM5
  // or an unsaved piece, and disconnects on Leave. While it asks, its first
  // button is Stay.
  const backOutOfLive = () => {
    const exit = mainRef.current?.querySelector('button');
    if (exit) exit.click();
    else leaveLive();
  };

  const leaveLive = () => {
    if (trainMode === 'plan' && planFromToday) {
      setPlanFromToday(false);
      setTrainMode(null);
      navigate('today');
      return;
    }
    setTrainMode(null);
  };

  // Back unwinds one level at a time: out of a live session, then to Today,
  // then out of the app. Kept in a ref so the listener below can be registered
  // exactly once while still seeing the current route.
  const onBack = useRef(null);
  // Declared before the registration effect so the handler exists by the time
  // the listener is attached. No dep array: it must track every render.
  useEffect(() => {
    onBack.current = () => {
      if (live) backOutOfLive();
      else if (route === 'settings') leaveSettings();
      else if (route === 'session') leaveSession();
      else if (route !== DEFAULT_DESTINATION) navigate(DEFAULT_DESTINATION);
      else App.minimizeApp();
    };
  });

  // Registered once, never re-registered. Both halves of Capacitor's listener
  // API are async: addListener resolves a handle, and the previous effect
  // removed it inside a .then(). React does not await a cleanup, so the order
  // of "old removed" against "new registered" was not guaranteed — leaving a
  // window with two listeners holding different closures, or none at all and a
  // dropped back press. Re-registering on every navigation bought nothing.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    let handle = null;
    let cancelled = false;
    App.addListener('backButton', () => onBack.current?.()).then((h) => {
      handle = h;
      if (cancelled) h.remove();
    });
    return () => {
      cancelled = true;
      handle?.remove();
    };
  }, []);

  let content;
  if (route === 'today')
    content = (
      <MobileToday
        onStartSession={(intent) => {
          navigate('train');
          // An open session is kept, not replaced (#882): Train shows it.
          if (trainMode != null) return;
          // planned / again / just-row go straight into the erg live flow.
          // tweak opens the planner (no PM5 needed) when the v10 live screen
          // is on, since only that screen reads the plan; otherwise it lands
          // on the Train list with pick (Pick a workout, Open Train).
          if (intent === 'tweak' && readLiveErgFlag()) {
            setPlanFromToday(true);
            setTrainMode('plan');
          } else if (intent && intent !== 'pick' && intent !== 'tweak') {
            setPlanFromToday(false);
            setTrainMode('erg');
          } else {
            setPlanFromToday(false);
            setTrainMode(null);
          }
        }}
        onOpenBody={() => navigate('body')}
      />
    );
  else if (route === 'settings')
    content = (
      <MobileSettings
        onBack={leaveSettings}
        returnLabel={_(DESTINATIONS.find((d) => d.id === returnTo).message)}
        notice={stravaNotice}
      />
    );
  else if (route === 'train') content = null;
  else if (route === 'progress')
    content = (
      <MobileProgress
        onOpenTrain={() => navigate('train')}
        initialPane={landingPane ?? undefined}
        onPane={(pane) => {
          lastProgressPane.current = pane;
        }}
      />
    );
  else if (route === 'session')
    content =
      sessionId == null ? null : (
        <Suspense fallback={null}>
          <SessionView
            key={sessionId}
            sessionId={sessionId}
            onBack={leaveSession}
            layout="phone"
          />
        </Suspense>
      );
  else content = <MobileRecovery onOpenSettings={openSettings} />;

  // The PM5 connection sits outside these boundaries, so a pane that fails to
  // load does not unmount it. Train stays mounted, hidden, while a session is
  // open (#882), so the live screen keeps its own state across tab changes;
  // every other pane unmounts on a tab change, as on main.
  const pane = (
    <>
      <PaneErrorBoundary pane={route}>
        <Suspense key={route} fallback={null}>
          {content}
        </Suspense>
      </PaneErrorBoundary>
      {(route === 'train' || trainMode != null) && (
        <div hidden={route !== 'train'}>
          <PaneErrorBoundary pane={route}>
            <Suspense fallback={null}>
              <MobileTrain
                mode={trainMode}
                planExitTo={
                  trainMode === 'plan' && planFromToday ? 'today' : 'train'
                }
                onMode={
                  trainMode === 'plan' && planFromToday
                    ? (next) => {
                        if (next == null) leaveLive();
                        else setTrainMode(next);
                      }
                    : setTrainMode
                }
              />
            </Suspense>
          </PaneErrorBoundary>
        </div>
      )}
    </>
  );

  return (
    <div
      style={{
        minHeight: '100vh',
        background: THEME.bg,
        fontFamily: FONT.sans,
        paddingBottom: `calc(${TAB_BAR_HEIGHT}px + env(safe-area-inset-bottom))`,
      }}
    >
      {!live && route !== 'settings' && route !== 'session' && (
        <MobileTopBar
          onOpenSettings={openSettings}
          settingsRef={settingsRef}
          focusSettings={focusSettings}
        />
      )}
      {/* <main> scopes each view's own <header>, so the top bar stays the one banner. */}
      <main ref={mainRef}>
        {pm5Mounted ? (
          // The pane shows while the provider's chunk loads, so Train
          // never waits on it.
          <Suspense fallback={pane}>
            <PM5Provider>{pane}</PM5Provider>
          </Suspense>
        ) : (
          pane
        )}
      </main>
      <BottomTabBar activeTab={route} onTabChange={navigate} />
    </div>
  );
}
