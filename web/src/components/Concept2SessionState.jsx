import { useConcept2Connection } from '../hooks/useConcept2Connection.js';
import { useConcept2Pushes } from '../hooks/useConcept2Pushes.js';

// The Concept2 push state a session list needs (#1002), as a render prop:
// children(null) when not connected, else children({ pushes, needsReconnect }).
// A list mounts this only when the flag is on, so a build without it runs
// neither query.
export default function Concept2SessionState({ children }) {
  const { isConnected, needsReconnect } = useConcept2Connection();
  const { pushes } = useConcept2Pushes({ enabled: isConnected });
  return children(isConnected ? { pushes, needsReconnect } : null);
}
