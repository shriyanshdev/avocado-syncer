const ROUTES: Array<[string, string, string]> = [
  ['POST', '/api/v1/auth/register', 'Create a local account and session'],
  ['POST', '/api/v1/auth/login', 'Sign in'],
  ['POST', '/api/v1/auth/refresh', 'Rotate a refresh token'],
  ['POST', '/api/v1/auth/logout', 'Revoke one refresh token'],
  ['POST', '/api/v1/auth/change-password', 'Change password and revoke every session'],
  ['GET', '/api/v1/auth/me', 'Current account'],
  ['POST', '/api/v1/sync/push', 'Upload an immutable encrypted snapshot'],
  ['GET', '/api/v1/sync/latest', 'Latest decrypted snapshot'],
  ['GET', '/api/v1/sync/snapshots', 'Snapshot history metadata'],
  ['GET', '/api/v1/sync/snapshots/:id', 'One snapshot'],
  ['GET', '/api/v1/sync/snapshots/:id/diff', 'Changes versus a previous snapshot'],
  ['DELETE', '/api/v1/sync/snapshots/:id', 'Delete the server copy'],
  ['GET', '/api/v1/audit', 'Account audit events'],
  ['GET', '/api/v1/health', 'Liveness'],
  ['GET', '/api/v1/ready', 'Database readiness']
];

export const docsHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Avocado Sync API</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; font: 16px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; background: #F7F4EA; color: #20261F; }
  main { max-width: 900px; margin: 0 auto; padding: 48px 24px 72px; }
  h1 { font-size: 32px; margin: 0 0 4px; color: #1F3D2B; }
  p { color: #6E7568; }
  .mark { display: inline-block; width: 12px; height: 12px; border-radius: 50%; background: #9DB89A; margin-right: 8px; box-shadow: 18px 0 0 #D9A441; }
  table { width: 100%; border-collapse: collapse; margin-top: 28px; background: #FFFDF6; border: 1px solid #E4DECF; border-radius: 16px; overflow: hidden; }
  th, td { text-align: left; padding: 12px 16px; border-bottom: 1px solid #EFE9DA; vertical-align: top; }
  th { font-size: 12px; letter-spacing: .08em; text-transform: uppercase; color: #6E7568; background: #F1ECDD; }
  tr:last-child td { border-bottom: 0; }
  code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 13px; }
  .method { display: inline-block; min-width: 58px; font-weight: 700; font-size: 12px; letter-spacing: .04em; }
  .GET { color: #1F3D2B; } .POST { color: #B86B4B; } .DELETE { color: #8A2F2F; }
  a { color: #1F3D2B; }
  footer { margin-top: 28px; font-size: 14px; color: #6E7568; }
</style>
</head>
<body>
<main>
  <span class="mark"></span>
  <h1>Avocado Sync API</h1>
  <p>Local accounts, rotating refresh tokens, immutable encrypted snapshots, and read-only diffs. Authenticated routes use <code>Authorization: Bearer &lt;access_token&gt;</code>.</p>
  <table>
    <thead><tr><th>Method</th><th>Path</th><th>Purpose</th></tr></thead>
    <tbody>
      ${ROUTES.map(
        ([method, path, purpose]) =>
          `<tr><td><span class="method ${method}">${method}</span></td><td><code>${path}</code></td><td>${purpose}</td></tr>`
      ).join('\n      ')}
    </tbody>
  </table>
  <footer>OpenAPI document: <a href="/api/docs/json">/api/docs/json</a> · Health: <a href="/api/v1/health">/api/v1/health</a></footer>
</main>
</body>
</html>`;
