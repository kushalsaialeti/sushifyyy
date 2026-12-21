import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { gradients } from '@/theme/theme';

export function GlossFill({ variant = 'button' }: { variant?: 'button' | 'segment' | 'slider' }) {
  const { width, height, scale } = useWindowDimensions();
  const stops = variant === 'button' ? gradients.porcelainGloss :
    variant === 'segment' ? gradients.segmentActive : gradients.sliderFill;

  return <View pointerEvents="none" aria-hidden style={StyleSheet.absoluteFill}>
    {/* Recreate the native SVG surface when Android changes the window bounds. */}
    <Svg key={`${width}x${height}@${scale}`} width="100%" height="100%">
      <Defs>
        <LinearGradient id="surfaceGloss" x1="0%" y1="0%" x2={variant === 'slider' ? '100%' : '0%'} y2={variant === 'slider' ? '0%' : '100%'}>
          {stops.map((color, index) => <Stop key={color} offset={index === stops.length - 1 ? 1 : index * 0.48} stopColor={color} />)}
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#surfaceGloss)" />
    </Svg>
  </View>;
}
