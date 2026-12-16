import { useEffect, useRef } from 'react';
import type { HistoryMove } from '../shared/types';
import { useT } from './i18n';
import { useReview, type ReviewFrame } from './review-session';

export function ReviewPanel(props: {
  gameId: string;
  history: HistoryMove[] | undefined;
  onView: (view: ReviewFrame | null) => void;
}) {
  const tr = useT();
  const review = useReview(props.gameId, props.history);
  const onView = useRef(props.onView);
  onView.current = props.onView;
  const view = review.view;
  const signature = view
    ? [
        view.fen,
        view.turn,
        view.lastMove?.from ?? '',
        view.lastMove?.to ?? '',
        view.san ?? '',
        view.label ?? '',
        view.evalLabel,
        view.busy ? '1' : '0',
        view.share,
        view.coach?.from ?? '',
        view.coach?.to ?? '',
        view.engineDown ? '1' : '0',
      ].join('|')
    : '';
  const viewRef = useRef(view);
  viewRef.current = view;

  useEffect(() => {
    review.setOpen(true);
    // Open once per game. The setter from the first render already jumps to the last move.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.gameId]);

  useEffect(() => {
    onView.current(viewRef.current);
  }, [signature]);

  useEffect(() => () => onView.current(null), []);

  return (
    <div className="row wrap" data-testid="review-controls">
      <button type="button" data-testid="review-first" onClick={() => review.setIndex(0)}>
        {tr('game.reviewStart')}
      </button>
      <button type="button" data-testid="review-prev" onClick={() => review.setIndex(review.index - 1)}>
        {tr('game.reviewBack')}
      </button>
      <button type="button" data-testid="review-next" onClick={() => review.setIndex(review.index + 1)}>
        {tr('game.reviewForward')}
      </button>
      <button type="button" data-testid="review-last" onClick={() => review.setIndex(review.count - 1)}>
        {tr('game.reviewEnd')}
      </button>
    </div>
  );
}
