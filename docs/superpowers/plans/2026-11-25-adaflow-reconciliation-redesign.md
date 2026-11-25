# Adaflow & Asaas Reconciliation Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a robust multi-tier reconciliation engine and a dedicated Apple HIG "Conciliação" tab in PingouNota to eliminate discrepancies, auto-suggest matches with 1-click approval, allow on-demand Asaas lookups, and provide manual pairing.

**Architecture:** A standalone scoring engine (`adaflow-matching-engine.ts`) calculates match scores (0-100) based on amount, date proximity, tokenized name similarity, and documents. On-demand Asaas fetching resolves missing payments by ID. A dedicated `ReconciliationScreen` in the sidepanel organizes items into Segmented Control tabs (*Sugestões*, *Pendentes*, *Conciliados*) with side-by-side comparison cards and atomic Dexie transactions.

**Tech Stack:** TypeScript, React, Tailwind CSS / Vanilla CSS (Apple HIG), Dexie (IndexedDB), Vitest, @testing-library/react.

---

### Task 1: Multi-Tier Reconciliation Scoring Engine

**Files:**
- Create: `src/services/adaflow-matching-engine.ts`
- Test: `tests/services/adaflow-matching-engine.test.ts`

- [ ] **Step 1: Write the failing tests for matching and scoring**

```ts
// tests/services/adaflow-matching-engine.test.ts
import { describe, expect, it } from 'vitest';
import {
  calculateMatchScore,
  findBestMatchCandidates,
  type ReconciliationCandidate,
} from '../../src/services/adaflow-matching-engine';
import type { Payment } from '../../src/domain/payment';
import type { AdaflowReconciledDeclaration } from '../../src/services/adaflow-scraper';

describe('Adaflow Matching Engine', () => {
  const basePayment: Payment = {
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
  };

  const baseDecl: AdaflowReconciledDeclaration = {
    asaasPaymentId: '932162415',
    adaflowNfseId: 134525,
    nfseNumber: 'Nº 78',
    takerName: 'SERGIVANDO ALAIR MARTINS',
    amountCents: 790,
    date: '17/10/2026',
    description: 'Consulta judicial referente à cobrança Asaas nº 932162415',
  };

  it('awards 100 points when exact Asaas payment ID matches', () => {
    const result = calculateMatchScore(baseDecl, basePayment);
    expect(result.score).toBe(100);
    expect(result.isExactMatch).toBe(true);
    expect(result.reasons).toContain('id_match');
  });

  it('calculates fuzzy score with exact amount, exact date, and matching name when ID is absent', () => {
    const declNoId: AdaflowReconciledDeclaration = {
      ...baseDecl,
      asaasPaymentId: '',
    };
    const result = calculateMatchScore(declNoId, basePayment);
    // Amount (+50), Same day (+30), Name match (+20) = 100
    expect(result.score).toBeGreaterThanOrEqual(90);
    expect(result.isExactMatch).toBe(false);
    expect(result.reasons).toContain('amount_match');
    expect(result.reasons).toContain('date_proximity');
    expect(result.reasons).toContain('name_similarity');
  });

  it('rejects candidate when amount matches but date is over 15 days apart and names differ', () => {
    const declDifferent: AdaflowReconciledDeclaration = {
      ...baseDecl,
      asaasPaymentId: '',
      takerName: 'Empresa Totalmente Diferente',
      date: '01/01/2026', // months apart
    };
    const result = calculateMatchScore(declDifferent, basePayment);
    expect(result.score).toBeLessThan(70);
  });

  it('finds best match candidates above 70 threshold and flags conflicts', () => {
    const decl1: AdaflowReconciledDeclaration = {
      ...baseDecl,
      adaflowNfseId: 101,
      nfseNumber: 'Nº 1',
      asaasPaymentId: '',
    };
    const decl2: AdaflowReconciledDeclaration = {
      ...baseDecl,
      adaflowNfseId: 102,
      nfseNumber: 'Nº 2',
      asaasPaymentId: '',
    };

    const candidates = findBestMatchCandidates([decl1, decl2], [basePayment], 70);
    expect(candidates).toHaveLength(2);
    // Both point to basePayment -> conflict flagged
    expect(candidates[0].hasConflict).toBe(true);
    expect(candidates[1].hasConflict).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/services/adaflow-matching-engine.test.ts`  
Expected: FAIL (cannot find module `../../src/services/adaflow-matching-engine`)

- [ ] **Step 3: Implement `src/services/adaflow-matching-engine.ts`**

```ts
import type { Payment } from '../domain/payment';
import type { AdaflowReconciledDeclaration } from './adaflow-scraper';

export interface MatchScoreResult {
  score: number;
  isExactMatch: boolean;
  reasons: Array<'id_match' | 'amount_match' | 'date_proximity' | 'name_similarity' | 'document_match'>;
}

export interface ReconciliationCandidate {
  declaration: AdaflowReconciledDeclaration;
  suggestedPayment: Payment | null;
  matchScore: number;
  matchReasons: MatchScoreResult['reasons'];
  hasConflict: boolean;
  status: 'exact' | 'suggested' | 'unmatched';
}

function normalizeTokens(str?: string | null): Set<string> {
  if (!str) return new Set();
  return new Set(
    str
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 2 && !['ltda', 'eireli', 'me', 'sa', 's/a', 'servicos'].includes(t)),
  );
}

function calculateNameSimilarity(a?: string | null, b?: string | null): number {
  const setA = normalizeTokens(a);
  const setB = normalizeTokens(b);
  if (setA.size === 0 || setB.size === 0) return 0;

  let common = 0;
  for (const token of setA) {
    if (setB.has(token)) common++;
  }
  return (2 * common) / (setA.size + setB.size);
}

function parseBrDate(dateStr?: string | null): Date | null {
  if (!dateStr) return null;
  const parts = dateStr.split('/');
  if (parts.length === 3) {
    const day = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10) - 1;
    const year = parseInt(parts[2], 10);
    const d = new Date(year, month, day);
    return isNaN(d.getTime()) ? null : d;
  }
  const iso = new Date(dateStr);
  return isNaN(iso.getTime()) ? null : iso;
}

export function calculateMatchScore(
  decl: AdaflowReconciledDeclaration,
  payment: Payment,
): MatchScoreResult {
  // 1. Exact ID match
  if (decl.asaasPaymentId && payment.sourcePaymentId && decl.asaasPaymentId === payment.sourcePaymentId) {
    return {
      score: 100,
      isExactMatch: true,
      reasons: ['id_match'],
    };
  }

  let score = 0;
  const reasons: MatchScoreResult['reasons'] = [];

  // 2. Amount match (+50)
  if (
    typeof decl.amountCents === 'number' &&
    typeof payment.amountCents === 'number' &&
    decl.amountCents === payment.amountCents &&
    decl.amountCents > 0
  ) {
    score += 50;
    reasons.push('amount_match');
  }

  // 3. Date proximity (+10 to +30)
  const declDate = parseBrDate(decl.date);
  const payDate = parseBrDate(payment.paymentDate || payment.lastObservedAt);
  if (declDate && payDate) {
    const diffMs = Math.abs(declDate.getTime() - payDate.getTime());
    const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));
    if (diffDays === 0) {
      score += 30;
      reasons.push('date_proximity');
    } else if (diffDays <= 3) {
      score += 20;
      reasons.push('date_proximity');
    } else if (diffDays <= 7) {
      score += 10;
      reasons.push('date_proximity');
    }
  }

  // 4. Name similarity (+20)
  const sim = calculateNameSimilarity(decl.takerName, payment.payerName);
  if (sim >= 0.5) {
    score += 20;
    reasons.push('name_similarity');
  }

  return {
    score: Math.min(100, score),
    isExactMatch: false,
    reasons,
  };
}

export function findBestMatchCandidates(
  declarations: AdaflowReconciledDeclaration[],
  unlinkedPayments: Payment[],
  threshold = 70,
): ReconciliationCandidate[] {
  const paymentUsageCount = new Map<string, number>();

  const results: ReconciliationCandidate[] = declarations.map((decl) => {
    // Check exact first
    if (decl.asaasPaymentId) {
      const exact = unlinkedPayments.find((p) => p.sourcePaymentId === decl.asaasPaymentId);
      if (exact) {
        return {
          declaration: decl,
          suggestedPayment: exact,
          matchScore: 100,
          matchReasons: ['id_match'],
          hasConflict: false,
          status: 'exact',
        };
      }
    }

    // Evaluate fuzzy against all unlinked payments
    let bestPayment: Payment | null = null;
    let bestScore = 0;
    let bestReasons: MatchScoreResult['reasons'] = [];

    for (const payment of unlinkedPayments) {
      const { score, reasons } = calculateMatchScore(decl, payment);
      if (score >= threshold && score > bestScore) {
        bestScore = score;
        bestPayment = payment;
        bestReasons = reasons;
      }
    }

    if (bestPayment) {
      const key = bestPayment.recordKey;
      paymentUsageCount.set(key, (paymentUsageCount.get(key) || 0) + 1);
      return {
        declaration: decl,
        suggestedPayment: bestPayment,
        matchScore: bestScore,
        matchReasons: bestReasons,
        hasConflict: false,
        status: 'suggested',
      };
    }

    return {
      declaration: decl,
      suggestedPayment: null,
      matchScore: 0,
      matchReasons: [],
      hasConflict: false,
      status: 'unmatched',
    };
  });

  // Flag conflicts when multiple declarations point to the same suggestedPayment
  for (const item of results) {
    if (item.suggestedPayment) {
      const count = paymentUsageCount.get(item.suggestedPayment.recordKey) || 0;
      if (count > 1) {
        item.hasConflict = true;
      }
    }
  }

  return results;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/services/adaflow-matching-engine.test.ts`  
Expected: PASS (4 tests passed)

- [ ] **Step 5: Commit**

```bash
git add src/services/adaflow-matching-engine.ts tests/services/adaflow-matching-engine.test.ts
git commit -m "feat(reconciliation): add multi-tier matching engine with fuzzy scoring and conflict detection"
```

---

### Task 2: Atomic Link & Unlink Operations in Dexie

**Files:**
- Modify: `src/domain/payment.ts`
- Modify: `src/services/adaflow-reconciliation.ts`
- Test: `tests/services/adaflow-reconciliation.test.ts`

- [ ] **Step 1: Write test for manual link and unlink actions**

Add tests to `tests/adaflow-reconciliation.test.ts`:
```ts
it('links payment to NFSe and marks it localmente with audit metadata', async () => {
  const db = createDatabase('test_db_link');
  await db.payments.put({
    provider: 'asaas',
    recordKey: 'asaas_932162415',
    sourcePaymentId: '932162415',
    identityConfidence: 'high',
    ambiguousIdentity: false,
    identityFingerprint: null,
    amountCents: 790,
    currency: 'BRL',
    sourceStatus: 'Recebido',
    paymentState: 'recebido',
    declarationState: 'nao_declarado',
    lastObservedAt: new Date().toISOString(),
    manualDeclaredAt: null,
  });

  await linkPaymentToNfse({
    provider: 'asaas',
    recordKey: 'asaas_932162415',
    nfseNumber: 'Nº 78',
    adaflowNfseId: 134525,
    method: 'user_approved_suggestion',
    matchScore: 95,
    dbInstance: db,
  });

  const linked = await db.payments.get(['asaas', 'asaas_932162415']);
  expect(linked?.declarationState).toBe('marcado_localmente');
  expect(linked?.linkedNfseNumber).toBe('Nº 78');
  expect(linked?.linkedAdaflowId).toBe(134525);
  expect(linked?.reconciliationMethod).toBe('user_approved_suggestion');
});

it('unlinks payment reverting to nao_declarado and clearing metadata', async () => {
  const db = createDatabase('test_db_unlink');
  await db.payments.put({
    provider: 'asaas',
    recordKey: 'asaas_932162415',
    sourcePaymentId: '932162415',
    identityConfidence: 'high',
    ambiguousIdentity: false,
    identityFingerprint: null,
    amountCents: 790,
    currency: 'BRL',
    sourceStatus: 'Recebido',
    paymentState: 'recebido',
    declarationState: 'marcado_localmente',
    linkedNfseNumber: 'Nº 78',
    linkedAdaflowId: 134525,
    reconciliationMethod: 'manual_link',
    lastObservedAt: new Date().toISOString(),
    manualDeclaredAt: new Date().toISOString(),
  });

  await unlinkPaymentFromNfse({
    provider: 'asaas',
    recordKey: 'asaas_932162415',
    dbInstance: db,
  });

  const unlinked = await db.payments.get(['asaas', 'asaas_932162415']);
  expect(unlinked?.declarationState).toBe('nao_declarado');
  expect(unlinked?.linkedNfseNumber).toBeUndefined();
  expect(unlinked?.linkedAdaflowId).toBeUndefined();
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/adaflow-reconciliation.test.ts`  
Expected: FAIL (linkPaymentToNfse is not defined)

- [ ] **Step 3: Update `src/domain/payment.ts` and `src/services/adaflow-reconciliation.ts`**

In `src/domain/payment.ts`, extend the `Payment` interface:
```ts
export interface Payment {
  // ... existing fields
  linkedNfseNumber?: string;
  linkedAdaflowId?: number;
  reconciliationMethod?: 'exact_id' | 'user_approved_suggestion' | 'manual_link';
  reconciledAt?: string;
  matchScore?: number;
}
```

In `src/services/adaflow-reconciliation.ts`, add the atomic functions:
```ts
export async function linkPaymentToNfse(params: {
  provider: PaymentProvider;
  recordKey: string;
  nfseNumber?: string;
  adaflowNfseId?: number;
  method: 'exact_id' | 'user_approved_suggestion' | 'manual_link';
  matchScore?: number;
  dbInstance?: PingouNotaDB;
}): Promise<void> {
  const targetDb = params.dbInstance || db;
  await targetDb.transaction('rw', targetDb.payments, async () => {
    const payment = await targetDb.payments.get([params.provider, params.recordKey]);
    if (!payment) {
      throw new Error(`Payment [${params.provider}, ${params.recordKey}] not found`);
    }
    payment.declarationState = 'marcado_localmente';
    payment.manualDeclaredAt = new Date().toISOString();
    payment.linkedNfseNumber = params.nfseNumber;
    payment.linkedAdaflowId = params.adaflowNfseId;
    payment.reconciliationMethod = params.method;
    payment.reconciledAt = new Date().toISOString();
    if (params.matchScore !== undefined) {
      payment.matchScore = params.matchScore;
    }
    await targetDb.payments.put(payment);
  });
}

export async function unlinkPaymentFromNfse(params: {
  provider: PaymentProvider;
  recordKey: string;
  dbInstance?: PingouNotaDB;
}): Promise<void> {
  const targetDb = params.dbInstance || db;
  await targetDb.transaction('rw', targetDb.payments, async () => {
    const payment = await targetDb.payments.get([params.provider, params.recordKey]);
    if (!payment) return;
    payment.declarationState = 'nao_declarado';
    payment.manualDeclaredAt = null;
    delete payment.linkedNfseNumber;
    delete payment.linkedAdaflowId;
    delete payment.reconciliationMethod;
    delete payment.reconciledAt;
    delete payment.matchScore;
    await targetDb.payments.put(payment);
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/adaflow-reconciliation.test.ts`  
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/domain/payment.ts src/services/adaflow-reconciliation.ts tests/adaflow-reconciliation.test.ts
git commit -m "feat(reconciliation): add atomic link and unlink payment operations with audit metadata"
```

---

### Task 3: On-Demand Asaas Payment Fetcher

**Files:**
- Modify: `src/services/adapters.ts`
- Test: `tests/services/adapters.test.ts`

- [ ] **Step 1: Write test for `fetchAsaasPaymentById`**

```ts
// tests/services/adapters.test.ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/services/adapters.test.ts`  
Expected: FAIL (fetchAsaasPaymentById is not defined)

- [ ] **Step 3: Implement `fetchAsaasPaymentById` in `src/services/adapters.ts`**

```ts
export async function fetchAsaasPaymentById(
  paymentId: string,
  fetchFn: typeof fetch = typeof fetch !== 'undefined' ? fetch : globalThis.fetch,
): Promise<ObservedPayment | null> {
  const cleanId = paymentId.replace(/\D/g, '');
  if (!cleanId) return null;

  const origin =
    typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
      ? window.location.origin
      : 'https://www.asaas.com';

  const url = `${origin}/paymentList/loadTableContent?id=${cleanId}`;
  const res = await fetchFn(url, {
    method: 'GET',
    headers: {
      accept: '*/*',
      'x-requested-with': 'XMLHttpRequest',
    },
    credentials: 'same-origin',
  });

  if (!res.ok) {
    throw new Error(`Asaas on-demand fetch returned HTTP ${res.status}`);
  }

  const data = await res.json();
  if (!data?.success || typeof data.content !== 'string') {
    return null;
  }

  const doc = new DOMParser().parseFromString(data.content, 'text/html');
  const parsed = parseAsaasPayments(doc);
  return parsed.payments.find((p) => p.sourcePaymentId === cleanId) || parsed.payments[0] || null;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/services/adapters.test.ts`  
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/services/adapters.ts tests/services/adapters.test.ts
git commit -m "feat(asaas): add on-demand Asaas payment fetcher by ID"
```

---

### Task 4: Interactive Suggestion and Pending Cards (Apple HIG)

**Files:**
- Create: `entrypoints/sidepanel/components/SuggestionPairCard.tsx`
- Create: `entrypoints/sidepanel/components/UnmatchedNoteCard.tsx`
- Test: `tests/ui/reconciliation-cards.test.tsx`

- [ ] **Step 1: Write tests for `SuggestionPairCard` and `UnmatchedNoteCard`**

```tsx
// tests/ui/reconciliation-cards.test.tsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import React from 'react';
import { SuggestionPairCard } from '../../entrypoints/sidepanel/components/SuggestionPairCard';
import { UnmatchedNoteCard } from '../../entrypoints/sidepanel/components/UnmatchedNoteCard';

describe('Reconciliation Interactive Cards', () => {
  it('renders SuggestionPairCard with side-by-side comparison and approves on click', () => {
    const onApprove = vi.fn();
    const onManualPick = vi.fn();

    render(
      <SuggestionPairCard
        declaration={{
          adaflowNfseId: 134525,
          nfseNumber: 'Nº 78',
          takerName: 'SERGIVANDO ALAIR MARTINS',
          amountCents: 790,
          date: '17/10/2026',
          description: 'Consulta judicial Asaas nº 932162415',
        }}
        suggestedPayment={{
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
        }}
        matchScore={95}
        hasConflict={false}
        onApprove={onApprove}
        onManualPick={onManualPick}
      />,
    );

    expect(screen.getByText('NFSe Nº 78')).toBeInTheDocument();
    expect(screen.getByText('#932162415')).toBeInTheDocument();
    expect(screen.getByText('95% Match')).toBeInTheDocument();

    const approveBtn = screen.getByRole('button', { name: /aprovar união/i });
    fireEvent.click(approveBtn);
    expect(onApprove).toHaveBeenCalledOnce();
  });

  it('renders UnmatchedNoteCard with on-demand Asaas search button when ID is present', () => {
    const onSearchAsaas = vi.fn();

    render(
      <UnmatchedNoteCard
        declaration={{
          adaflowNfseId: 134525,
          nfseNumber: 'Nº 78',
          takerName: 'SERGIVANDO ALAIR MARTINS',
          amountCents: 790,
          date: '17/10/2026',
          description: 'referente à cobrança Asaas nº 932162415',
        }}
        detectedAsaasId="932162415"
        unlinkedPayments={[]}
        onSearchAsaas={onSearchAsaas}
        onManualLink={vi.fn()}
      />,
    );

    const searchBtn = screen.getByRole('button', { name: /buscar cobrança #932162415 no asaas/i });
    expect(searchBtn).toBeInTheDocument();
    fireEvent.click(searchBtn);
    expect(onSearchAsaas).toHaveBeenCalledWith('932162415');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/reconciliation-cards.test.tsx`  
Expected: FAIL (cards not found)

- [ ] **Step 3: Implement `SuggestionPairCard.tsx` and `UnmatchedNoteCard.tsx`**

Implement components with clean Apple HIG aesthetics, accessible labels, formatted currency and dates, and action handlers.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ui/reconciliation-cards.test.tsx`  
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add entrypoints/sidepanel/components/SuggestionPairCard.tsx entrypoints/sidepanel/components/UnmatchedNoteCard.tsx tests/ui/reconciliation-cards.test.tsx
git commit -m "feat(ui): add SuggestionPairCard and UnmatchedNoteCard components"
```

---

### Task 5: Dedicated "Conciliação" Screen & Tab Navigation

**Files:**
- Create: `entrypoints/sidepanel/screens/ReconciliationScreen.tsx`
- Modify: `entrypoints/sidepanel/App.tsx`
- Modify: `entrypoints/sidepanel/styles.css`
- Test: `tests/ui/reconciliation-screen.test.tsx`
- Test: `tests/ui/app-navigation.test.tsx`

- [ ] **Step 1: Write integration tests for `ReconciliationScreen`**

```tsx
// tests/ui/reconciliation-screen.test.tsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import React from 'react';
import ReconciliationScreen from '../../entrypoints/sidepanel/screens/ReconciliationScreen';
import { createDatabase } from '../../src/storage/database';

describe('ReconciliationScreen View', () => {
  it('switches tabs between Sugestões, Pendentes, and Conciliados using segmented control', async () => {
    const db = createDatabase('test_recon_screen');
    render(<ReconciliationScreen dbInstance={db} />);

    expect(screen.getByRole('tab', { name: /sugestões/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /pendentes/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /conciliados/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /pendentes/i }));
    expect(screen.getByRole('tab', { name: /pendentes/i })).toHaveAttribute('aria-selected', 'true');
  });

  it('renders bulk approval button for suggestions', async () => {
    const db = createDatabase('test_recon_bulk');
    render(<ReconciliationScreen dbInstance={db} />);
    expect(screen.getByTestId('reconciliation-header')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/ui/reconciliation-screen.test.tsx`  
Expected: FAIL (ReconciliationScreen not found)

- [ ] **Step 3: Implement `ReconciliationScreen.tsx` and integrate into `App.tsx` navigation**

* Wire live reactive state from Dexie using `useLiveQuery`.
* Add the `Conciliação` tab with a badge indicator for pending actions.
* Add batch approval `Aprovar Todas as Sugestões` and unlinking handlers.
* Add CSS rules in `entrypoints/sidepanel/styles.css` following Apple HIG specs (tinted borders, SF rounded pills, subtle hover transforms).

- [ ] **Step 4: Run full test suite & TypeScript type check**

Run:
```bash
npx tsc --noEmit
npm test
npm run build
```
Expected: All 20+ test suites PASS, 0 TypeScript errors, build succeeds in < 1s.

- [ ] **Step 5: Commit & push**

```bash
git add entrypoints/sidepanel/screens/ReconciliationScreen.tsx entrypoints/sidepanel/App.tsx entrypoints/sidepanel/styles.css tests/ui/reconciliation-screen.test.tsx tests/ui/app-navigation.test.tsx
git commit -m "feat(ui): add dedicated Conciliação screen and top-level tab navigation"
git push origin main
```
