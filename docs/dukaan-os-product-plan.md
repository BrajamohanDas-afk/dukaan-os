# Dukaan-OS --- Product Vision, Feature Roadmap & Technical Plan

> A voice-first operating system for small shops, starting with kirana
> stores.

**Project:** Dukaan-OS\
**Repository:** https://github.com/BrajamohanDas-afk/dukaan-os\
**Initial focus:** Kirana / neighbourhood retail shops\
**Core idea:** Let shopkeepers manage udhaar, inventory, sales and daily
operations using natural voice conversations, with a simple dashboard as
a companion.

------------------------------------------------------------------------

## 1. Product vision

Dukaan-OS should become a practical digital assistant for small shop
owners. A shopkeeper should be able to speak naturally in their
preferred language or mix of languages and ask the system to:

-   Record a customer's udhaar.
-   Record a repayment.
-   Check how much a customer owes.
-   Check product availability.
-   Add incoming stock.
-   Record a sale.
-   Understand the day's business.
-   Find customers with overdue balances.
-   Get reminders and useful suggestions.

The product should not feel like a complicated accounting application.
Voice should make common operations quick, while the dashboard should
make records easy to inspect, correct and manage.

### Product principles

1.  **Voice-first, not voice-only:** every important operation should
    also be available through the dashboard.
2.  **Correctness before convenience:** money and inventory changes must
    be validated.
3.  **The database is the source of truth:** AI responses must be
    grounded in actual records.
4.  **Confirm uncertain actions:** never silently guess important names,
    amounts, products or quantities.
5.  **Simple for shopkeepers:** use familiar language, local units and
    low-friction workflows.
6.  **Reliable records:** preserve transaction history and use
    reversals/corrections instead of silently rewriting financial
    history.
7.  **Build for one shop first:** design the data model so multiple
    shops and staff can be supported later.

------------------------------------------------------------------------

## 2. Current project baseline

The repository currently describes Dukaan-OS as a voice-first inventory
and udhaar ledger for kirana stores.

### Existing technology

-   **Runtime:** Node.js 24
-   **Language:** TypeScript
-   **Database:** SQLite using `node:sqlite`
-   **Speech-to-text:** Sarvam platform speech-to-text
-   **LLM / tool calling:** Sarvam chat completions with tool calling
-   **Text-to-speech:** Sarvam platform text-to-speech
-   **Frontend:** browser-based web UI in `public/index.html`
-   **Money representation:** integer paise rather than floating-point
    rupees

### Features already present

Based on the current repository review:

-   Push-to-talk audio capture in the web UI.
-   Speech-to-text processing.
-   LLM tool calling for business operations.
-   Text-to-speech responses.
-   Add a customer credit / udhaar entry.
-   Record customer repayments.
-   Query a customer's udhaar balance.
-   Query total outstanding udhaar.
-   Query product stock.
-   Deduct inventory after a sale.
-   Basic customer balances and stock display.
-   Recent transaction list.
-   SQLite persistence.
-   Basic product / price lookup.

### Existing design direction

The project already uses a useful separation between the conversational
layer and database operations. It also stores money in paise and follows
an append-oriented ledger direction. These are good foundations for a
shop-management system.

### Gaps to address in the current implementation

These are items to verify and implement; they should not be treated as
completed features:

-   The decisions documentation discusses correction support, but the
    reviewed agent implementation does not yet expose a correction tool.
-   There is no complete stock-in / purchase workflow in the reviewed
    agent tools.
-   Unknown customer names may be auto-created. The system should ask
    for confirmation before creating a new customer when a match is
    uncertain.
-   Unknown products may be created with zero price or stock. The system
    should confirm product details before creating them.
-   Stock validation should prevent accidental negative inventory, with
    an explicit override path for authorized users.
-   TTS appears to use a fixed `en-IN` language setting. Response
    language should follow the conversation or selected shop preference.
-   The current UI refreshes ledger data periodically. This is
    acceptable for an early prototype, but a more deliberate update
    strategy will be useful as the product grows.
-   There is not yet a complete billing, receipt, supplier, analytics,
    staff, WhatsApp, tax or backup workflow.

------------------------------------------------------------------------

## 3. Feature map

The following sections describe the proposed product scope. They are a
roadmap, not a claim that every feature is already implemented.

## 3.1 Khata / udhaar management

This should remain one of the core modules.

### Essential features

-   Create and manage customer records.
-   Record credit given to a customer.
-   Record full and partial repayments.
-   Show the current balance for each customer.
-   Show total outstanding udhaar for the shop.
-   Show a customer's complete transaction history.
-   Search customers by name, phone number or alias.
-   Support customer aliases and common pronunciation variations.
-   Add notes to a transaction.
-   Generate a customer statement.

### Later enhancements

-   Overdue balance tracking.
-   Due-date support.
-   Customer credit limits.
-   Reminders for outstanding payments.
-   Shareable khata statements.
-   Customer payment history and insights.
-   Customer-specific pricing, if required by the shop.

### Important correction workflow

Financial history should not be silently edited or deleted.

A safer correction flow is:

1.  Find the original transaction.
2.  Show the transaction details.
3.  Ask what needs to be corrected.
4.  Record a reversal or adjustment linked to the original transaction.
5.  Record the corrected transaction if needed.
6.  Preserve the audit history.

This makes the ledger explainable and reduces disputes.

## 3.2 Inventory management

### Essential features

-   Product catalogue.
-   Product name and aliases.
-   Selling price.
-   Current stock quantity.
-   Unit of measurement.
-   Stock deduction after a sale.
-   Stock-in after a purchase.
-   Manual stock adjustment with a reason.
-   Low-stock alerts.
-   Product search by voice or dashboard.
-   Product categories.

### Later enhancements

-   Multiple units and unit conversions.
-   Product variants, sizes and weights.
-   Inventory valuation.
-   Damaged / expired stock tracking.
-   Batch and expiry-date tracking.
-   Barcode scanning.
-   Product alternatives when an item is unavailable.
-   Supplier-specific purchase prices.
-   Stock movement history.

### Local language and quantity understanding

The system should understand common shop quantities, including:

-   Half a kilo.
-   A quarter kilo / paav.
-   One and a half litres.
-   Two packets.
-   A dozen.
-   One piece.

Store quantities in a consistent base unit where possible. For example,
convert kilograms and grams into grams before applying inventory
changes. Keep the original spoken phrase for audit and debugging.

## 3.3 Sales and billing

### Essential features

-   Record a sale with one or more products.
-   Calculate line totals and the final bill.
-   Apply discounts with clear rules.
-   Support cash, UPI and other payment modes.
-   Support split payments.
-   Deduct stock after a confirmed sale.
-   Record whether the sale is paid or added to udhaar.
-   Show recent sales.
-   Generate a simple receipt.

### Later enhancements

-   Printable and shareable receipts.
-   Sales returns and exchanges.
-   Daily sales summary.
-   Cash register / opening and closing cash.
-   Discount and price override permissions.
-   GST-ready invoices and tax reports, where applicable.
-   Sales history by product, customer and date.

A sale should be one coherent business transaction. Its bill lines,
payment records, udhaar entry and inventory movements should remain
linked.

## 3.4 Supplier and purchase management

### Essential features

-   Supplier records.
-   Record purchases from suppliers.
-   Add purchased quantities to inventory.
-   Store purchase cost.
-   Track payments made to suppliers.
-   Track outstanding supplier balances.
-   View purchase history.

### Later enhancements

-   Supplier invoices and attachments.
-   Invoice scanning / OCR.
-   Purchase returns.
-   Supplier payment reminders.
-   Compare purchase prices across suppliers.
-   Supplier-wise product catalogue.

## 3.5 AI business assistant and analytics

The AI assistant should answer questions using actual shop data rather
than making assumptions.

### Useful questions

-   How much did I sell today?
-   How much udhaar is outstanding?
-   Which customers have not paid?
-   Which products are running low?
-   What were the best-selling products this week?
-   How did this week compare with last week?
-   How much did I purchase this month?
-   Which products have not sold recently?

### Analytics features

-   Daily, weekly and monthly summaries.
-   Sales trends.
-   Best-selling products.
-   Slow-moving products.
-   Low-stock and restocking suggestions.
-   Customer payment patterns.
-   Gross profit estimates when purchase costs are available.
-   Comparisons across time periods.
-   Unusual transaction detection.

### Guardrails

-   Distinguish revenue, cash received, udhaar and profit.
-   Do not call sales revenue profit.
-   Do not estimate profit if purchase costs are missing.
-   Show the time period and source figures behind summaries.
-   Clearly state when data is incomplete.

## 3.6 WhatsApp and customer communication

Potential integrations:

-   Payment reminders.
-   Digital receipts.
-   Customer khata statements.
-   Order confirmations.
-   Delivery updates.
-   Festival messages and offers.
-   Feedback requests.

Use an official WhatsApp Business integration where appropriate. Obtain
customer consent, provide opt-out support and avoid sending unsolicited
bulk messages.

## 3.7 Staff and shop management

This becomes important when more than one person uses the application.

### Potential features

-   Multiple staff accounts.
-   Owner, manager and cashier roles.
-   Role-based permissions.
-   Staff activity log.
-   Shift management.
-   Cash reconciliation.
-   Transaction approval for sensitive actions.
-   Staff performance summaries.

Start with a single-owner workflow. Add staff permissions when real
usage requires them.

## 3.8 Differentiating features

These could make Dukaan-OS more useful than a conventional inventory or
ledger app:

-   Natural multi-turn voice conversations.
-   Hindi, English and regional-language support.
-   Code-mixed speech understanding.
-   Natural quantity and unit parsing.
-   Shop-specific memory for product names and customer aliases.
-   Voice-based stock-in and purchase recording.
-   Invoice OCR.
-   Payment reconciliation.
-   Restocking suggestions based on sales history.
-   Simple daily business briefings.
-   A conversational interface that can explain why a number changed.

------------------------------------------------------------------------

## 4. Recommended architecture

The LLM should interpret the shopkeeper's request, but deterministic
application code should perform and validate business operations.

### High-level flow

``` text
Shopkeeper speaks
       |
       v
Speech-to-text
       |
       v
Intent and entity extraction
       |
       v
Conversation / confirmation manager
       |
       v
Validated business operation
       |
       v
Domain services and database transaction
       |
       v
Database-grounded result
       |
       v
Natural-language response
       |
       v
Text-to-speech
       |
       v
Shopkeeper hears the result
```

### Responsibilities

**Speech layer** - Capture audio. - Transcribe speech. - Preserve
language and relevant transcription metadata. - Handle transcription
failures and retries.

**AI / conversation layer** - Identify the user's intent. - Extract
names, amounts, products and quantities. - Ask follow-up questions when
information is missing. - Request confirmation for ambiguous or
high-impact operations. - Convert validated results into a natural
response.

**Business logic layer** - Validate customer and product references. -
Validate amounts and quantities. - Apply pricing and inventory rules. -
Enforce permissions. - Execute operations atomically. - Return
structured results and errors.

**Database layer** - Persist customers, products and transactions. -
Maintain ledger and inventory movement history. - Enforce constraints. -
Support backups and migrations.

**Presentation layer** - Voice interaction. - Dashboard. - Customer and
product views. - Transaction history. - Error and confirmation states.

### Critical rule

Do not let the LLM directly construct arbitrary SQL or make unvalidated
database changes. The LLM should call a limited set of typed tools. Each
tool should call deterministic domain logic that validates the request
before writing to the database.

------------------------------------------------------------------------

## 5. Important workflows

## 5.1 Adding udhaar

Example conversation:

> Shopkeeper: Add 250 rupees to Ramesh's khata.

System workflow:

1.  Identify the customer.
2.  If multiple customers match, ask which one.
3.  If no customer matches, ask whether to create a new customer.
4.  Validate the amount.
5.  Confirm the action when required by the shop's settings or when
    ambiguity exists.
6.  Create the ledger entry.
7.  Return the updated balance.

## 5.2 Recording a repayment

> Shopkeeper: Ramesh paid 100 rupees.

System workflow:

1.  Resolve Ramesh's customer record.
2.  Read the current outstanding balance.
3.  Validate the payment amount.
4.  Record the repayment.
5.  Update the derived balance.
6.  Confirm the amount received and remaining balance.

Do not silently apply a repayment to the wrong customer.

## 5.3 Recording a sale

> Shopkeeper: Sell two packets of biscuits to Ramesh.

System workflow:

1.  Resolve the customer, if specified.
2.  Resolve the product and unit.
3.  Check stock and price.
4.  Calculate the total.
5.  Ask for missing or ambiguous details.
6.  Confirm the sale when required.
7.  Record the sale and payment / udhaar allocation.
8.  Deduct inventory.
9.  Return the bill summary and updated stock.

## 5.4 Stock-in

> Shopkeeper: Add 20 packets of biscuits to stock. I bought them for 10
> rupees each.

System workflow:

1.  Resolve the product.
2.  Confirm the unit and quantity.
3.  Capture purchase cost and supplier if available.
4.  Record the purchase or stock-in movement.
5.  Increase stock.
6.  Update cost information according to the chosen costing method.
7.  Return the updated stock quantity.

## 5.5 Correcting a transaction

> Shopkeeper: I entered the wrong amount for Ramesh yesterday.

System workflow:

1.  Find likely matching transactions.
2.  Present date, amount and description.
3.  Ask the shopkeeper to select the transaction.
4.  Ask for the correct amount or intended change.
5.  Record a reversal / adjustment.
6.  Preserve the original record and correction history.
7.  Explain the resulting balance.

------------------------------------------------------------------------

## 6. Data model direction

The exact schema should evolve with the product, but the following
entities provide a useful starting point.

  -----------------------------------------------------------------------
  Entity                              Purpose
  ----------------------------------- -----------------------------------
  `shops`                             Shop profile, settings and locale

  `users`                             Owner and staff accounts

  `shop_memberships`                  User membership and role in a shop

  `customers`                         Customer identity and contact
                                      details

  `customer_aliases`                  Alternate names and speech
                                      variations

  `products`                          Product catalogue, price and unit

  `product_aliases`                   Spoken names and alternate product
                                      names

  `suppliers`                         Supplier details

  `sales`                             Sale header and totals

  `sale_items`                        Products, quantities and prices
                                      within a sale

  `payments`                          Cash, UPI and other payment records

  `ledger_entries`                    Customer credit, repayment and
                                      adjustments

  `purchases`                         Purchase header and supplier
                                      details

  `purchase_items`                    Purchased products, quantities and
                                      costs

  `inventory_movements`               Stock-in, sale deduction,
                                      adjustment and return

  `transaction_reversals`             Links corrections to original
                                      transactions

  `audit_logs`                        Who performed an operation and when
  -----------------------------------------------------------------------

### Data design principles

-   Store money as integer paise.
-   Avoid floating-point arithmetic for currency.
-   Store timestamps consistently, preferably in UTC, and display them
    in the shop's timezone.
-   Store quantities using a consistent base unit or a precise decimal
    representation.
-   Link every inventory movement to its source transaction where
    possible.
-   Preserve financial history.
-   Use database transactions for operations that update multiple
    records.
-   Add `shop_id` to shop-owned records before introducing multi-shop
    support.
-   Use migrations rather than manually changing production tables.
-   Add indexes for common lookups such as customer name, phone, product
    name and transaction date.

### Ledger and inventory as records of movement

Prefer recording movements over simply overwriting balances.

For example: - A customer credit increases the amount owed. - A
repayment decreases the amount owed. - A correction creates an
adjustment or reversal. - A purchase increases stock. - A sale decreases
stock. - A stock correction records an adjustment with a reason.

Balances and current stock can be calculated from movements or
maintained as cached values that can be reconciled against the movement
history.

------------------------------------------------------------------------

## 7. Validation, safety and reliability

Financial and inventory operations need stricter rules than ordinary
chat.

### Customer validation

-   Do not silently create a customer from an uncertain name.
-   Support aliases.
-   Ask for a phone number or another identifier when needed.
-   Handle duplicate names.

### Product validation

-   Do not silently create unknown products with zero price or stock.
-   Confirm product identity, unit and price.
-   Handle similar product names.
-   Keep product aliases for common spoken names.

### Money validation

-   Reject negative or malformed amounts unless a specific adjustment
    workflow permits them.
-   Use integer paise.
-   Confirm ambiguous amounts.
-   Keep payment and credit entries separate and traceable.
-   Make duplicate voice submissions safe to handle.

### Inventory validation

-   Prevent accidental negative stock.
-   Require an explicit, permission-controlled override if negative
    stock is allowed.
-   Validate units and conversions.
-   Record every adjustment with a reason.

### Reliability

-   Use database transactions for multi-record operations.
-   Add idempotency protection for repeated requests.
-   Handle speech and network failures gracefully.
-   Keep an audit trail.
-   Back up the database.
-   Test restore procedures, not only backup creation.
-   Make confirmation and error messages understandable to non-technical
    users.

------------------------------------------------------------------------

## 8. Suggested API / tool boundaries

The conversational agent should have access to a small, explicit set of
business tools. Tool names can change, but their responsibilities should
remain clear.

### Customers and khata

-   `find_customer`
-   `create_customer`
-   `get_customer_balance`
-   `get_customer_ledger`
-   `add_credit_entry`
-   `record_payment`
-   `reverse_ledger_entry`

### Products and inventory

-   `find_product`
-   `create_product`
-   `get_stock`
-   `record_stock_in`
-   `record_stock_adjustment`
-   `get_low_stock_products`

### Sales and purchases

-   `create_sale`
-   `get_sale`
-   `record_sale_payment`
-   `create_purchase`
-   `record_purchase_payment`
-   `record_sales_return`
-   `record_purchase_return`

### Reports

-   `get_daily_summary`
-   `get_sales_report`
-   `get_outstanding_udhaar`
-   `get_best_selling_products`
-   `get_customer_due_report`

Each tool should: - Accept a typed input. - Validate all referenced
entities. - Return a structured success or error result. - Avoid
exposing raw SQL to the model. - Enforce permissions. - Use a database
transaction when multiple records are involved.

------------------------------------------------------------------------

## 9. Product roadmap

Build in stages. The goal is to make the core ledger and inventory
reliable before adding a large number of features.

## Phase 1 --- Make the foundation reliable

**Priority: highest**

-   [ ] Add transaction correction / reversal workflow.
-   [ ] Add customer search and alias support.
-   [ ] Confirm before creating unknown customers.
-   [ ] Confirm before creating unknown products.
-   [ ] Add product catalogue management.
-   [ ] Add stock-in / purchase entry.
-   [ ] Add stock adjustment with reason.
-   [ ] Prevent accidental negative stock.
-   [ ] Improve language-aware TTS responses.
-   [ ] Add idempotency protection for repeated requests.
-   [ ] Add tests for ledger and inventory calculations.
-   [ ] Add database backup and restore instructions.

**Phase 1 completion goal:** a shopkeeper can reliably manage customers,
udhaar and basic stock without corrupting records.

## Phase 2 --- Complete shop operations

-   [ ] Itemized sales and billing.
-   [ ] Multiple payment modes.
-   [ ] Split payments.
-   [ ] Sale receipts.
-   [ ] Supplier records.
-   [ ] Purchase history and supplier balances.
-   [ ] Sales returns and purchase returns.
-   [ ] Daily sales and cash summaries.

**Phase 2 completion goal:** the product can handle the normal daily
sales and purchasing cycle of a small shop.

## Phase 3 --- Useful intelligence

-   [ ] Daily and weekly business summaries.
-   [ ] Best-selling and slow-moving products.
-   [ ] Low-stock alerts.
-   [ ] Customer due reports.
-   [ ] Gross profit estimates where cost data exists.
-   [ ] Sales comparisons.
-   [ ] Restocking suggestions.
-   [ ] Natural-language questions grounded in database results.

**Phase 3 completion goal:** Dukaan-OS helps the owner understand the
business, not just record transactions.

## Phase 4 --- Integrations and scale

-   [ ] WhatsApp Business integration.
-   [ ] Shareable receipts and statements.
-   [ ] Barcode scanning.
-   [ ] Invoice OCR.
-   [ ] Multiple staff accounts and roles.
-   [ ] Multi-shop support.
-   [ ] Advanced backup and data export.
-   [ ] More retail verticals.

**Phase 4 completion goal:** make the system convenient for more shops,
staff and retail categories.

------------------------------------------------------------------------

## 10. Expand beyond kirana stores carefully

Start with kirana stores because the current product is already oriented
around inventory and udhaar.

Later, the same core engine could support:

-   General retail.
-   Medical stores.
-   Clothing shops.
-   Hardware shops.
-   Electronics stores.
-   Stationery shops.

Avoid building separate applications for every shop category. Keep a
shared foundation for customers, products, sales, payments, inventory
movements and suppliers. Add category-specific attributes and workflows
only when a real use case requires them.

For example: - Medical stores may need batch and expiry tracking. -
Clothing stores may need size and colour variants. - Electronics stores
may need serial numbers and warranty details. - Hardware stores may need
more complex units and conversions.

------------------------------------------------------------------------

## 11. Suggested first implementation order

To avoid spreading development across too many modules, implement in
this order:

1.  **Ledger correctness:** tests, corrections, reversals and balance
    reconciliation.
2.  **Entity resolution:** customer and product search, aliases and
    duplicate handling.
3.  **Inventory movements:** stock-in, sale deduction and manual
    adjustment.
4.  **Sales workflow:** itemized sale, payment allocation and receipt.
5.  **Supplier workflow:** purchases, supplier payments and balances.
6.  **Dashboard improvements:** searchable customer, product and
    transaction views.
7.  **Analytics:** daily summary, low-stock and sales reports.
8.  **Integrations:** WhatsApp, OCR and barcode support.

Do not start with advanced analytics or many integrations while the
underlying ledger and stock records are still being hardened.

------------------------------------------------------------------------

## 12. Product decisions to make

These decisions affect the data model and user experience. Make them
deliberately rather than allowing implementation details to decide them
accidentally.

### Initial target user

Recommended starting point: a single-owner kirana or neighbourhood
retail shop.

### Interaction model

Recommended: voice-first with a complete dashboard fallback. Voice
should be the fastest path for frequent tasks; the dashboard should be
the reliable place to inspect and correct data.

### Platform

Recommended starting point: responsive web application. A
mobile-friendly experience is important because shopkeepers will likely
use a phone or tablet at the counter. A dedicated mobile application can
follow once usage patterns are understood.

### Language strategy

Support the language and code-mixing patterns of the initial target
users. Keep the shop's preferred language configurable, and avoid
assuming that transcription language and response language are always
identical.

### Confirmation policy

Require confirmation when: - The customer or product match is
uncertain. - The amount or quantity is ambiguous. - A transaction is
unusually large. - A correction or reversal is being made. - Stock would
become negative. - The operation is difficult to undo.

Allow low-risk read-only queries to happen without confirmation.

------------------------------------------------------------------------

## 13. Definition of a successful first release

A first useful release does not need every feature in this document. It
should reliably support these everyday tasks:

-   Add a customer.
-   Find a customer even when the shopkeeper uses an alias.
-   Add udhaar.
-   Record a partial or full repayment.
-   Check an individual and total udhaar balance.
-   Add a product.
-   Check stock.
-   Record stock coming into the shop.
-   Record a sale and deduct stock.
-   Correct a mistaken transaction without losing history.
-   Show recent activity.
-   Answer basic daily business questions from stored data.

Most importantly, the application should never confidently report a
transaction as successful unless the database operation actually
succeeded.

------------------------------------------------------------------------

## 14. Final direction

Dukaan-OS should be built as a **reliable shop-management system with a
voice interface**, rather than as a chatbot that happens to write to a
database.

The strongest product foundation is:

-   A trustworthy customer ledger.
-   Accurate inventory movement tracking.
-   A simple sales and purchase workflow.
-   Voice interaction that understands how shopkeepers naturally speak.
-   Deterministic business logic and clear confirmations.
-   A dashboard that makes every record inspectable.

Get those fundamentals right for one kirana shop. Then expand into
analytics, WhatsApp, OCR, barcode scanning, staff management and other
retail categories based on actual shopkeeper feedback.
