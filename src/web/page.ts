// The web page. M0: the page and the routes are fixed and tested; the check behind the form is not built yet
// (MVP), so POST /check answers 501 and the page prints none of the three check lines.

export interface WebRequest {
  readonly method: string;
  readonly path: string;
  readonly body?: string;
}

export interface WebResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export function renderPage(): string {
  throw new Error('not implemented');
}

export function handleRequest(_req: WebRequest): Promise<WebResponse> {
  return Promise.reject(new Error('not implemented'));
}
