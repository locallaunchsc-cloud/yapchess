import type { EngineScore } from '../shared/review';

export type Analysis = EngineScore & { best: string | null; fen: string };

export type Engine = {
  analyze: (fen: string) => Promise<Analysis>;
  close: () => void;
};

export function startEngine(): Engine {
  const worker = new Worker('/engine/stockfish.js');
  const listeners = new Set<(line: string) => void>();
  worker.onmessage = (event: MessageEvent) => {
    if (typeof event.data === 'string' && event.data) {
      for (const listener of listeners) listener(event.data);
    }
  };
  let chain = Promise.resolve();
  let booted: Promise<void> | null = null;
  let closed = false;

  function send(command: string) {
    if (!closed) worker.postMessage(command);
  }

  function waitFor(match: (line: string) => boolean, ms: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        listeners.delete(onLine);
        reject(new Error('engine timeout'));
      }, ms);
      const onLine = (line: string) => {
        if (!match(line)) return;
        clearTimeout(timer);
        listeners.delete(onLine);
        resolve(line);
      };
      listeners.add(onLine);
    });
  }

  function boot() {
    if (!booted) {
      booted = (async () => {
        send('uci');
        await waitFor((line) => line === 'uciok', 8000);
        send('setoption name Threads value 1');
        send('setoption name Hash value 16');
        send('isready');
        await waitFor((line) => line === 'readyok', 8000);
      })();
    }
    return booted;
  }

  function analyze(fen: string): Promise<Analysis> {
    const run = async (): Promise<Analysis> => {
      await boot();
      send(`position fen ${fen}`);
      send('go movetime 180');
      let cp: number | null = null;
      let mate: number | null = null;
      const bestLine = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {
          listeners.delete(onLine);
          reject(new Error('engine timeout'));
        }, 6000);
        const onLine = (line: string) => {
          const mateMatch = line.match(/\bscore mate (-?\d+)/);
          const cpMatch = line.match(/\bscore cp (-?\d+)/);
          if (mateMatch) {
            mate = Number(mateMatch[1]);
            cp = null;
          } else if (cpMatch) {
            cp = Number(cpMatch[1]);
            mate = null;
          }
          if (!line.startsWith('bestmove ')) return;
          clearTimeout(timer);
          listeners.delete(onLine);
          resolve(line);
        };
        listeners.add(onLine);
      });
      const token = bestLine.split(/\s+/)[1] ?? '';
      return { cp, mate, best: token && token !== '(none)' ? token : null, fen };
    };
    const next = chain.then(run, run);
    chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  return {
    analyze,
    close: () => {
      closed = true;
      send('quit');
      worker.terminate();
    },
  };
}
