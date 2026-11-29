import { browser } from 'wxt/browser';
import { fetchHuskyPayments, huskyAdapter } from '../src/services/adapters';
import { installConsoleLoggerInterceptor } from '../src/services/logger';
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
    installConsoleLoggerInterceptor();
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

      try {
        result = await fetchHuskyPayments(1, 8);
      } catch (fetchErr) {
        console.warn?.('[PingouNota] Authenticated fetch failed, falling back to DOM parsing:', fetchErr);
        result = huskyAdapter.parse(document);
      }

      const observedMsg: ExtensionMessage = {
        type: 'PAYMENTS_OBSERVED',
        scanId,
        pageUrl,
        result,
      };

      await browser.runtime.sendMessage(observedMsg).catch(() => {});

      // When fetch completes all pages in memory, result.pagination.kind is 'end'.
      // If fetch fails and falls back to DOM scanning, or if pagination indicates a next page,
      // advance to next page if supported and user hasn't interacted.
      if (result.pagination.kind === 'next' && !userInteracted) {
        const nextHref = result.pagination.href;
        if (huskyAdapter.isSupportedRoute(nextHref)) {
          window.location.href = nextHref;
        }
      }
    } catch (err) {
      console.error('[PingouNota] Husky content script error:', err);
    }
  },
});
