import React, { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import { useTheme } from '../context/ThemeContext';
import { typography } from '../theme';

export type HourlyPriceRange = { min: number; max: number };
type Thumb = keyof HourlyPriceRange;

const TOUCH_SIZE = 48;
const THUMB_SIZE = 22;
const pesos = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', minimumFractionDigits: 0 });
export const formatHourlyPrice = (price: number) => pesos.format(price);

export const clampHourlyPrice = (price: number, { min, max }: HourlyPriceRange) => Math.max(min, Math.min(max, price));

interface Props {
  bounds: HourlyPriceRange;
  value: HourlyPriceRange;
  onChange: (value: HourlyPriceRange) => void;
}

export function HourlyPriceSlider({ bounds, value, onChange }: Props) {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  const dragRef = useRef<{ thumb: Thumb | null; position: number } | null>(null);
  const span = bounds.max - bounds.min;
  const trackWidth = Math.max(0, width - TOUCH_SIZE);
  const trackLeft = TOUCH_SIZE / 2;
  const positionFor = (price: number) => (price - bounds.min) / span * trackWidth;
  const minPosition = positionFor(value.min);
  const maxPosition = positionFor(value.max);

  const changePrice = (thumb: Thumb, price: number) => {
    const limits = thumb === 'min'
      ? { min: bounds.min, max: value.max }
      : { min: value.min, max: bounds.max };
    const next = clampHourlyPrice(price, limits);
    if (next !== value[thumb]) onChange({ ...value, [thumb]: next });
  };

  const moveToPosition = (thumb: Thumb, position: number) => {
    const fraction = Math.max(0, Math.min(1, position / trackWidth));
    const price = fraction === 0 ? bounds.min : fraction === 1 ? bounds.max
      : Math.round((bounds.min + span * fraction) * 100) / 100;
    changePrice(thumb, price);
  };

  const nearestThumb = (position: number): Thumb => (
    Math.abs(position - minPosition) < Math.abs(position - maxPosition)
      || (minPosition === maxPosition && position < minPosition) ? 'min' : 'max'
  );

  const startDrag = (x: number) => {
    const position = x - trackLeft;
    const minDistance = Math.abs(position - minPosition);
    const maxDistance = Math.abs(position - maxPosition);
    const distance = Math.min(minDistance, maxDistance);
    const overlap = minPosition === maxPosition;
    const thumb = overlap && distance <= trackLeft ? null : nearestThumb(position);
    const placedAt = distance > trackLeft ? position : thumb === 'max' ? maxPosition : minPosition;
    dragRef.current = { thumb, position: placedAt };
  };

  const moveDrag = (offset: number) => {
    const drag = dragRef.current;
    if (!drag || (!offset && !drag.thumb)) return;
    drag.thumb ??= offset < 0 ? 'min' : 'max';
    moveToPosition(drag.thumb, drag.position + offset);
  };

  const pan = usePanGesture({
    enabled: trackWidth > 0,
    activeOffsetX: [-4, 4],
    failOffsetY: [-10, 10],
    maxPointers: 1,
    runOnJS: true,
    onBegin: ({ x }) => startDrag(x),
    onUpdate: ({ translationX }) => moveDrag(translationX),
    onDeactivate: ({ translationX, canceled }) => {
      if (!canceled) moveDrag(translationX);
    },
    onFinalize: () => { dragRef.current = null; },
  });
  const tap = useTapGesture({
    enabled: trackWidth > 0,
    runOnJS: true,
    maxDistance: 4,
    onDeactivate: ({ x, canceled }) => {
      if (!canceled) moveToPosition(nearestThumb(x - trackLeft), x - trackLeft);
    },
  });
  const gesture = useCompetingGestures(pan, tap);

  const step = Math.max(0.01, Math.round((span / 20) * 100) / 100);
  const renderPrice = (thumb: Thumb, label: string) => (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={`${label} price per hour`}
      accessibilityValue={{
        min: thumb === 'min' ? bounds.min : value.min,
        max: thumb === 'max' ? bounds.max : value.max,
        now: value[thumb],
        text: formatHourlyPrice(value[thumb]),
      }}
      accessibilityActions={[
        { name: 'increment', label: `Increase ${label.toLowerCase()} price` },
        { name: 'decrement', label: `Decrease ${label.toLowerCase()} price` },
      ]}
      onAccessibilityAction={({ nativeEvent }) => {
        const direction = nativeEvent.actionName === 'increment' ? 1 : -1;
        changePrice(thumb, Math.round((value[thumb] + direction * step) * 100) / 100);
      }}
      style={[styles.priceLabel, thumb === 'max' && styles.rightLabel]}
    >
      <Text style={[typography.small, { color: colors.textSecondary }]}>{label}</Text>
      <Text style={[typography.h6, { color: colors.textPrimary }]}>{formatHourlyPrice(value[thumb])}</Text>
    </View>
  );

  return (
    <View>
      <View style={styles.labels}>
        {renderPrice('min', 'Minimum')}
        {renderPrice('max', 'Maximum')}
      </View>
      <GestureDetector gesture={gesture} touchAction="pan-y">
        <View
          testID="hourly-price-slider-track"
          style={styles.touchTrack}
          onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
        >
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <View style={[styles.track, { backgroundColor: colors.border }]} />
            {trackWidth > 0 && (
              <>
                <View style={[styles.track, {
                  left: trackLeft + minPosition,
                  right: undefined,
                  width: maxPosition - minPosition,
                  backgroundColor: colors.primary,
                }]} />
                {[minPosition, maxPosition].map((position, index) => (
                  <View key={index} style={[styles.thumb, {
                    left: trackLeft + position - THUMB_SIZE / 2,
                    backgroundColor: colors.surface,
                    borderColor: colors.primary,
                  }]} />
                ))}
              </>
            )}
          </View>
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  labels: { flexDirection: 'row', justifyContent: 'space-between' },
  priceLabel: { minWidth: TOUCH_SIZE, minHeight: TOUCH_SIZE, justifyContent: 'center' },
  rightLabel: { alignItems: 'flex-end' },
  touchTrack: { height: TOUCH_SIZE },
  track: {
    position: 'absolute',
    top: (TOUCH_SIZE - 4) / 2,
    left: TOUCH_SIZE / 2,
    right: TOUCH_SIZE / 2,
    height: 4,
    borderRadius: 2,
  },
  thumb: {
    position: 'absolute',
    top: (TOUCH_SIZE - THUMB_SIZE) / 2,
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    borderWidth: 2,
  },
});
