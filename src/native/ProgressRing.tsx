import { useEffect, useRef } from 'react';
import { Animated, Easing, View } from 'react-native';

export interface ProgressRingProps {
  /** Outer width in points. Rounded to an even number so the two halves meet cleanly. */
  size: number;
  /** Height / width. 1 (default) is a circle; above 1 is an upright oval. */
  aspect?: number;
  thickness: number;
  /** 0..1 */
  progress: number;
  color: string;
  trackColor: string;
  /** Milliseconds for a change in progress to animate. 0 jumps. */
  duration?: number;
  /**
   * Drive the ring yourself with an animated value (0..1) instead of letting it
   * animate towards `progress`. `progress` is then only what is announced to
   * screen readers. The scanner uses this to make the ring follow the head.
   */
  animated?: Animated.Value;
}

/**
 * A progress ring drawn with plain views: no SVG, Skia or Reanimated.
 *
 * Each half of a circle is a window. Behind each window a half ring rotates
 * about the centre; rotating it into the window reveals the arc. The right
 * window shows 0-50%, the left window 50-100%. The rotation runs on the native
 * driver, so it stays smooth while the JS thread is busy with face detection.
 *
 * For an oval the finished circle is stretched vertically, which is why the
 * line is a little heavier at the top and bottom than at the sides.
 */
export function ProgressRing({
  size,
  aspect = 1,
  thickness,
  progress,
  color,
  trackColor,
  duration = 400,
  animated,
}: ProgressRingProps) {
  const diameter = Math.max(2, Math.round(size / 2) * 2);
  const half = diameter / 2;
  const stretch = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const height = diameter * stretch;
  const target = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));

  const own = useRef(new Animated.Value(target)).current;
  const value = animated ?? own;
  useEffect(() => {
    if (animated) return;
    if (duration <= 0) {
      value.setValue(target);
      return;
    }
    const animation = Animated.timing(value, {
      toValue: target,
      duration,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [animated, duration, target, value]);

  const firstHalf = value.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: ['0deg', '180deg', '180deg'],
    extrapolate: 'clamp',
  });
  const secondHalf = value.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: ['0deg', '0deg', '180deg'],
    extrapolate: 'clamp',
  });

  const circle = { width: diameter, height: diameter, borderRadius: half, borderWidth: thickness } as const;
  const spinner = { position: 'absolute', top: 0, width: diameter, height: diameter } as const;
  const window = { position: 'absolute', top: 0, width: half, height: diameter, overflow: 'hidden' } as const;

  return (
    <View
      style={{ width: diameter, height }}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(target * 100) }}
    >
      {/* A circle, centred in the box and stretched to fill it. */}
      <View
        style={{
          position: 'absolute',
          top: (height - diameter) / 2,
          width: diameter,
          height: diameter,
          transform: [{ scaleY: stretch }],
        }}
      >
        <View style={[circle, { position: 'absolute', borderColor: trackColor }]} />

        {/* Right window: the spinner carries a half ring on its left side. */}
        <View style={[window, { left: half }]}>
          <Animated.View style={[spinner, { left: -half, transform: [{ rotate: firstHalf }] }]}>
            <View style={{ width: half, height: diameter, overflow: 'hidden' }}>
              <View style={[circle, { borderColor: color }]} />
            </View>
          </Animated.View>
        </View>

        {/* Left window: the spinner carries a half ring on its right side. */}
        <View style={[window, { left: 0 }]}>
          <Animated.View style={[spinner, { left: 0, transform: [{ rotate: secondHalf }] }]}>
            <View style={{ position: 'absolute', left: half, width: half, height: diameter, overflow: 'hidden' }}>
              <View style={[circle, { position: 'absolute', left: -half, borderColor: color }]} />
            </View>
          </Animated.View>
        </View>
      </View>
    </View>
  );
}
