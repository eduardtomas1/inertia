export function LimitMeter({ remaining }: { remaining: number | null }): React.JSX.Element {
  return (
    <svg className="usage-limit-meter" viewBox="0 0 24 24" focusable="false" aria-hidden="true">
      <path className="usage-limit-meter-track" d="M2 12h20" pathLength="100" />
      {remaining !== null && remaining > 0 && (
        <path className="usage-limit-meter-value" d="M2 12h20" pathLength="100" strokeDasharray={`${remaining} 100`} />
      )}
    </svg>
  );
}
