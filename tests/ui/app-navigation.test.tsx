import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import App from '../../entrypoints/sidepanel/App';
import { db } from '../../src/storage/database';
import * as adapters from '../../src/services/adapters';
import {
  _resetProposedForTesting,
  _resetMemoryAuditForTesting,
  saveProposedTakers,
  saveProposedTemplates,
  saveLastReconciliationAudit,
} from '../../src/services/adaflow-reconciliation';

describe('App Navigation and Tab Integration', () => {
  beforeEach(async () => {
    await db.payments.clear();
    await db.templates.clear();
    await db.takers.clear();
    _resetProposedForTesting();
    _resetMemoryAuditForTesting();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders tab navigation with Pagamentos, Operações, Modelos, Tomadores, Conciliação, Configurações', async () => {
    render(<App />);

    expect(screen.getByRole('tab', { name: 'Pagamentos' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Operações' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Modelos' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Tomadores' })).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: 'Conciliação' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: 'Configurações' }),
    ).toBeInTheDocument();
  });

  it('switches between tabs and displays the respective screens', async () => {
    render(<App />);

    // Initially on Pagamentos tab
    expect(screen.getByRole('tab', { name: 'Pagamentos' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByTestId('payments-screen')).toBeInTheDocument();

    // Switch to Operações
    fireEvent.click(screen.getByRole('tab', { name: 'Operações' }));
    await waitFor(() => {
      expect(screen.getByTestId('operations-screen')).toBeInTheDocument();
    });
    expect(screen.getByRole('tab', { name: 'Operações' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Switch to Modelos
    fireEvent.click(screen.getByRole('tab', { name: 'Modelos' }));
    await waitFor(() => {
      expect(screen.getByTestId('templates-screen')).toBeInTheDocument();
    });
    expect(screen.getByRole('tab', { name: 'Modelos' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Switch to Tomadores
    fireEvent.click(screen.getByRole('tab', { name: 'Tomadores' }));
    await waitFor(() => {
      expect(screen.getByTestId('takers-screen')).toBeInTheDocument();
    });
    expect(screen.getByRole('tab', { name: 'Tomadores' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Switch to Conciliação
    fireEvent.click(screen.getByRole('tab', { name: 'Conciliação' }));
    await waitFor(() => {
      expect(screen.getByTestId('reconciliation-screen')).toBeInTheDocument();
    });
    expect(screen.getByRole('tab', { name: 'Conciliação' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Switch to Configurações
    fireEvent.click(screen.getByRole('tab', { name: 'Configurações' }));
    await waitFor(() => {
      expect(screen.getByText('Integração Adaflow')).toBeInTheDocument();
    });
    expect(screen.getByRole('tab', { name: 'Configurações' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('renders notification badges on Modelos, Tomadores, and Conciliação tabs when proposals/actions are pending', async () => {
    await saveProposedTakers([
      {
        id: 'prop-taker-1',
        name: 'Cliente Proposto 1',
        serviceTakerId: '101',
        suggestedAt: new Date().toISOString(),
      },
      {
        id: 'prop-taker-2',
        name: 'Cliente Proposto 2',
        serviceTakerId: '102',
        suggestedAt: new Date().toISOString(),
      },
    ]);

    await saveProposedTemplates([
      {
        id: 'prop-tmpl-1',
        name: 'Modelo Proposto 1',
        description: 'Serviços prestados proposta 1',
        suggestedAt: new Date().toISOString(),
      },
    ]);

    await saveLastReconciliationAudit({
      timestamp: new Date().toISOString(),
      declarationsFound: 5,
      matchedCount: 2,
      updatedCount: 2,
      alreadyDeclaredCount: 0,
      unmatchedCount: 3,
      details: [
        {
          asaasPaymentId: '999',
          adaflowNfseId: 1001,
          status: 'not_found',
          requiresManualAction: true,
        },
      ],
    });

    render(<App />);

    await waitFor(() => {
      const takersBadge = screen.getByTestId('badge-takers');
      expect(takersBadge).toBeInTheDocument();
      expect(takersBadge).toHaveTextContent('2');

      const templatesBadge = screen.getByTestId('badge-templates');
      expect(templatesBadge).toBeInTheDocument();
      expect(templatesBadge).toHaveTextContent('1');

      const reconBadge = screen.getByTestId('badge-reconciliation');
      expect(reconBadge).toBeInTheDocument();
      expect(reconBadge).toHaveTextContent('3');
    });
  });

  it('navigates from PaymentsScreen to Conciliação screen when clicking "Abrir na Conciliação"', async () => {
    await saveLastReconciliationAudit({
      timestamp: new Date().toISOString(),
      declarationsFound: 1,
      matchedCount: 0,
      updatedCount: 0,
      alreadyDeclaredCount: 0,
      unmatchedCount: 1,
      details: [
        {
          asaasPaymentId: '999',
          adaflowNfseId: 1001,
          status: 'not_found',
          requiresManualAction: true,
        },
      ],
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('navigate-reconciliation-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('navigate-reconciliation-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('reconciliation-screen')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /conciliação/i })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    });
  });

  it('links an unlinked payment to an NFSe and refreshes payment data in App', async () => {
    await db.payments.put({
      provider: 'asaas',
      recordKey: 'pay_unlinked_1',
      sourcePaymentId: 'pay_1',
      identityConfidence: 'high',
      ambiguousIdentity: false,
      identityFingerprint: null,
      payerName: 'Cliente Teste Link',
      amountCents: 50000,
      currency: 'BRL',
      paymentDate: '2026-11-20',
      sourceStatus: 'RECEIVED',
      paymentState: 'recebido',
      declarationState: 'nao_declarado',
      lastObservedAt: '2026-11-20T10:00:00Z',
      manualDeclaredAt: null,
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Cliente Teste Link')).toBeInTheDocument();
    });

    const checkbox = screen.getByRole('checkbox', {
      name: 'Selecionar pagamento de Cliente Teste Link',
    });
    fireEvent.click(checkbox);

    const linkBtn = screen.getByTestId('link-nfse-selection-btn');
    fireEvent.click(linkBtn);

    expect(screen.getByRole('dialog')).toBeInTheDocument();

    const input = screen.getByRole('textbox', { name: /número da nfse/i });
    fireEvent.change(input, { target: { value: 'Nº 789' } });

    fireEvent.click(screen.getByRole('button', { name: /confirmar vínculo/i }));

    await waitFor(async () => {
      const updated = await db.payments.get(['asaas', 'pay_unlinked_1']);
      expect(updated?.linkedNfseNumber).toBe('Nº 789');
      expect(updated?.declarationState).toBe('marcado_localmente');
      expect(updated?.reconciliationMethod).toBe('manual_link');
    });

    // Click "Mostrar todos" to reveal the now-declared payment
    fireEvent.click(screen.getByTestId('toggle-pending-all-btn'));

    await waitFor(() => {
      expect(screen.getByText(/Nº 789/)).toBeInTheDocument();
    });
  });

  it('unlinks a payment from NFSe and refreshes payment data in App', async () => {
    await db.payments.put({
      provider: 'asaas',
      recordKey: 'pay_linked_1',
      sourcePaymentId: 'pay_linked_1',
      identityConfidence: 'high',
      ambiguousIdentity: false,
      identityFingerprint: null,
      payerName: 'Cliente Teste Unlink',
      amountCents: 60000,
      currency: 'BRL',
      paymentDate: '2026-11-20',
      sourceStatus: 'RECEIVED',
      paymentState: 'recebido',
      declarationState: 'marcado_localmente',
      lastObservedAt: '2026-11-20T10:00:00Z',
      manualDeclaredAt: '2026-11-20T10:00:00Z',
      linkedNfseNumber: 'Nº 555',
      reconciliationMethod: 'manual_link',
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('toggle-pending-all-btn')).not.toBeDisabled();
    });
    fireEvent.click(screen.getByTestId('toggle-pending-all-btn'));

    await waitFor(() => {
      expect(screen.getByText('Cliente Teste Unlink')).toBeInTheDocument();
      expect(screen.getByText(/Nº 555/)).toBeInTheDocument();
    });

    const unlinkBtn = screen.getByRole('button', {
      name: 'Desvincular nota Nº 555 do pagamento',
    });
    fireEvent.click(unlinkBtn);

    await waitFor(async () => {
      const updated = await db.payments.get(['asaas', 'pay_linked_1']);
      expect(updated?.linkedNfseNumber).toBeUndefined();
      expect(updated?.reconciliationMethod).toBeUndefined();
      expect(updated?.declarationState).toBe('nao_declarado');
    });

    await waitFor(() => {
      expect(screen.queryByText(/Nº 555/)).not.toBeInTheDocument();
    });
  });

  it('unmarks all declared payments via "Desmarcar todos" button in App', async () => {
    await db.payments.bulkPut([
      {
        provider: 'asaas',
        recordKey: 'pay_decl_1',
        sourcePaymentId: 'pay_decl_1',
        identityConfidence: 'high',
        ambiguousIdentity: false,
        identityFingerprint: null,
        payerName: 'Declarado 1',
        amountCents: 10000,
        currency: 'BRL',
        paymentDate: '2026-11-20',
        sourceStatus: 'RECEIVED',
        paymentState: 'recebido',
        declarationState: 'marcado_localmente',
        lastObservedAt: '2026-11-20T10:00:00Z',
        manualDeclaredAt: '2026-11-20T10:00:00Z',
        linkedNfseNumber: 'Nº 10',
      },
      {
        provider: 'husky',
        recordKey: 'pay_decl_2',
        sourcePaymentId: 'pay_decl_2',
        identityConfidence: 'high',
        ambiguousIdentity: false,
        identityFingerprint: null,
        payerName: 'Declarado 2',
        amountCents: 20000,
        currency: 'BRL',
        paymentDate: '2026-11-21',
        sourceStatus: 'COMPLETED',
        paymentState: 'recebido',
        declarationState: 'marcado_localmente',
        lastObservedAt: '2026-11-21T10:00:00Z',
        manualDeclaredAt: '2026-11-21T10:00:00Z',
        linkedAdaflowId: 20,
      },
    ]);

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('btn-unmark-all-declared')).toHaveTextContent('Desmarcar todos (2)');
    });

    fireEvent.click(screen.getByTestId('btn-unmark-all-declared'));

    await waitFor(async () => {
      const p1 = await db.payments.get(['asaas', 'pay_decl_1']);
      const p2 = await db.payments.get(['husky', 'pay_decl_2']);
      expect(p1?.declarationState).toBe('nao_declarado');
      expect(p1?.linkedNfseNumber).toBeUndefined();
      expect(p2?.declarationState).toBe('nao_declarado');
      expect(p2?.linkedAdaflowId).toBeUndefined();
    });

    await waitFor(() => {
      expect(screen.getByText('Declarado 1')).toBeInTheDocument();
      expect(screen.getByText('Declarado 2')).toBeInTheDocument();
      expect(screen.queryByTestId('btn-unmark-all-declared')).not.toBeInTheDocument();
    });
  });

  it('searches Asaas payment on demand and updates PaymentsScreen', async () => {
    const fetchSpy = vi.spyOn(adapters, 'fetchAsaasPaymentById').mockResolvedValue({
      provider: 'asaas',
      sourcePaymentId: '932162415',
      identityConfidence: 'high',
      payerName: 'Cliente Asaas On Demand',
      amountCents: 75000,
      currency: 'BRL',
      paymentDate: '2026-11-22',
      sourceStatus: 'RECEIVED',
      paymentState: 'recebido',
    });

    await saveLastReconciliationAudit({
      timestamp: new Date().toISOString(),
      declarationsFound: 1,
      matchedCount: 0,
      updatedCount: 0,
      alreadyDeclaredCount: 0,
      unmatchedCount: 1,
      details: [
        {
          asaasPaymentId: '932162415',
          adaflowNfseId: 2002,
          nfseNumber: '2002',
          takerName: 'Cliente Asaas On Demand',
          date: '22/11/2026',
          status: 'not_found',
          requiresManualAction: true,
        },
      ],
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('toggle-unmatched-details-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('toggle-unmatched-details-btn'));

    const searchBtn = screen.getByRole('button', {
      name: /buscar #932162415/i,
    });
    fireEvent.click(searchBtn);

    expect(fetchSpy).toHaveBeenCalledWith('932162415');

    await waitFor(async () => {
      const stored = await db.payments.get(['asaas', 'asaas_932162415']);
      expect(stored).toBeDefined();
      expect(stored?.payerName).toBe('Cliente Asaas On Demand');
    });

    await waitFor(() => {
      expect(screen.getByText('Cliente Asaas On Demand')).toBeInTheDocument();
    });
  });

  it('filters unlinkedPayments correctly and allows manual linking from ReconciliationCard', async () => {
    // 1. Eligible unlinked payment
    await db.payments.put({
      provider: 'asaas',
      recordKey: 'pay_eligible',
      sourcePaymentId: 'pay_eligible_id',
      identityConfidence: 'high',
      ambiguousIdentity: false,
      identityFingerprint: null,
      payerName: 'Cliente Elegível',
      amountCents: 12000,
      currency: 'BRL',
      paymentDate: '2026-11-25',
      sourceStatus: 'RECEIVED',
      paymentState: 'recebido',
      declarationState: 'nao_declarado',
      lastObservedAt: '2026-11-25T10:00:00Z',
      manualDeclaredAt: null,
    });

    // 2. Already marked locally
    await db.payments.put({
      provider: 'asaas',
      recordKey: 'pay_marked_local',
      sourcePaymentId: 'pay_marked_id',
      identityConfidence: 'high',
      ambiguousIdentity: false,
      identityFingerprint: null,
      payerName: 'Cliente Já Marcado',
      amountCents: 15000,
      currency: 'BRL',
      paymentDate: '2026-11-25',
      sourceStatus: 'RECEIVED',
      paymentState: 'recebido',
      declarationState: 'marcado_localmente',
      lastObservedAt: '2026-11-25T10:00:00Z',
      manualDeclaredAt: '2026-11-25T10:00:00Z',
      linkedNfseNumber: 'Nº 111',
    });

    // 3. Already emitted via Adaflow
    await db.payments.put({
      provider: 'asaas',
      recordKey: 'pay_emitted_adaflow',
      sourcePaymentId: 'pay_adaflow_id',
      identityConfidence: 'high',
      ambiguousIdentity: false,
      identityFingerprint: null,
      payerName: 'Cliente Emitido Adaflow',
      amountCents: 20000,
      currency: 'BRL',
      paymentDate: '2026-11-25',
      sourceStatus: 'RECEIVED',
      paymentState: 'recebido',
      declarationState: 'emitida_adaflow',
      lastObservedAt: '2026-11-25T10:00:00Z',
      manualDeclaredAt: null,
      linkedAdaflowId: 5555,
      linkedNfseNumber: 'Nº 5555',
    });

    await saveLastReconciliationAudit({
      timestamp: new Date().toISOString(),
      declarationsFound: 1,
      matchedCount: 0,
      updatedCount: 0,
      alreadyDeclaredCount: 0,
      unmatchedCount: 1,
      details: [
        {
          asaasPaymentId: 'none',
          adaflowNfseId: 3003,
          nfseNumber: 'NF-3003',
          takerName: 'Tomador Avulso',
          date: '25/11/2026',
          status: 'not_found',
          requiresManualAction: true,
        },
      ],
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('toggle-unmatched-details-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('toggle-unmatched-details-btn'));

    const select = screen.getByTestId('select-payment-3003') as HTMLSelectElement;
    expect(select).toBeInTheDocument();

    // Verify only the eligible unlinked payment appears in the select options
    const optionValues = Array.from(select.options).map((opt) => opt.value);
    expect(optionValues).toContain('pay_eligible');
    expect(optionValues).not.toContain('pay_marked_local');
    expect(optionValues).not.toContain('pay_emitted_adaflow');

    // Select the eligible payment and link it
    fireEvent.change(select, { target: { value: 'pay_eligible' } });

    const linkBtn = screen.getByTestId('link-btn-3003');
    fireEvent.click(linkBtn);

    await waitFor(async () => {
      const updated = await db.payments.get(['asaas', 'pay_eligible']);
      expect(updated?.linkedNfseNumber).toBe('NF-3003');
      expect(updated?.linkedAdaflowId).toBe(3003);
      expect(updated?.declarationState).toBe('marcado_localmente');
      expect(updated?.reconciliationMethod).toBe('manual_link');
    });
  });
});
