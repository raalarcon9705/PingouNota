import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  asaasAdapter,
  fetchAsaasPaymentById,
  fetchAsaasPayments,
  fetchHuskyPayments,
  getAsaasNextPage,
  getHuskyNextPage,
  huskyAdapter,
  isSupportedAsaasRoute,
  isSupportedHuskyRoute,
} from '../../src/services/adapters';

function createDocument(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('Asaas Adapters & Authenticated Fetch Strategy', () => {
  describe('isSupportedAsaasRoute', () => {
    it('accepts valid Asaas payment routes', () => {
      expect(isSupportedAsaasRoute('https://app.asaas.com/payment/list')).toBe(true);
      expect(isSupportedAsaasRoute('https://asaas.com/payment/index')).toBe(true);
      expect(isSupportedAsaasRoute('https://asaas.com/payment')).toBe(true);
      expect(isSupportedAsaasRoute('https://app.asaas.com/customerPayment/index')).toBe(true);
      expect(isSupportedAsaasRoute('https://app.asaas.com/customerPayment/list')).toBe(true);
      expect(isSupportedAsaasRoute('https://app.asaas.com/app/cobranzas')).toBe(true);
      expect(isSupportedAsaasRoute('/payment/list')).toBe(true);
      expect(isSupportedAsaasRoute('/customerPayment/index')).toBe(true);
    });

    it('rejects unsupported or non-Asaas routes including internal API endpoints', () => {
      expect(isSupportedAsaasRoute('https://evil.com/payment/list')).toBe(false);
      expect(isSupportedAsaasRoute('https://app.asaas.com/settings')).toBe(false);
      expect(isSupportedAsaasRoute('https://www.asaas.com/paymentList/loadTableContent')).toBe(false);
      expect(isSupportedAsaasRoute('/paymentList/loadTableContent')).toBe(false);
      expect(isSupportedAsaasRoute('/other/path')).toBe(false);
      expect(isSupportedAsaasRoute('')).toBe(false);
    });
  });

  describe('fetchAsaasPayments', () => {
    const sampleRowHtml1 = `
      <atlas-table-row data-payment-id="967583773" href="/payment/show/967583773">
        <atlas-table-col column-label="Nome"><atlas-text>Caio Tiburcio</atlas-text></atlas-table-col>
        <atlas-table-col column-label="Valor">R$ 47,00</atlas-table-col>
        <atlas-table-col column-label="Data de vencimento">14/11/2026<atlas-icon name="check-filled" tooltip="Recebida em 13/11/2026"></atlas-icon></atlas-table-col>
      </atlas-table-row>
    `;

    const sampleRowHtml2 = `
      <atlas-table-row data-payment-id="967581581" href="/payment/show/967581581">
        <atlas-table-col column-label="Nome"><atlas-text>Jonatas Dutra</atlas-text></atlas-table-col>
        <atlas-table-col column-label="Valor">R$ 11,90</atlas-table-col>
        <atlas-table-col column-label="Data de vencimento">13/11/2026<atlas-icon name="check-filled" tooltip="Recebida em 13/11/2026"></atlas-icon></atlas-table-col>
      </atlas-table-row>
    `;

    it('successfully fetches single page, parses content, and sets pagination: end', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          content: sampleRowHtml1,
          totalRecords: 1,
          message: '',
        }),
      });

      const result = await fetchAsaasPayments(1, 50, undefined, mockFetch as unknown as typeof fetch);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [calledUrl, calledInit] = mockFetch.mock.calls[0] as [string, RequestInit];
      expect(calledUrl).toContain('/paymentList/loadTableContent?status=CONFIRMED&status=RECEIVED&page=1&itemsPerPage=50');
      expect(calledInit.credentials).toBe('same-origin');
      expect(calledInit.headers).toEqual({
        accept: '*/*',
        'x-requested-with': 'XMLHttpRequest',
      });

      expect(result.warnings).toEqual([]);
      expect(result.pagination).toEqual({ kind: 'end' });
      expect(result.payments).toHaveLength(1);
      expect(result.payments[0]).toEqual({
        provider: 'asaas',
        sourcePaymentId: '967583773',
        identityConfidence: 'high',
        payerName: 'Caio Tiburcio',
        amountCents: 4700,
        currency: 'BRL',
        paymentDate: '2026-11-14',
        sourceStatus: 'Recebida em 13/11/2026',
        paymentState: 'recebido',
      });
    });

    it('accumulates all pages in a single call when multiple pages exist', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('page=1')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              success: true,
              content: sampleRowHtml1,
              totalRecords: 2,
              message: '',
            }),
          };
        }
        if (url.includes('page=2')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              success: true,
              content: sampleRowHtml2,
              totalRecords: 2,
              message: '',
            }),
          };
        }
        throw new Error(`Unexpected URL ${url}`);
      });

      const result = await fetchAsaasPayments(1, 1, undefined, mockFetch as unknown as typeof fetch, 5);

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(result.pagination).toEqual({ kind: 'end' });
      expect(result.payments).toHaveLength(2);
      expect(result.payments[0]?.sourcePaymentId).toBe('967583773');
      expect(result.payments[1]?.sourcePaymentId).toBe('967581581');
      expect(result.payments[1]?.payerName).toBe('Jonatas Dutra');
      expect(result.payments[1]?.amountCents).toBe(1190);
    });

    it('logs structured audit info with table to console', async () => {
      const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
      const groupSpy = vi.spyOn(console, 'groupCollapsed').mockImplementation(() => {});
      const tableSpy = vi.spyOn(console, 'table').mockImplementation(() => {});
      const groupEndSpy = vi.spyOn(console, 'groupEnd').mockImplementation(() => {});

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          content: sampleRowHtml1,
          totalRecords: 1,
          message: '',
        }),
      });

      await fetchAsaasPayments(1, 50, undefined, mockFetch as unknown as typeof fetch);

      expect(infoSpy).toHaveBeenCalledWith(
        expect.stringContaining('[PingouNota:Asaas] 🔍 Escaneando cobranças... Página 1: 1 encontradas (Total acumulado: 1 de 1)'),
      );
      expect(groupSpy).toHaveBeenCalledWith(
        expect.stringContaining('[PingouNota:Asaas] 📋 Cobranças sincronizadas (1 pagamentos)'),
      );
      expect(tableSpy).toHaveBeenCalledWith([
        {
          ID: '967583773',
          Pagador: 'Caio Tiburcio',
          Valor: 47,
          Estado: 'recebido',
          Status: 'Recebida em 13/11/2026',
        },
      ]);
      expect(groupEndSpy).toHaveBeenCalledTimes(1);

      infoSpy.mockRestore();
      groupSpy.mockRestore();
      tableSpy.mockRestore();
      groupEndSpy.mockRestore();
    });

    it('always returns pagination: end even if maxPages limits further fetching', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          content: sampleRowHtml1,
          totalRecords: 50,
          message: '',
        }),
      });

      // maxPages = 1 forces only page 1 to be fetched
      const result = await fetchAsaasPayments(1, 10, undefined, mockFetch as unknown as typeof fetch, 1);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(result.pagination).toEqual({ kind: 'end' });
      expect(result.payments).toHaveLength(1);
    });

    it('calculates totalPages dynamically using the number of rows returned in firstPage.content', async () => {
      // 2 rows in firstPage content, totalRecords: 4 -> pageSize = 2 -> totalPages = 2
      const twoRowsHtml = sampleRowHtml1 + sampleRowHtml2;
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('page=1')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              success: true,
              content: twoRowsHtml,
              totalRecords: 4,
              message: '',
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            content: twoRowsHtml,
            totalRecords: 4,
            message: '',
          }),
        };
      });

      // Pass itemsPerPage = 50, but firstPage only has 2 rows; dynamic pageSize should be 2, fetching page 2
      const result = await fetchAsaasPayments(1, 50, undefined, mockFetch as unknown as typeof fetch, 10);

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(result.payments).toHaveLength(4);
      expect(result.pagination).toEqual({ kind: 'end' });
    });

    it('preserves partial batch when a subsequent page fetch fails', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('page=1')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              success: true,
              content: sampleRowHtml1,
              totalRecords: 2,
              message: '',
            }),
          };
        }
        // Page 2 fails with network error
        throw new Error('Connection reset on page 2');
      });

      const result = await fetchAsaasPayments(1, 1, undefined, mockFetch as unknown as typeof fetch, 5);

      // Should have successfully parsed page 1 rows rather than dropping everything
      expect(result.payments).toHaveLength(1);
      expect(result.payments[0]?.sourcePaymentId).toBe('967583773');
      expect(result.pagination).toEqual({ kind: 'end' });
    });

    it('falls back to parsing document when fetch throws a network error', async () => {
      const fallbackDoc = createDocument(`
        <table data-testid="payments-table">
          <tbody>
            <tr data-payment-id="dom_pay_001">
              <td data-field="payer"><span class="payer-name">Fallback DOM User</span></td>
              <td data-field="amount">R$ 99,00</td>
              <td data-field="status"><span class="badge">Recebido</span></td>
            </tr>
          </tbody>
        </table>
      `);

      const mockFetch = vi.fn().mockRejectedValue(new Error('Network error (offline)'));

      const result = await fetchAsaasPayments(1, 50, fallbackDoc, mockFetch as unknown as typeof fetch);

      expect(result.payments).toHaveLength(1);
      expect(result.payments[0]?.sourcePaymentId).toBe('dom_pay_001');
      expect(result.payments[0]?.payerName).toBe('Fallback DOM User');
      expect(result.payments[0]?.amountCents).toBe(9900);
      expect(result.payments[0]?.paymentState).toBe('recebido');
    });

    it('falls back to parsing document when server responds with 500 error or success: false', async () => {
      const fallbackDoc = createDocument(`
        <atlas-easy-table class="js-payment-list-table">
          <atlas-table-row data-payment-id="dom_atlas_001">
            <atlas-table-col column-label="Nome"><atlas-text>Atlas DOM User</atlas-text></atlas-table-col>
            <atlas-table-col column-label="Valor">R$ 55,00</atlas-table-col>
            <atlas-table-col column-label="Data de vencimento">20/12/2026<atlas-icon name="check-filled" tooltip="Recebida em 20/12/2026"></atlas-icon></atlas-table-col>
          </atlas-table-row>
        </atlas-easy-table>
      `);

      const mockFetch500 = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({ success: false }),
      });

      const res1 = await fetchAsaasPayments(1, 50, fallbackDoc, mockFetch500 as unknown as typeof fetch);
      expect(res1.payments).toHaveLength(1);
      expect(res1.payments[0]?.sourcePaymentId).toBe('dom_atlas_001');
      expect(res1.payments[0]?.payerName).toBe('Atlas DOM User');

      const mockFetchSuccessFalse = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ success: false, content: null }),
      });

      const res2 = await fetchAsaasPayments(1, 50, fallbackDoc, mockFetchSuccessFalse as unknown as typeof fetch);
      expect(res2.payments).toHaveLength(1);
      expect(res2.payments[0]?.sourcePaymentId).toBe('dom_atlas_001');
    });
  });

  describe('getAsaasNextPage', () => {
    it('returns next link if next button exists and is active', () => {
      const doc = createDocument('<a class="pagination-next" href="/payment/list?offset=50">Próxima</a>');
      expect(getAsaasNextPage(doc)).toEqual({ kind: 'next', href: '/payment/list?offset=50' });
    });

    it('returns end if no pagination is found or next button is disabled', () => {
      const docEmpty = createDocument('<div>No pagination</div>');
      expect(getAsaasNextPage(docEmpty)).toEqual({ kind: 'end' });

      const docDisabled = createDocument('<a class="pagination-next disabled" href="/payment/list?offset=50">Próxima</a>');
      expect(getAsaasNextPage(docDisabled)).toEqual({ kind: 'end' });
    });
  });

  describe('asaasAdapter integration', () => {
    it('exposes fetchPayments on asaasAdapter', () => {
      expect(asaasAdapter.fetchPayments).toBe(fetchAsaasPayments);
    });
  });

  describe('fetchAsaasPaymentById', () => {
    it('fetches on-demand Asaas payment by ID and parses it', async () => {
      const fakeHtml = `
        <atlas-table-row data-payment-id="932162415" href="/payment/show/932162415">
          <atlas-table-col column-label="Nome">
            <atlas-text>SERGIVANDO ALAIR MARTINS</atlas-text>
          </atlas-table-col>
          <atlas-table-col column-label="Valor">R$ 7,90</atlas-table-col>
          <atlas-table-col column-label="Data de vencimento">17/10/2026</atlas-table-col>
        </atlas-table-row>
      `;

      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          success: true,
          content: fakeHtml,
          totalRecords: 1,
        }),
      });

      const payment = await fetchAsaasPaymentById('932162415', fetchMock as any);
      expect(payment).toBeDefined();
      expect(payment?.sourcePaymentId).toBe('932162415');
      expect(payment?.amountCents).toBe(790);
      expect(payment?.payerName).toBe('SERGIVANDO ALAIR MARTINS');
    });

    it('returns null when on-demand Asaas fetch returns empty or invalid content', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          success: true,
          content: '<div>Sem resultados</div>',
          totalRecords: 0,
        }),
      });

      const payment = await fetchAsaasPaymentById('999999999', fetchMock as any);
      expect(payment).toBeNull();
    });

    it('throws descriptive error when fetch returns HTTP error status', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
      });

      await expect(fetchAsaasPaymentById('932162415', fetchMock as any)).rejects.toThrow(
        /HTTP 403/,
      );
    });

    it('returns null when payment ID has no digits or is empty', async () => {
      const fetchMock = vi.fn();
      expect(await fetchAsaasPaymentById('', fetchMock as any)).toBeNull();
      expect(await fetchAsaasPaymentById('abc', fetchMock as any)).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('strips non-digits from payment ID and sends request with cleanId', async () => {
      const fakeHtml = `
        <atlas-table-row data-payment-id="932162415" href="/payment/show/932162415">
          <atlas-table-col column-label="Nome"><atlas-text>SERGIVANDO</atlas-text></atlas-table-col>
          <atlas-table-col column-label="Valor">R$ 7,90</atlas-table-col>
          <atlas-table-col column-label="Data de vencimento">17/10/2026</atlas-table-col>
        </atlas-table-row>
      `;
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          success: true,
          content: fakeHtml,
          totalRecords: 1,
        }),
      });

      const payment = await fetchAsaasPaymentById('pay_#932162415!', fetchMock as any);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [calledUrl, calledInit] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(calledUrl).toContain('/paymentList/loadTableContent?id=932162415');
      expect(calledInit.credentials).toBe('include');
      expect(calledInit.headers).toEqual({
        accept: '*/*',
        'x-requested-with': 'XMLHttpRequest',
      });
      expect(payment?.sourcePaymentId).toBe('932162415');
    });
  });

  describe('Husky Adapters & Multi-Page Fetch Strategy', () => {
    describe('isSupportedHuskyRoute', () => {
      it('accepts valid Husky routes including /transferencias', () => {
        expect(isSupportedHuskyRoute('https://app.husky.io/transferencias')).toBe(true);
        expect(isSupportedHuskyRoute('https://app.husky.io/transferencias?page=2&items=8')).toBe(true);
        expect(isSupportedHuskyRoute('https://husky.io/transfers')).toBe(true);
        expect(isSupportedHuskyRoute('https://app.husky.io/dashboard')).toBe(true);
        expect(isSupportedHuskyRoute('https://app.husky.io/payments')).toBe(true);
        expect(isSupportedHuskyRoute('https://app.husky.io/app/transfers')).toBe(true);
        expect(isSupportedHuskyRoute('/transferencias')).toBe(true);
        expect(isSupportedHuskyRoute('/transferencias?page=3&items=8')).toBe(true);
        expect(isSupportedHuskyRoute('/transfers?page=2')).toBe(true);
      });

      it('rejects unsupported or non-Husky routes', () => {
        expect(isSupportedHuskyRoute('https://evil.com/transferencias')).toBe(false);
        expect(isSupportedHuskyRoute('https://app.husky.io/settings')).toBe(false);
        expect(isSupportedHuskyRoute('/settings')).toBe(false);
        expect(isSupportedHuskyRoute('')).toBe(false);
      });
    });

    describe('getHuskyNextPage', () => {
      it('extracts next page link from refs/husky/example.html', () => {
        const exampleHtmlPath = path.resolve(__dirname, '../../refs/husky/example.html');
        const exampleHtml = fs.readFileSync(exampleHtmlPath, 'utf-8');
        const doc = createDocument(exampleHtml);

        const nextPage = getHuskyNextPage(doc);
        expect(nextPage).toEqual({
          kind: 'next',
          href: '/transferencias?page=3&items=8',
        });
      });

      it('returns end when next arrow is disabled or not present', () => {
        const disabledHtml = `
          <ul class="h-pagination">
            <li class="h-page-arrow h-page-arrow--next disabled">
              <a href="/transferencias?page=3&items=8">Próxima</a>
            </li>
          </ul>
        `;
        expect(getHuskyNextPage(createDocument(disabledHtml))).toEqual({ kind: 'end' });

        const noPaginationHtml = '<div>No pagination</div>';
        expect(getHuskyNextPage(createDocument(noPaginationHtml))).toEqual({ kind: 'end' });
      });

      it('returns end when next link is not a supported route', () => {
        const invalidRouteHtml = `
          <ul class="h-pagination">
            <li class="h-page-arrow h-page-arrow--next">
              <a href="https://malicious.com/transferencias?page=2">Próxima</a>
            </li>
          </ul>
        `;
        expect(getHuskyNextPage(createDocument(invalidRouteHtml))).toEqual({ kind: 'end' });
      });
    });

    describe('fetchHuskyPayments', () => {
      const page1Html = `
        <table class="send-money-transactions-table">
          <tbody>
            <tr class="send-money-transactions-table__tr send-money-transactions-table__tr--in-completed" data-payment-id="2052275">
              <td class="send-money-transactions-table__row--in-completed">Recebida</td>
              <td>2026-04-08</td>
              <td>Modular Teams Co</td>
              <td class="send-money-currency">
                <div class="send-money-currency__foreign">USD 3,300.00</div>
              </td>
              <td><a class="row-action" href="https://app.husky.io/transferencias/2052275/transacao">Detalhes</a></td>
            </tr>
          </tbody>
        </table>
        <nav class="h-paginate">
          <ul class="h-pagination">
            <li class="h-page-arrow h-page-arrow--next">
              <a href="/transferencias?page=2&items=8">Próxima</a>
            </li>
          </ul>
        </nav>
      `;

      const page2Html = `
        <table class="send-money-transactions-table">
          <tbody>
            <tr class="send-money-transactions-table__tr send-money-transactions-table__tr--in-completed" data-payment-id="2019247">
              <td class="send-money-transactions-table__row--in-completed">Recebida</td>
              <td>2026-03-06</td>
              <td>Modular Teams Co</td>
              <td class="send-money-currency">
                <div class="send-money-currency__foreign">USD 3,400.00</div>
              </td>
              <td><a class="row-action" href="https://app.husky.io/transferencias/2019247/transacao">Detalhes</a></td>
            </tr>
          </tbody>
        </table>
        <nav class="h-paginate">
          <ul class="h-pagination">
            <li class="h-page-arrow h-page-arrow--next disabled">
              <a href="/transferencias?page=3&items=8">Próxima</a>
            </li>
          </ul>
        </nav>
      `;

      it('fetches multiple pages, accumulates payments, and deduplicates by ID', async () => {
        const mockFetch = vi.fn().mockImplementation(async (url: string) => {
          if (url.includes('page=1')) {
            return {
              ok: true,
              status: 200,
              text: async () => page1Html,
            };
          }
          if (url.includes('page=2')) {
            return {
              ok: true,
              status: 200,
              text: async () => page2Html,
            };
          }
          return {
            ok: false,
            status: 404,
            text: async () => 'Not found',
          };
        });

        const result = await fetchHuskyPayments(1, 8, undefined, mockFetch as unknown as typeof fetch, 5);

        expect(mockFetch).toHaveBeenCalledTimes(2);
        const [url1, init1] = mockFetch.mock.calls[0] as [string, RequestInit];
        expect(url1).toContain('/transferencias?page=1&items=8');
        expect(init1.credentials).toBe('include');
        expect(init1.headers).toEqual({
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        });

        const [url2] = mockFetch.mock.calls[1] as [string, RequestInit];
        expect(url2).toContain('/transferencias?page=2&items=8');

        expect(result.pagination).toEqual({ kind: 'end' });
        expect(result.payments).toHaveLength(2);
        expect(result.payments[0]?.sourcePaymentId).toBe('2052275');
        expect(result.payments[0]?.amountCents).toBe(330000);
        expect(result.payments[1]?.sourcePaymentId).toBe('2019247');
        expect(result.payments[1]?.amountCents).toBe(340000);
      });

      it('deduplicates payments if duplicate payment IDs appear on subsequent pages', async () => {
        const duplicatePage2Html = `
          <table class="send-money-transactions-table">
            <tbody>
              <tr class="send-money-transactions-table__tr send-money-transactions-table__tr--in-completed" data-payment-id="2052275">
                <td class="send-money-transactions-table__row--in-completed">Recebida</td>
                <td>2026-04-08</td>
                <td>Modular Teams Co</td>
                <td class="send-money-currency">
                  <div class="send-money-currency__foreign">USD 3,300.00</div>
                </td>
              </tr>
            </tbody>
          </table>
          <nav class="h-paginate">
            <ul class="h-pagination">
              <li class="h-page-arrow h-page-arrow--next disabled"><a href="#">Next</a></li>
            </ul>
          </nav>
        `;

        const mockFetch = vi.fn().mockImplementation(async (url: string) => {
          if (url.includes('page=1')) {
            return { ok: true, status: 200, text: async () => page1Html };
          }
          return { ok: true, status: 200, text: async () => duplicatePage2Html };
        });

        const result = await fetchHuskyPayments(1, 8, undefined, mockFetch as unknown as typeof fetch, 5);
        expect(result.payments).toHaveLength(1);
        expect(result.payments[0]?.sourcePaymentId).toBe('2052275');
      });

      it('falls back to huskyAdapter.parse(fallbackDoc) when fetch fails', async () => {
        const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'));
        const fallbackDoc = createDocument(page1Html);

        const result = await fetchHuskyPayments(1, 8, fallbackDoc, mockFetch as unknown as typeof fetch);
        expect(result.payments).toHaveLength(1);
        expect(result.payments[0]?.sourcePaymentId).toBe('2052275');
      });

      it('returns error result when fetch fails and no fallback document provided', async () => {
        const mockFetch = vi.fn().mockRejectedValue(new Error('Fetch failure'));
        const originalDoc = globalThis.document;
        // @ts-expect-error test unset
        delete globalThis.document;

        try {
          const result = await fetchHuskyPayments(1, 8, undefined, mockFetch as unknown as typeof fetch);
          expect(result.payments).toHaveLength(0);
          expect(result.pagination).toEqual({
            kind: 'unsupported',
            reason: 'Fetch failed and no fallback document available',
          });
          expect(result.warnings).toContainEqual(
            expect.objectContaining({ code: 'unsupported_layout' }),
          );
        } finally {
          globalThis.document = originalDoc;
        }
      });
    });

    describe('huskyAdapter object', () => {
      it('has provider husky and attached fetchPayments', () => {
        expect(huskyAdapter.provider).toBe('husky');
        expect(huskyAdapter.fetchPayments).toBe(fetchHuskyPayments);
        expect(huskyAdapter.nextPage).toBe(getHuskyNextPage);
        expect(huskyAdapter.isSupportedRoute).toBe(isSupportedHuskyRoute);
      });
    });
  });
});
