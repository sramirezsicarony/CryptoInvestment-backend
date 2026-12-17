export interface TimePoint {
  t: number;
  price: number;
}

/**
 * Reduce una serie temporal a como máximo `maxPoints` puntos dividiendo el rango en
 * intervalos iguales y conservando el último punto de cada intervalo (el "cierre").
 *
 * Así la gráfica de 30 días (≈ 8 600 instantáneas por moneda) se dibuja con ~500 puntos,
 * fluida incluso en celulares, sin deformar la tendencia. Siempre conserva el primer y el
 * último punto del rango.
 */
export function downsample(points: TimePoint[], maxPoints: number): TimePoint[] {
  if (points.length <= maxPoints || maxPoints < 2) return points;

  const first = points[0]!;
  const last = points[points.length - 1]!;
  const span = last.t - first.t;
  if (span <= 0) return [first, last];

  // Se reservan el primero y el último; el resto se reparte en intervalos.
  const buckets = maxPoints - 2;
  const bucketSize = span / buckets;
  const result: TimePoint[] = [first];
  let currentBucket = -1;
  let candidate: TimePoint | null = null;

  for (let i = 1; i < points.length - 1; i++) {
    const point = points[i]!;
    const bucket = Math.min(buckets - 1, Math.floor((point.t - first.t) / bucketSize));
    if (bucket !== currentBucket && candidate) {
      result.push(candidate);
    }
    currentBucket = bucket;
    candidate = point;
  }
  if (candidate) result.push(candidate);
  result.push(last);

  return result;
}
