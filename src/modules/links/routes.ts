import { createHash } from 'node:crypto';
import { Router } from 'express';

const TITLES = {
  invite: 'Join the household',
  reset: 'Set a new password',
  verify: 'Confirm your email',
};
export type LinkKind = keyof typeof TITLES;

const STYLE =
  'body{font-family:system-ui,sans-serif;max-width:24rem;margin:20vh auto;padding:0 1rem;text-align:center}' +
  'a{display:inline-block;padding:.8rem 1.6rem;border-radius:.5rem;background:#1b5e20;color:#fff;text-decoration:none}';
// The token is after the # of the address. Browsers do not send that part, so no server log has it.
const SCRIPT =
  "const a=document.querySelector('a');" +
  "a.href=a.dataset.app+'?token='+encodeURIComponent(location.hash.slice(1));";

const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
const POLICY = `default-src 'none'; style-src ${sha256(STYLE)}; script-src ${sha256(SCRIPT)}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

const page = (kind: LinkKind) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>GharKhata</title>
<style>${STYLE}</style>
</head>
<body>
<h1>${TITLES[kind]}</h1>
<p>Open this page on the phone where GharKhata is installed.</p>
<p><a data-app="gharkhata://${kind}" href="#">Open app</a></p>
<script>${SCRIPT}</script>
</body>
</html>
`;

/** Pages behind the links in emails. They only open the app and change nothing. */
export function linkRoutes(): Router {
  const router = Router();
  for (const kind of Object.keys(TITLES) as LinkKind[]) {
    router.get(`/${kind}`, (_req, res) => {
      res.setHeader('Content-Security-Policy', POLICY);
      res.type('html').send(page(kind));
    });
  }
  return router;
}
