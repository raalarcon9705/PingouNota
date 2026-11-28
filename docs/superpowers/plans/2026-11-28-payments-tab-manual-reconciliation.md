# Manual Reconciliation Directly from Payments Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable users to reconcile and rectify payments and NFSe notes directly within the Payments (`Pagamentos`) screen, including inline binding in `ReconciliationCard`, selection bar linking via `LinkNfseDialog`, linked NFSe badges on `PaymentRow`, and parser validation against truncated IDs.

**Architecture:** Extend `adaflow-parser` with strict minimum length checks ($\ge 7$ digits) to discard truncated IDs like `89...`. Enhance `ReconciliationCard` to accept available unlinked payments, on-demand Asaas search, and an inline link selector. Create `LinkNfseDialog` triggered from `PaymentsScreen` selection bar to attach payments to Adaflow notes or manual NFSe numbers atomically in Dexie. Expose linked NFSe badges with unlink capability on `PaymentRow`.

**Tech Stack:** React 19, TypeScript, Dexie.js (`db.payments`), WXT (Chrome MV3), Vitest, React Testing Library.

---

### Task 1: Parser Hardening Against Truncated & Invalid Asaas IDs (< 7 digits)

**Files:**
- Modify: `src/parsers/adaflow-parser.ts`
- Test: `tests/parsers/adaflow-parser.test.ts`

- [ ] **Step 1: Write the failing tests in `tests/parsers/adaflow-parser.test.ts`**
  - Test that strings like `"Cobrança Asaas nº 89..."` or `"Asaas #89"` return `null` instead of `"89"`.
  - Test that valid IDs (e.g. `"932162415"`, `"89155748"`) continue to extract cleanly.
- [ ] **Step 2: Run test to verify it fails**
  - Run: `npx vitest run tests/parsers/adaflow-parser.test.ts`
- [ ] **Step 3: Update `extractAsaasPaymentId` in `src/parsers/adaflow-parser.ts`**
  - Remove fallback returning `cleaned` when `cleaned.length < 7`.
  - Require minimum 7 digits for all candidate extractions.
- [ ] **Step 4: Run test to verify it passes**
  - Run: `npx vitest run tests/parsers/adaflow-parser.test.ts`
- [ ] **Step 5: Commit**
  - Run: `git commit -m "fix(parser): reject truncated and short Asaas payment IDs under 7 digits"`

---

### Task 2: Inline Reconciliation & On-Demand Search in `ReconciliationCard`

**Files:**
- Modify: `entrypoints/sidepanel/components/ReconciliationCard.tsx`
- Modify: `entrypoints/sidepanel/styles.css`
- Test: `tests/ui/reconciliation-card.test.tsx`

- [ ] **Step 1: Write the failing tests in `tests/ui/reconciliation-card.test.tsx`**
  - Test rendering `"Buscar cobrança #{id} no Asaas"` when `asaasPaymentId` is valid.
  - Test rendering combobox with unlinked payments and triggering `onLinkPaymentToNote`.
  - Test rendering `"Abrir na Conciliação"` and clicking it triggers `onNavigateReconciliation`.
- [ ] **Step 2: Run test to verify it fails**
  - Run: `npx vitest run tests/ui/reconciliation-card.test.tsx`
- [ ] **Step 3: Implement inline reconciliation UI in `ReconciliationCard.tsx` and styles in `styles.css`**
  - Add props `unlinkedPayments`, `onLinkPaymentToNote`, `onSearchAsaasPayment`, `onNavigateReconciliation`.
  - Add header button `"Abrir na Conciliação"`.
  - Add inline `<select>` and `"Vincular"` button for each unmatched item.
- [ ] **Step 4: Run test to verify it passes**
  - Run: `npx vitest run tests/ui/reconciliation-card.test.tsx`
- [ ] **Step 5: Commit**
  - Run: `git commit -m "feat(ui): add inline reconciliation and search to ReconciliationCard"`

---

### Task 3: `LinkNfseDialog` & Selection Bar Action in `PaymentsScreen`

**Files:**
- Create: `entrypoints/sidepanel/components/LinkNfseDialog.tsx`
- Modify: `entrypoints/sidepanel/screens/PaymentsScreen.tsx`
- Modify: `entrypoints/sidepanel/styles.css`
- Test: `tests/ui/link-nfse-dialog.test.tsx`
- Test: `tests/ui/payments-screen.test.tsx`

- [ ] **Step 1: Write the failing tests in `tests/ui/link-nfse-dialog.test.tsx`**
  - Test dialog render with selected payment summary.
  - Test selecting an Adaflow note and submitting link.
  - Test entering a manual NFSe number (e.g. `"Nº 67"`) and submitting link.
- [ ] **Step 2: Run test to verify it fails**
  - Run: `npx vitest run tests/ui/link-nfse-dialog.test.tsx`
- [ ] **Step 3: Implement `LinkNfseDialog.tsx`**
  - Component presenting Adaflow notes dropdown and manual NFSe text input, validating input, and calling `onConfirm`.
- [ ] **Step 4: Integrate `LinkNfseDialog` into `PaymentsScreen.tsx`**
  - Add `"Vincular a NFSe"` button to the selection bar.
  - Handle dialog state and call `onLinkPaymentToNote`.
- [ ] **Step 5: Run tests to verify they pass**
  - Run: `npx vitest run tests/ui/link-nfse-dialog.test.tsx tests/ui/payments-screen.test.tsx`
- [ ] **Step 6: Commit**
  - Run: `git commit -m "feat(ui): add LinkNfseDialog and selection bar action in PaymentsScreen"`

---

### Task 4: Linked NFSe Badge & Unlink Action in `PaymentRow`

**Files:**
- Modify: `entrypoints/sidepanel/components/PaymentRow.tsx`
- Modify: `entrypoints/sidepanel/screens/PaymentsScreen.tsx`
- Modify: `entrypoints/sidepanel/styles.css`
- Test: `tests/ui/payments-screen.test.tsx`

- [ ] **Step 1: Write failing tests in `tests/ui/payments-screen.test.tsx`**
  - Test that payments with `linkedNfseNumber` display the badge (e.g. `NFSe: Nº 67`).
  - Test that clicking `"Desvincular"` on a row calls `onUnlinkPayment`.
- [ ] **Step 2: Run test to verify it fails**
  - Run: `npx vitest run tests/ui/payments-screen.test.tsx`
- [ ] **Step 3: Implement badge and unlink button in `PaymentRow.tsx` & `PaymentsScreen.tsx`**
  - Add `onUnlinkPayment` prop.
  - Render `.badge-linked-nfse` and `.btn-unlink-row`.
- [ ] **Step 4: Run test to verify it passes**
  - Run: `npx vitest run tests/ui/payments-screen.test.tsx`
- [ ] **Step 5: Commit**
  - Run: `git commit -m "feat(ui): display linked NFSe badge and unlink action on PaymentRow"`

---

### Task 5: End-to-End Integration in `App.tsx` & Verification

**Files:**
- Modify: `entrypoints/sidepanel/App.tsx`
- Test: `tests/ui/app-navigation.test.tsx`

- [ ] **Step 1: Wire props in `App.tsx` to `PaymentsScreen`**
  - Pass `unlinkedPayments`, `onLinkPaymentToNote`, `onSearchAsaasPayment`, `onUnlinkPayment`, `onNavigateReconciliation`.
  - Connect atomic transactions via `linkPaymentToNfse` and `unlinkPaymentFromNfse`.
- [ ] **Step 2: Run full test suite & TypeScript check**
  - Run: `npx tsc --noEmit`
  - Run: `npm test`
  - Run: `npm run build`
- [ ] **Step 3: Commit**
  - Run: `git commit -m "feat(reconciliation): wire manual reconciliation in PaymentsScreen and App"`
