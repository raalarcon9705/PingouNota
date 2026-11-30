import { beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { createDatabase, PingouNotaDB } from '../../src/storage/database';
import {
  reconcileAdaflowDeclarations,
  healStaleReconciliationFromAudit,
  saveLastReconciliationAudit,
  _resetMemoryAuditForTesting,
} from '../../src/services/adaflow-reconciliation';
import type { Payment } from '../../src/domain/payment';
import type { AdaflowReconciledDeclaration } from '../../src/services/adaflow-scraper';

describe('Adaflow Reconciliation Service - Parity with Husky and Asaas', () => {
  let testDb: PingouNotaDB;

  beforeEach(async () => {
    _resetMemoryAuditForTesting();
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

  it('self-heals stale mismatched user_approved_suggestion links and claims unlinked marcado_localmente payments with exact amount match', async () => {
    const payments: Payment[] = [
      {
        provider: 'husky',
        recordKey: 'husky_2266484',
        sourcePaymentId: '2266484',
        identityConfidence: 'high',
        ambiguousIdentity: false,
        identityFingerprint: null,
        payerName: 'Modular Teams Co',
        amountCents: 1797659,
        currency: 'BRL',
        paymentDate: '2026-04-06',
        sourceStatus: 'Recebida',
        paymentState: 'recebido',
        declarationState: 'nao_declarado',
        lastObservedAt: '2026-04-06T12:00:00Z',
        manualDeclaredAt: null,
      },
      {
        provider: 'husky',
        recordKey: 'husky_2238330',
        sourcePaymentId: '2238330',
        identityConfidence: 'high',
        ambiguousIdentity: false,
        identityFingerprint: null,
        payerName: 'Modular Teams Co',
        amountCents: 1627996,
        currency: 'BRL',
        paymentDate: '2026-03-23',
        sourceStatus: 'Recebida',
        paymentState: 'recebido',
        declarationState: 'nao_declarado',
        lastObservedAt: '2026-03-23T12:00:00Z',
        manualDeclaredAt: null,
      },
      {
        provider: 'husky',
        recordKey: 'husky_2229015',
        sourcePaymentId: '2229015',
        identityConfidence: 'high',
        ambiguousIdentity: false,
        identityFingerprint: null,
        payerName: 'Avanto LLC',
        amountCents: 5216,
        currency: 'BRL',
        paymentDate: '2026-03-19',
        sourceStatus: 'Recebida',
        paymentState: 'recebido',
        declarationState: 'nao_declarado',
        lastObservedAt: '2026-03-19T12:00:00Z',
        manualDeclaredAt: null,
      },
      {
        provider: 'husky',
        recordKey: 'husky_2211240',
        sourcePaymentId: '2211240',
        identityConfidence: 'high',
        ambiguousIdentity: false,
        identityFingerprint: null,
        payerName: 'Modular Teams Co',
        amountCents: 1660681,
        currency: 'BRL',
        paymentDate: '2026-03-09',
        sourceStatus: 'Recebida',
        paymentState: 'recebido',
        // Stale mismatched off-by-one link to Nº 63 (1684890)
        declarationState: 'marcado_localmente',
        linkedAdaflowId: 130063,
        linkedNfseNumber: 'Nº 63',
        reconciliationMethod: 'user_approved_suggestion',
        matchScore: 80,
        lastObservedAt: '2026-03-09T12:00:00Z',
        manualDeclaredAt: '2025-11-28T12:00:00Z',
      },
      {
        provider: 'husky',
        recordKey: 'husky_913944',
        sourcePaymentId: '913944',
        identityConfidence: 'high',
        ambiguousIdentity: false,
        identityFingerprint: null,
        payerName: 'Seedfy Ecosystem SL',
        amountCents: 369957,
        currency: 'BRL',
        paymentDate: '2023-12-08',
        sourceStatus: 'Recebida',
        paymentState: 'recebido',
        // Stale mismatched link to Nº 7 (1152327)
        declarationState: 'marcado_localmente',
        linkedAdaflowId: 58391,
        linkedNfseNumber: 'Nº 7',
        reconciliationMethod: 'user_approved_suggestion',
        matchScore: 80,
        lastObservedAt: '2023-12-08T12:00:00Z',
        manualDeclaredAt: '2024-02-23T12:00:00Z',
      },
      {
        provider: 'husky',
        recordKey: 'husky_1019231',
        sourcePaymentId: '1019231',
        identityConfidence: 'high',
        ambiguousIdentity: false,
        identityFingerprint: null,
        payerName: 'Seedfy Ecosystem SL',
        amountCents: 1152327,
        currency: 'BRL',
        paymentDate: '2024-02-23',
        sourceStatus: 'Recebida',
        paymentState: 'recebido',
        // Locally marked without linkedAdaflowId
        declarationState: 'marcado_localmente',
        lastObservedAt: '2024-02-23T12:00:00Z',
        manualDeclaredAt: '2024-02-23T12:00:00Z',
      },
    ];

    await testDb.payments.bulkPut(payments);

    // Save stale audit containing notes Nº 80 (1660681), Nº 79 (5216), Nº 63 (1684890), Nº 7 (1152327)
    await saveLastReconciliationAudit({
      timestamp: new Date().toISOString(),
      declarationsFound: 4,
      matchedCount: 2,
      updatedCount: 2,
      alreadyDeclaredCount: 0,
      unmatchedCount: 2,
      details: [
        {
          asaasPaymentId: '',
          paymentReferenceId: '',
          nfseNumber: 'Nº 80',
          adaflowNfseId: 138088,
          takerName: 'Agentic Dream',
          date: '19/03/2026',
          amountCents: 1660681,
          description: 'Software development services',
          status: 'not_found',
          requiresManualAction: true,
        },
        {
          asaasPaymentId: '',
          paymentReferenceId: '',
          nfseNumber: 'Nº 79',
          adaflowNfseId: 138085,
          takerName: 'Avanto LLC',
          date: '19/03/2026',
          amountCents: 5216,
          description: 'Software development services',
          status: 'not_found',
          requiresManualAction: true,
        },
        {
          asaasPaymentId: '2211240',
          paymentReferenceId: '2211240',
          provider: 'husky',
          nfseNumber: 'Nº 63',
          adaflowNfseId: 130063,
          takerName: 'Agentic Dream',
          date: '28/11/2025',
          amountCents: 1684890,
          description: 'Software development services',
          status: 'already_declared',
          requiresManualAction: false,
        },
        {
          asaasPaymentId: '913944',
          paymentReferenceId: '913944',
          provider: 'husky',
          nfseNumber: 'Nº 7',
          adaflowNfseId: 58391,
          takerName: 'Seedfy Ecosystem SL',
          date: '23/02/2024',
          amountCents: 1152327,
          description: 'Software development services',
          status: 'already_declared',
          requiresManualAction: false,
        },
      ],
    });

    const healed = await healStaleReconciliationFromAudit(testDb);
    expect(healed).toBe(true);

    // 1. Wrong user_approved_suggestion link on husky_913944 is unlinked
    const p913944 = await testDb.payments.get(['husky', 'husky_913944']);
    expect(p913944?.declarationState).toBe('nao_declarado');
    expect(p913944?.linkedAdaflowId).toBeUndefined();
    expect(p913944?.linkedNfseNumber).toBeUndefined();

    // 2. Nº 80 (1660681) -> husky_2211240 (1660681)
    const p2211240 = await testDb.payments.get(['husky', 'husky_2211240']);
    expect(p2211240?.declarationState).toBe('marcado_localmente');
    expect(p2211240?.linkedAdaflowId).toBe(138088);
    expect(p2211240?.linkedNfseNumber).toBe('Nº 80');

    // Nº 79 (5216) -> husky_2229015 (5216)
    const p2229015 = await testDb.payments.get(['husky', 'husky_2229015']);
    expect(p2229015?.declarationState).toBe('marcado_localmente');
    expect(p2229015?.linkedAdaflowId).toBe(138085);
    expect(p2229015?.linkedNfseNumber).toBe('Nº 79');

    // Nº 7 (1152327) -> husky_1019231 (1152327)
    const p1019231 = await testDb.payments.get(['husky', 'husky_1019231']);
    expect(p1019231?.declarationState).toBe('marcado_localmente');
    expect(p1019231?.linkedAdaflowId).toBe(58391);
    expect(p1019231?.linkedNfseNumber).toBe('Nº 7');

    // 3. Pending Husky payments remain nao_declarado (not stolen by fuzzy match on Nº 63)
    const p2266484 = await testDb.payments.get(['husky', 'husky_2266484']);
    expect(p2266484?.declarationState).toBe('nao_declarado');
    expect(p2266484?.linkedAdaflowId).toBeUndefined();

    const p2238330 = await testDb.payments.get(['husky', 'husky_2238330']);
    expect(p2238330?.declarationState).toBe('nao_declarado');
    expect(p2238330?.linkedAdaflowId).toBeUndefined();
  });
});
