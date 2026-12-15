// The demo page in the RUNECLAW house look: the official wordmark, rune mark and owl mascot, copied byte for
// byte from the house repositories, on the dark "Void" theme, with the page's strict policy unchanged.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

/** The brand files in web/assets, with the SHA-256 of the originals they were copied from. */
const ASSETS: readonly { readonly name: string; readonly sha256: string; readonly from: string }[] = [
  {
    name: 'runeclaw-wordmark.png',
    sha256: '20d37add139ef19f7b7faaa9c97319385fc5c2208fedffeeb6dfc58ecdfc9630',
    from: 'metafrogmeme-droid/keylease apps/web/public/runeclaw/runeclaw-wordmark.png',
  },
  {
    name: 'runeclaw-mark-64.png',
    sha256: '3d451f2cf24e34c587f947b58c69f5ba0d31360e29f45bcbc3058369ca817d55',
    from: 'metafrogmeme-droid/keylease apps/web/public/runeclaw/runeclaw-mark-64.png',
  },
  {
    name: 'runeclaw-mark.png',
    sha256: '947e28e97f01cca7a6ee81fb324cd39677bf065abb4bc4118a819335c51c8ed4',
    from: 'metafrogmeme-droid/keylease apps/web/public/runeclaw/runeclaw-mark.png',
  },
  {
    name: 'runeclaw_owl_round.webp',
    sha256: 'a2547dc383bf308dc8250b07804581eace57b1c356a76c575b9fb6ffa8a0adc0',
    from: 'metafrogmeme-droid/001 app/public/mascot/runeclaw_owl_round.webp',
  },
];

const SITE = 'https://www.humanoid-traders.com';

/** The page policy as main has it; the branding must not touch it. */
const CSP_META =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'";

/** Every id client.ts looks up or sets. */
const CLIENT_IDS = [
  'check',
  'scenario',
  'token',
  'size',
  'source',
  'api-choice',
  'api-mode',
  'status',
  'answer',
  'line',
  'data',
  'swap',
  'why-block',
  'why',
  'figures',
  'credits',
  'receipt',
];

let html = '';
let flat = '';
let css = '';

beforeAll(async () => {
  html = await readFile(join('web', 'index.html'), 'utf8');
  flat = html.replace(/\s+/g, ' ');
  css = await readFile(join('web', 'style.css'), 'utf8');
});

/** The attributes of every `<tag ...>` in `text`. */
function tags(text: string, tag: string): Record<string, string>[] {
  return [...text.matchAll(new RegExp(`<${tag}\\b([^>]*)>`, 'g'))].map((m) =>
    Object.fromEntries(
      [...(m[1] ?? '').matchAll(/([\w-]+)="([^"]*)"/g)].map((a): [string, string] => [
        a[1] ?? '',
        a[2] ?? '',
      ]),
    ),
  );
}

/** The markup of the first `<tag ...>...</tag>` in `text` whose opening tag holds `attr`, when given. */
function block(text: string, tag: string, attr = ''): string {
  const m = new RegExp(`<${tag}\\b[^>]*${attr}[^>]*>([\\s\\S]*?)</${tag}>`).exec(text);
  expect(m, `<${tag} ${attr}>`).not.toBeNull();
  return m?.[1] ?? '';
}

describe('the brand files', () => {
  it('are byte-for-byte copies of the house originals, small enough for a demo page', async () => {
    let total = 0;
    for (const a of ASSETS) {
      const bytes = await readFile(join('web', 'assets', a.name));
      expect(createHash('sha256').update(bytes).digest('hex'), `${a.name} from ${a.from}`).toBe(a.sha256);
      total += bytes.length;
    }
    expect(total).toBeLessThan(140 * 1024);
    const owl = await readFile(join('web', 'assets', 'runeclaw_owl_round.webp'));
    expect(owl.length).toBeLessThan(25 * 1024);
  });
});

describe('the page', () => {
  it('shows the RUNECLAW wordmark in the header, linked to humanoid-traders.com, with the product pill', () => {
    const header = block(html, 'header');
    const link = new RegExp(
      `<a\\b[^>]*href="${SITE.replace(/\./g, '\\.')}"[^>]*>\\s*<img\\b[^>]*src="assets/runeclaw-wordmark\\.png"`,
    );
    expect(header).toMatch(link);
    const wordmark = tags(header, 'img').find((t) => t['src'] === 'assets/runeclaw-wordmark.png');
    expect(wordmark).toMatchObject({ alt: 'RUNECLAW', width: '150', height: '28' });
    expect(header.replace(/\s+/g, ' ')).toMatch(/<span class="product">Claw Guard Price Check<\/span>/);
  });

  it('uses the 64 px rune mark as its favicon', () => {
    expect(html).toContain('<link rel="icon" type="image/png" href="assets/runeclaw-mark-64.png" />');
  });

  it('shows the owl mascot beside the title and the intro', () => {
    const hero = block(html, 'section', 'class="hero"');
    expect(hero).toMatch(/<h1>Claw Guard Price Check<\/h1>/);
    expect(hero.replace(/\s+/g, ' ')).toContain(
      'this gate prices the token from Coingecko data and the Jupiter quote',
    );
    const owl = tags(hero, 'img').find((t) => t['src'] === 'assets/runeclaw_owl_round.webp');
    expect(owl).toMatchObject({ alt: 'RUNECLAW owl mascot', width: '768', height: '768' });
  });

  it('credits Coingecko before any check: under the intro, and still in the footer', () => {
    const credit = '<a href="https://www.coingecko.com/en/api">Powered by Coingecko API</a>';
    const hero = block(html, 'section', 'class="hero"').replace(/\s+/g, ' ').replace(/\s>/g, '>');
    // the credit line follows the intro, which names Coingecko data
    expect(hero).toMatch(
      /answers with one line\. <\/p> <p class="credits hero-credit"> Token, stock and onchain data: <a href=/,
    );
    expect(hero).toContain(`Token, stock and onchain data: ${credit}`);
    const footer = block(html, 'footer').replace(/\s+/g, ' ').replace(/\s>/g, '>');
    expect(footer).toContain(`Data: ${credit}`);
    // and the line under each answer is still there to fill
    expect(flat).toContain('<p id="credits" class="credits"></p>');
  });

  it('credits the RUNECLAW team in the footer, opening humanoid-traders.com in a new tab', () => {
    // markup as a formatter may wrap it: whitespace collapsed, none before a tag's closing >
    const footer = block(html, 'footer').replace(/\s+/g, ' ').replace(/\s>/g, '>');
    expect(footer).toContain(
      `Built by the <a href="${SITE}" target="_blank" rel="noopener noreferrer">RUNECLAW team</a>`,
    );
    expect(footer).toContain('Read-only demo.');
    expect(footer).toContain('Powered by Coingecko API');
  });

  it('keeps its policy and every id the script uses, loads nothing from elsewhere, and has no inline code', () => {
    const meta = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(html)?.[1];
    expect(meta).toBe(CSP_META);
    for (const id of CLIENT_IDS) expect(html, id).toContain(`id="${id}"`);
    expect(html).not.toMatch(/\sstyle="|<style|\son[a-z]+="/i);
    for (const s of tags(html, 'script')) expect(s['src'], 'a script loads its own file').toBe('app.js');
    expect(html.match(/<script\b/g)).toHaveLength(1);
    // images, the stylesheet and the icon come from this site only
    for (const t of [...tags(html, 'img'), ...tags(html, 'link'), ...tags(html, 'script')]) {
      const url = t['src'] ?? t['href'] ?? '';
      expect(url, url).not.toMatch(/^(https?:)?\/\/|^data:/);
    }
    expect(flat).toContain('<script type="module" src="app.js"></script>');
  });

  it('names no token of its own, and shows no check line before a check', () => {
    expect(flat).not.toMatch(/\$RCLAW|\bRCLAW\b/i);
    expect(flat).not.toMatch(/Allowed: within your limits|Needs your OK:|Blocked by your rule:/);
  });
});

describe('the stylesheet', () => {
  it('is the dark house theme, with the house colours for the three outcomes', () => {
    expect(css).toMatch(/color-scheme:\s*dark;/);
    for (const colour of [
      '#030409',
      '#0a0e18',
      '#0d1320',
      '#151d30',
      '#1f2b45',
      '#34476e',
      '#eaf2ff',
      '#a9b8d0',
      '#3fb6ff',
      '#8fd9ff',
      '#1b6aa8',
      '#031018',
      '#52e0a0',
      '#ffd166',
      '#ff8f85',
    ]) {
      expect(css.toLowerCase(), colour).toContain(colour);
    }
    for (const outcome of ['allowed', 'needs_ok', 'blocked']) expect(css).toContain(`.line.${outcome}`);
  });

  it('uses system fonts and this site only: no font download, no import, no outside URL', () => {
    // either quote, as the formatter leaves it
    const stacks = css.replace(/'/g, '"');
    expect(stacks).toContain(
      'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial',
    );
    expect(stacks).toContain('ui-monospace, "SF Mono", "Cascadia Code", Menlo, Consolas, "Liberation Mono"');
    expect(css).not.toMatch(/@import|@font-face|font-src/);
    for (const m of css.matchAll(/url\(([^)]*)\)/g)) {
      expect(m[1], m[0]).toMatch(/^["']?assets\/[\w.-]+["']?$/);
    }
  });
});
