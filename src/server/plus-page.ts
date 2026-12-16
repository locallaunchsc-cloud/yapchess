import type { PlusStatus } from '../shared/plus';

export function renderPlusPage(input: {
  title: string;
  body: string;
  restoreCode?: string | null;
  status?: PlusStatus | null;
  portal?: boolean;
}): string {
  const code = input.restoreCode
    ? `<p>On another browser, open YapChess and enter this restore code.</p><p class="code" data-testid="restore-code-value">${esc(input.restoreCode)}</p>`
    : '';
  const until =
    input.status?.cancelAtPeriodEnd && input.status.currentPeriodEnd
      ? `<p>YapChess+ stays on until ${esc(formatEnd(input.status.currentPeriodEnd))}.</p>`
      : '';
  const portal = input.portal
    ? `<form method="post" action="/api/plus/portal"><button type="submit">Manage subscription</button></form>`
    : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(input.title)}</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #140e1c; color: #f6f1e7; font-family: Georgia, serif; }
  main { width: min(440px, calc(100% - 32px)); background: #241a30; border: 1px solid #d6ff4a; border-radius: 20px; padding: 24px; }
  h1 { font-size: 28px; margin: 0 0 8px; }
  p { line-height: 1.45; }
  .code { font-family: ui-monospace, monospace; font-size: 18px; letter-spacing: 0.04em; background: #140e1c; padding: 12px; border-radius: 12px; word-break: break-all; }
  a, button { color: #172000; background: #d6ff4a; border: 0; border-radius: 999px; padding: 10px 16px; font-weight: 700; text-decoration: none; display: inline-block; margin: 8px 8px 0 0; }
</style></head>
<body><main>
  <p>YapChess+</p>
  <h1>${esc(input.title)}</h1>
  <p>${esc(input.body)}</p>
  ${until}
  ${code}
  ${portal}
  <a href="/">Back to the board</a>
</main></body></html>`;
}

function formatEnd(unix: number): string {
  return new Date(unix * 1000).toUTCString();
}

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch);
}
