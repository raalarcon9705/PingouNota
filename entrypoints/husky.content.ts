import { browser } from 'wxt/browser';
import { fetchHuskyPayments, huskyAdapter } from '../src/services/adapters';
import type { ExtensionMessage } from '../src/shared/messages';
import type { ParseResult } from '../src/shared/observed-payment';

export default defineContentScript({
  matches: [
    '*://*.husky.io/transferencias*',
    '*://*.husky.io/transfers*',
    '*://*.husky.io/payments*',
    '*://*.husky.io/dashboard*',
    '*://*.husky.io/app/transfers*',
  ],
  runAt: 'document_idle',
  async main() {
    let userInteracted = false;

    const onUserActivity = () => {
      if (userInteracted) return;
      userInteracted = true;
      const pauseMsg: ExtensionMessage = {
        type: 'SCAN_CONTROL',
        action: 'pause',
        provider: 'husky',
      };
      browser.runtime.sendMessage(pauseMsg).catch(() => {});
    };

    ['mousedown', 'keydown', 'input'].forEach((evt) => {
      window.addEventListener(evt, onUserActivity, { capture: true, passive: true });
    });

    try {
      const pageUrl = window.location.href;
      if (!huskyAdapter.isSupportedRoute(pageUrl)) {
        return;
      }

      const detectedMsg: ExtensionMessage = {
        type: 'PORTAL_LIST_DETECTED',
        provider: 'husky',
        pageUrl,
      };

      const ack = (await browser.runtime.sendMessage(detectedMsg).catch(() => null)) as {
        acknowledged?: boolean;
        scanType?: 'full' | 'incremental';
        scanId?: string;
      } | null;

      const scanId = ack?.scanId || crypto.randomUUID();

      let result: ParseResult;
      let usedFetch = false;

      try {
        result = await fetchHuskyPayments(1, 8);
        usedFetch = true;
      } catch (fetchErr) {
        console.warn?.('[PingouNota] Authenticated fetch failed, falling back to DOM parsing:', fetchErr);
        result = huskyAdapter.parse(document);
        const allPayments = result.payments;
        console.info(
          `[PingouNota:Husky] 🔍 Escaneando transferências... Página 1: ${allPayments.length} encontradas (Total acumulado: ${allPayments.length} de ${allPayments.length})`,
        );
        console.groupCollapsed(`[PingouNota:Husky] 📋 Transferências sincronizadas (${allPayments.length} pagamentos)`);
        console.table(
          allPayments.map((p) => ({
            ID: p.sourcePaymentId,
            Pagador: p.payerName,
            Valor: (p.amountCents || 0) / 100,
            Moeda: p.currency,
            Estado: p.paymentState,
            Status: p.sourceStatus,
          })),
        );
        console.groupEnd();
      }

      const observedMsg: ExtensionMessage = {
        type: 'PAYMENTS_OBSERVED',
        scanId,
        pageUrl,
        result,
      };

      await browser.runtime.sendMessage(observedMsg).catch(() => {});

      // Continue to next page if supported and user hasn't interacted
      if (!usedFetch) {
        const pagination = huskyAdapter.nextPage(document);
        if (pagination.kind === 'next' && !userInteracted) {
          const nextHref = pagination.href;
          if (huskyAdapter.isSupportedRoute(nextHref)) {
            window.location.href = nextHref;
          }
        }
      }
    } catch (err) {
      console.error('[PingouNota] Husky content script error:', err);
    }
  },
});
