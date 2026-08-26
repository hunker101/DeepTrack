'use client';

import { useState } from 'react';
import type { AttributionSummary } from '@/lib/api';

const CHANNEL_META: Record<string, { bar: string; badge: string; dot: string; description: string }> = {
  'Paid Social': {
    bar: '#a78bfa', badge: 'text-violet-400 bg-violet-400/10 border-violet-400/20', dot: 'bg-violet-400',
    description: 'Clicked a paid ad on TikTok, Facebook, or Instagram (utm_medium = paid/cpc).',
  },
  'Paid Search': {
    bar: '#facc15', badge: 'text-yellow-400 bg-yellow-400/10 border-yellow-400/20', dot: 'bg-yellow-400',
    description: 'Clicked a paid ad on Google or Bing (utm_medium = paid/cpc).',
  },
  'Organic Social': {
    bar: '#38bdf8', badge: 'text-sky-400 bg-sky-400/10 border-sky-400/20', dot: 'bg-sky-400',
    description: 'Came from a social platform without clicking an ad.',
  },
  'Organic Search': {
    bar: '#34d399', badge: 'text-emerald-400 bg-emerald-400/10 border-emerald-400/20', dot: 'bg-emerald-400',
    description: 'Found the store through a search engine without clicking an ad.',
  },
  'Email': {
    bar: '#f472b6', badge: 'text-pink-400 bg-pink-400/10 border-pink-400/20', dot: 'bg-pink-400',
    description: 'Came from an email or newsletter link.',
  },
  'Referral': {
    bar: '#fb923c', badge: 'text-orange-400 bg-orange-400/10 border-orange-400/20', dot: 'bg-orange-400',
    description: 'Came from another website with no ad tag identifying the channel.',
  },
  'Direct': {
    bar: '#94a3b8', badge: 'text-slate-400 bg-slate-400/10 border-slate-400/20', dot: 'bg-slate-400',
    description: 'Typed the URL directly, used a bookmark, or arrived with no source at all.',
  },
};

function meta(channel: string) {
  return CHANNEL_META[channel] ?? { bar: '#94a3b8', badge: 'text-slate-400 bg-slate-400/10 border-slate-400/20', dot: 'bg-slate-400', description: '' };
}

function Tooltip({ text }: { text: string }) {
  const [show, setShow] = useState(false);
  if (!text) return null;
  return (
    <span className="relative inline-flex flex-shrink-0" onMouseEnter={() => setShow(true)} onMouseLeave={() => setShow(false)}>
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="text-[var(--c-text-3)] cursor-help">
        <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
      </svg>
      {show && (
        <span className="absolute left-5 top-0 z-50 w-60 bg-[var(--c-card)] border border-[var(--c-border)] rounded-xl px-3 py-2.5 text-xs font-mono text-[var(--c-text-2)] shadow-xl leading-relaxed">
          {text}
        </span>
      )}
    </span>
  );
}

export function AttributionChannels({ data }: { data: AttributionSummary }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const { total, channels } = data;
  const maxVisitors = channels[0]?.visitors ?? 1;

  return (
    <div className="bg-[var(--c-card)] border border-[var(--c-border)] rounded-xl overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-[var(--c-border)] flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-[var(--c-text)]">Attribution Channels</h3>
          <p className="text-xs text-[var(--c-text-2)] font-mono mt-0.5">
            UTM-based · paid vs organic · {total.toLocaleString()} attributed visits
          </p>
        </div>
        <span className="text-[10px] font-mono text-violet-400 bg-violet-400/10 border border-violet-400/20 px-2 py-1 rounded-lg">
          first-touch
        </span>
      </div>

      {total === 0 ? (
        <div className="px-5 py-10 flex flex-col items-center justify-center gap-2 text-center">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-[var(--c-text-3)]">
            <path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/>
          </svg>
          <p className="text-sm font-mono text-[var(--c-text-2)]">Collecting attribution data</p>
          <p className="text-xs font-mono text-[var(--c-text-3)] max-w-sm">
            Channels appear here once the attribution snippet is installed on stores and visitors arrive with UTM tags.
          </p>
        </div>
      ) : (
        <>
          {/* Stacked bar */}
          <div className="px-5 pt-4 pb-3">
            <div className="flex rounded-full overflow-hidden h-2 gap-px">
              {channels.map(ch => {
                const pct = total > 0 ? (ch.visitors / total) * 100 : 0;
                return (
                  <div key={ch.channel} style={{ width: `${pct}%`, backgroundColor: meta(ch.channel).bar }}
                    title={`${ch.channel} — ${Math.round(pct)}%`} className="transition-all" />
                );
              })}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-3">
              {channels.map(ch => (
                <div key={ch.channel} className="flex items-center gap-1.5">
                  <span className={`w-2 h-2 rounded-full flex-shrink-0 ${meta(ch.channel).dot}`} />
                  <span className="text-[10px] font-mono text-[var(--c-text-2)]">{ch.channel}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Channel rows */}
          <div className="divide-y divide-[var(--c-border)] border-t border-[var(--c-border)] mt-1">
            {channels.map(ch => {
              const m = meta(ch.channel);
              const pct = total > 0 ? Math.round((ch.visitors / total) * 100) : 0;
              const barWidth = maxVisitors > 0 ? (ch.visitors / maxVisitors) * 100 : 0;
              const isOpen = expanded === ch.channel;
              return (
                <div key={ch.channel}>
                  <button
                    onClick={() => setExpanded(isOpen ? null : ch.channel)}
                    className="w-full px-5 py-4 flex items-center gap-4 hover:bg-[var(--c-hover)] transition-colors text-left"
                  >
                    <span className={`text-[10px] font-mono font-semibold px-2.5 py-1 rounded-lg border ${m.badge} w-[110px] flex-shrink-0 text-center`}>
                      {ch.channel}
                    </span>
                    <Tooltip text={m.description} />
                    <div className="flex-1">
                      <div className="w-full bg-[var(--c-bg)] rounded-full h-1.5 overflow-hidden">
                        <div className="h-full rounded-full transition-all duration-500" style={{ width: `${barWidth}%`, backgroundColor: m.bar }} />
                      </div>
                    </div>
                    <div className="flex items-center gap-3 flex-shrink-0">
                      <span className="text-sm font-mono font-bold tabular-nums text-[var(--c-text)] w-12 text-right">{ch.visitors.toLocaleString()}</span>
                      <span className="text-xs font-mono text-[var(--c-text-3)] w-8 text-right">{pct}%</span>
                    </div>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
                      className={`text-[var(--c-text-3)] transition-transform flex-shrink-0 ${isOpen ? 'rotate-180' : ''}`}>
                      <polyline points="6 9 12 15 18 9"/>
                    </svg>
                  </button>

                  {isOpen && (
                    <div className="bg-[var(--c-deep)] border-t border-[var(--c-border)]">
                      {ch.sources.map(src => {
                        const srcPct = ch.visitors > 0 ? Math.round((src.visitors / ch.visitors) * 100) : 0;
                        return (
                          <div key={src.label} className="px-7 py-2.5 flex items-center gap-3 hover:bg-[var(--c-hover)] transition-colors">
                            <span className="text-xs font-mono text-[var(--c-text-2)] flex-1 break-all">{src.label}</span>
                            <span className="text-xs font-mono text-[var(--c-text-3)]">{srcPct}%</span>
                            <span className="text-xs font-mono font-semibold tabular-nums text-[var(--c-text)] w-8 text-right">{src.visitors.toLocaleString()}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
