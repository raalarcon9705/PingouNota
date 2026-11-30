import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { Payment } from '../../src/domain/payment';
import type { ScanProgress } from '../../src/shared/messages';
import {
  processObservedPayments,
  scanCoordinator,
  type ScanStatus,
} from '../../src/services/scan-coordinator';
import { listPayments } from '../../src/storage/payment-repository';
import { db } from '../../src/storage/database';
import { fetchAsaasPaymentById } from '../../src/services/adapters';
import PaymentsScreen, { type PortalSourceState } from './screens/PaymentsScreen';
import IssueReviewScreen from './screens/IssueReviewScreen';
import OperationsScreen from './screens/OperationsScreen';
import TemplatesScreen from './screens/TemplatesScreen';
import TakersScreen from './screens/TakersScreen';
import ReconciliationScreen from './screens/ReconciliationScreen';
import SettingsScreen from './screens/SettingsScreen';
import LocalMarkDialog from './components/LocalMarkDialog';
import { browser } from 'wxt/browser';
import {
  getLastReconciliationAudit,
  getProposedTakers,
  getProposedTemplates,
  healStaleReconciliationFromAudit,
  linkPaymentToNfse,
  unlinkPaymentFromNfse,
  unlinkAllPaymentsFromNfse,
  RECONCILIATION_AUDIT_STORAGE_KEY,
} from '../../src/services/adaflow-reconciliation';

export type TabKey =
  | 'pagamentos'
  | 'operacoes'
  | 'modelos'
  | 'tomadores'
  | 'conciliacao'
  | 'configuracoes';

export function isSupportedPortalUrl(urlStr?: string): boolean {
  if (!urlStr) return false;
  try {
    const url = new URL(urlStr);
    const host = url.hostname.toLowerCase();
    return (
      host === 'asaas.com' ||
      host.endsWith('.asaas.com') ||
      host === 'husky.io' ||
      host.endsWith('.husky.io') ||
      host === 'localhost' ||
      host === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabKey>('pagamentos');
  const [payments, setPayments] = useState<Payment[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [sourceState, setSourceState] = useState<PortalSourceState>('supported');
  const [sourceMessage, setSourceMessage] = useState<string | null>(null);
  const [scanStatus, setScanStatus] = useState<ScanStatus>('idle');
  const [scanReason, setScanReason] = useState<string | null>(null);
  const [scanPages, setScanPages] = useState<number>(0);
  const [scanRecords, setScanRecords] = useState<number>(0);
  const [proposedTakersCount, setProposedTakersCount] = useState<number>(0);
  const [proposedTemplatesCount, setProposedTemplatesCount] = useState<number>(0);
  const [reconciliationBadgeCount, setReconciliationBadgeCount] = useState<number>(0);

  const refreshProposalCounts = useCallback(async () => {
    try {
      const [takers, templates, audit] = await Promise.all([
        getProposedTakers(),
        getProposedTemplates(),
        getLastReconciliationAudit(),
      ]);
      setProposedTakersCount(takers.length);
      setProposedTemplatesCount(templates.length);
      if (audit) {
        const count =
          audit.unmatchedCount ??
          audit.details?.filter((d) => d.status === 'not_found' || d.requiresManualAction)
            .length ??
          0;
        setReconciliationBadgeCount(count);
      } else {
        setReconciliationBadgeCount(0);
      }
    } catch (e) {
      console.warn('[PingouNota] Erro ao carregar contagem de propostas:', e);
    }
  }, []);

  // Local Mark confirmation dialog state
  const [selectedForLocalMark, setSelectedForLocalMark] = useState<
    Payment[] | null
  >(null);

  // Adaflow Review state
  const [reviewPayments, setReviewPayments] = useState<Payment[] | null>(null);

  const checkActiveTab = useCallback(async () => {
    try {
      if (browser?.tabs?.query) {
        const tabs = await browser.tabs.query({ active: true, currentWindow: true });
        const activeTab = tabs[0];
        if (activeTab) {
          if (!activeTab.url) {
            // In Chrome MV3, tab.url is undefined on sites outside host_permissions.
            // Since Asaas and Husky are in host_permissions, undefined url indicates an unsupported origin.
            setSourceState('unsupported-origin');
          } else if (!isSupportedPortalUrl(activeTab.url)) {
            setSourceState('unsupported-origin');
          } else {
            setSourceState('supported');
          }
        }
      }
    } catch (error) {
      console.warn('[PingouNota] Falha ao verificar aba ativa:', error);
    }
  }, []);

  const loadData = useCallback(async () => {
    try {
      await healStaleReconciliationFromAudit(db);
      const items = await listPayments();
      setPayments(items);

      // Check scan metadata for any active warnings
      const [asaasMeta, huskyMeta] = await Promise.all([
        scanCoordinator.getScanMetadata('asaas'),
        scanCoordinator.getScanMetadata('husky'),
      ]);

      const activeWarningMeta = [asaasMeta, huskyMeta].find(
        (meta) =>
          meta &&
          (meta.status === 'partial' || meta.status === 'paused' || meta.status === 'failed'),
      );

      if (activeWarningMeta) {
        setScanStatus(activeWarningMeta.status);
        setScanReason(activeWarningMeta.reason);
        setScanPages(activeWarningMeta.pagesSeen);
        setScanRecords(activeWarningMeta.recordsFound);

        if (activeWarningMeta.status === 'failed') {
          setSourceState('source-unavailable');
          setSourceMessage(
            activeWarningMeta.reason ||
              'Não foi possível conectar ao portal de pagamentos. Verifique se você está autenticado.',
          );
        }
      }
    } catch (error) {
      console.error('[PingouNota] Erro ao carregar pagamentos:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshProposalCounts();
  }, [activeTab, refreshProposalCounts]);

  useEffect(() => {
    loadData();
    checkActiveTab();
    refreshProposalCounts();

    const onActivated = () => {
      checkActiveTab();
    };

    const onUpdated = (_tabId: number, changeInfo: { url?: string }) => {
      if (changeInfo.url) {
        checkActiveTab();
      }
    };

    const onStorageChanged = (changes: Record<string, unknown>) => {
      if (
        changes['adaflow_proposed_takers'] ||
        changes['adaflow_proposed_templates'] ||
        changes[RECONCILIATION_AUDIT_STORAGE_KEY]
      ) {
        refreshProposalCounts();
      }
    };

    // Listen for extension messages to live-update the side panel
    const handleMessage = (message: unknown) => {
      if (!message || typeof message !== 'object') return;
      const msg = message as { type?: string; progress?: ScanProgress };

      if (
        msg.type === 'PAYMENTS_OBSERVED' ||
        msg.type === 'ISSUE_QUEUE_PROGRESS' ||
        msg.type === 'ADAFLOW_RECONCILIATION_COMPLETED'
      ) {
        loadData();
      }

      if (msg.type === 'ADAFLOW_RECONCILIATION_OBSERVED') {
        refreshProposalCounts();
      }

      if (msg.type === 'SCAN_PROGRESS' && msg.progress) {
        setScanStatus(msg.progress.status);
        setScanReason(msg.progress.reason || null);
        setScanPages(msg.progress.pagesSeen);
        setScanRecords(msg.progress.recordsFound);

        if (msg.progress.status === 'failed') {
          setSourceState('source-unavailable');
          setSourceMessage(
            msg.progress.reason ||
              'Não foi possível conectar ao portal de pagamentos. Verifique se você está autenticado.',
          );
        } else if (msg.progress.status === 'complete') {
          loadData();
        }
      }
    };

    try {
      browser?.tabs?.onActivated?.addListener?.(onActivated);
      browser?.tabs?.onUpdated?.addListener?.(onUpdated);
      browser?.runtime?.onMessage?.addListener?.(handleMessage);
      browser?.storage?.onChanged?.addListener?.(onStorageChanged);
    } catch {
      // Ignore in non-extension environments (e.g. tests)
    }

    return () => {
      try {
        browser?.tabs?.onActivated?.removeListener?.(onActivated);
        browser?.tabs?.onUpdated?.removeListener?.(onUpdated);
        browser?.runtime?.onMessage?.removeListener?.(handleMessage);
        browser?.storage?.onChanged?.removeListener?.(onStorageChanged);
      } catch {
        // Ignore errors during cleanup
      }
    };
  }, [loadData, checkActiveTab, refreshProposalCounts]);

  const handleLocalMark = (selected: Payment[]) => {
    setSelectedForLocalMark(selected);
  };

  const handleIssueAdaflow = (selected: Payment[]) => {
    setReviewPayments(selected);
  };

  const unlinkedPayments = useMemo(
    () =>
      payments.filter(
        (p) =>
          p.linkedAdaflowId == null &&
          p.linkedNfseNumber == null &&
          p.declarationState !== 'marcado_localmente' &&
          p.declarationState !== 'emitida_adaflow',
      ),
    [payments],
  );

  const handleLinkPaymentToNote = async (
    adaflowNfseId: number | undefined,
    nfseNumber: string,
    payment: Payment,
  ) => {
    await linkPaymentToNfse({
      provider: payment.provider,
      recordKey: payment.recordKey,
      nfseNumber,
      adaflowNfseId,
      method: 'manual_link',
      dbInstance: db,
    });
    await loadData();
  };

  const handleSearchAsaasPayment = async (asaasId: string) => {
    try {
      const observed = await fetchAsaasPaymentById(asaasId);
      if (observed) {
        await processObservedPayments([observed], new Date().toISOString(), db);
        await loadData();
      }
    } catch (err) {
      console.warn('[PingouNota:App] Erro ao buscar cobrança no Asaas:', err);
    }
  };

  const handleUnlinkPayment = async (payment: Payment) => {
    await unlinkPaymentFromNfse({
      provider: payment.provider,
      recordKey: payment.recordKey,
      dbInstance: db,
    });
    await loadData();
  };

  const handleUnmarkAllDeclared = async () => {
    await unlinkAllPaymentsFromNfse(db);
    await loadData();
    await refreshProposalCounts();
  };

  return (
    <main className="panel" role="main">
      <header className="panel-header">
        <img src="/icons/icon-48.png" width="40" height="40" alt="Logo PingouNota" />
        <div>
          <h1>PingouNota</h1>
          <p>Pagamentos e declarações em um só lugar.</p>
        </div>
      </header>

      {/* Tab Navigation */}
      <nav className="tab-navigation" role="tablist" aria-label="Navegação principal">
        <button
          type="button"
          role="tab"
          className={`tab-btn ${activeTab === 'pagamentos' ? 'tab-active' : ''}`}
          aria-selected={activeTab === 'pagamentos'}
          aria-controls="tabpanel-pagamentos"
          id="tab-pagamentos"
          onClick={() => {
            setReviewPayments(null);
            setActiveTab('pagamentos');
          }}
        >
          Pagamentos
        </button>
        <button
          type="button"
          role="tab"
          className={`tab-btn ${activeTab === 'operacoes' ? 'tab-active' : ''}`}
          aria-selected={activeTab === 'operacoes'}
          aria-controls="tabpanel-operacoes"
          id="tab-operacoes"
          onClick={() => {
            setReviewPayments(null);
            setActiveTab('operacoes');
          }}
        >
          Operações
        </button>
        <button
          type="button"
          role="tab"
          className={`tab-btn ${activeTab === 'modelos' ? 'tab-active' : ''}`}
          aria-selected={activeTab === 'modelos'}
          aria-controls="tabpanel-modelos"
          id="tab-modelos"
          onClick={() => {
            setReviewPayments(null);
            setActiveTab('modelos');
          }}
        >
          Modelos {proposedTemplatesCount > 0 && <span className="tab-badge" data-testid="badge-templates">{proposedTemplatesCount}</span>}
        </button>
        <button
          type="button"
          role="tab"
          className={`tab-btn ${activeTab === 'tomadores' ? 'tab-active' : ''}`}
          aria-selected={activeTab === 'tomadores'}
          aria-controls="tabpanel-tomadores"
          id="tab-tomadores"
          onClick={() => {
            setReviewPayments(null);
            setActiveTab('tomadores');
          }}
        >
          Tomadores {proposedTakersCount > 0 && <span className="tab-badge" data-testid="badge-takers">{proposedTakersCount}</span>}
        </button>
        <button
          type="button"
          role="tab"
          className={`tab-btn ${activeTab === 'conciliacao' ? 'tab-active' : ''}`}
          aria-selected={activeTab === 'conciliacao'}
          aria-controls="tabpanel-conciliacao"
          id="tab-conciliacao"
          onClick={() => {
            setReviewPayments(null);
            setActiveTab('conciliacao');
          }}
        >
          Conciliação {reconciliationBadgeCount > 0 && <span className="tab-badge" data-testid="badge-reconciliation">{reconciliationBadgeCount}</span>}
        </button>
        <button
          type="button"
          role="tab"
          className={`tab-btn ${activeTab === 'configuracoes' ? 'tab-active' : ''}`}
          aria-selected={activeTab === 'configuracoes'}
          aria-controls="tabpanel-configuracoes"
          id="tab-configuracoes"
          onClick={() => {
            setReviewPayments(null);
            setActiveTab('configuracoes');
          }}
        >
          Configurações
        </button>
      </nav>

      {/* Tab Panels */}
      <div className="tab-content">
        {activeTab === 'pagamentos' && (
          <div
            role="tabpanel"
            id="tabpanel-pagamentos"
            aria-labelledby="tab-pagamentos"
          >
            {reviewPayments ? (
              <IssueReviewScreen
                payments={reviewPayments}
                onCancel={() => setReviewPayments(null)}
                onConfirmed={async () => {
                  setReviewPayments(null);
                  setActiveTab('operacoes');
                  await loadData();
                }}
              />
            ) : (
              <PaymentsScreen
                payments={payments}
                isLoading={isLoading}
                sourceState={sourceState}
                sourceStateMessage={sourceMessage}
                scanStatus={scanStatus}
                scanReason={scanReason}
                pagesSeen={scanPages}
                recordsFound={scanRecords}
                onLocalMark={handleLocalMark}
                onIssueAdaflow={handleIssueAdaflow}
                onRefresh={loadData}
                unlinkedPayments={unlinkedPayments}
                onLinkPaymentToNote={handleLinkPaymentToNote}
                onSearchAsaasPayment={handleSearchAsaasPayment}
                onUnlinkPayment={handleUnlinkPayment}
                onUnmarkAllDeclared={handleUnmarkAllDeclared}
                onNavigateReconciliation={() => setActiveTab('conciliacao')}
              />
            )}
          </div>
        )}

        {activeTab === 'operacoes' && (
          <div
            role="tabpanel"
            id="tabpanel-operacoes"
            aria-labelledby="tab-operacoes"
          >
            <OperationsScreen
              onNavigatePayments={() => setActiveTab('pagamentos')}
            />
          </div>
        )}

        {activeTab === 'modelos' && (
          <div
            role="tabpanel"
            id="tabpanel-modelos"
            aria-labelledby="tab-modelos"
          >
            <TemplatesScreen />
          </div>
        )}

        {activeTab === 'tomadores' && (
          <div
            role="tabpanel"
            id="tabpanel-tomadores"
            aria-labelledby="tab-tomadores"
          >
            <TakersScreen />
          </div>
        )}

        {activeTab === 'conciliacao' && (
          <div
            role="tabpanel"
            id="tabpanel-conciliacao"
            aria-labelledby="tab-conciliacao"
          >
            <ReconciliationScreen />
          </div>
        )}

        {activeTab === 'configuracoes' && (
          <div
            role="tabpanel"
            id="tabpanel-configuracoes"
            aria-labelledby="tab-configuracoes"
          >
            <SettingsScreen onDataChanged={loadData} />
          </div>
        )}
      </div>

      {/* Local Mark Dialog */}
      {selectedForLocalMark && (
        <LocalMarkDialog
          isOpen={Boolean(selectedForLocalMark)}
          payments={selectedForLocalMark}
          onClose={() => setSelectedForLocalMark(null)}
          onSuccess={async () => {
            await loadData();
          }}
        />
      )}
    </main>
  );
};

export default App;
