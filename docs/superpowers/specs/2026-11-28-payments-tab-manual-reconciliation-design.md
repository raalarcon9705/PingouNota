# Spec: Manual Reconciliation & Rectification Directly from Payments Screen

## 1. Context & Motivation
Users inspecting the **Pagamentos** tab observe the `ReconciliationCard` ("Última Conciliação Adaflow") warning that notes require manual attention (e.g. `Nota Nº 67 • 16/10/2026`). However, the existing UI only displayed a "Copiar ID/Descrição" button, forcing users to switch tabs or leaving them with no actionable path to reconcile payments directly. Furthermore, when Adaflow service descriptions truncate Asaas IDs (e.g., `Cobrança Asaas nº 89...`), the parser extracted invalid 2-digit IDs (`89`), triggering misleading "not found" audits.

This design introduces complete manual reconciliation and rectification workflows directly within the **Pagamentos** screen:
1. Inline resolution and on-demand search inside `ReconciliationCard`.
2. Selection bar action to link selected payments to an Adaflow NFSe or custom NFSe number.
3. Linked NFSe visibility on `PaymentRow` with 1-click unlink capability.
4. Parsing guard rejecting truncated/invalid Asaas payment IDs (< 7 digits).

---

## 2. Architecture & Component Structure

### A. Parser Hardening (`src/parsers/adaflow-parser.ts`)
- **Validation**: Enforce `cleaned.length >= 7` across all regex patterns in `extractAsaasPaymentId`.
- **Truncation Detection**: If matched text ends with ellipsis (`...`) and `cleaned.length < 7`, reject the candidate as `null` rather than extracting a partial fragment (e.g. `89`).
- **Effect**: Notes with truncated descriptions will be cataloged under manual inspection without false 2-digit IDs, allowing manual binding.

### B. Inline Reconciliation in `ReconciliationCard.tsx`
- **Props**:
  - `unlinkedPayments?: Payment[]`: List of available unlinked Asaas payments from Dexie.
  - `onLinkPaymentToNote?: (adaflowNfseId: number, nfseNumber: string | undefined, payment: Payment) => Promise<void>`: Callback triggering atomic Dexie link.
  - `onSearchAsaasPayment?: (asaasId: string) => Promise<void>`: Callback triggering `fetchAsaasPaymentById` and importing the record.
  - `onNavigateReconciliation?: () => void`: Shortcut to switch to the dedicated `Conciliação` tab.
- **Header Actions**:
  - Add primary pill button: `"Abrir na Conciliação"` in `audit-warning-header`.
- **Card Actions per Unmatched Note**:
  - If `note.asaasPaymentId` has $\ge 7$ digits: render `"Buscar cobrança #{id} no Asaas"` with loading state (`"Buscando..."`).
  - Combobox: `<select>` listing unlinked payments (`#ID - Pagador (R$ Valor)`).
  - Button: `"Vincular"` (disabled if no payment is selected or while linking).

### C. Selection Bar Action in `PaymentsScreen.tsx`
- **Selection Bar Integration**:
  - When payments are selected, add button `"Vincular a NFSe"`.
  - Opens `LinkNfseDialog` passing the selected payment(s) and available unlinked Adaflow notes.
- **Dialog (`LinkNfseDialog.tsx`)**:
  - Shows selected payment summary (Payer, Amount, Date, ID).
  - Choice of:
    1. Select from unlinked Adaflow declarations (dropdown or list showing NFSe number, date, taker, amount).
    2. Enter manual NFSe number (text input, e.g. `"Nº 67"` or `"1234"`).
  - Actions: `"Cancelar"` and `"Vincular"`.
  - On confirm: calls `linkPaymentToNfse` in Dexie and refreshes list.

### D. Linked NFSe Metadata on `PaymentRow.tsx`
- If `payment.linkedNfseNumber` is present:
  - Render an Apple HIG tag `.badge-linked-nfse` (e.g., `📄 NFSe Nº 67`).
  - Render inline secondary button `.btn-unlink-mini` or hover action `"Desvincular"`, invoking `unlinkPaymentFromNfse`.

---

## 3. Data Flow & State Management

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant PS as PaymentsScreen
    participant RC as ReconciliationCard
    participant LND as LinkNfseDialog
    participant AR as adaflow-reconciliation
    participant DB as Dexie DB

    alt Inline Link in ReconciliationCard
        User->>RC: Selects payment in dropdown & clicks "Vincular"
        RC->>AR: linkPaymentToNfse({ provider, recordKey, nfseNumber, adaflowNfseId, method: 'manual_link' })
        AR->>DB: Atomic Dexie transaction (put updated payment)
        DB-->>PS: liveQuery reactive update
    else Link from Payments List
        User->>PS: Selects payment checkbox & clicks "Vincular a NFSe"
        PS->>LND: Opens dialog with selected payment
        User->>LND: Chooses Adaflow note or types manual NFSe
        LND->>AR: linkPaymentToNfse(...)
        AR->>DB: Atomic Dexie transaction
        DB-->>PS: liveQuery reactive update
    else Unlink Rectification
        User->>PS: Clicks "Desvincular" on PaymentRow
        PS->>AR: unlinkPaymentFromNfse({ provider, recordKey })
        AR->>DB: Atomic Dexie transaction (clears linked metadata)
        DB-->>PS: liveQuery reactive update
    end
```

---

## 4. Error Handling & Edge Cases
1. **Network Failure on On-Demand Search**: Show inline error alert in `ReconciliationCard` if Asaas query fails.
2. **Missing Payment or Already Linked**: If payment was already linked in another tab, transaction safely validates state and updates Dexie.
3. **Invalid/Truncated ID**: Notes with descriptions like `Cobrança Asaas nº 89...` will not attempt auto-search for `"89"`; they present the manual combobox directly.

---

## 5. Verification & Testing
- Unit tests in `tests/parsers/adaflow-parser.test.ts`: verify truncation rejection (< 7 digits).
- Unit tests in `tests/ui/reconciliation-card.test.tsx`: verify inline combobox, on-demand search, and linking callbacks.
- Unit tests in `tests/ui/link-nfse-dialog.test.tsx`: test dialog render, selection, manual input, and submit.
- Integration tests in `tests/ui/payments-screen.test.tsx`: verify selection bar `"Vincular a NFSe"`, dialog launch, and badge display.
