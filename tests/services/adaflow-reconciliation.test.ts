import { beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { createDatabase, PingouNotaDB } from '../../src/storage/database';
import { reconcileAdaflowDeclarations } from '../../src/services/adaflow-reconciliation';
import type { Payment } from '../../src/domain/payment';
import type { AdaflowReconciledDeclaration } from '../../src/services/adaflow-scraper';

describe('Adaflow Reconciliation Service - Parity with Husky and Asaas', () => {
  let testDb: PingouNotaDB;

  beforeEach(async () => {
    testDb = createDatabase(`test_reconcile_${Date.now()}_${Math.random()}`);
    await testDb.open();
  });

  it('reconciles both Asaas and Husky payments and marks them declared', async () => {
    const asaasPayment: Payment = {
      provider: 'asaas',
      recordKey: 'asaas_932162415',
      sourcePaymentId: '932162415',
      identityConfidence: 'high',
      ambiguousIdentity: false,
      identityFingerprint: null,
      payerName: 'Cliente Asaas Ltda',
      amountCents: 50000,
      currency: 'BRL',
      paymentDate: '2026-10-17',
      sourceStatus: 'RECEIVED',
      paymentState: 'recebido',
      declarationState: 'nao_declarado',
      lastObservedAt: '2026-10-17T12:00:00Z',
      manualDeclaredAt: null,
    };

    const huskyPayment: Payment = {
      provider: 'husky',
      recordKey: 'husky_2052275',
      sourcePaymentId: '2052275',
      identityConfidence: 'high',
      ambiguousIdentity: false,
      identityFingerprint: null,
      payerName: 'Modular Teams Co',
      amountCents: 330000,
      currency: 'USD',
      paymentDate: '2026-10-18',
      sourceStatus: 'Na conta',
      paymentState: 'recebido',
      declarationState: 'nao_declarado',
      lastObservedAt: '2026-10-18T12:00:00Z',
      manualDeclaredAt: null,
    };

    await testDb.payments.bulkPut([asaasPayment, huskyPayment]);

    const decls: AdaflowReconciledDeclaration[] = [
      {
        asaasPaymentId: '932162415',
        paymentReferenceId: '932162415',
        adaflowNfseId: 1001,
        nfseNumber: '101',
        takerName: 'Cliente Asaas Ltda',
        amountCents: 50000,
        date: '17/10/2026',
        description: 'Serviço referente a cobrança Asaas 932162415',
      },
      {
        asaasPaymentId: '2052275',
        paymentReferenceId: '2052275',
        adaflowNfseId: 1002,
        nfseNumber: '102',
        takerName: 'Modular Teams Co',
        amountCents: 330000,
        date: '18/10/2026',
        description: 'Desenvolvimento referente a transferência Husky nº 2052275',
      },
      {
        asaasPaymentId: '999999999',
        paymentReferenceId: '999999999',
        adaflowNfseId: 1003,
        nfseNumber: '103',
        takerName: 'Desconhecido',
        amountCents: 10000,
        date: '19/10/2026',
        description: 'Nota sem pagamento correspondente',
      },
    ];

    const result = await reconcileAdaflowDeclarations(decls, testDb);

    expect(result.matchedCount).toBe(2);
    expect(result.updatedCount).toBe(2);
    expect(result.declarationsFound).toBe(3);

    // Verify Asaas payment is marked as declared
    const updatedAsaas = await testDb.payments.get(['asaas', 'asaas_932162415']);
    expect(updatedAsaas?.declarationState).toBe('marcado_localmente');
    expect(updatedAsaas?.manualDeclaredAt).toBe('2026-10-17T12:00:00.000Z');

    // Verify Husky payment is ALSO marked as declared (provider parity!)
    const updatedHusky = await testDb.payments.get(['husky', 'husky_2052275']);
    expect(updatedHusky?.declarationState).toBe('marcado_localmente');
    expect(updatedHusky?.manualDeclaredAt).toBe('2026-10-18T12:00:00.000Z');

    // Verify audit details
    expect(result.audit).toBeDefined();
    expect(result.audit?.unmatchedCount).toBe(1);
    const huskyDetail = result.audit?.details.find((d) => d.paymentReferenceId === '2052275');
    expect(huskyDetail).toBeDefined();
    expect(huskyDetail?.status).toBe('updated');
    expect(huskyDetail?.provider).toBe('husky');
    expect(huskyDetail?.amountCents).toBe(330000);

    const asaasDetail = result.audit?.details.find((d) => d.paymentReferenceId === '932162415');
    expect(asaasDetail).toBeDefined();
    expect(asaasDetail?.status).toBe('updated');
    expect(asaasDetail?.provider).toBe('asaas');
    expect(asaasDetail?.amountCents).toBe(50000);

    const unmatchedDetail = result.audit?.details.find((d) => d.paymentReferenceId === '999999999');
    expect(unmatchedDetail).toBeDefined();
    expect(unmatchedDetail?.status).toBe('not_found');
    expect(unmatchedDetail?.requiresManualAction).toBe(true);
    expect(unmatchedDetail?.amountCents).toBe(10000);
  });

  it('preserves amountCents in audit details for unmatched notes', async () => {
    const unmatchedNotes = [
      {
        adaflowNfseId: 2001,
        nfseNumber: '201',
        takerName: 'Tomador Sem Match',
        amountCents: 85000,
        date: '20/10/2026',
        description: 'Nota sem referencia de pagamento',
        requiresManualAction: true,
        reason: 'Pagamento não encontrado na base local de pagamentos.',
      },
    ];

    const result = await reconcileAdaflowDeclarations([], testDb, undefined, undefined, unmatchedNotes);

    expect(result.declarationsFound).toBe(1);
    expect(result.audit?.unmatchedCount).toBe(1);
    const noteDetail = result.audit?.details.find((d) => d.adaflowNfseId === 2001);
    expect(noteDetail).toBeDefined();
    expect(noteDetail?.status).toBe('not_found');
    expect(noteDetail?.requiresManualAction).toBe(true);
    expect(noteDetail?.amountCents).toBe(85000);
  });
});
