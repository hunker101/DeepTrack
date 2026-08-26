/**
 * Campaigns only exist for traffic we tagged, so this panel stays hidden until
 * the first tagged click lands. An empty panel would read as "no campaigns are
 * running" rather than "nothing is tagged yet".
 */
export function TopCampaigns({ campaignCounts }: { campaignCounts: Record<string, number> }) {
  const campaigns = Object.entries(campaignCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);

  if (campaigns.length === 0) return null;

  const total = campaigns.reduce((s, [, v]) => s + v, 0);
  const max = campaigns[0]?.[1] ?? 1;

  return (
    <div className="bg-[var(--c-card)] border border-[var(--c-border)] rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-[var(--c-border)]">
        <h3 className="text-sm font-semibold text-[var(--c-text)]">Campaigns</h3>
        <p className="text-xs text-[var(--c-text-2)] font-mono mt-0.5">
          {campaigns.length} tagged · {total.toLocaleString()} visitors
        </p>
      </div>
      <div className="divide-y divide-[var(--c-border)]">
        {campaigns.map(([name, visitors], i) => {
          const pct = total > 0 ? Math.round((visitors / total) * 100) : 0;
          const barWidth = max > 0 ? (visitors / max) * 100 : 0;
          return (
            <div key={name} className="px-5 py-3 flex items-center gap-3">
              <span className="text-[10px] font-mono text-[var(--c-text-3)] w-5 tabular-nums flex-shrink-0">
                {i + 1}
              </span>
              <div className="flex-1 min-w-0">
                <span className="text-xs font-mono text-[var(--c-text-2)] block truncate" title={name}>
                  {name}
                </span>
                <div className="w-full bg-[var(--c-bg)] rounded-full h-1 overflow-hidden mt-1.5">
                  <div
                    className="h-full rounded-full bg-yellow-400 transition-all duration-500"
                    style={{ width: `${barWidth}%` }}
                  />
                </div>
              </div>
              <span className="text-xs font-mono font-semibold tabular-nums text-[var(--c-text)] w-10 text-right flex-shrink-0">
                {visitors.toLocaleString()}
              </span>
              <span className="text-xs font-mono text-[var(--c-text-3)] w-8 text-right flex-shrink-0">{pct}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
