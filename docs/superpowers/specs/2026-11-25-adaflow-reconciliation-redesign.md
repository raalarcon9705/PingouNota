# Design Spec: Adaflow & Asaas Reconciliation Redesign (PingouNota)

**Date:** 2026-11-25  
**Status:** Approved  
**Author:** PingouNota Engineering  

---

## 1. Executive Summary & Problem Statement

### 1.1 Context
In PingouNota, users emit and audit tax invoices (NFSe) in Adaflow corresponding to payments received in Asaas.
Previously, reconciliation attempted strict 1:1 matching solely by extracting an Asaas payment ID from the Adaflow invoice description (`referente à cobrança Asaas nº {id}`).

### 1.2 Identified Problems
1. **Discrepancies and Unmatched Notes:** Notes lacking an explicit Asaas ID in the description or with slight formatting variances fail to reconcile automatically, creating orphaned declarations.
2. **Missing Asaas Data in Local DB:** When an Adaflow note refers to an older or specific Asaas payment that was not fetched during initial browser scanning (e.g. beyond initial page limits), the note is marked as missing without recourse.
3. **Lack of Intuitive Reconciliation UX:** The sidepanel previously lacked a dedicated, side-by-side matching screen. Users had no simple mechanism to see proposed pairings, verify discrepancies, or manually associate a note with an Asaas payment in 1 click.

### 1.3 Goals
* Introduce a multi-tier matching engine (Exact ID match -> Smart Fuzzy Scoring -> Manual Picker).
* Provide on-demand Asaas payment fetching when an ID is referenced but absent from local IndexedDB.
* Build a dedicated **"Conciliação"** tab in the sidepanel adhering to Apple Human Interface Guidelines (HIG), featuring a side-by-side suggestion review card with 1-click approvals, conflict detection, and unlinking capability.

---

## 2. Architecture & Data Model

### 2.1 Multi-Tier Matching Engine (`adaflow-matching-engine.ts`)

Every Adaflow invoice declaration $D$ is evaluated against candidate unlinked Asaas payments $P$ using a 3-tier algorithm:

```
┌─────────────────────────────────────────────────────────────┐
│                       Adaflow Invoice                       │
└──────────────────────────────┬──────────────────────────────┘
                               │
                [Tier 1: Exact ID Extraction]
                               │
            ┌──────────────────┴──────────────────┐
        Found in DB?                          Not found?
            │                                     │
           YES: [Exact Match 100%]                │
           (Auto-mark Declarado)                  │
                                                  ▼
                                      [Tier 2: Fuzzy Scoring Engine]
                                      • Amount match (±R$ 0):      +50 pts
                                      • Date proximity (0-7 days): +10 to +30 pts
                                      • Name similarity (Dice):    +20 pts
                                      • CPF / CNPJ match:          +40 pts
                                                  │
                                      ┌───────────┴───────────┐
                                 Score ≥ 70 pts           Score < 70 pts
                                      │                       │
                                      ▼                       ▼
                              [Tier 2: Sugestão]       [Tier 3: Pendente]
                            (User 1-Click Approval)  (Manual Search / Picker)
```

#### Scoring Rules
| Criteria | Condition | Points |
|---|---|---|
| **Amount (`amountCents`)** | Exact match (`$D.amountCents === P.amountCents$`) | +50 |
| **Date Proximity** | Same day (`diffDays === 0`) | +30 |
| | Within 1 to 3 days (`abs(diffDays) <= 3`) | +20 |
| | Within 4 to 7 days (`abs(diffDays) <= 7`) | +10 |
| **Payer / Taker Name** | Dice token similarity score $\ge 0.70$ | +20 |
| **Document (CPF/CNPJ)** | Normalized digits match | +40 |

* **Threshold:** Candidates with a composite score $\ge 70$ points are proposed under **"Sugestões para Aprovação"**.
* **Tie-breaking / Conflicts:** If multiple payments achieve $\ge 70$ points, the candidate with the highest score is primary. If two Adaflow notes claim the same payment, both are flagged with a conflict warning (`⚠️ Conflito`).

### 2.2 On-Demand Asaas Payment Resolution
When an Adaflow invoice description yields a valid Asaas payment ID (e.g. `932162415`), but `db.payments.where('sourcePaymentId').equals(id)` returns null:
* PingouNota triggers an on-demand authenticated fetch to `/paymentList/loadTableContent?id={id}` or `/payment/show/{id}`.
* The fetched HTML is parsed using `extractAsaasRowPaymentId`, stored into `db.payments`, and immediately reconciled with the invoice.

### 2.3 Database Schema Extensions (`Dexie: PingouNotaDB`)
In `db.payments`, payments linked to an Adaflow note store audit properties:
```ts
export interface PaymentAuditLink {
  linkedNfseNumber?: string;       // e.g. "Nº 78"
  linkedAdaflowId?: number;         // e.g. 134525
  reconciliationMethod: 'exact_id' | 'user_approved_suggestion' | 'manual_link';
  reconciledAt: string;            // ISO 8601
  matchScore?: number;             // e.g. 95
}
```

---

## 3. UI/UX Design (Apple HIG Compliance)

### 3.1 Primary Navigation
* Add **"Conciliação"** to the top navigation bar alongside *Pagamentos*, *Operações*, *Modelos*, and *Tomadores*.
* Display an active badge counter when actionable items exist: `Conciliação` `(3)`.

### 3.2 View Layout (`ReconciliationScreen.tsx`)
1. **Header & Quick KPIs:**
   * **Conciliados:** Green badge with count.
   * **Sugestões:** Amber badge with count.
   * **Pendentes:** Red badge with count.
   * Primary Action: **`Sincronizar Adaflow`** button with last audit timestamp (e.g. *"Auditado hoje às 10:15"*).
2. **Segmented Control:**
   * `[ Sugestões (N) ]` | `[ Pendentes (N) ]` | `[ Conciliados (N) ]`

### 3.3 Interactive Components

#### A. Suggestion Card (`SuggestionPairCard.tsx`)
Side-by-side card layout comparing the Adaflow invoice against the candidate Asaas payment:
* **Left Column (Adaflow NFSe):** Badge `NFSe Nº 78 • 17/10/2026`, Taker Name, Amount (R$ 7,90), Service description.
* **Center Pillar:** Match Score pill (e.g. `🎯 95% Match • Valor e Data idênticos`).
* **Right Column (Asaas Payment):** Badge `#932162415 • 17/10/2026`, Payer Name, Amount (R$ 7,90).
* **Card Footer Actions:**
  * Primary Button: `Aprovar União` (Green Apple-style tinted button with check icon).
  * Secondary Button: `Escolher Outro` (Opens manual search).
* **Batch Action:** Header button `Aprovar Todas as Sugestões (N)`.

#### B. Pending / Manual Card (`UnmatchedNoteCard.tsx`)
For invoices without high-confidence suggestions:
* Shows invoice metadata and reason (e.g. *"Cobrança não identificada"*).
* If an Asaas ID was detected in description but absent locally:
  * Primary Button: `🔍 Buscar cobro #932162415 no Asaas`.
* Autocomplete combobox: `Vincular a cobro de Asaas...` filtering unlinked payments in real time.

#### C. Confirmed Card (`ReconciledPairRow.tsx`)
* List of confirmed pairings with green checkmark.
* Action: `Desvincular` button (reverts payment to `nao_declarado` and returns invoice to `Pendentes`).

---

## 4. Conflict Resolution & Edge Cases

1. **Payment Claim Collision:**
   * If Note A and Note B both suggest Payment X: both cards display `⚠️ Cobrança disputada por mais de uma nota`.
   * When Note A is approved with Payment X, Note B's candidate pool is immediately recomputed. Payment X is removed from candidate lists.
2. **Double Declaration Prevention:**
   * Approvals run inside Dexie atomic transactions (`db.transaction('rw', db.payments, ...)`).
   * Verifies payment is not already in `marcado_localmente` or linked to another NFSe before committing.
3. **Authentication Failure on On-Demand Fetch:**
   * If Asaas session expired during on-demand fetch: display non-modal inline callout:
     *"Sessão do Asaas expirada ou desconectada. Abra a aba do Asaas para reautenticar."*

---

## 5. Testing & Verification Plan

### 5.1 Unit Tests
* `tests/services/adaflow-matching-engine.test.ts`:
  * Exact match (score 100, Tier 1).
  * Fuzzy scoring: exact amount + 2 days diff + matching name -> score $\ge 90$.
  * Fuzzy scoring: exact amount + 15 days diff + completely different name -> score $< 70$ (reject).
  * Conflict resolution: approving a disputed payment automatically invalidates competing suggestion.
  * Unlink functionality: reverts payment state and removes link metadata.

### 5.2 UI Component Tests
* `tests/ui/reconciliation-screen.test.tsx`:
  * Segmented control tab switching (`Sugestões`, `Pendentes`, `Conciliados`).
  * Suggestion approval: click `Aprovar União` triggers Dexie update and updates UI lists reactively.
  * Batch approval: `Aprovar Todas` processes all suggestions and clears suggestions tab.
  * Manual picker: selecting a payment from combobox links it correctly.
  * Accessibility: full keyboard navigation and ARIA labels on all pairing actions.
