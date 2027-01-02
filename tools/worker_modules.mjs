// Nap ban `wrangler deploy --dry-run --outdir` vao Miniflare: index.js va cac file .md nhung kem (rules trong wrangler.jsonc).
import {readdirSync, readFileSync} from 'node:fs';

export const workerModules = (dir, script = readFileSync(`${dir}/index.js`, 'utf8')) => [
  {type: 'ESModule', path: 'index.js', contents: script},
  ...readdirSync(dir).filter(f => /^[0-9a-f]{40}-.+\.md$/.test(f)).map(f => ({type: 'Text', path: f, contents: readFileSync(`${dir}/${f}`, 'utf8')})),
];
