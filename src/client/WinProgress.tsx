import { FOUNDER_TITLE, unlockedTier, winProgress } from '../shared/wins';
import { useT } from './i18n';
import { RankBadge } from './RankBadge';

/** Achievement progress toward the next win badge, shown after a game. */
export function WinProgressBar(props: { wins: number; before: number; founder?: boolean }) {
  const tr = useT();
  const progress = winProgress(props.wins);
  const unlocked = unlockedTier(props.before, props.wins);
  const pct = Math.round(progress.ratio * 100);
  return (
    <div className={unlocked ? 'win-progress unlocked' : 'win-progress'} data-testid="win-progress" data-wins={progress.wins}>
      {props.founder ? (
        <p className="win-unlocked">
          <RankBadge rank="SHGM" /> {FOUNDER_TITLE}
        </p>
      ) : null}
      {unlocked ? (
        <p className="win-unlocked" data-testid="win-unlocked" role="status">
          🎉 {tr('wins.unlocked', { code: unlocked.code, title: unlocked.title })}
        </p>
      ) : null}
      <div className="win-progress-head">
        {progress.current ? <RankBadge rank={progress.current} testId="win-current-badge" /> : null}
        <span data-testid="win-progress-label">
          {progress.next != null
            ? tr('wins.progress', { wins: progress.wins, next: progress.next, code: progress.nextCode ?? '', title: progress.nextTitle ?? '' })
            : tr('wins.allDone', { wins: progress.wins })}
        </span>
      </div>
      <div
        className="win-bar"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={progress.next ?? progress.wins}
        aria-valuenow={progress.wins}
      >
        <i style={{ width: `${pct}%` }} />
      </div>
      <p className="win-total" data-testid="win-total">
        {tr('wins.total', { n: progress.wins })}
      </p>
    </div>
  );
}
