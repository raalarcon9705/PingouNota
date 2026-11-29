import { normalizePaymentState } from '../domain/declaration';
import type { ObservedPayment, ParseResult, ParseWarning, PaginationResult } from '../shared/observed-payment';
import { parseDateToIso } from './asaas-parser';

export function parseHuskyCurrencyAndAmount(rawText: string | null | undefined): {
  amountCents: number | null;
  currency: string | null;
} {
  if (!rawText) return { amountCents: null, currency: null };
  const trimmed = rawText.trim();
  if (!trimmed) return { amountCents: null, currency: null };

  let currency: string | null = null;
  const upper = trimmed.toUpperCase();
  if (upper.includes('USD')) {
    currency = 'USD';
  } else if (upper.includes('EUR') || upper.includes('€')) {
    currency = 'EUR';
  } else if (upper.includes('GBP') || upper.includes('£')) {
    currency = 'GBP';
  } else if (upper.includes('CAD')) {
    currency = 'CAD';
  } else if (upper.includes('AUD')) {
    currency = 'AUD';
  } else if (upper.includes('BRL') || upper.includes('R$')) {
    currency = 'BRL';
  } else if (trimmed.includes('$')) {
    currency = 'USD';
  }

  const cleaned = trimmed.replace(/[A-Za-z$€£R]/g, '').trim();
  if (!cleaned || !/\d/.test(cleaned) || !currency) {
    return { amountCents: null, currency: null };
  }

  let normalized: string;
  if (cleaned.includes('.') && cleaned.includes(',')) {
    if (cleaned.indexOf('.') < cleaned.indexOf(',')) {
      // Brazilian format: 1.234,56
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // US format: 1,234.56
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (cleaned.includes(',')) {
    normalized = cleaned.replace(',', '.');
  } else {
    normalized = cleaned;
  }

  const parsed = parseFloat(normalized);
  if (isNaN(parsed)) {
    return { amountCents: null, currency: null };
  }

  return {
    amountCents: Math.round(parsed * 100),
    currency,
  };
}

function parsePagination(doc: Document): PaginationResult {
  const disabledNext = doc.querySelector(
    'li.h-page-arrow--next.disabled, .h-page-arrow--next.disabled',
  );
  if (disabledNext) {
    return { kind: 'end' };
  }

  const nextBtn = doc.querySelector(
    'li.h-page-arrow--next a, .h-page-arrow--next a, [data-testid="pagination-next"], a.pagination-next, a[rel="next"], .pagination .next a',
  );

  if (!nextBtn) {
    return { kind: 'end' };
  }

  const isDisabled =
    nextBtn.hasAttribute('disabled') ||
    nextBtn.getAttribute('aria-disabled') === 'true' ||
    nextBtn.classList.contains('disabled') ||
    nextBtn.closest('.disabled') !== null;

  const href = nextBtn.getAttribute('href')?.trim();
  if (isDisabled || !href || href === '#' || href.startsWith('javascript:')) {
    return { kind: 'end' };
  }

  return { kind: 'next', href };
}

export function parseHuskyPayments(document: Document): ParseResult {
  const container = document.querySelector(
    'table.send-money-transactions-table, .send-money-transactions__body, [data-testid="transfers-list"], .transfers-container, .husky-transfers-list',
  );

  if (!container) {
    return {
      payments: [],
      warnings: [
        {
          code: 'unsupported_layout',
          message: 'Lista de transferências do Husky não encontrada no documento.',
          rowIndex: null,
        },
      ],
      pagination: {
        kind: 'unsupported',
        reason: 'Lista de transferências não encontrada',
      },
    };
  }

  const cardElements = Array.from(
    container.querySelectorAll(
      'tr.send-money-transactions-table__tr, tr[data-payment-id], article.transfer-card, [data-testid="transfer-card"], .transfer-card, div.transfer-row, div[data-transfer-id]',
    ),
  );

  const payments: ObservedPayment[] = [];
  const warnings: ParseWarning[] = [];

  cardElements.forEach((card, index) => {
    let sourcePaymentId =
      card.getAttribute('data-payment-id')?.trim() ||
      card.getAttribute('data-transfer-id')?.trim() ||
      null;

    if (!sourcePaymentId) {
      const idEl = card.querySelector('.transfer-id, [data-field="transfer-id"]');
      const text = idEl?.textContent?.trim();
      if (text && text !== '-' && text !== '—' && text !== 'N/A') {
        sourcePaymentId = text;
      }
    }

    if (!sourcePaymentId) {
      const linkEl = card.querySelector('a.row-action[href], a[href*="/transferencias/"]');
      const href = linkEl?.getAttribute('href');
      if (href) {
        const match = href.match(/\/transferencias\/(\d+)/);
        if (match && match[1]) {
          sourcePaymentId = match[1];
        }
      }
    }

    const identityConfidence = sourcePaymentId ? 'high' : 'low';
    if (!sourcePaymentId) {
      warnings.push({
        code: 'missing_id',
        message: `ID da transferência ausente no card ${index + 1}`,
        rowIndex: index,
      });
    }

    const senderEl = card.querySelector(
      '[data-field="sender"] .transfer-sender, .transfer-sender, [data-field="sender"], .sender-name, [data-field="payer"]',
    );
    let payerName = senderEl?.textContent?.trim() || null;
    if (!payerName) {
      const td3 = card.querySelector('td:nth-child(3)');
      if (td3) {
        const clone = td3.cloneNode(true) as Element;
        clone
          .querySelectorAll(
            '.send-money-recurring-invoices__tooltip-container, .tooltip, svg, script, style',
          )
          .forEach((el) => el.remove());
        payerName = clone.textContent?.trim() || null;
      }
    }

    const dateElem = card.querySelector('[data-field="date"], .transfer-date, .payment-date');
    let paymentDate = parseDateToIso(dateElem?.textContent?.trim());
    if (!paymentDate) {
      const td2 = card.querySelector('td:nth-child(2)');
      if (td2) {
        paymentDate = parseDateToIso(td2.textContent?.trim());
      }
    }
    if (!paymentDate) {
      const allTds = Array.from(card.querySelectorAll('td'));
      for (const td of allTds) {
        const text = td.textContent?.trim() || '';
        const match =
          text.match(/\b\d{4}-\d{2}-\d{2}\b/) || text.match(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/);
        if (match) {
          paymentDate = parseDateToIso(match[0]);
          if (paymentDate) break;
        }
      }
    }

    const localElem = card.querySelector('.send-money-currency__local');
    const foreignElem = card.querySelector('.send-money-currency__foreign');
    const fallbackAmountElem = card.querySelector(
      '.send-money-currency, [data-field="amount"] .transfer-amount, .transfer-amount, [data-field="amount"]',
    );
    const amountRaw =
      localElem?.textContent?.trim() ||
      foreignElem?.textContent?.trim() ||
      fallbackAmountElem?.textContent?.trim();
    const { amountCents, currency } = parseHuskyCurrencyAndAmount(amountRaw);
    if (amountCents === null) {
      warnings.push({
        code: 'missing_amount',
        message: `Valor ausente ou inválido no card ${index + 1}`,
        rowIndex: index,
      });
    }

    let foreignAmountCents: number | null | undefined;
    let foreignCurrency: string | null | undefined;
    if (foreignElem?.textContent?.trim()) {
      const parsedForeign = parseHuskyCurrencyAndAmount(foreignElem.textContent.trim());
      foreignAmountCents = parsedForeign.amountCents;
      foreignCurrency = parsedForeign.currency;
    }

    const statusElem = card.querySelector(
      'td.send-money-transactions-table__row--in-completed, td[class*="send-money-transactions-table__row"], [data-field="status"], .transfer-status, .badge, td:first-child',
    );
    const sourceStatus = statusElem?.textContent?.trim() || '';
    const paymentState = normalizePaymentState(sourceStatus, 'husky');
    if (paymentState === 'desconhecido') {
      warnings.push({
        code: 'unknown_status',
        message: `Status desconhecido "${sourceStatus}" no card ${index + 1}`,
        rowIndex: index,
      });
    }

    payments.push({
      provider: 'husky',
      sourcePaymentId,
      identityConfidence,
      payerName,
      amountCents,
      currency,
      ...(foreignAmountCents !== undefined && { foreignAmountCents, foreignCurrency }),
      paymentDate,
      sourceStatus,
      paymentState,
    });
  });

  const pagination = parsePagination(document);

  return {
    payments,
    warnings,
    pagination,
  };
}
