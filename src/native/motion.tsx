import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native';
import type { LiveReading, LivenessAction } from '../core/types';

/**
 * The scanner's motion: everything here is drawn with plain views and React
 * Native's own Animated, so it needs no animation library. Transforms and
 * opacity only, so it stays smooth while the JS thread is busy with faces.
 */

function clamp(value: number, min: number, max: number): number {
  return value >= min ? Math.min(max, value) : min;
}

/** True when the user has asked the system for less motion. Decorative movement is then left out. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let alive = true;
    try {
      AccessibilityInfo.isReduceMotionEnabled().then(
        (value) => {
          if (alive && value) setReduced(true);
        },
        () => undefined,
      );
    } catch {
      // Not available on this platform: keep the default.
    }
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      if (alive) setReduced(value);
    });
    return () => {
      alive = false;
      subscription?.remove();
    };
  }, []);
  return reduced;
}

// ---------------------------------------------------------------------------
// The coach: a small face that mirrors the user
// ---------------------------------------------------------------------------

export interface CoachValues {
  /** -1 the features sit fully to the left, 1 fully to the right. */
  turn: Animated.Value;
  /** -1 the features sit fully up, 1 fully down. */
  tilt: Animated.Value;
  /** 0 eyes shut, 1 wide open. */
  eyes: Animated.Value;
  /** 0 a straight mouth, 1 a full smile. */
  mouth: Animated.Value;
  /** 0 nobody in view, 1 a face in view. */
  presence: Animated.Value;
}

const AT_REST = { turn: 0, tilt: 0, eyes: 0.12, mouth: 0, presence: 0 };
type CoachKey = keyof typeof AT_REST;
const COACH_KEYS: CoachKey[] = ['turn', 'tilt', 'eyes', 'mouth', 'presence'];
/** How much of the remaining distance each frame covers: enough to feel instant without jitter. */
const FOLLOW = 0.5;

/**
 * Animated values for the coach and a function that moves them towards what
 * the camera sees. Call `follow` with `engine.getLive()` after every frame.
 */
export function useCoach(): { values: CoachValues; follow: (live: LiveReading) => void } {
  const values = useRef<CoachValues>({
    turn: new Animated.Value(AT_REST.turn),
    tilt: new Animated.Value(AT_REST.tilt),
    eyes: new Animated.Value(AT_REST.eyes),
    mouth: new Animated.Value(AT_REST.mouth),
    presence: new Animated.Value(AT_REST.presence),
  }).current;
  const shown = useRef({ ...AT_REST });

  const follow = useCallback(
    (live: LiveReading) => {
      const target = live.face
        ? {
            // The preview is a mirror: the user's own left is the left of the screen.
            turn: clamp(-live.yaw / 28, -1, 1),
            tilt: clamp(-live.pitch / 22, -1, 1),
            eyes: clamp((live.eyesOpen - 0.15) / 0.55, 0.12, 1),
            mouth: clamp((live.smile - 0.2) / 0.6, 0, 1),
            presence: 1,
          }
        : AT_REST;
      const now = shown.current;
      for (const key of COACH_KEYS) {
        const next = now[key] + (target[key] - now[key]) * FOLLOW;
        if (Math.abs(next - now[key]) < 0.004) continue;
        now[key] = next;
        values[key].setValue(next);
      }
    },
    [values],
  );
  return { values, follow };
}

export interface FaceCoachProps {
  /** Width in points. The face is a little taller than it is wide. */
  size: number;
  color: string;
  values: CoachValues;
}

/**
 * A line-drawn face that does what the user does: it turns and tilts with
 * their head, blinks when they blink and smiles when they smile. It dims and
 * closes its eyes while nobody is in view.
 */
export function FaceCoach({ size, color, values }: FaceCoachProps) {
  const height = Math.round(size * 1.18);
  const stroke = Math.max(2, Math.round(size / 22));
  const eye = Math.max(4, Math.round(size * 0.13));
  const mouth = Math.round(size * 0.36);
  const shift = size * 0.13;
  return (
    <Animated.View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height,
        opacity: values.presence.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }),
      }}
    >
      {/* The head narrows a little as it turns, the way a turning head does. */}
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          {
            borderRadius: size / 2,
            borderWidth: stroke,
            borderColor: color,
            transform: [{ scaleX: values.turn.interpolate({ inputRange: [-1, 0, 1], outputRange: [0.92, 1, 0.92] }) }],
          },
        ]}
      />
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          {
            alignItems: 'center',
            justifyContent: 'center',
            transform: [
              { translateX: values.turn.interpolate({ inputRange: [-1, 1], outputRange: [-shift, shift] }) },
              { translateY: values.tilt.interpolate({ inputRange: [-1, 1], outputRange: [-shift, shift] }) },
            ],
          },
        ]}
      >
        <View style={{ flexDirection: 'row', width: size * 0.5, justifyContent: 'space-between', marginBottom: size * 0.15 }}>
          <Animated.View
            style={{ width: eye, height: eye, borderRadius: eye / 2, backgroundColor: color, transform: [{ scaleY: values.eyes }] }}
          />
          <Animated.View
            style={{ width: eye, height: eye, borderRadius: eye / 2, backgroundColor: color, transform: [{ scaleY: values.eyes }] }}
          />
        </View>
        {/* The lower half of a circle: squashed it is a resting mouth, at full height a smile. */}
        <Animated.View
          style={{
            width: mouth,
            height: mouth / 2,
            borderBottomLeftRadius: mouth / 2,
            borderBottomRightRadius: mouth / 2,
            borderWidth: stroke,
            borderTopWidth: 0,
            borderColor: color,
            transform: [{ scaleY: values.mouth.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }],
          }}
        />
      </Animated.View>
    </Animated.View>
  );
}

// ---------------------------------------------------------------------------
// Direction hint: chevrons that drift the way the head should go
// ---------------------------------------------------------------------------

type Direction = 'left' | 'right' | 'up' | 'down';

/** Which way the head should go for an action, as seen on screen, or null for expressions. */
export function hintDirection(action: LivenessAction | null): Direction | null {
  switch (action) {
    // The preview is a mirror: the user's own left is the left of the screen.
    case 'turn_left':
      return 'left';
    case 'turn_right':
      return 'right';
    case 'look_up':
      return 'up';
    case 'look_down':
    case 'nod':
      return 'down';
    default:
      return null;
  }
}

// A square with a left and a bottom border is an "L"; turned by these angles its corner points the given way.
const CHEVRON_TURN: Record<Direction, string> = { left: '45deg', up: '135deg', right: '225deg', down: '315deg' };
const TRAVEL = 7;

export interface DirectionHintProps {
  direction: Direction;
  color: string;
  /** Size of one chevron in points. */
  size?: number;
  /** Stand still instead of drifting. */
  still?: boolean;
}

/** Two chevrons that drift outwards and fade, over and over, pointing where the head should go. */
export function DirectionHint({ direction, color, size = 9, still = false }: DirectionHintProps) {
  const drift = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) {
      drift.setValue(0.5);
      return;
    }
    drift.setValue(0);
    const loop = Animated.loop(
      Animated.timing(drift, { toValue: 1, duration: 1100, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [direction, drift, still]);

  const sign = direction === 'left' || direction === 'up' ? -1 : 1;
  const along = drift.interpolate({ inputRange: [0, 1], outputRange: [0, sign * TRAVEL] });
  const horizontal = direction === 'left' || direction === 'right';
  const stroke = Math.max(2, Math.round(size / 4));
  const chevron = {
    width: size,
    height: size,
    borderLeftWidth: stroke,
    borderBottomWidth: stroke,
    borderColor: color,
    transform: [{ rotate: CHEVRON_TURN[direction] }],
  } as const;
  return (
    <Animated.View
      accessible={false}
      style={{
        flexDirection: horizontal ? 'row' : 'column',
        alignItems: 'center',
        justifyContent: 'center',
        opacity: still ? 0.9 : drift.interpolate({ inputRange: [0, 0.25, 0.7, 1], outputRange: [0, 1, 1, 0] }),
        transform: [horizontal ? { translateX: along } : { translateY: along }],
      }}
    >
      <View style={chevron} />
      <View style={[chevron, horizontal ? { marginLeft: -size * 0.35 } : { marginTop: -size * 0.35 }]} />
    </Animated.View>
  );
}

// ---------------------------------------------------------------------------
// One-shot effects
// ---------------------------------------------------------------------------

/** Runs `play` each time `trigger` changes, but not for the value it had when the component mounted. */
function useOnChange(trigger: number, play: () => void): void {
  const seen = useRef(trigger);
  const latest = useRef(play);
  latest.current = play;
  useEffect(() => {
    if (seen.current === trigger) return;
    seen.current = trigger;
    latest.current();
  }, [trigger]);
}

export interface RippleProps {
  /** Width of the oval the ripple starts from. */
  width: number;
  /** Height / width of that oval. */
  aspect: number;
  color: string;
  /** Change this number to send out one ripple. */
  trigger: number;
}

/** An outline that grows out of the oval and fades: "that worked". */
export function Ripple({ width, aspect, color, trigger }: RippleProps) {
  const wave = useRef(new Animated.Value(1)).current;
  useOnChange(trigger, () => {
    wave.setValue(0);
    Animated.timing(wave, { toValue: 1, duration: 560, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  });
  return (
    <Animated.View
      pointerEvents="none"
      accessible={false}
      style={{
        width,
        height: width,
        borderRadius: width / 2,
        borderWidth: 3,
        borderColor: color,
        opacity: wave.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.75, 0] }),
        transform: [
          { scaleX: wave.interpolate({ inputRange: [0, 1], outputRange: [1, 1.16] }) },
          { scaleY: wave.interpolate({ inputRange: [0, 1], outputRange: [aspect, aspect * 1.16] }) },
        ],
      }}
    />
  );
}

/** A brief white flash over the preview when a photo is taken, like a shutter. */
export function Flash({ trigger }: { trigger: number }) {
  const light = useRef(new Animated.Value(0)).current;
  useOnChange(trigger, () => {
    light.setValue(0);
    Animated.sequence([
      Animated.timing(light, { toValue: 0.65, duration: 60, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(light, { toValue: 0, duration: 300, easing: Easing.in(Easing.quad), useNativeDriver: true }),
    ]).start();
  });
  return (
    <Animated.View
      pointerEvents="none"
      accessible={false}
      style={[StyleSheet.absoluteFill, { backgroundColor: '#FFFFFF', opacity: light }]}
    />
  );
}

export interface PopProps {
  /** Change this number to make the children swell and settle once. */
  trigger: number;
  /** Swell gently in a loop, to invite the user in, while true. */
  breathing?: boolean;
  /** Leave the decorative movement out. */
  still?: boolean;
  children: ReactNode;
}

/** Wraps the ring: it swells once when a step is passed, and breathes slowly while waiting for a face. */
export function Pop({ trigger, breathing = false, still = false, children }: PopProps) {
  const pop = useRef(new Animated.Value(0)).current;
  const breath = useRef(new Animated.Value(0)).current;
  useOnChange(trigger, () => {
    if (still) return;
    pop.setValue(0);
    Animated.sequence([
      Animated.timing(pop, { toValue: 1, duration: 130, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.spring(pop, { toValue: 0, friction: 5, tension: 120, useNativeDriver: true }),
    ]).start();
  });
  useEffect(() => {
    if (!breathing || still) {
      Animated.timing(breath, { toValue: 0, duration: 200, useNativeDriver: true }).start();
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(breath, { toValue: 1, duration: 950, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(breath, { toValue: 0, duration: 950, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [breath, breathing, still]);
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { transform: [{ scale: breath.interpolate({ inputRange: [0, 1], outputRange: [1, 1.025] }) }] },
      ]}
    >
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [1, 1.05] }) }] },
        ]}
      >
        {children}
      </Animated.View>
    </Animated.View>
  );
}

export interface AppearProps {
  /** The children slide up and fade in again whenever this changes. */
  when: string | number;
  still?: boolean;
  children: ReactNode;
}

/** Fades and lifts its children into place each time `when` changes, so new guidance reads as new. */
export function Appear({ when, still = false, children }: AppearProps) {
  const shown = useRef(new Animated.Value(1)).current;
  const seen = useRef(when);
  useEffect(() => {
    if (seen.current === when) return;
    seen.current = when;
    shown.setValue(0);
    Animated.timing(shown, { toValue: 1, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [shown, when]);
  return (
    <Animated.View
      style={{
        alignSelf: 'stretch',
        alignItems: 'center',
        opacity: shown,
        transform: [{ translateY: still ? 0 : shown.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }],
      }}
    >
      {children}
    </Animated.View>
  );
}

export interface CheckBadgeProps {
  /** True once the scan has succeeded. The badge springs in. */
  shown: boolean;
  /** Diameter in points. */
  size: number;
  color: string;
  /** Colour of the tick. */
  onColor: string;
  still?: boolean;
}

/** A tick in a filled circle that springs into the middle of the oval when the scan succeeds. */
export function CheckBadge({ shown, size, color, onColor, still = false }: CheckBadgeProps) {
  const scale = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!shown) {
      scale.setValue(0);
      return;
    }
    if (still) {
      scale.setValue(1);
      return;
    }
    Animated.spring(scale, { toValue: 1, friction: 6, tension: 90, useNativeDriver: true }).start();
  }, [scale, shown, still]);
  if (!shown) return null;
  const stroke = Math.max(3, Math.round(size / 11));
  return (
    <Animated.View
      pointerEvents="none"
      accessible={false}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: color,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: scale.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }),
        transform: [{ scale }],
      }}
    >
      {/* A box with a right and a bottom border, turned 45 degrees, is a tick. */}
      <View
        style={{
          width: size * 0.26,
          height: size * 0.46,
          marginTop: -size * 0.08,
          borderRightWidth: stroke,
          borderBottomWidth: stroke,
          borderColor: onColor,
          transform: [{ rotate: '45deg' }],
        }}
      />
    </Animated.View>
  );
}
