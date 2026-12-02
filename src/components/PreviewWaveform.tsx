import { useMemo } from 'react';
import Svg, { Path } from 'react-native-svg';

import { colors } from '@/theme/theme';

export function PreviewWaveform({ samples, variant }: { samples: readonly number[]; variant: 'continue' | 'project' }) {
  const width = variant === 'continue' ? 306 : 150;
  const height = variant === 'continue' ? 48 : 24;
  const count = variant === 'continue' ? 60 : 30;
  const paths = useMemo(() => {
    let top = '';
    let reflected = '';
    let highlight = '';
    const center = height / 2;
    const step = width / count;
    for (let i = 0; i < count; i += 1) {
      const peak = (samples[Math.floor(i * samples.length / count)] ?? 0) * center * 0.88;
      const x = ((i + 0.5) * step).toFixed(1);
      const line = `M${x} ${(center - peak).toFixed(1)}V${center}`;
      reflected += `M${x} ${center + 1}V${(center + peak * 0.72).toFixed(1)}`;
      if (variant === 'continue' && i < 22) highlight += line;
      else top += line;
    }
    return { top, reflected, highlight, stroke: Math.max(1.2, step * 0.56) };
  }, [count, height, samples, variant, width]);

  return <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden>
    <Path d={paths.reflected} stroke={variant === 'project' ? colors.ashSilver : colors.deepBurgundy}
      opacity={variant === 'continue' ? 0.55 : 1} strokeWidth={paths.stroke} strokeLinecap="round" />
    <Path d={paths.top} stroke={variant === 'project' ? colors.deepBurgundy : colors.signalCrimson} strokeWidth={paths.stroke} strokeLinecap="round" />
    {!!paths.highlight && <Path d={paths.highlight} stroke={colors.electricCoral} strokeWidth={paths.stroke} strokeLinecap="round" />}
  </Svg>;
}
