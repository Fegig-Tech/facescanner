import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { LivenessEngine } from '../core/engine';
import { ScanSession, type SessionCallbacks, type SessionPhase } from '../core/session';
import type { FaceObservation, LivenessConfig, ScanFailure, ScanResult, ScanSnapshot } from '../core/types';

/**
 * React binding for `ScanSession`. It imports nothing from React Native or the
 * DOM, so the native scanner and a React web scanner can share it.
 */

export interface UseScanSessionOptions<TPhoto> extends SessionCallbacks<TPhoto> {
  config: LivenessConfig;
  /** Ignore incoming frames (screen not focused, app in the background). */
  paused?: boolean;
}

export interface ScanSessionHandle<TPhoto> {
  engine: LivenessEngine;
  snapshot: ScanSnapshot;
  phase: SessionPhase;
  failure: ScanFailure | null;
  result: ScanResult<TPhoto> | null;
  /** Hand every detector result to this. Stable across renders. */
  feed: (faces: readonly FaceObservation[], frameAspect?: number) => void;
  /** Throw the current attempt away and start again. */
  restart: () => void;
}

export function useScanSession<TPhoto>(options: UseScanSessionOptions<TPhoto>): ScanSessionHandle<TPhoto> {
  const { config, paused = false, ...callbacks } = options;

  // One session per configuration. Callers usually pass an inline object, so
  // the identity of `config` means nothing; its content does.
  const key = JSON.stringify(config);
  const [held, setHeld] = useState(() => ({ key, session: new ScanSession<TPhoto>({ config, ...callbacks }) }));
  let current = held;
  if (held.key !== key) {
    // The documented way to derive state from props: set it during render and
    // React re-renders straight away with the new value.
    current = { key, session: new ScanSession<TPhoto>({ config, ...callbacks }) };
    setHeld(current);
  }
  const session = current.session;

  // After every commit: point the stable callbacks at the committed session and
  // give it this render's callbacks. Done in an effect, never during render, so
  // a render React throws away changes nothing.
  const live = useRef(session);
  useLayoutEffect(() => {
    live.current = session;
    session.setCallbacks(callbacks);
    session.setPaused(paused);
  });

  useEffect(() => {
    session.start();
    return () => session.stop();
  }, [session]);

  const snapshot = useSyncExternalStore(session.engine.subscribe, session.engine.getSnapshot, session.engine.getSnapshot);
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);

  const feed = useCallback((faces: readonly FaceObservation[], frameAspect?: number) => {
    live.current.feed(faces, frameAspect);
  }, []);
  const restart = useCallback(() => {
    live.current.restart();
  }, []);

  return {
    engine: session.engine,
    snapshot,
    phase: state.phase,
    failure: state.failure,
    result: state.result,
    feed,
    restart,
  };
}
