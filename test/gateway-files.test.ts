// Files in and out of ./gateway (src/attachments.ts): the `file` mark, links through the host's fileLinks, openFile,
// the document inbox and the PDF on a draft invoice. Made-up files and numbers only.
import { describe, expect, it } from 'vitest';
import {
  createEconomicGateway,
  economicGatewayTools,
  economicToolCatalog,
  FILE_LINK_REFUSED,
  resolveEconomicChange,
  resolveEconomicReadTarget,
  type FileLinkRequest,
  type GatewayJsonObject,
} from '../src/gateway.js';

const GRANT = 'grant-token-for-tests';
const context = { credentials: { agreementGrantToken: GRANT } };
const PDF_BYTES = new Uint8Array(Buffer.from('%PDF-1.7\n% test\n'));
const PDF = Buffer.from(PDF_BYTES).toString('base64');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');
const LINK = { url: 'https://host.example/fil/abc123', expiresAt: '2026-12-18T10:15:00.000Z' };

interface Seen {
  method: string;
  path: string;
  query: URLSearchParams;
  contentType: string | null;
  text: string;
}

function fakeEconomic(options: {
  answer?: (request: Request) => Response | undefined;
  links?: (file: FileLinkRequest) => Promise<{ url: string; expiresAt: string }>;
  disabledTools?: string[];
} = {}) {
  const requests: Seen[] = [];
  const asked: FileLinkRequest[] = [];
  const gateway = createEconomicGateway({
    appSecretToken: 'app-secret-for-tests',
    policy: { enableWrites: true, ...(options.disabledTools ? { disabledTools: options.disabledTools } : {}) },
    fileLinks: async (file: FileLinkRequest) => {
      asked.push(file);
      return options.links ? options.links(file) : LINK;
    },
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const text = request.method === 'GET' ? '' : Buffer.from(await request.clone().arrayBuffer()).toString('latin1');
      requests.push({ method: request.method, path: url.pathname, query: url.searchParams, contentType: request.headers.get('content-type'), text });
      const answered = options.answer?.(request);
      if (answered) return answered;
      if (url.pathname.endsWith('/pdf')) {
        return new Response(PDF_BYTES, { headers: { 'content-type': 'application/pdf', 'content-length': String(PDF_BYTES.byteLength) } });
      }
      if (url.pathname.endsWith('/AttachedDocuments/paged')) {
        return Response.json([{ number: 6003, pageCount: 1, voucherNumber: null, accountingYear: null }]);
      }
      if (/\/AttachedDocuments\/\d+$/.test(url.pathname)) return Response.json({ number: 6003, pageCount: 1 });
      return Response.json({ draftInvoiceNumber: 7 }, { status: request.method === 'GET' ? 200 : 201 });
    }) as typeof fetch,
  });
  return { gateway, requests, asked };
}

function noLinks(answer?: (request: Request) => Response | undefined) {
  const requests: string[] = [];
  const gateway = createEconomicGateway({
    appSecretToken: 'app-secret-for-tests',
    policy: { enableWrites: true },
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      requests.push(new URL(request.url).pathname);
      const answered = answer?.(request);
      if (answered) return answered;
      if (request.url.includes('/pdf')) return new Response(PDF_BYTES, { headers: { 'content-type': 'application/pdf' } });
      return Response.json({ number: 6003 });
    }) as typeof fetch,
  });
  return { gateway, requests };
}

async function read(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(body).arrayBuffer());
}

describe('the file mark', () => {
  it('names the file fields, the limit and the types of the tools that put a file into e-conomic', () => {
    const marked = economicToolCatalog.filter(entry => entry.file).map(entry => [entry.name, entry.file]);
    expect(marked).toEqual([
      ['attach_voucher_file', { field: 'fileBase64', nameField: 'fileName', typeField: 'contentType', maxBytes: 9_437_184, types: ['pdf', 'jpeg', 'png'] }],
      ['attach_sales_invoice_file', { field: 'fileBase64', nameField: 'fileName', maxBytes: 9_437_184, types: ['pdf'] }],
    ]);
    for (const tool of economicGatewayTools.filter(candidate => candidate.file)) {
      const properties = tool.inputSchema.properties as Record<string, { type?: string }>;
      for (const field of [tool.file!.field, tool.file!.nameField, tool.file!.typeField].filter(Boolean)) {
        expect(properties[field!]?.type, `${tool.name}.${field}`).toBe('string');
      }
    }
  });

  it('keeps fileBase64 and contentType of attach_voucher_file, with contentType now optional', () => {
    const tool = economicGatewayTools.find(candidate => candidate.name === 'attach_voucher_file')!;
    expect(tool.inputSchema.required).toEqual(['accountingYear', 'voucherNumber', 'fileBase64']);
    expect(Object.keys(tool.inputSchema.properties as object)).toEqual(['accountingYear', 'voucherNumber', 'fileBase64', 'fileName', 'contentType', 'onConflict']);
  });
});

describe('attach_voucher_file with decodeFileInput', () => {
  it('reads the type from the file, and sends the given name with the right extension', async () => {
    const { gateway, requests } = fakeEconomic();
    const result = await gateway.callTool('attach_voucher_file', { accountingYear: '2026', voucherNumber: 501, fileBase64: PNG, fileName: 'C:\\kvit"tering' }, context);
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.content[0]?.text.split('\n\n')[0]).toBe('Attached a PNG to voucher 501 in 2026.');
    expect(requests[0]!.text).toContain('filename="kvit_tering.png"\r\nContent-Type: image/png\r\n');
  });

  it('refuses a given type that does not match the file, and a type it does not take', async () => {
    const { gateway, requests } = fakeEconomic();
    const gif = Buffer.from('GIF89a').toString('base64');
    for (const input of [
      { accountingYear: '2026', voucherNumber: 1, fileBase64: PNG, contentType: 'application/pdf' },
      { accountingYear: '2026', voucherNumber: 1, fileBase64: gif },
      { accountingYear: '2026', voucherNumber: 1, fileBase64: PDF, fileName: 5 },
    ] as GatewayJsonObject[]) {
      const result = await gateway.callTool('attach_voucher_file', input, context);
      expect(result.isError, JSON.stringify(input)).toBe(true);
      expect(result.content[0]?.text).not.toContain(PDF);
    }
    expect(requests).toEqual([]);
  });
});

describe('attach_sales_invoice_file', () => {
  it('posts the PDF as multipart to the draft invoice', async () => {
    const { gateway, requests } = fakeEconomic();
    const result = await gateway.callTool('attach_sales_invoice_file', { draftInvoiceNumber: 7, fileBase64: PDF, fileName: 'Timeseddel' }, context);
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.content[0]?.text.split('\n\n')[0]).toBe('Attached a PDF to draft invoice 7.');
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: 'POST', path: '/invoices/drafts/7/attachment/file' });
    expect(requests[0]!.contentType).toMatch(/^multipart\/form-data; boundary=/);
    expect(requests[0]!.text).toContain('name="file"; filename="Timeseddel.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.7');
  });

  it('gives the file a plain name of its own when none is given', async () => {
    const { gateway, requests } = fakeEconomic();
    await gateway.callTool('attach_sales_invoice_file', { draftInvoiceNumber: 7, fileBase64: PDF }, context);
    expect(requests[0]!.text).toContain('filename="fakturabilag-7.pdf"');
  });

  it('takes a PDF only, within 9 MB, and sends nothing otherwise', async () => {
    const { gateway, requests } = fakeEconomic();
    for (const input of [
      { draftInvoiceNumber: 7, fileBase64: PNG },
      { draftInvoiceNumber: 7, fileBase64: 'A'.repeat(12_600_000) },
      { draftInvoiceNumber: 7, fileBase64: 'not base64!' },
      { draftInvoiceNumber: 0, fileBase64: PDF },
    ] as GatewayJsonObject[]) {
      expect((await gateway.callTool('attach_sales_invoice_file', input, context)).isError, JSON.stringify(input).slice(0, 80)).toBe(true);
    }
    expect(requests).toEqual([]);
  });

  it('is a write: off unless the host allows writes, and logged by the draft invoice only', async () => {
    const gateway = createEconomicGateway({ appSecretToken: 'app-secret-for-tests', fetchImpl: (async () => Response.json({})) as typeof fetch });
    expect((await gateway.callTool('attach_sales_invoice_file', { draftInvoiceNumber: 7, fileBase64: PDF }, context)).content[0]?.text).toBe(
      'Write blocked by policy: writes disabled',
    );
    expect(resolveEconomicChange('attach_sales_invoice_file', { draftInvoiceNumber: 7, fileBase64: PDF, fileName: 'Bilag.pdf' })).toEqual({
      ok: true,
      change: { tool: 'attach_sales_invoice_file', action: 'create', record: 'invoice-attachment', booking: false, values: { draftInvoiceNumber: 7 } },
    });
  });

  it('answers in contract mode without a request', async () => {
    const gateway = createEconomicGateway({ contractMode: true, enableWrites: true });
    const result = await gateway.callTool('attach_sales_invoice_file', { draftInvoiceNumber: 7, fileBase64: PDF });
    expect(result.structuredContent).toEqual({ mode: 'contract', draftInvoiceNumber: 7 });
  });
});

describe('get_document gives a link instead of the bytes', () => {
  it('reads the record, asks the host for a link with the ids only, and answers with the link', async () => {
    const { gateway, requests, asked } = fakeEconomic();
    for (const [input, path, ids, fileName] of [
      [{ number: 6001, pdf: true }, '/documentsapi/v4.0.2/AttachedDocuments/6001', { document: 'attached', number: '6001' }, 'bilag-6001.pdf'],
      [{ resource: 'invoices/booked', number: 70001, pdf: true }, '/invoices/booked/70001', { document: 'booked-invoice', number: '70001' }, 'faktura-70001.pdf'],
      [{ resource: 'invoices/drafts', number: '7', pdf: true }, '/invoices/drafts/7', { document: 'draft-invoice', number: '7' }, 'fakturakladde-7.pdf'],
    ] as Array<[GatewayJsonObject, string, Record<string, string>, string]>) {
      const result = await gateway.callTool('get_document', input, context);
      expect(result.isError, result.content[0]?.text).toBeUndefined();
      expect(result.structuredContent).toEqual({ fileName, contentType: 'application/pdf', ...LINK });
      expect(requests.at(-1)!.path).toBe(path);
      expect(asked.at(-1)).toEqual({ tool: 'get_document', ids, fileName, contentType: 'application/pdf' });
    }
    // The bytes are never read in the call: only when the link is opened.
    expect(requests.some(request => request.path.endsWith('/pdf'))).toBe(false);
  });

  it('makes no link for a record that cannot be read', async () => {
    const { gateway, asked } = fakeEconomic({ answer: () => Response.json({ message: 'Not found' }, { status: 404 }) });
    const result = await gateway.callTool('get_document', { number: 6001, pdf: true }, context);
    expect(result.isError).toBe(true);
    expect(asked).toEqual([]);
  });

  it('refuses a link that is not https, and turns the host’s error into its own text', async () => {
    for (const links of [
      async () => ({ url: 'http://host.example/fil/abc', expiresAt: LINK.expiresAt }),
      async () => {
        throw new Error('host secret detail');
      },
    ]) {
      const { gateway } = fakeEconomic({ links });
      const result = await gateway.callTool('get_document', { number: 6001, pdf: true }, context);
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain(FILE_LINK_REFUSED);
      expect(result.content[0]?.text).not.toContain('host secret detail');
    }
  });

  it('still answers with base64 (at most 4 MB) where the host gives no file links', async () => {
    const { gateway, requests } = noLinks();
    const result = await gateway.callTool('get_document', { number: 6001, pdf: true }, context);
    expect(result.structuredContent).toEqual({ contentType: 'application/pdf', sizeBytes: PDF_BYTES.byteLength, base64: PDF });
    expect(requests).toEqual(['/documentsapi/v4.0.2/AttachedDocuments/6001/pdf']);
  });

  it('gives get_entity no link: a PDF address answers as base64, as before', async () => {
    const { gateway, requests, asked } = fakeEconomic();
    const result = await gateway.callTool('get_entity', { selfUrl: 'https://restapi.e-conomic.com/invoices/booked/70001/pdf' }, context);
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.structuredContent).toEqual({ contentType: 'application/pdf', sizeBytes: PDF_BYTES.byteLength, base64: PDF });
    expect(asked).toEqual([]);
    expect(requests.map(request => request.path)).toEqual(['/invoices/booked/70001/pdf']);
  });

  it('gives the content type of an opened file in lower case', async () => {
    const { gateway } = fakeEconomic({
      answer: request => (request.url.endsWith('/pdf') ? new Response(PDF_BYTES, { headers: { 'content-type': 'Application/PDF' } }) : undefined),
    });
    const opened = await gateway.openFile('get_document', { document: 'attached', number: '6001' }, context);
    expect(opened.ok && opened.contentType).toBe('application/pdf');
  });

  it('lists and reads records as before', async () => {
    const { gateway, asked } = fakeEconomic();
    expect((await gateway.callTool('get_document', { number: 6001 }, context)).isError).toBeUndefined();
    expect(asked).toEqual([]);
  });
});

describe('openFile', () => {
  it('streams the PDF the link names, with a fixed name, and keeps nothing', async () => {
    const { gateway, requests } = fakeEconomic();
    for (const [tool, ids, path, fileName] of [
      ['get_document', { document: 'attached', number: '6001' }, '/documentsapi/v4.0.2/AttachedDocuments/6001/pdf', 'bilag-6001.pdf'],
      ['get_document', { document: 'booked-invoice', number: '70001' }, '/invoices/booked/70001/pdf', 'faktura-70001.pdf'],
      ['get_document', { document: 'draft-invoice', number: '7' }, '/invoices/drafts/7/pdf', 'fakturakladde-7.pdf'],
      ['document_inbox', { document: 'attached', number: '6003' }, '/documentsapi/v4.0.2/AttachedDocuments/6003/pdf', 'bilag-6003.pdf'],
    ] as Array<[string, Record<string, string>, string, string]>) {
      const opened = await gateway.openFile(tool, ids, context);
      expect(opened.ok, JSON.stringify(opened)).toBe(true);
      if (!opened.ok) continue;
      expect(opened).toMatchObject({ fileName, contentType: 'application/pdf', sizeBytes: PDF_BYTES.byteLength });
      expect(await read(opened.body)).toEqual(PDF_BYTES);
      expect(requests.at(-1)!.path).toBe(path);
    }
  });

  it('refuses another tool, other ids, and a tool the host has turned off, before any request', async () => {
    const { gateway, requests } = fakeEconomic({ disabledTools: ['document_inbox'] });
    for (const [tool, ids] of [
      ['attach_voucher_file', { document: 'attached', number: '1' }],
      ['get_entity', { document: 'attached', number: '1' }],
      ['document_inbox', { document: 'attached', number: '1' }],
      ['get_document', { document: 'attached' }],
      ['get_document', { document: 'attached', number: '1', extra: 'x' }],
      ['get_document', { document: 'quote', number: '1' }],
      ['get_document', { document: 'attached', number: '../1' }],
      ['get_document', { document: 'attached', number: '0' }],
    ] as Array<[string, Record<string, string>]>) {
      const opened = await gateway.openFile(tool, ids, context);
      expect(opened.ok, `${tool} ${JSON.stringify(ids)}`).toBe(false);
    }
    expect(requests).toEqual([]);
  });

  it('opens nothing but an attached document through document_inbox', async () => {
    const { gateway, requests } = fakeEconomic();
    const opened = await gateway.openFile('document_inbox', { document: 'booked-invoice', number: '70001' }, context);
    expect(opened.ok).toBe(false);
    expect(requests).toEqual([]);
  });

  it('passes e-conomic’s refusal on as an error result, with the token redacted', async () => {
    const { gateway } = fakeEconomic({ answer: () => Response.json({ message: `bad ${GRANT}` }, { status: 401 }) });
    const opened = await gateway.openFile('get_document', { document: 'attached', number: '6001' }, context);
    expect(opened.ok).toBe(false);
    if (opened.ok) return;
    expect(opened.result.isError).toBe(true);
    expect(opened.result.content[0]?.text).toMatch(/^e-conomic API request failed with HTTP 401/);
    expect(JSON.stringify(opened.result)).not.toContain(GRANT);
  });

  it('stops a stream that holds the token', async () => {
    const leaking = new Uint8Array(Buffer.from(`%PDF-1.7\n${GRANT}\n`));
    const { gateway } = fakeEconomic({
      answer: request => (request.url.endsWith('/pdf') ? new Response(leaking, { headers: { 'content-type': 'application/pdf' } }) : undefined),
    });
    const opened = await gateway.openFile('get_document', { document: 'attached', number: '6001' }, context);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    await expect(read(opened.body)).rejects.toThrow();
  });

  it('needs the grant token, and answers in contract mode without a request', async () => {
    const { gateway } = fakeEconomic();
    expect((await gateway.openFile('get_document', { document: 'attached', number: '6001' }, { credentials: { agreementGrantToken: '' } })).ok).toBe(false);
    const contract = createEconomicGateway({ contractMode: true });
    const opened = await contract.openFile('get_document', { document: 'attached', number: '6001' });
    expect(opened.ok).toBe(true);
    if (opened.ok) expect(Buffer.from(await read(opened.body)).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });
});

describe('document_inbox', () => {
  it('lists the documents without a voucher number, a page at a time', async () => {
    const { gateway, requests } = fakeEconomic();
    const result = await gateway.callTool('document_inbox', { page: 2, pageSize: 5 }, context);
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.content[0]?.text.split('\n\n')[0]).toBe('document_inbox: 1 document(s) without a voucher number on page 2 (5 per page).');
    expect(requests).toHaveLength(1);
    expect(requests[0]!.path).toBe('/documentsapi/v4.0.2/AttachedDocuments/paged');
    expect(requests[0]!.query.get('filter')).toBe('voucherNumber$eq:$null:');
    expect(requests[0]!.query.get('skipPages')).toBe('2');
    expect(requests[0]!.query.get('pageSize')).toBe('5');
  });

  it('gives a link to one document in the inbox', async () => {
    const { gateway, requests, asked } = fakeEconomic();
    const result = await gateway.callTool('document_inbox', { number: 6003 }, context);
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.structuredContent).toEqual({ fileName: 'bilag-6003.pdf', contentType: 'application/pdf', ...LINK });
    expect(asked).toEqual([{ tool: 'document_inbox', ids: { document: 'attached', number: '6003' }, fileName: 'bilag-6003.pdf', contentType: 'application/pdf' }]);
    expect(requests.map(request => request.path)).toEqual(['/documentsapi/v4.0.2/AttachedDocuments/6003']);
  });

  it('refuses a document that is on a voucher, and makes no link for it', async () => {
    const { gateway, asked } = fakeEconomic({
      answer: request => (request.url.endsWith('/AttachedDocuments/6001') ? Response.json({ number: 6001, voucherNumber: 501, accountingYear: '2026' }) : undefined),
    });
    const result = await gateway.callTool('document_inbox', { number: 6001 }, context);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('not in the inbox');
    expect(asked).toEqual([]);
  });

  it('gives the PDF as base64 where the host gives no file links', async () => {
    const { gateway, requests } = noLinks();
    const result = await gateway.callTool('document_inbox', { number: 6003 }, context);
    expect(result.structuredContent).toEqual({ contentType: 'application/pdf', sizeBytes: PDF_BYTES.byteLength, base64: PDF });
    expect(requests).toEqual(['/documentsapi/v4.0.2/AttachedDocuments/6003', '/documentsapi/v4.0.2/AttachedDocuments/6003/pdf']);
  });

  it('checks its input before any request', () => {
    expect(resolveEconomicReadTarget('document_inbox', {})).toMatchObject({ ok: true, target: { pathTemplate: '/AttachedDocuments/paged' } });
    expect(resolveEconomicReadTarget('document_inbox', { number: 6003 })).toMatchObject({ ok: true, target: { pathTemplate: '/AttachedDocuments/{number}', pathParams: { number: 6003 } } });
    for (const input of [{ number: 0 }, { number: '6003' }, { page: -1 }, { pageSize: 101 }, { number: 1, page: 0 }, { filter: 'x' }] as GatewayJsonObject[]) {
      expect(resolveEconomicReadTarget('document_inbox', input).ok, JSON.stringify(input)).toBe(false);
    }
  });

  it('is a read tool, on by default, that removes nothing', () => {
    const entry = economicToolCatalog.find(candidate => candidate.name === 'document_inbox')!;
    expect(entry).toMatchObject({ riskLevel: 'read', enabledByDefault: true, booking: false });
    expect(entry.upstream.every(operation => operation.method === 'GET')).toBe(true);
  });
});
