import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ReconciliationScreen from '../../entrypoints/sidepanel/screens/ReconciliationScreen';
import { createDatabase } from '../../src/storage/database';
import type { AdaflowReconciledDeclaration } from '../../src/services/adaflow-scraper';
import * as adapters from '../../src/services/adapters';

describe('ReconciliationScreen View', () => {
  it('switches tabs between Sugestões, Pendentes, and Conciliados using segmented control', async () => {
    const db = createDatabase('test_recon_screen_tabs');
    render(<ReconciliationScreen dbInstance={db} />);

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /sugestões/i })).toBeInTheDocument();
    });
    expect(screen.getByRole('tab', { name: /pendentes/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /conciliados/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /pendentes/i }));
    expect(screen.getByRole('tab', { name: /pendentes/i })).toHaveAttribute('aria-selected', 'true');
  });

  it('renders reconciliation KPI summary header', async () => {
    const db = createDatabase('test_recon_screen_kpi');
    render(<ReconciliationScreen dbInstance={db} />);
    await waitFor(() => {
      expect(screen.getByTestId('reconciliation-header')).toBeInTheDocument();
    });
    expect(within(screen.getByTestId('reconciliation-header')).getByText(/conciliados/i)).toBeInTheDocument();
  });

  it('renders suggestions and approves a suggestion pair', async () => {
    const db = createDatabase('test_recon_screen_approve');
    await db.payments.put({
      provider: 'asaas',
      recordKey: 'asaas_932162415',
      sourcePaymentId: '932162415',
      identityConfidence: 'high',
      ambiguousIdentity: false,
      identityFingerprint: null,
      payerName: 'SERGIVANDO ALAIR MARTINS',
      amountCents: 790,
      currency: 'BRL',
      paymentDate: '2026-10-17',
      sourceStatus: 'Recebido',
      paymentState: 'recebido',
      declarationState: 'nao_declarado',
      lastObservedAt: '2026-10-17T12:00:00Z',
      manualDeclaredAt: null,
    });

    const declarations: AdaflowReconciledDeclaration[] = [
      {
        adaflowNfseId: 134525,
        nfseNumber: 'Nº 78',
        takerName: 'SERGIVANDO ALAIR MARTINS',
        amountCents: 790,
        date: '17/10/2026',
        description: 'Consulta judicial Asaas nº 932162415',
        asaasPaymentId: '932162415',
      },
    ];

    render(<ReconciliationScreen dbInstance={db} declarations={declarations} />);

    await waitFor(() => {
      expect(screen.getByText('NFSe Nº 78')).toBeInTheDocument();
      expect(screen.getByText(/100% Match/i)).toBeInTheDocument();
    });

    const approveBtn = screen.getByRole('button', { name: /aprovar união/i });
    fireEvent.click(approveBtn);

    await waitFor(async () => {
      const updated = await db.payments.get(['asaas', 'asaas_932162415']);
      expect(updated?.declarationState).toBe('marcado_localmente');
      expect(updated?.linkedNfseNumber).toBe('Nº 78');
    });
  });

  it('renders batch approval button and approves all suggestions', async () => {
    const db = createDatabase('test_recon_screen_batch');
    await db.payments.bulkPut([
      {
        provider: 'asaas',
        recordKey: 'asaas_1',
        sourcePaymentId: '1',
        identityConfidence: 'high',
        ambiguousIdentity: false,
        identityFingerprint: null,
        payerName: 'Cliente 1',
        amountCents: 1000,
        currency: 'BRL',
        paymentDate: '2026-10-17',
        sourceStatus: 'Recebido',
        paymentState: 'recebido',
        declarationState: 'nao_declarado',
        lastObservedAt: '2026-10-17T12:00:00Z',
        manualDeclaredAt: null,
      },
      {
        provider: 'asaas',
        recordKey: 'asaas_2',
        sourcePaymentId: '2',
        identityConfidence: 'high',
        ambiguousIdentity: false,
        identityFingerprint: null,
        payerName: 'Cliente 2',
        amountCents: 2000,
        currency: 'BRL',
        paymentDate: '2026-10-17',
        sourceStatus: 'Recebido',
        paymentState: 'recebido',
        declarationState: 'nao_declarado',
        lastObservedAt: '2026-10-17T12:00:00Z',
        manualDeclaredAt: null,
      },
    ]);

    const declarations: AdaflowReconciledDeclaration[] = [
      {
        adaflowNfseId: 101,
        nfseNumber: 'Nº 101',
        takerName: 'Cliente 1',
        amountCents: 1000,
        date: '17/10/2026',
        asaasPaymentId: '1',
      },
      {
        adaflowNfseId: 102,
        nfseNumber: 'Nº 102',
        takerName: 'Cliente 2',
        amountCents: 2000,
        date: '17/10/2026',
        asaasPaymentId: '2',
      },
    ];

    render(<ReconciliationScreen dbInstance={db} declarations={declarations} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /aprovar todas as sugestões/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /aprovar todas as sugestões/i }));

    await waitFor(async () => {
      const p1 = await db.payments.get(['asaas', 'asaas_1']);
      const p2 = await db.payments.get(['asaas', 'asaas_2']);
      expect(p1?.declarationState).toBe('marcado_localmente');
      expect(p2?.declarationState).toBe('marcado_localmente');
    });
  });

  it('renders unmatched notes in Pendentes tab with on-demand Asaas search and manual link filtered to exact amount match', async () => {
    const db = createDatabase('test_recon_screen_pendentes');
    await db.payments.bulkPut([
      {
        provider: 'asaas',
        recordKey: 'asaas_999',
        sourcePaymentId: '999',
        identityConfidence: 'high',
        ambiguousIdentity: false,
        identityFingerprint: null,
        payerName: 'Outro Pagador Valor Igual',
        amountCents: 1500,
        currency: 'BRL',
        paymentDate: '2026-09-01',
        sourceStatus: 'Recebido',
        paymentState: 'recebido',
        declarationState: 'nao_declarado',
        lastObservedAt: '2026-09-01T12:00:00Z',
        manualDeclaredAt: null,
      },
      {
        provider: 'asaas',
        recordKey: 'asaas_different_amount',
        sourcePaymentId: '888',
        identityConfidence: 'high',
        ambiguousIdentity: false,
        identityFingerprint: null,
        payerName: 'Pagador Valor Diferente',
        amountCents: 5000,
        currency: 'BRL',
        paymentDate: '2026-10-10',
        sourceStatus: 'Recebido',
        paymentState: 'recebido',
        declarationState: 'nao_declarado',
        lastObservedAt: '2026-10-10T12:00:00Z',
        manualDeclaredAt: null,
      },
    ]);

    const declarations: AdaflowReconciledDeclaration[] = [
      {
        adaflowNfseId: 9999,
        nfseNumber: 'Nº 9999',
        takerName: 'Nota Desconhecida',
        amountCents: 1500,
        date: '10/10/2026',
        description: 'Referente ao Asaas #777777',
        asaasPaymentId: '777777',
      },
    ];

    const fetchSpy = vi.spyOn(adapters, 'fetchAsaasPaymentById').mockResolvedValue(null);

    render(<ReconciliationScreen dbInstance={db} declarations={declarations} />);

    // Go to Pendentes
    fireEvent.click(screen.getByRole('tab', { name: /pendentes/i }));

    await waitFor(() => {
      expect(screen.getByText('NFSe Nº 9999')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /buscar cobrança #777777 no asaas/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /buscar cobrança #777777 no asaas/i }));
    expect(fetchSpy).toHaveBeenCalledWith('777777');

    await waitFor(() => {
      expect(screen.getByTestId('reconciliation-action-error')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /dispensar aviso de erro/i }));
    expect(screen.queryByTestId('reconciliation-action-error')).not.toBeInTheDocument();

    // Test manual link: only exact amount match (1500) appears in select
    const select = screen.getByLabelText(/vincular a cobrança asaas/i) as HTMLSelectElement;
    const optionValues = Array.from(select.options).map((o) => o.value);
    expect(optionValues).toContain('asaas_999');
    expect(optionValues).not.toContain('asaas_different_amount');

    fireEvent.change(select, { target: { value: 'asaas_999' } });
    fireEvent.click(screen.getByRole('button', { name: /^vincular$/i }));

    await waitFor(async () => {
      const p = await db.payments.get(['asaas', 'asaas_999']);
      expect(p?.declarationState).toBe('marcado_localmente');
      expect(p?.linkedNfseNumber).toBe('Nº 9999');
    });

    fetchSpy.mockRestore();
  });

  it('renders reconciled payments in Conciliados tab and unlinks a payment', async () => {
    const db = createDatabase('test_recon_screen_conciliados');
    await db.payments.put({
      provider: 'asaas',
      recordKey: 'asaas_linked_1',
      sourcePaymentId: 'linked_1',
      identityConfidence: 'high',
      ambiguousIdentity: false,
      identityFingerprint: null,
      payerName: 'Pagador Já Conciliado',
      amountCents: 4500,
      currency: 'BRL',
      paymentDate: '2026-10-15',
      sourceStatus: 'Recebido',
      paymentState: 'recebido',
      declarationState: 'marcado_localmente',
      linkedNfseNumber: 'Nº 500',
      linkedAdaflowId: 500,
      reconciliationMethod: 'exact_id',
      lastObservedAt: '2026-10-15T12:00:00Z',
      manualDeclaredAt: '2026-10-15T12:00:00Z',
    });

    render(<ReconciliationScreen dbInstance={db} />);

    // Go to Conciliados
    fireEvent.click(screen.getByRole('tab', { name: /conciliados/i }));

    await waitFor(() => {
      expect(screen.getByText(/pagador já conciliado/i)).toBeInTheDocument();
      expect(screen.getByText('NFSe Nº 500')).toBeInTheDocument();
    });

    const unlinkBtn = screen.getByRole('button', { name: /desvincular/i });
    fireEvent.click(unlinkBtn);

    await waitFor(async () => {
      const p = await db.payments.get(['asaas', 'asaas_linked_1']);
      expect(p?.declarationState).toBe('nao_declarado');
      expect(p?.linkedNfseNumber).toBeUndefined();
    });
  });

  it('triggers Adaflow sync when sync button is clicked', async () => {
    const db = createDatabase('test_recon_screen_sync');
    const onSync = vi.fn().mockResolvedValue(undefined);
    render(<ReconciliationScreen dbInstance={db} onSyncAdaflow={onSync} />);

    const syncBtn = screen.getByRole('button', { name: /sincronizar adaflow/i });
    fireEvent.click(syncBtn);

    expect(onSync).toHaveBeenCalledOnce();
  });

  it('excludes already-declared R$ 7,90 notes from Pendentes and shows them in Conciliados with NFSe badges even without pre-populated linkedAdaflowId', async () => {
    const db = createDatabase('test_recon_screen_790_notes');
    await db.payments.bulkPut([
      {
        provider: 'asaas',
        recordKey: 'asaas_932162415',
        sourcePaymentId: '932162415',
        identityConfidence: 'high',
        ambiguousIdentity: false,
        identityFingerprint: null,
        payerName: 'SERGIVANDO ALAIR MARTINS',
        amountCents: 790,
        currency: 'BRL',
        paymentDate: '2026-10-17',
        sourceStatus: 'Recebido',
        paymentState: 'recebido',
        declarationState: 'marcado_localmente',
        // Simulate legacy declared payment before linkedAdaflowId backfill
        lastObservedAt: '2026-10-17T12:00:00Z',
        manualDeclaredAt: '2026-10-17T12:00:00Z',
      },
      {
        provider: 'asaas',
        recordKey: 'asaas_931117093',
        sourcePaymentId: '931117093',
        identityConfidence: 'high',
        ambiguousIdentity: false,
        identityFingerprint: null,
        payerName: 'TATIANA BARRETO',
        amountCents: 790,
        currency: 'BRL',
        paymentDate: '2026-10-16',
        sourceStatus: 'Recebido',
        paymentState: 'recebido',
        declarationState: 'marcado_localmente',
        lastObservedAt: '2026-10-16T12:00:00Z',
        manualDeclaredAt: '2026-10-16T12:00:00Z',
      },
    ]);

    const audit = {
      timestamp: new Date().toISOString(),
      declarationsFound: 2,
      matchedCount: 2,
      updatedCount: 2,
      alreadyDeclaredCount: 0,
      unmatchedCount: 0,
      details: [
        {
          asaasPaymentId: '932162415',
          paymentReferenceId: '932162415',
          provider: 'asaas' as const,
          nfseNumber: 'Nº 78',
          adaflowNfseId: 134525,
          date: '17/10/2026',
          amountCents: 790,
          status: 'updated' as const,
          requiresManualAction: false,
        },
        // Duplicate entry from earlier Page 1 re-scrape should also be deduplicated
        {
          asaasPaymentId: '932162415',
          paymentReferenceId: '932162415',
          provider: 'asaas' as const,
          nfseNumber: 'Nº 78',
          adaflowNfseId: 134525,
          date: '17/10/2026',
          amountCents: 790,
          status: 'already_declared' as const,
          requiresManualAction: false,
        },
        {
          asaasPaymentId: '931117093',
          paymentReferenceId: '931117093',
          provider: 'asaas' as const,
          nfseNumber: 'Nº 77',
          adaflowNfseId: 134524,
          date: '16/10/2026',
          amountCents: 790,
          status: 'already_declared' as const,
          requiresManualAction: false,
        },
      ],
    };

    render(<ReconciliationScreen dbInstance={db} audit={audit} />);

    // Verify updated subtitle mentioning Asaas and Husky
    expect(
      screen.getByText(
        /Conecte notas emitidas na Adaflow com recebimentos do Asaas e da Husky\./i,
      ),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /pendentes \(0\)/i })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /conciliados \(2\)/i })).toBeInTheDocument();
    });

    // Switch to Conciliados and verify NFSe Nº 78 and NFSe Nº 77 appear
    fireEvent.click(screen.getByRole('tab', { name: /conciliados \(2\)/i }));

    await waitFor(() => {
      expect(screen.getByText('NFSe Nº 78')).toBeInTheDocument();
      expect(screen.getByText('NFSe Nº 77')).toBeInTheDocument();
    });
  });
});
