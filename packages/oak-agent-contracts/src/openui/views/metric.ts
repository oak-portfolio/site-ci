type Measured<K extends string> = Readonly<{ period?: string; metrics?: readonly Readonly<{ value: string; kind?: K }>[] }>;

/** The reviewed kind of the record metric this number copies: its whole value, else its number before the unit ("8K+" of "8K+ images"); matches that disagree decide nothing. */
export function oakMetricKind<K extends string>(records: readonly Measured<K>[], value: string): Readonly<{ kind: K; period?: string }> | undefined {
  const wanted = value.trim();
  const all = records.flatMap(record => (record.metrics ?? []).map(metric => ({ metric, period: record.period })));
  const exact = all.filter(({ metric }) => metric.value === wanted);
  const matches = exact.length ? exact : all.filter(({ metric }) => metric.value.split(' ')[0] === wanted);
  const kinds = new Set(matches.map(({ metric }) => metric.kind));
  const periods = new Set(matches.map(({ period }) => period));
  const [kind] = kinds;
  if (kinds.size !== 1 || !kind) return undefined;
  const [period] = periods;
  return periods.size === 1 && period ? { kind, period } : { kind };
}

export const oakMetricRow = (kind: string | undefined) => Boolean(kind && kind !== 'result');
