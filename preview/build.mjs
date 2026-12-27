// node preview/build.mjs OUT: gathers the rehearsal into one folder of plain files that any static host can serve.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] ?? path.join(root, 'preview', 'dist'));
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const put = (f, s) => { const p = path.join(out, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };
const js = (s) => s.replace(/(from '\.[^']+)\.mjs'/g, "$1.js'"); // some hosts don't serve .mjs as a script

for (const f of ['elf/api', 'elf/checker', 'elf/rules', 'elf/evidence', 'scout/extract', 'scout/html', 'shared/contract', 'shared/price', 'shared/url']) put(`${f}.js`, js(read(`${f}.mjs`)));
put('preview.js', js(read('preview/preview.js')));
put('app.js', read('elf/public/app.js'));
for (const [from, to] of [['elf/public/style.css', 'style.css'], ['elf/public/tokens.css', 'tokens.css'], ['preview/preview.css', 'preview.css']]) put(to, read(from));
put('index.html', read('elf/public/index.html')
  .replace('<title>WantNote</title>', `<title>WantNote rehearsal</title>
<meta name="claude:search" content="A rehearsal of WantNote, a personal wish and price watcher. You write a wish like a letter, check the rule, send it, change the price in a pretend toy shop and watch the wish come true with its evidence. Pine green and berry red, with an airmail edge on the letter.">`)
  .replace('/tokens.css', 'tokens.css').replace('/style.css">', 'style.css">\n<link rel="stylesheet" href="preview.css">')
  .replace('<main id="main"', `<div id="phone" role="status" hidden><strong></strong><span></span></div>
<main id="main"`)
  .replace('<p id="say"', `<aside class="page" aria-label="Rehearsal controls"><div class="panel stack shop">
<h2>Rehearsal</h2>
<p>The page, the rule and the checks are WantNote's real code. The shop, the scout's computer, Claude and the phone are pretend.</p>
<p>The train costs <strong id="price" class="num">$24.00</strong> in the pretend shop.</p>
<div class="row"><button type="button" data-price="24" aria-pressed="true">Make it $24</button><button type="button" data-price="18" aria-pressed="false">Make it $18</button><button type="button" id="example">Write the example wish</button></div>
</div></aside>
<p id="say"`)
  .replace('src="/app.js"', 'src="preview.js"'));
console.log(out);
