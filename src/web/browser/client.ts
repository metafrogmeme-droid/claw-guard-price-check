/// <reference lib="dom" />
// The page's script: DOM glue only. The check runs in demo.ts (tested in test/web-bundle.test.ts) on the demo set
// in fixtures.json, with receipts in memory; when the page is served by the web API (src/web/server.ts), the
// API can answer instead. Every value from an answer is put in the page as text, never as markup.
import type { Fixture } from '../../fixtures/envelope.js';
import { demo, SCENARIOS, type Answer, type Demo } from './demo.js';

function element(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (el === null) throw new Error(`the page has no #${id}`);
  return el;
}

const OWN = '';

interface Shown {
  readonly name: string;
  readonly value: string;
  readonly source: string;
}

function list<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

function render(a: Answer, from: 'page' | 'api'): void {
  const status = element('status');
  const section = element('answer');
  if (!a.ok) {
    status.textContent = a.error;
    section.hidden = true;
    return;
  }
  status.textContent = OWN;
  const x = a.answer;
  const line = element('line');
  line.textContent = String(x['line']);
  line.className = `line ${String(x['outcome'])}`;
  element('data').textContent = x['data'] === 'live' ? '' : String(x['data']);
  element('swap').textContent = `Swap: ${String(x['swap'])}`;

  const why = element('why');
  why.replaceChildren(
    ...list<{ code: string; reason: string }>(x['findings']).map((f) => {
      const li = document.createElement('li');
      const code = document.createElement('strong');
      code.textContent = f.code;
      li.append(code, `: ${f.reason}`);
      return li;
    }),
  );
  element('why-block').hidden = why.childElementCount === 0;

  element('figures').replaceChildren(
    ...list<Shown>(x['figures']).map((f) => {
      const tr = document.createElement('tr');
      for (const v of [f.name, f.value, f.source]) {
        const td = document.createElement('td');
        td.textContent = v;
        tr.append(td);
      }
      return tr;
    }),
  );

  const credits = element('credits');
  credits.replaceChildren(
    ...list<{ text: string; url: string }>(x['credits'])
      .filter((c) => c.url.startsWith('https://'))
      .map((c) => {
        const link = document.createElement('a');
        link.href = c.url;
        link.textContent = c.text;
        return link;
      }),
  );

  const r = x['receipt'] as { seq: number; hash: string } | undefined;
  element('receipt').textContent =
    r === undefined
      ? ''
      : `Receipt ${String(r.seq)}: ${r.hash}${from === 'page' ? ' (kept in this page only)' : ' (in the server journal)'}`;
  section.hidden = false;
}

async function apiCheck(args: Record<string, string>): Promise<Answer> {
  const res = await fetch('api/check', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(args),
  });
  const body = (await res.json()) as Record<string, unknown>;
  return res.ok ? { ok: true, answer: body } : { ok: false, error: String(body['error']) };
}

async function apiMode(): Promise<string | undefined> {
  try {
    const res = await fetch('api/info');
    if (!res.ok) return undefined;
    const info = (await res.json()) as Record<string, unknown>;
    return typeof info['data'] === 'string' ? info['data'] : undefined;
  } catch {
    return undefined;
  }
}

async function main(): Promise<void> {
  const status = element('status');
  const select = element('scenario') as HTMLSelectElement;
  const token = element('token') as HTMLInputElement;
  const size = element('size') as HTMLInputElement;
  for (const s of SCENARIOS) {
    const option = document.createElement('option');
    option.value = s.name;
    option.textContent = `${s.name}: ${s.note}`;
    select.append(option);
  }
  const own = document.createElement('option');
  own.value = '';
  own.textContent = 'Your own token and size';
  select.append(own);
  const pick = (): void => {
    const s = SCENARIOS.find((x) => x.name === select.value);
    if (s !== undefined) {
      token.value = s.token;
      size.value = s.size;
    }
  };
  select.addEventListener('change', pick);
  pick();

  status.textContent = 'Loading the demo set...';
  let page: Demo;
  try {
    const res = await fetch('fixtures.json');
    page = demo((await res.json()) as Fixture[]);
  } catch {
    status.textContent = 'The demo set (fixtures.json) could not be loaded.';
    return;
  }
  status.textContent = OWN;

  const mode = await apiMode();
  if (mode !== undefined) {
    element('api-mode').textContent = mode;
    element('api-choice').hidden = false;
  }

  element('check').addEventListener('submit', (event) => {
    event.preventDefault();
    const from = document.querySelector<HTMLInputElement>('input[name="source"]:checked')?.value;
    const args = { token: token.value.trim(), size: size.value.trim() };
    status.textContent = 'Checking...';
    const run = from === 'api' ? apiCheck(args) : page.check(args);
    run.then(
      (a) => {
        render(a, from === 'api' ? 'api' : 'page');
      },
      () => {
        status.textContent = 'The check could not be run.';
      },
    );
  });
}

void main();
