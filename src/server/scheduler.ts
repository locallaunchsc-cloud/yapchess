export type Handle = { cancel: () => void };

export type Scheduler = {
  after: (ms: number, fn: () => void) => Handle;
  every: (ms: number, fn: () => void) => Handle;
};

export function systemScheduler(): Scheduler {
  return {
    after(ms, fn) {
      const timer = setTimeout(fn, ms);
      return { cancel: () => clearTimeout(timer) };
    },
    every(ms, fn) {
      const timer = setInterval(fn, ms);
      return { cancel: () => clearInterval(timer) };
    },
  };
}
