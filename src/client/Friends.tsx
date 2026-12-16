import { useEffect, useState } from 'react';
import { useT } from './i18n';

export type FriendRow = {
  playerId: string;
  nickname: string;
  friendCode: string;
  online?: boolean;
  busy?: boolean;
};

type Props = {
  nickname: string;
  friendCode: string;
  friends: FriendRow[];
  incoming: FriendRow[];
  onClose: () => void;
  onNick: (nickname: string) => void;
  onCopy: () => void;
  onAdd: (code: string) => void;
  onAccept: (playerId: string) => void;
  onDecline: (playerId: string) => void;
  onRemove: (playerId: string) => void;
  onPlay: (playerId: string) => void;
};

export function FriendsDrawer(props: Props) {
  const tr = useT();
  const [name, setName] = useState(props.nickname);
  const [code, setCode] = useState('');
  useEffect(() => setName(props.nickname), [props.nickname]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') props.onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props]);

  return (
    <div className="friends-drawer" data-testid="friends-drawer" role="dialog" aria-label={tr('friends.title')}>
      <button type="button" className="friends-backdrop" aria-label={tr('friends.close')} onClick={props.onClose} />
      <section className="friends-sheet">
        <header className="friends-head">
          <h2>{tr('friends.title')}</h2>
          <button type="button" className="texty" data-testid="friends-close" onClick={props.onClose}>
            {tr('friends.close')}
          </button>
        </header>
        <label className="field">
          <span>{tr('friends.you')}</span>
          <input
            data-testid="friends-nickname"
            aria-label={tr('friends.you')}
            value={name}
            maxLength={18}
            onChange={(event) => setName(event.target.value)}
            onBlur={() => props.onNick(name)}
          />
        </label>
        <div className="friend-code">
          <span>{tr('friends.code')}</span>
          <strong data-testid="friend-code">{props.friendCode || '—'}</strong>
          <button type="button" className="ghost" data-testid="copy-friend-code" onClick={props.onCopy} disabled={!props.friendCode}>
            {tr('friends.copy')}
          </button>
        </div>
        <form
          className="friend-add"
          onSubmit={(event) => {
            event.preventDefault();
            const next = code.trim();
            if (!next) return;
            props.onAdd(next);
            setCode('');
          }}
        >
          <input
            data-testid="friend-code-input"
            aria-label={tr('friends.addPlaceholder')}
            placeholder={tr('friends.addPlaceholder')}
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <button type="submit" className="primary" data-testid="friend-add-code">
            {tr('friends.add')}
          </button>
        </form>
        <h3>{tr('friends.incoming')}</h3>
        {props.incoming.length === 0 ? <p className="hint">{tr('friends.noneIncoming')}</p> : null}
        <ul className="friend-list">
          {props.incoming.map((friend) => (
            <li key={friend.playerId} data-testid={`request-${friend.friendCode}`}>
              <span>
                <strong>{friend.nickname}</strong>
                <small>{friend.friendCode}</small>
              </span>
              <span className="friend-actions">
                <button type="button" data-testid={`accept-${friend.friendCode}`} onClick={() => props.onAccept(friend.playerId)}>
                  {tr('friends.accept')}
                </button>
                <button type="button" data-testid={`decline-${friend.friendCode}`} onClick={() => props.onDecline(friend.playerId)}>
                  {tr('friends.decline')}
                </button>
              </span>
            </li>
          ))}
        </ul>
        <h3>{tr('friends.list')}</h3>
        {props.friends.length === 0 ? <p className="hint">{tr('friends.empty')}</p> : null}
        <ul className="friend-list">
          {props.friends.map((friend) => {
            const status = friend.busy ? tr('friends.busy') : friend.online ? tr('friends.online') : tr('friends.offline');
            return (
              <li key={friend.playerId} data-testid={`friend-${friend.friendCode}`} data-online={friend.online ? '1' : '0'}>
                <span>
                  <strong>{friend.nickname}</strong>
                  <small>{status}</small>
                </span>
                <span className="friend-actions">
                  <button
                    type="button"
                    data-testid={`play-${friend.friendCode}`}
                    disabled={!friend.online || friend.busy}
                    onClick={() => props.onPlay(friend.playerId)}
                  >
                    {tr('friends.play')}
                  </button>
                  <button type="button" data-testid={`remove-${friend.friendCode}`} onClick={() => props.onRemove(friend.playerId)}>
                    {tr('friends.remove')}
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
