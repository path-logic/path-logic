import type {
    Cents,
    Frequency,
    IAccount,
    ICategory,
    ICreditCardDetails,
    ILoanDetails,
    IPayee,
    IRecurringSchedule,
    ISODateString,
    ISplit,
    ITransaction,
    ITransfer,
    TransactionStatus
} from '@core';
import { TypeGuards } from '@core';
import type { Database, QueryExecResult, SqlJsStatic } from 'sql.js';

// ============================================================================
// SQL SCHEMA (DDL)
// ============================================================================

const SCHEMA_DDL = `
    CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        institutionName TEXT NOT NULL,
        isActive INTEGER NOT NULL DEFAULT 1,
        deletedAt TEXT,
        isDeleted INTEGER NOT NULL DEFAULT 0,
        clientId TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        accountNumber TEXT,
        abbreviation TEXT,
        openingBalance INTEGER DEFAULT 0,
        openingDate TEXT,
        notes TEXT,
        isFavorite INTEGER NOT NULL DEFAULT 0,
        isTaxRelated INTEGER NOT NULL DEFAULT 0,
        linkedAccountId TEXT,
        creditCardDetails TEXT
    );

    CREATE TABLE IF NOT EXISTS loan_details (
        account_id TEXT PRIMARY KEY,
        original_amount INTEGER NOT NULL,
        interest_rate REAL NOT NULL,
        term_months INTEGER NOT NULL,
        monthly_payment INTEGER NOT NULL,
        payment_due_day INTEGER NOT NULL,
        start_date TEXT NOT NULL,
        metadata TEXT,
        isDeleted INTEGER NOT NULL DEFAULT 0,
        clientId TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        principal_and_interest_payment INTEGER,
        balloon_amount INTEGER,
        payment_frequency TEXT,
        compounding_frequency TEXT,
        is_adjustable_rate INTEGER NOT NULL DEFAULT 0,
        next_rate_adjustment_date TEXT,
        next_adjustment_rate REAL,
        linked_asset_account_id TEXT,
        interest_category_id TEXT,
        FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS payees (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        address TEXT,
        city TEXT,
        state TEXT,
        zipCode TEXT,
        latitude REAL,
        longitude REAL,
        website TEXT,
        phone TEXT,
        notes TEXT,
        defaultCategoryId TEXT,
        isDeleted INTEGER NOT NULL DEFAULT 0,
        clientId TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS categories (
        id TEXT PRIMARY KEY,
        parentId TEXT,
        name TEXT NOT NULL,
        description TEXT,
        isActive INTEGER NOT NULL DEFAULT 1,
        isDeleted INTEGER NOT NULL DEFAULT 0,
        clientId TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        FOREIGN KEY (parentId) REFERENCES categories(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS category_aliases (
        alias TEXT PRIMARY KEY,
        categoryId TEXT NOT NULL,
        FOREIGN KEY (categoryId) REFERENCES categories(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS transactions (
        id TEXT PRIMARY KEY,
        accountId TEXT NOT NULL,
        payeeId TEXT NOT NULL,
        date TEXT NOT NULL,
        payee TEXT NOT NULL,
        memo TEXT NOT NULL,
        totalAmount INTEGER NOT NULL,
        status TEXT NOT NULL,
        checkNumber TEXT,
        importHash TEXT NOT NULL,
            linkedTransferId TEXT,
        isDeleted INTEGER NOT NULL DEFAULT 0,
        deletedAt TEXT,
        clientId TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        FOREIGN KEY (accountId) REFERENCES accounts(id),
        FOREIGN KEY (payeeId) REFERENCES payees(id)
    );

    CREATE TABLE IF NOT EXISTS splits (
        id TEXT PRIMARY KEY,
        transactionId TEXT NOT NULL,
        categoryId TEXT,
        memo TEXT,
        amount INTEGER NOT NULL,
        isDeleted INTEGER NOT NULL DEFAULT 0,
        deletedAt TEXT,
        clientId TEXT,
        updatedAt TEXT NOT NULL,
        FOREIGN KEY (transactionId) REFERENCES transactions(id) ON DELETE CASCADE,
        FOREIGN KEY (categoryId) REFERENCES categories(id)
    );

    CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);
    CREATE INDEX IF NOT EXISTS idx_transactions_account ON transactions(accountId);
    CREATE INDEX IF NOT EXISTS idx_transactions_payee ON transactions(payeeId);
    CREATE INDEX IF NOT EXISTS idx_splits_transaction ON splits(transactionId);
    CREATE INDEX IF NOT EXISTS idx_splits_category ON splits(categoryId);
    CREATE INDEX IF NOT EXISTS idx_loan_details_account ON loan_details(account_id);

    CREATE TABLE IF NOT EXISTS user_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recurring_schedules (
        id TEXT PRIMARY KEY,
        accountId TEXT NOT NULL,
        payee TEXT NOT NULL,
        amount INTEGER NOT NULL,
        type TEXT NOT NULL,
        frequency TEXT NOT NULL,
        paymentMethod TEXT NOT NULL,
        startDate TEXT NOT NULL,
        endDate TEXT,
        nextDueDate TEXT NOT NULL,
        lastOccurredDate TEXT,
        memo TEXT NOT NULL,
        autoPost INTEGER NOT NULL DEFAULT 0,
        isActive INTEGER NOT NULL DEFAULT 1,
        isDeleted INTEGER NOT NULL DEFAULT 0,
        clientId TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        FOREIGN KEY (accountId) REFERENCES accounts(id)
    );

    CREATE TABLE IF NOT EXISTS recurring_splits (
        id TEXT PRIMARY KEY,
        scheduleId TEXT NOT NULL,
        categoryId TEXT,
        memo TEXT,
        amount INTEGER NOT NULL,
        isDeleted INTEGER NOT NULL DEFAULT 0,
        clientId TEXT,
        updatedAt TEXT NOT NULL,
        FOREIGN KEY (scheduleId) REFERENCES recurring_schedules(id) ON DELETE CASCADE,
        FOREIGN KEY (categoryId) REFERENCES categories(id)
    );

    CREATE TABLE IF NOT EXISTS transfers (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        amount INTEGER NOT NULL,
        fromAccountId TEXT NOT NULL,
        toAccountId TEXT NOT NULL,
        fromTransactionId TEXT NOT NULL,
        toTransactionId TEXT NOT NULL,
        fromAccountNameSnapshot TEXT NOT NULL,
        toAccountNameSnapshot TEXT NOT NULL,
        memo TEXT,
        isDeleted INTEGER NOT NULL DEFAULT 0,
        deletedAt TEXT,
        clientId TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
    );
`;

// ============================================================================
// SQL QUERIES
// ============================================================================

export const SQL_QUERIES = {
    // Transaction queries
    INSERT_TRANSACTION: `
        INSERT INTO transactions (
            id, accountId, payeeId, date, payee, memo, totalAmount, 
            status, checkNumber, importHash, linkedTransferId, isDeleted, clientId, createdAt, updatedAt
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,

    SELECT_ALL_TRANSACTIONS: `
        SELECT id, accountId, payeeId, date, payee, memo, totalAmount,
               status, checkNumber, importHash, linkedTransferId, createdAt, updatedAt
        FROM transactions
        WHERE isDeleted = 0
        ORDER BY date DESC
    `,

    UPDATE_TRANSACTION: `
        UPDATE transactions 
        SET accountId = ?, payeeId = ?, date = ?, payee = ?, memo = ?, totalAmount = ?, 
            status = ?, checkNumber = ?, importHash = ?, linkedTransferId = ?, isDeleted = ?, clientId = ?, updatedAt = ?
        WHERE id = ?
    `,

    DELETE_TRANSACTION: `
        UPDATE transactions SET isDeleted = 1, deletedAt = ?, updatedAt = ? WHERE id = ?
    `,

    DELETE_ALL_TRANSACTIONS: `
        UPDATE transactions SET isDeleted = 1, deletedAt = ?, updatedAt = ?
    `,

    // Transfer queries
    INSERT_TRANSFER: `
        INSERT INTO transfers (
            id, date, amount, fromAccountId, toAccountId, fromTransactionId, toTransactionId,
            fromAccountNameSnapshot, toAccountNameSnapshot, memo, isDeleted, clientId, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,

    // Account queries
    INSERT_ACCOUNT: `
        INSERT INTO accounts (
            id, name, type, institutionName, isActive, deletedAt, isDeleted, clientId, createdAt, updatedAt,
            accountNumber, abbreviation, openingBalance, openingDate, notes, isFavorite, isTaxRelated, linkedAccountId, creditCardDetails
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,

    SOFT_DELETE_ACCOUNT: `
        UPDATE accounts SET isActive = 0, deletedAt = ?, isDeleted = 1, updatedAt = ? WHERE id = ?
    `,

    UPDATE_ACCOUNT: `
        UPDATE accounts
        SET name = ?, type = ?, institutionName = ?, isActive = ?, deletedAt = ?, isDeleted = ?, clientId = ?, updatedAt = ?,
            accountNumber = ?, abbreviation = ?, openingBalance = ?, openingDate = ?, notes = ?,
            isFavorite = ?, isTaxRelated = ?, linkedAccountId = ?, creditCardDetails = ?
        WHERE id = ?
    `,

    SELECT_ALL_ACCOUNTS: `
        SELECT id, name, type, institutionName, isActive, deletedAt, isDeleted, clientId, createdAt, updatedAt,
               accountNumber, abbreviation, openingBalance, openingDate, notes, isFavorite, isTaxRelated, linkedAccountId, creditCardDetails
        FROM accounts WHERE isDeleted = 0 ORDER BY name ASC
    `,

    SELECT_ALL_ACCOUNTS_INCLUDING_DELETED: `
        SELECT id, name, type, institutionName, isActive, deletedAt, isDeleted, clientId, createdAt, updatedAt,
               accountNumber, abbreviation, openingBalance, openingDate, notes, isFavorite, isTaxRelated, linkedAccountId, creditCardDetails
        FROM accounts ORDER BY name ASC
    `,

    SELECT_ACCOUNT_BALANCE_DELTAS: `
        SELECT
            accountId,
            COALESCE(SUM(CASE WHEN status IN ('cleared', 'reconciled') THEN totalAmount ELSE 0 END), 0) AS clearedDelta,
            COALESCE(SUM(totalAmount), 0) AS pendingDelta
        FROM transactions
        WHERE isDeleted = 0
        GROUP BY accountId
    `,

    // Payee queries
    INSERT_PAYEE: `
        INSERT INTO payees (
            id, name, address, city, state, zipCode, 
            latitude, longitude, website, phone, notes, 
            defaultCategoryId, isDeleted, clientId, createdAt, updatedAt
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,

    SELECT_ALL_PAYEES: `
        SELECT id, name, address, city, state, zipCode, latitude, longitude,
               website, phone, notes, defaultCategoryId, createdAt, updatedAt
        FROM payees WHERE isDeleted = 0 ORDER BY name ASC
    `,

    SELECT_PAYEE_BY_NAME: `
        SELECT id, name, address, city, state, zipCode, latitude, longitude,
               website, phone, notes, defaultCategoryId, createdAt, updatedAt
        FROM payees WHERE name = ? AND isDeleted = 0
    `,

    // Category queries
    INSERT_CATEGORY: `
        INSERT INTO categories (id, parentId, name, description, isActive, isDeleted, clientId, createdAt, updatedAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,

    UPDATE_CATEGORY: `
        UPDATE categories
        SET parentId = ?, name = ?, description = ?, isActive = ?, clientId = ?, updatedAt = ?
        WHERE id = ?
    `,

    SELECT_ALL_CATEGORIES: `
        SELECT id, parentId, name, description, isActive, createdAt, updatedAt
        FROM categories WHERE isDeleted = 0 ORDER BY parentId ASC, name ASC
    `,

    // Category Alias queries
    UPSERT_CATEGORY_ALIAS: `
        INSERT INTO category_aliases (alias, categoryId)
        VALUES (?, ?)
        ON CONFLICT(alias) DO UPDATE SET categoryId = excluded.categoryId
    `,

    SELECT_CATEGORY_ALIAS: `
        SELECT categoryId FROM category_aliases WHERE alias = ?
    `,

    UPDATE_PAYEE: `
        UPDATE payees
        SET name = ?, address = ?, city = ?, state = ?, zipCode = ?,
            latitude = ?, longitude = ?, website = ?, phone = ?, notes = ?,
            defaultCategoryId = ?, clientId = ?, updatedAt = ?
        WHERE id = ?
    `,

    DELETE_PAYEE: `
        UPDATE payees SET isDeleted = 1, updatedAt = ? WHERE id = ?
    `,

    DELETE_CATEGORY: `
        UPDATE categories SET isDeleted = 1, updatedAt = ? WHERE id = ?
    `,

    // Split queries
    INSERT_SPLIT: `
        INSERT INTO splits (id, transactionId, categoryId, memo, amount, isDeleted, clientId, updatedAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            transactionId = excluded.transactionId,
            categoryId = excluded.categoryId,
            memo = excluded.memo,
            amount = excluded.amount,
            isDeleted = 0,
            deletedAt = NULL,
            clientId = excluded.clientId,
            updatedAt = excluded.updatedAt
    `,

    SELECT_SPLITS_BY_TRANSACTION: `
        SELECT id, transactionId, categoryId, memo, amount
        FROM splits WHERE transactionId = ? AND isDeleted = 0 ORDER BY id
    `,

    SELECT_ALL_SPLITS: `
        SELECT id, transactionId, categoryId, memo, amount
        FROM splits WHERE isDeleted = 0 ORDER BY transactionId, id
    `,

    DELETE_SPLITS_BY_TRANSACTION: `
        UPDATE splits SET isDeleted = 1, deletedAt = ?, updatedAt = ? WHERE transactionId = ?
    `,

    DELETE_ALL_SPLITS: `
        UPDATE splits SET isDeleted = 1, deletedAt = ?, updatedAt = ?
    `,

    // Loan Details queries
    INSERT_LOAN_DETAILS: `
        INSERT INTO loan_details(
            account_id, original_amount, interest_rate, term_months,
            monthly_payment, payment_due_day, start_date, metadata,
            isDeleted, clientId, created_at, updated_at,
            principal_and_interest_payment, balloon_amount, payment_frequency,
            compounding_frequency, is_adjustable_rate, next_rate_adjustment_date,
            next_adjustment_rate, linked_asset_account_id, interest_category_id
        )
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,

    SELECT_LOAN_DETAILS: `
        SELECT account_id, original_amount, interest_rate, term_months,
               monthly_payment, payment_due_day, start_date, metadata,
               principal_and_interest_payment, balloon_amount, payment_frequency,
               compounding_frequency, is_adjustable_rate, next_rate_adjustment_date,
               next_adjustment_rate, linked_asset_account_id, interest_category_id
        FROM loan_details WHERE account_id = ? AND isDeleted = 0
    `,

    // User Settings queries
    INSERT_USER_SETTING: `
        INSERT OR REPLACE INTO user_settings(key, value, updatedAt)
VALUES(?, ?, ?)
    `,

    SELECT_USER_SETTING: `
        SELECT value FROM user_settings WHERE key = ?
    `,

    // Sync Metadata queries
    INSERT_SYNC_METADATA: `
        INSERT OR REPLACE INTO sync_metadata(key, value, updatedAt)
VALUES(?, ?, ?)
    `,

    SELECT_SYNC_METADATA: `
        SELECT value FROM sync_metadata WHERE key = ?
    `,

    // Recurring Schedule queries
    INSERT_RECURRING_SCHEDULE: `
        INSERT INTO recurring_schedules(
        id, accountId, payee, amount, type, frequency, paymentMethod,
        startDate, endDate, nextDueDate, lastOccurredDate,
        memo, autoPost, isActive, isDeleted, clientId, createdAt, updatedAt
    )
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,

    SELECT_ALL_RECURRING_SCHEDULES: `
SELECT * FROM recurring_schedules WHERE isDeleted = 0 ORDER BY nextDueDate ASC
    `,

    UPDATE_RECURRING_SCHEDULE: `
        UPDATE recurring_schedules 
        SET accountId = ?, payee = ?, amount = ?, type = ?, frequency = ?,
    paymentMethod = ?, startDate = ?, endDate = ?,
    nextDueDate = ?, lastOccurredDate = ?,
    memo = ?, autoPost = ?, isActive = ?, isDeleted = ?, clientId = ?, updatedAt = ?
        WHERE id = ?
            `,

    DELETE_RECURRING_SCHEDULE: `
        UPDATE recurring_schedules SET isDeleted = 1, updatedAt = ? WHERE id = ?
    `,

    INSERT_RECURRING_SPLIT: `
        INSERT INTO recurring_splits(id, scheduleId, categoryId, memo, amount, isDeleted, clientId, updatedAt)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            scheduleId = excluded.scheduleId,
            categoryId = excluded.categoryId,
            memo = excluded.memo,
            amount = excluded.amount,
            isDeleted = 0,
            clientId = excluded.clientId,
            updatedAt = excluded.updatedAt
    `,

    SELECT_RECURRING_SPLITS_BY_SCHEDULE: `
SELECT * FROM recurring_splits WHERE scheduleId = ? AND isDeleted = 0 ORDER BY id
    `,

    DELETE_RECURRING_SPLITS_BY_SCHEDULE: `
        UPDATE recurring_splits SET isDeleted = 1, updatedAt = ? WHERE scheduleId = ?
    `
} as const;

// ============================================================================
// COLUMN MAPPINGS (Eliminates Magic Array Indices)
// ============================================================================

/**
 * Column indices for the transactions table
 * Maps to the order in SELECT * FROM transactions
 */
export const TRANSACTION_COLUMNS = {
    ID: 0,
    ACCOUNT_ID: 1,
    PAYEE_ID: 2,
    DATE: 3,
    PAYEE: 4,
    MEMO: 5,
    TOTAL_AMOUNT: 6,
    STATUS: 7,
    CHECK_NUMBER: 8,
    IMPORT_HASH: 9,
    IS_DELETED: 10,
    CLIENT_ID: 11,
    CREATED_AT: 12,
    UPDATED_AT: 13
} as const;

/**
 * Column indices for the splits table
 * Maps to the order in SELECT * FROM splits
 */
export const SPLIT_COLUMNS = {
    ID: 0,
    TRANSACTION_ID: 1,
    CATEGORY_ID: 2,
    MEMO: 3,
    AMOUNT: 4,
    IS_DELETED: 5,
    CLIENT_ID: 6,
    UPDATED_AT: 7
} as const;

// ============================================================================
// DEVICE IDENTITY
// ============================================================================

/**
 * Get or create a unique ID for this browser instance
 */
export function getClientId(): string {
    if (typeof window === 'undefined') return 'server';

    let id: string | null = localStorage.getItem('path_logic_client_id');
    if (!id) {
        id = crypto.randomUUID();
        localStorage.setItem('path_logic_client_id', id);
    }
    return id;
}

// ============================================================================
// DATABASE STATE
// ============================================================================

let SQL: SqlJsStatic | null = null;
let db: Database | null = null;

// ============================================================================
// PUBLIC API
// ============================================================================

interface ISqlJsWindow extends Window {
    initSqlJs?: (config: Record<string, unknown>) => Promise<SqlJsStatic>;
}

type SqlValue = string | number | null | Uint8Array;

/**
 * Load SQL.js via local bundled script to avoid CDN dependency and support offline cold boot.
 */
async function loadSqlJsScript(): Promise<void> {
    if (typeof window === 'undefined') return;
    if ((window as ISqlJsWindow).initSqlJs) return;

    return new Promise((resolve: () => void, reject: (reason: Error) => void) => {
        const script: HTMLScriptElement = document.createElement('script');
        script.src = '/assets/sqljs/sql-wasm.js';
        script.async = true;
        script.onload = (): void => resolve();
        script.onerror = (): void => reject(new Error('Failed to load local SQL.js script'));
        document.head.appendChild(script);
    });
}

import { DEFAULT_ALIASES, DEFAULT_CATEGORIES } from '@core';

/**
 * Ensures the database schema is up to date and seeded
 */
async function runMaintenance(dbInstance: Database): Promise<void> {
    // 1. Create tables if they don't exist
    dbInstance.run(SCHEMA_DDL);

    // 2. Migration: Add payeeId to transactions if missing (for legacy databases)
    const columns: Array<QueryExecResult> = dbInstance.exec('PRAGMA table_info(transactions)');
    const firstResult: QueryExecResult | undefined = columns.at(0);
    if (firstResult && firstResult.values) {
        const hasPayeeId: boolean = firstResult.values.some(
            (v: Array<SqlValue>): boolean => v[1] === 'payeeId'
        );
        if (!hasPayeeId) {
            // Add column allowing NULL initially for migration
            dbInstance.run('ALTER TABLE transactions ADD COLUMN payeeId TEXT');

            // Create a default 'Legacy Import' payee to link existing transactions
            const now: string = new Date().toISOString();
            const legacyPayeeId: string = 'payee-legacy-import';

            dbInstance.run(SQL_QUERIES.INSERT_PAYEE, [
                legacyPayeeId,
                'Legacy Import',
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                'Automatically generated for legacy migration',
                null,
                0, // isDeleted
                getClientId(),
                now,
                now
            ]);

            dbInstance.run('UPDATE transactions SET payeeId = ?', [legacyPayeeId]);
        }
    }

    // Migration: Add isDeleted and clientId to all tables if missing
    const tables: Array<string> = [
        'accounts',
        'payees',
        'categories',
        'transactions',
        'splits',
        'recurring_schedules',
        'recurring_splits',
        'loan_details'
    ];
    for (const table of tables) {
        const tableInfo: Array<QueryExecResult> = dbInstance.exec(`PRAGMA table_info(${table})`);
        if (tableInfo[0]?.values) {
            const cols: Array<Array<SqlValue>> = tableInfo[0].values as Array<Array<SqlValue>>;
            const hasIsDeleted: boolean = cols.some((v): boolean => v[1] === 'isDeleted');
            const hasClientId: boolean = cols.some((v): boolean => v[1] === 'clientId');
            const hasUpdatedAt: boolean = cols.some((v): boolean => v[1] === 'updatedAt');

            if (!hasIsDeleted) {
                dbInstance.run(
                    `ALTER TABLE ${table} ADD COLUMN isDeleted INTEGER NOT NULL DEFAULT 0`
                );
            }
            if (!hasClientId) {
                dbInstance.run(`ALTER TABLE ${table} ADD COLUMN clientId TEXT`);
            }
            if (!hasUpdatedAt && table !== 'loan_details') {
                // loan_details has updated_at (snake_case)
                dbInstance.run(`ALTER TABLE ${table} ADD COLUMN updatedAt TEXT`);
            }
        }
    }

    // Migration: Add deletedAt and extended MS Money metadata columns to accounts if missing
    const accountColumns: Array<QueryExecResult> = dbInstance.exec('PRAGMA table_info(accounts)');
    const accountsResult: QueryExecResult | undefined = accountColumns.at(0);
    if (accountsResult && accountsResult.values) {
        const existingAccountCols = new Set<string>(
            accountsResult.values.map((v: Array<SqlValue>): string => String(v[1]))
        );
        const accountMigrations: Array<[string, string]> = [
            ['deletedAt', 'TEXT'],
            ['accountNumber', 'TEXT'],
            ['abbreviation', 'TEXT'],
            ['openingBalance', 'INTEGER DEFAULT 0'],
            ['openingDate', 'TEXT'],
            ['notes', 'TEXT'],
            ['isFavorite', 'INTEGER NOT NULL DEFAULT 0'],
            ['isTaxRelated', 'INTEGER NOT NULL DEFAULT 0'],
            ['linkedAccountId', 'TEXT'],
            ['creditCardDetails', 'TEXT']
        ];
        for (const [colName, colDef] of accountMigrations) {
            if (!existingAccountCols.has(colName)) {
                dbInstance.run(`ALTER TABLE accounts ADD COLUMN ${colName} ${colDef}`);
            }
        }
    }

    // Migration: Add extended loan columns to loan_details if missing
    const loanColumns: Array<QueryExecResult> = dbInstance.exec('PRAGMA table_info(loan_details)');
    const loanResult: QueryExecResult | undefined = loanColumns.at(0);
    if (loanResult && loanResult.values) {
        const existingLoanCols = new Set<string>(
            loanResult.values.map((v: Array<SqlValue>): string => String(v[1]))
        );
        const loanMigrations: Array<[string, string]> = [
            ['principal_and_interest_payment', 'INTEGER'],
            ['balloon_amount', 'INTEGER'],
            ['payment_frequency', 'TEXT'],
            ['compounding_frequency', 'TEXT'],
            ['is_adjustable_rate', 'INTEGER NOT NULL DEFAULT 0'],
            ['next_rate_adjustment_date', 'TEXT'],
            ['next_adjustment_rate', 'REAL'],
            ['linked_asset_account_id', 'TEXT'],
            ['interest_category_id', 'TEXT']
        ];
        for (const [colName, colDef] of loanMigrations) {
            if (!existingLoanCols.has(colName)) {
                dbInstance.run(`ALTER TABLE loan_details ADD COLUMN ${colName} ${colDef}`);
            }
        }
    }

    // Migration: Add linkedTransferId to transactions if missing
    const txColumnsResult = dbInstance.exec('PRAGMA table_info(transactions)');
    if (txColumnsResult[0]?.values) {
        const hasLinkedTransfer = txColumnsResult[0].values.some(
            (v: Array<SqlValue>) => v[1] === 'linkedTransferId'
        );
        if (!hasLinkedTransfer) {
            dbInstance.run('ALTER TABLE transactions ADD COLUMN linkedTransferId TEXT');
        }
    }

    // Migration: Add deletedAt to transactions and splits if missing
    for (const table of ['transactions', 'splits'] as const) {
        const tableInfo: Array<QueryExecResult> = dbInstance.exec(`PRAGMA table_info(${table})`);
        const result: QueryExecResult | undefined = tableInfo.at(0);
        if (result?.values) {
            const hasDeletedAt = result.values.some((v: Array<SqlValue>) => v[1] === 'deletedAt');
            if (!hasDeletedAt) {
                dbInstance.run(`ALTER TABLE ${table} ADD COLUMN deletedAt TEXT`);
            }
        }
    }

    // 3. Seeding: Default Categories
    const catCountResult: Array<QueryExecResult> = dbInstance.exec(
        'SELECT COUNT(*) FROM categories'
    );
    const count: number = (catCountResult[0]?.values[0]?.[0] as number) || 0;

    if (count === 0) {
        dbInstance.run('BEGIN TRANSACTION');
        try {
            const now: string = new Date().toISOString();
            for (const cat of DEFAULT_CATEGORIES) {
                dbInstance.run(SQL_QUERIES.INSERT_CATEGORY, [
                    cat.id,
                    cat.parentId,
                    cat.name,
                    cat.description,
                    1, // isActive
                    0, // isDeleted
                    getClientId(),
                    now,
                    now
                ]);
            }

            // 4. Seeding: Default Category Aliases
            for (const [alias, categoryId] of Object.entries(DEFAULT_ALIASES)) {
                dbInstance.run(SQL_QUERIES.UPSERT_CATEGORY_ALIAS, [alias, categoryId as string]);
            }
            dbInstance.run('COMMIT');
        } catch (e: unknown) {
            dbInstance.run('ROLLBACK');
            throw e;
        }
    }
}

/**
 * Public entry point to migrate/seed an isolated SQLite database instance (e.g. downloaded remote DB before merge).
 */
export async function runMaintenanceForDb(dbInstance: Database): Promise<void> {
    await runMaintenance(dbInstance);
}

/**
 * Internal helper to ensure SQL.js is initialized
 */
async function ensureSqlJs(): Promise<SqlJsStatic> {
    if (SQL) return SQL;

    await loadSqlJsScript();
    const initSqlJs: ((config: Record<string, unknown>) => Promise<SqlJsStatic>) | undefined = (
        window as ISqlJsWindow
    ).initSqlJs;
    if (!initSqlJs) {
        throw new Error('initSqlJs not found on window');
    }

    SQL = await initSqlJs({
        locateFile: (file: string): string => `/assets/sqljs/${file}`
    });
    return SQL;
}

/**
 * Initialize SQL.js and create/load the database
 */
export async function initDatabase(): Promise<Database> {
    if (db) return db;

    const sqlInstance = await ensureSqlJs();
    // Create new database in memory
    db = new sqlInstance.Database();

    // Run schema setup and migrations
    await runMaintenance(db);

    return db;
}

/**
 * Load database from binary data (for decryption)
 */
export async function loadDatabase(data: Uint8Array): Promise<Database> {
    const sqlInstance = await ensureSqlJs();
    db = new sqlInstance.Database(data);
    await runMaintenance(db);
    return db;
}

/**
 * Creates a NEW, isolated database instance (used for merging)
 * This does NOT modify the global active 'db' instance.
 */
export async function createIsolatedDatabase(data?: Uint8Array): Promise<Database> {
    const sqlInstance = await ensureSqlJs();
    const isolatedDb = new sqlInstance.Database(data);
    // Note: We don't run runMaintenance here because it's usually used for
    // merging existing data that already matches the schema or will be
    // handled by the merge engine.
    return isolatedDb;
}

/**
 * Export database to binary format (for encryption)
 */
export function exportDatabase(): Uint8Array {
    if (!db) throw new Error('Database not initialized');
    return db.export();
}

/**
 * Get internal database instance
 */
export function getDb(): Database | null {
    return db;
}

/**
 * Resets the in-memory database state
 */
export function resetDatabase(): void {
    db = null;
    SQL = null;
}

export function insertTransfer(transfer: ITransfer): void {
    if (!db) throw new Error('Database not initialized');

    db.run(
        `INSERT INTO transfers (
            id, date, amount, fromAccountId, toAccountId, fromTransactionId, toTransactionId, fromAccountNameSnapshot, toAccountNameSnapshot, memo, createdAt, updatedAt, deletedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            transfer.id,
            transfer.date,
            transfer.amount,
            transfer.fromAccountId,
            transfer.toAccountId,
            transfer.fromTransactionId,
            transfer.toTransactionId,
            transfer.fromAccountNameSnapshot,
            transfer.toAccountNameSnapshot,
            transfer.memo || null,
            transfer.createdAt,
            transfer.updatedAt,
            transfer.deletedAt || null
        ]
    );
}

export function insertTransaction(tx: ITransaction): void {
    if (!db) throw new Error('Database not initialized');

    const now: string = new Date().toISOString();
    const clientId: string = getClientId();

    // Insert transaction
    db.run(SQL_QUERIES.INSERT_TRANSACTION, [
        tx.id,
        tx.accountId,
        tx.payeeId,
        tx.date,
        tx.payee,
        tx.memo,
        tx.totalAmount,
        tx.status,
        tx.checkNumber || null,
        tx.importHash,
        tx.linkedTransferId || null,
        0, // isDeleted
        clientId,
        tx.createdAt || now,
        tx.updatedAt || now
    ]);

    // Insert splits
    for (const split of tx.splits) {
        db.run(SQL_QUERIES.INSERT_SPLIT, [
            split.id,
            tx.id,
            split.categoryId || null,
            split.memo,
            split.amount,
            0, // isDeleted
            clientId,
            tx.updatedAt || now
        ]);
    }
}

/**
 * Bulk insert transactions with their splits
 */
export function insertTransactions(txs: Array<ITransaction>): void {
    if (!db) throw new Error('Database not initialized');

    const now: string = new Date().toISOString();
    const clientId: string = getClientId();

    db.run('BEGIN TRANSACTION');
    try {
        for (const tx of txs) {
            // Insert transaction
            db.run(SQL_QUERIES.INSERT_TRANSACTION, [
                tx.id,
                tx.accountId,
                tx.payeeId,
                tx.date,
                tx.payee,
                tx.memo,
                tx.totalAmount,
                tx.status,
                tx.checkNumber || null,
                tx.importHash,
                tx.linkedTransferId || null,
                0, // isDeleted
                clientId,
                tx.createdAt || now,
                tx.updatedAt || now
            ]);

            // Insert splits
            for (const split of tx.splits) {
                db.run(SQL_QUERIES.INSERT_SPLIT, [
                    split.id,
                    tx.id,
                    split.categoryId || null,
                    split.memo,
                    split.amount,
                    0, // isDeleted
                    clientId,
                    tx.updatedAt || now
                ]);
            }
        }
        db.run('COMMIT');
    } catch (error: unknown) {
        db.run('ROLLBACK');
        throw error;
    }
}

/**
 * Optimized atomic batch import for reconciliation.
 * Executes all payee insertions, transaction updates, and transaction insertions in a single transaction.
 */
export function applyReconciliationBatch(
    newPayees: Array<IPayee>,
    txsToImport: Array<ITransaction>,
    txsToUpdate: Array<ITransaction>
): void {
    if (!db) throw new Error('Database not initialized');

    const now: string = new Date().toISOString();
    const clientId: string = getClientId();

    db.run('BEGIN TRANSACTION');
    try {
        // Insert new payees
        for (const payee of newPayees) {
            db.run(SQL_QUERIES.INSERT_PAYEE, [
                payee.id,
                payee.name,
                payee.address,
                payee.city,
                payee.state,
                payee.zipCode,
                payee.latitude,
                payee.longitude,
                payee.website,
                payee.phone,
                payee.notes,
                payee.defaultCategoryId,
                0, // isDeleted
                clientId,
                payee.createdAt || now,
                payee.updatedAt || now
            ]);
        }

        // Update existing transactions (e.g. marking as cleared)
        for (const tx of txsToUpdate) {
            db.run(SQL_QUERIES.UPDATE_TRANSACTION, [
                tx.accountId,
                tx.payeeId,
                tx.date,
                tx.payee,
                tx.memo,
                tx.totalAmount,
                tx.status,
                tx.checkNumber || null,
                tx.importHash,
                tx.linkedTransferId || null,
                0, // isDeleted
                clientId,
                tx.updatedAt || now,
                tx.id
            ]);
        }

        // Insert new transactions
        for (const tx of txsToImport) {
            db.run(SQL_QUERIES.INSERT_TRANSACTION, [
                tx.id,
                tx.accountId,
                tx.payeeId,
                tx.date,
                tx.payee,
                tx.memo,
                tx.totalAmount,
                tx.status,
                tx.checkNumber || null,
                tx.importHash,
                tx.linkedTransferId || null,
                0, // isDeleted
                clientId,
                tx.createdAt || now,
                tx.updatedAt || now
            ]);

            for (const split of tx.splits) {
                db.run(SQL_QUERIES.INSERT_SPLIT, [
                    split.id,
                    tx.id,
                    split.categoryId || null,
                    split.memo,
                    split.amount,
                    0, // isDeleted
                    clientId,
                    tx.updatedAt || now
                ]);
            }
        }

        db.run('COMMIT');
    } catch (error: unknown) {
        db.run('ROLLBACK');
        throw error;
    }
}

export function insertTransferAtomic(
    fromTx: ITransaction,
    toTx: ITransaction,
    transfer: ITransfer
): void {
    if (!db) throw new Error('Database not initialized');

    db.run('BEGIN TRANSACTION');
    try {
        insertTransaction(fromTx);
        insertTransaction(toTx);
        insertTransfer(transfer);
        db.run('COMMIT');
    } catch (error: unknown) {
        db.run('ROLLBACK');
        throw error;
    }
}

/**
 * Get all transactions with their splits (batched in a single splits query)
 */
export function getAllTransactions(): Array<ITransaction> {
    if (!db) throw new Error('Database not initialized');

    const txRows: Array<QueryExecResult> = db.exec(SQL_QUERIES.SELECT_ALL_TRANSACTIONS);
    if (txRows.length === 0) return new Array<ITransaction>();

    const txData: QueryExecResult | undefined = txRows.at(0);
    if (!txData) return new Array<ITransaction>();

    const splitsByTxId = new Map<string, Array<ISplit>>();
    const allSplitsResult: Array<QueryExecResult> = db.exec(SQL_QUERIES.SELECT_ALL_SPLITS);
    const splitData = allSplitsResult.at(0);
    if (splitData) {
        for (const splitRow of splitData.values) {
            const txId = splitRow[1] as string;
            const list = splitsByTxId.get(txId) ?? [];
            list.push({
                id: splitRow[0] as string,
                categoryId: (splitRow[2] as string) || null,
                memo: (splitRow[3] as string) || '',
                amount: splitRow[4] as number
            } satisfies ISplit);
            splitsByTxId.set(txId, list);
        }
    }

    const transactions: Array<ITransaction> = new Array<ITransaction>();
    for (const row of txData.values) {
        const txId: string = row[0]?.toString() || '';
        if (!txId) continue;

        const linkedTransferId = (row[10] as string | null) ?? undefined;
        transactions.push({
            id: txId,
            accountId: row[1] as string,
            payeeId: row[2] as string,
            date: row[3] as ISODateString,
            payee: row[4] as string,
            memo: (row[5] as string) ?? '',
            totalAmount: row[6] as number,
            status: row[7] as TransactionStatus,
            checkNumber: (row[8] as string | null) ?? null,
            importHash: (row[9] as string) ?? '',
            ...(linkedTransferId ? { linkedTransferId } : {}),
            createdAt: (row[11] as ISODateString) ?? ('' as ISODateString),
            updatedAt: (row[12] as ISODateString) ?? ('' as ISODateString),
            splits: splitsByTxId.get(txId) ?? []
        } satisfies ITransaction);
    }

    return transactions;
}

/**
 * Update a transaction
 */
export function updateTransaction(tx: ITransaction): void {
    if (!db) throw new Error('Database not initialized');

    const now: string = new Date().toISOString();
    const clientId: string = getClientId();
    const updatedAt: string = tx.updatedAt || now;

    db.run(SQL_QUERIES.UPDATE_TRANSACTION, [
        tx.accountId,
        tx.payeeId,
        tx.date,
        tx.payee,
        tx.memo,
        tx.totalAmount,
        tx.status,
        tx.checkNumber || null,
        tx.importHash,
        tx.linkedTransferId || null,
        0, // isDeleted
        clientId,
        updatedAt,
        tx.id
    ]);

    // Mark existing splits as deleted and re-insert (during update, deletedAt is set then cleared by re-insert)
    db.run(SQL_QUERIES.DELETE_SPLITS_BY_TRANSACTION, [updatedAt, updatedAt, tx.id]);
    for (const split of tx.splits) {
        db.run(SQL_QUERIES.INSERT_SPLIT, [
            split.id,
            tx.id,
            split.categoryId || null,
            split.memo,
            split.amount,
            0, // isDeleted
            clientId,
            updatedAt
        ]);
    }
}

/**
 * Delete a transaction and its splits
 */
export function deleteTransaction(txId: string): void {
    if (!db) throw new Error('Database not initialized');
    const now: string = new Date().toISOString();
    db.run(SQL_QUERIES.DELETE_TRANSACTION, [now, now, txId]);
    db.run(SQL_QUERIES.DELETE_SPLITS_BY_TRANSACTION, [now, now, txId]);
}

/**
 * Get all accounts
 */
export function getAllAccounts(includeDeleted = false): Array<IAccount> {
    if (!db) throw new Error('Database not initialized');

    const result: Array<QueryExecResult> = db.exec(
        includeDeleted
            ? SQL_QUERIES.SELECT_ALL_ACCOUNTS_INCLUDING_DELETED
            : SQL_QUERIES.SELECT_ALL_ACCOUNTS
    );
    if (result.length === 0 || !result[0]) return new Array<IAccount>();

    const deltaMap = new Map<string, { clearedDelta: Cents; pendingDelta: Cents }>();
    const deltaResult: Array<QueryExecResult> = db.exec(SQL_QUERIES.SELECT_ACCOUNT_BALANCE_DELTAS);
    if (deltaResult.length > 0 && deltaResult[0]?.values) {
        for (const dRow of deltaResult[0].values) {
            const accId = dRow[0] as string;
            const clearedDelta = (
                typeof dRow[1] === 'number' ? dRow[1] : Number(dRow[1] ?? 0)
            ) as Cents;
            const pendingDelta = (
                typeof dRow[2] === 'number' ? dRow[2] : Number(dRow[2] ?? 0)
            ) as Cents;
            if (accId) {
                deltaMap.set(accId, { clearedDelta, pendingDelta });
            }
        }
    }

    return result[0].values
        .map((row: Array<SqlValue>): IAccount => {
            const creditCardJson = row[18] as string | null;
            let creditCardDetails: ICreditCardDetails | undefined;
            if (creditCardJson) {
                try {
                    creditCardDetails = JSON.parse(creditCardJson) as ICreditCardDetails;
                } catch {
                    creditCardDetails = undefined;
                }
            }

            const accountId = row[0] as string;
            const openingBalance: Cents =
                typeof row[12] === 'number' ? (row[12] as Cents) : (Number(row[12] ?? 0) as Cents);
            const deltas = deltaMap.get(accountId);
            const computedCleared: Cents = openingBalance + (deltas?.clearedDelta ?? 0);
            const computedPending: Cents = openingBalance + (deltas?.pendingDelta ?? 0);

            const account: IAccount = {
                id: accountId,
                name: row[1] as string,
                type: row[2] as IAccount['type'],
                institutionName: row[3] as string,
                isActive: Boolean(row[4]),
                deletedAt: (row[5] as string) || null,
                createdAt: row[8] as ISODateString,
                updatedAt: row[9] as ISODateString,
                clearedBalance: computedCleared,
                pendingBalance: computedPending,
                ...(row[10] !== null && row[10] !== undefined
                    ? { accountNumber: row[10] as string }
                    : {}),
                ...(row[11] !== null && row[11] !== undefined
                    ? { abbreviation: row[11] as string }
                    : {}),
                ...(openingBalance !== 0 ? { openingBalance } : {}),
                ...(row[13] !== null && row[13] !== undefined
                    ? { openingDate: row[13] as ISODateString }
                    : {}),
                ...(row[14] !== null && row[14] !== undefined ? { notes: row[14] as string } : {}),
                ...(row[15] ? { isFavorite: true } : {}),
                ...(row[16] ? { isTaxRelated: true } : {}),
                ...(row[17] !== null && row[17] !== undefined
                    ? { linkedAccountId: row[17] as string }
                    : {}),
                ...(creditCardDetails ? { creditCardDetails } : {})
            };

            // Load loan details if applicable
            if (TypeGuards.isLoanAccount(account.type)) {
                const details = getLoanDetails(account.id);
                if (details) {
                    account.loanDetails = details;
                }
            }

            return account;
        })
        .filter(acc => includeDeleted || !acc.deletedAt);
}

/**
 * Insert or update an account
 */
export function insertAccount(account: IAccount): void {
    if (!db) throw new Error('Database not initialized');
    const now: string = new Date().toISOString();
    const clientId: string = getClientId();

    db.run(SQL_QUERIES.INSERT_ACCOUNT, [
        account.id,
        account.name,
        account.type,
        account.institutionName,
        account.isActive ? 1 : 0,
        account.deletedAt || null,
        0, // isDeleted
        clientId,
        account.createdAt || now,
        account.updatedAt || now,
        account.accountNumber ?? null,
        account.abbreviation ?? null,
        account.openingBalance ?? 0,
        account.openingDate ?? null,
        account.notes ?? null,
        account.isFavorite ? 1 : 0,
        account.isTaxRelated ? 1 : 0,
        account.linkedAccountId ?? null,
        account.creditCardDetails ? JSON.stringify(account.creditCardDetails) : null
    ]);

    // Insert loan details if present
    if (account.loanDetails) {
        insertLoanDetails(account.id, account.loanDetails);
    }
}

/**
 * Update an account's details
 */
export function updateAccount(account: IAccount): void {
    if (!db) throw new Error('Database not initialized');
    const now: string = new Date().toISOString();
    const clientId: string = getClientId();
    const updatedAt: string = account.updatedAt || now;

    db.run(SQL_QUERIES.UPDATE_ACCOUNT, [
        account.name,
        account.type,
        account.institutionName,
        account.isActive ? 1 : 0,
        account.deletedAt || null,
        0, // isDeleted
        clientId,
        updatedAt,
        account.accountNumber ?? null,
        account.abbreviation ?? null,
        account.openingBalance ?? 0,
        account.openingDate ?? null,
        account.notes ?? null,
        account.isFavorite ? 1 : 0,
        account.isTaxRelated ? 1 : 0,
        account.linkedAccountId ?? null,
        account.creditCardDetails ? JSON.stringify(account.creditCardDetails) : null,
        account.id
    ]);

    // Update loan details if present
    if (account.loanDetails) {
        // For simplicity, we delete and re-insert loan details for updates
        db?.run('DELETE FROM loan_details WHERE account_id = ?', [account.id]);
        insertLoanDetails(account.id, account.loanDetails);
    }
}

/**
 * Soft delete an account by setting deletedAt and isActive = 0
 */
export function softDeleteAccount(id: string): void {
    if (!db) throw new Error('Database not initialized');
    const now = new Date().toISOString();
    db.run(SQL_QUERIES.SOFT_DELETE_ACCOUNT, [now, now, id]);
}

/**
 * Cascade soft-delete an account: marks all its splits, transactions,
 * and the account itself as deleted in a single atomic transaction.
 * Prevents orphaned transaction data while preserving the audit trail.
 */
export function softDeleteAccountCascade(accountId: string): void {
    if (!db) throw new Error('Database not initialized');
    const now = new Date().toISOString();
    db.run('BEGIN');
    try {
        // 1. Soft-delete all splits belonging to this account's transactions
        db.run(
            `UPDATE splits
             SET isDeleted = 1, deletedAt = ?, updatedAt = ?
             WHERE transactionId IN (
                 SELECT id FROM transactions WHERE accountId = ? AND isDeleted = 0
             )`,
            [now, now, accountId]
        );
        // 2. Soft-delete all transactions for this account
        db.run(
            `UPDATE transactions
             SET isDeleted = 1, deletedAt = ?, updatedAt = ?
             WHERE accountId = ?`,
            [now, now, accountId]
        );
        // 3. Soft-delete the account itself (SOFT_DELETE_ACCOUNT sets deletedAt, isActive=0, isDeleted=1)
        db.run(SQL_QUERIES.SOFT_DELETE_ACCOUNT, [now, now, accountId]);
        db.run('COMMIT');
    } catch (err) {
        db.run('ROLLBACK');
        throw err;
    }
}

/**
 * Cascade restore an account: un-deletes account, its transactions, and splits.
 */
export function restoreAccountCascade(accountId: string): void {
    if (!db) throw new Error('Database not initialized');
    const now = new Date().toISOString();
    db.run('BEGIN');
    try {
        // 1. Un-delete all splits for this account's transactions
        db.run(
            `UPDATE splits
             SET isDeleted = 0, deletedAt = NULL, updatedAt = ?
             WHERE transactionId IN (
                 SELECT id FROM transactions WHERE accountId = ?
             )`,
            [now, accountId]
        );
        // 2. Un-delete all transactions for this account
        db.run(
            `UPDATE transactions
             SET isDeleted = 0, deletedAt = NULL, updatedAt = ?
             WHERE accountId = ?`,
            [now, accountId]
        );
        // 3. Un-delete the account itself (set isDeleted=0, deletedAt=NULL, isActive=1)
        db.run(
            `UPDATE accounts
             SET isDeleted = 0, deletedAt = NULL, isActive = 1, updatedAt = ?
             WHERE id = ?`,
            [now, accountId]
        );
        db.run('COMMIT');
    } catch (err) {
        db.run('ROLLBACK');
        throw err;
    }
}

/**
 * Permanently purge (hard delete) an account and all its associated data from SQLite.
 */
export function purgeAccountCascade(accountId: string): void {
    if (!db) throw new Error('Database not initialized');
    db.run('BEGIN');
    try {
        db.run(
            `DELETE FROM splits
             WHERE transactionId IN (SELECT id FROM transactions WHERE accountId = ?)`,
            [accountId]
        );
        db.run(
            `DELETE FROM recurring_splits
             WHERE scheduleId IN (SELECT id FROM recurring_schedules WHERE accountId = ?)`,
            [accountId]
        );
        db.run('DELETE FROM recurring_schedules WHERE accountId = ?', [accountId]);
        db.run('DELETE FROM transfers WHERE fromAccountId = ? OR toAccountId = ?', [
            accountId,
            accountId
        ]);
        db.run('DELETE FROM transactions WHERE accountId = ?', [accountId]);
        db.run('DELETE FROM loan_details WHERE account_id = ?', [accountId]);
        db.run('DELETE FROM accounts WHERE id = ?', [accountId]);
        db.run('COMMIT');
    } catch (err) {
        db.run('ROLLBACK');
        throw err;
    }
}

/**
 * Get all trashed (soft-deleted) accounts.
 */
export function getTrashedAccounts(): Array<IAccount> {
    return getAllAccounts(true).filter(acc => !!acc.deletedAt);
}

/**
 * Permanently purge all trashed accounts.
 */
export function purgeAllTrashedAccounts(): void {
    if (!db) throw new Error('Database not initialized');
    const trashed = getTrashedAccounts();
    for (const acc of trashed) {
        purgeAccountCascade(acc.id);
    }
}

/**
 * Insert loan details for an account
 */
export function insertLoanDetails(accountId: string, details: ILoanDetails): void {
    if (!db) throw new Error('Database not initialized');
    const now: string = new Date().toISOString();
    const clientId: string = getClientId();

    db.run(SQL_QUERIES.INSERT_LOAN_DETAILS, [
        accountId,
        details.originalAmount,
        details.interestRate,
        details.termMonths,
        details.monthlyPayment,
        details.paymentDueDay,
        details.startDate,
        details.metadata ? JSON.stringify(details.metadata) : null,
        0, // isDeleted
        clientId,
        now,
        now,
        details.principalAndInterestPayment ?? null,
        details.balloonAmount ?? null,
        details.paymentFrequency ?? null,
        details.compoundingFrequency ?? null,
        details.isAdjustableRate ? 1 : 0,
        details.nextRateAdjustmentDate ?? null,
        details.nextAdjustmentRate ?? null,
        details.linkedAssetAccountId ?? null,
        details.interestCategoryId ?? null
    ]);
}

/**
 * Get loan details for an account
 */
export function getLoanDetails(accountId: string): ILoanDetails | undefined {
    if (!db) throw new Error('Database not initialized');
    const result: Array<QueryExecResult> = db.exec(SQL_QUERIES.SELECT_LOAN_DETAILS, [accountId]);

    if (result.length === 0 || !result[0] || result[0].values.length === 0) return undefined;

    const row: Array<SqlValue> | undefined = result[0].values.at(0);
    if (!row) return undefined;

    // Schema:
    // 0: account_id
    // 1: original_amount
    // 2: interest_rate
    // 3: term_months
    // 4: monthly_payment
    // 5: payment_due_day
    // 6: start_date
    // 7: metadata
    // 8: principal_and_interest_payment
    // 9: balloon_amount
    // 10: payment_frequency
    // 11: compounding_frequency
    // 12: is_adjustable_rate
    // 13: next_rate_adjustment_date
    // 14: next_adjustment_rate
    // 15: linked_asset_account_id
    // 16: interest_category_id

    const metadataJson = row[7] as string | null;

    return {
        originalAmount: row[1] as Cents,
        interestRate: row[2] as number,
        termMonths: row[3] as number,
        monthlyPayment: row[4] as Cents,
        paymentDueDay: row[5] as number,
        startDate: row[6] as ISODateString,
        metadata: metadataJson ? JSON.parse(metadataJson) : undefined,
        ...(typeof row[8] === 'number' ? { principalAndInterestPayment: row[8] as Cents } : {}),
        ...(typeof row[9] === 'number' ? { balloonAmount: row[9] as Cents } : {}),
        ...(row[10] !== null && row[10] !== undefined
            ? { paymentFrequency: row[10] as Frequency }
            : {}),
        ...(row[11] !== null && row[11] !== undefined
            ? { compoundingFrequency: row[11] as Frequency }
            : {}),
        ...(row[12] ? { isAdjustableRate: true } : {}),
        ...(row[13] !== null && row[13] !== undefined
            ? { nextRateAdjustmentDate: row[13] as ISODateString }
            : {}),
        ...(typeof row[14] === 'number' ? { nextAdjustmentRate: row[14] as number } : {}),
        ...(row[15] !== null && row[15] !== undefined
            ? { linkedAssetAccountId: row[15] as string }
            : {}),
        ...(row[16] !== null && row[16] !== undefined
            ? { interestCategoryId: row[16] as string }
            : {})
    };
}

/**
 * Get all payees
 */
export function getAllPayees(): Array<IPayee> {
    if (!db) throw new Error('Database not initialized');

    const result: Array<QueryExecResult> = db.exec(SQL_QUERIES.SELECT_ALL_PAYEES);
    if (result.length === 0 || !result[0]) return new Array<IPayee>();

    return result[0].values.map(
        (row: Array<SqlValue>): IPayee => ({
            id: row[0] as string,
            name: row[1] as string,
            address: row[2] as string | null,
            city: row[3] as string | null,
            state: row[4] as string | null,
            zipCode: row[5] as string | null,
            latitude: row[6] as number | null,
            longitude: row[7] as number | null,
            website: row[8] as string | null,
            phone: row[9] as string | null,
            notes: row[10] as string | null,
            defaultCategoryId: row[11] as string | null,
            createdAt: row[12] as ISODateString,
            updatedAt: row[13] as ISODateString
        })
    );
}

/**
 * Get a payee by name (case sensitive)
 */
export function getPayeeByName(name: string): IPayee | null {
    if (!db) throw new Error('Database not initialized');
    const result: Array<QueryExecResult> = db.exec(SQL_QUERIES.SELECT_PAYEE_BY_NAME, [name]);
    if (result.length === 0 || !result[0] || result[0].values.length === 0) return null;

    const row: Array<SqlValue> | undefined = result[0].values.at(0);
    if (!row) return null;

    return {
        id: row[0] as string,
        name: row[1] as string,
        address: row[2] as string | null,
        city: row[3] as string | null,
        state: row[4] as string | null,
        zipCode: row[5] as string | null,
        latitude: row[6] as number | null,
        longitude: row[7] as number | null,
        website: row[8] as string | null,
        phone: row[9] as string | null,
        notes: row[10] as string | null,
        defaultCategoryId: row[11] as string | null,
        createdAt: row[12] as ISODateString,
        updatedAt: row[13] as ISODateString
    };
}

/**
 * Insert a payee record
 */
export function insertPayee(payee: IPayee): void {
    if (!db) throw new Error('Database not initialized');
    const now: string = new Date().toISOString();
    const clientId: string = getClientId();

    db.run(SQL_QUERIES.INSERT_PAYEE, [
        payee.id,
        payee.name,
        payee.address,
        payee.city,
        payee.state,
        payee.zipCode,
        payee.latitude,
        payee.longitude,
        payee.website,
        payee.phone,
        payee.notes,
        payee.defaultCategoryId,
        0, // isDeleted
        clientId,
        payee.createdAt || now,
        payee.updatedAt || now
    ]);
}

/**
 * Update an existing payee record
 */
export function updatePayee(payee: IPayee): void {
    if (!db) throw new Error('Database not initialized');
    const now: string = new Date().toISOString();
    const clientId: string = getClientId();
    const updatedAt: string = payee.updatedAt || now;

    db.run(SQL_QUERIES.UPDATE_PAYEE, [
        payee.name,
        payee.address,
        payee.city,
        payee.state,
        payee.zipCode,
        payee.latitude,
        payee.longitude,
        payee.website,
        payee.phone,
        payee.notes,
        payee.defaultCategoryId,
        clientId,
        updatedAt,
        payee.id
    ]);
}

/**
 * Insert a category record
 */
export function insertCategory(category: ICategory): void {
    if (!db) throw new Error('Database not initialized');
    const now: string = new Date().toISOString();
    const clientId: string = getClientId();

    db.run(SQL_QUERIES.INSERT_CATEGORY, [
        category.id,
        category.parentId || null,
        category.name,
        category.description || null,
        category.isActive ? 1 : 0,
        0, // isDeleted
        clientId,
        category.createdAt || now,
        category.updatedAt || now
    ]);
}

/**
 * Update an existing category record
 */
export function updateCategory(category: ICategory): void {
    if (!db) throw new Error('Database not initialized');
    const now: string = new Date().toISOString();
    const clientId: string = getClientId();
    const updatedAt: string = category.updatedAt || now;

    db.run(SQL_QUERIES.UPDATE_CATEGORY, [
        category.parentId || null,
        category.name,
        category.description || null,
        category.isActive ? 1 : 0,
        clientId,
        updatedAt,
        category.id
    ]);
}

/**
 * Soft-delete a category and unlink dependent splits, recurring splits, payees, and aliases.
 */
export function deleteCategory(categoryId: string): void {
    if (!db) throw new Error('Database not initialized');
    const now: string = new Date().toISOString();
    db.run('BEGIN TRANSACTION');
    try {
        db.run('UPDATE splits SET categoryId = NULL, updatedAt = ? WHERE categoryId = ?', [
            now,
            categoryId
        ]);
        db.run(
            'UPDATE recurring_splits SET categoryId = NULL, updatedAt = ? WHERE categoryId = ?',
            [now, categoryId]
        );
        db.run(
            'UPDATE payees SET defaultCategoryId = NULL, updatedAt = ? WHERE defaultCategoryId = ?',
            [now, categoryId]
        );
        db.run('DELETE FROM category_aliases WHERE categoryId = ?', [categoryId]);
        db.run('UPDATE categories SET parentId = NULL, updatedAt = ? WHERE parentId = ?', [
            now,
            categoryId
        ]);
        db.run(SQL_QUERIES.DELETE_CATEGORY, [now, categoryId]);
        db.run('COMMIT');
    } catch (e: unknown) {
        db.run('ROLLBACK');
        throw e;
    }
}

/**
 * Get all categories
 */
export function getAllCategories(): Array<ICategory> {
    if (!db) throw new Error('Database not initialized');

    const result: Array<QueryExecResult> = db.exec(SQL_QUERIES.SELECT_ALL_CATEGORIES);
    if (result.length === 0 || !result[0]) return new Array<ICategory>();

    return result[0].values.map(
        (row: Array<SqlValue>): ICategory => ({
            id: row[0] as string,
            parentId: row[1] as string | null,
            name: row[2] as string,
            description: row[3] as string | null,
            isActive: Boolean(row[4]),
            createdAt: row[5] as ISODateString,
            updatedAt: row[6] as ISODateString
        })
    );
}

export function getUserSetting(key: string): string | null {
    if (!db) throw new Error('Database not initialized');
    const result: Array<QueryExecResult> = db.exec(SQL_QUERIES.SELECT_USER_SETTING, [key]);

    if (result.length === 0 || !result[0] || result[0].values.length === 0) return null;
    return (result[0].values[0]?.[0] as string) || null;
}

/**
 * Get all user settings as key-value pairs
 */
export function getAllUserSettings(): Record<string, string> {
    if (!db) return {};
    const result: Array<QueryExecResult> = db.exec('SELECT key, value FROM user_settings');
    if (result.length === 0 || !result[0]) return {};

    const settings: Record<string, string> = {};
    for (const row of result[0].values) {
        if (row[0] !== null && row[0] !== undefined) {
            settings[row[0] as string] = (row[1] as string) || '';
        }
    }
    return settings;
}

/**
 * Set a user setting
 */
export function setUserSetting(key: string, value: string): void {
    if (!db) throw new Error('Database not initialized');
    const now: string = new Date().toISOString();
    db.run(SQL_QUERIES.INSERT_USER_SETTING, [key, value, now]);
}

/**
 * Get a sync metadata value by key
 */
export function getSyncMetadata(key: string): string | null {
    if (!db) throw new Error('Database not initialized');
    const result: Array<QueryExecResult> = db.exec(SQL_QUERIES.SELECT_SYNC_METADATA, [key]);

    if (result.length === 0 || !result[0] || result[0].values.length === 0) return null;
    return (result[0].values[0]?.[0] as string) || null;
}

/**
 * Set a sync metadata value
 */
export function setSyncMetadata(key: string, value: string): void {
    if (!db) throw new Error('Database not initialized');
    const now: string = new Date().toISOString();
    db.run(SQL_QUERIES.INSERT_SYNC_METADATA, [key, value, now]);
}

/**
 * Clear all data (for testing)
 */
export function clearDatabase(): void {
    if (!db) throw new Error('Database not initialized');

    db.run('BEGIN TRANSACTION');
    try {
        db.run(SQL_QUERIES.DELETE_ALL_SPLITS, [new Date().toISOString(), new Date().toISOString()]);
        db.run(SQL_QUERIES.DELETE_ALL_TRANSACTIONS, [
            new Date().toISOString(),
            new Date().toISOString()
        ]);
        db.run('UPDATE categories SET isDeleted = 1, updatedAt = ?', [new Date().toISOString()]);
        db.run('UPDATE payees SET isDeleted = 1, updatedAt = ?', [new Date().toISOString()]);
        db.run('UPDATE accounts SET isDeleted = 1, updatedAt = ?', [new Date().toISOString()]);
        db.run('UPDATE recurring_schedules SET isDeleted = 1, updatedAt = ?', [
            new Date().toISOString()
        ]);
        db.run('UPDATE recurring_splits SET isDeleted = 1, updatedAt = ?', [
            new Date().toISOString()
        ]);
        db.run('UPDATE loan_details SET isDeleted = 1, updated_at = ?', [new Date().toISOString()]);
        db.run('UPDATE transfers SET isDeleted = 1, updatedAt = ?', [new Date().toISOString()]);
        db.run('DELETE FROM category_aliases');
        // User settings and Sync metadata are preserved
        db.run('COMMIT');
    } catch (e) {
        db.run('ROLLBACK');
        throw e;
    }
}
/**
 * Get all recurring schedules
 */
export function getAllRecurringSchedules(): Array<IRecurringSchedule> {
    if (!db) throw new Error('Database not initialized');

    const result = db.exec(SQL_QUERIES.SELECT_ALL_RECURRING_SCHEDULES);
    if (result.length === 0 || !result[0]) return [];

    return result[0].values.map(row => {
        const scheduleId = row[0] as string;

        // Fetch splits for this schedule
        const splitResult = db?.exec(SQL_QUERIES.SELECT_RECURRING_SPLITS_BY_SCHEDULE, [scheduleId]);
        const splits: Array<ISplit> = [];

        if (splitResult && splitResult[0]) {
            for (const splitRow of splitResult[0].values) {
                splits.push({
                    id: splitRow[0] as string,
                    amount: splitRow[4] as number,
                    memo: (splitRow[3] as string) || '',
                    categoryId: (splitRow[2] as string) || null
                });
            }
        }

        return {
            id: scheduleId,
            accountId: row[1] as string,
            payee: row[2] as string,
            amount: row[3] as number,
            type: row[4] as IRecurringSchedule['type'],
            frequency: row[5] as IRecurringSchedule['frequency'],
            paymentMethod: row[6] as IRecurringSchedule['paymentMethod'],
            startDate: row[7] as ISODateString,
            endDate: (row[8] as string) || null,
            nextDueDate: row[9] as ISODateString,
            lastOccurredDate: (row[10] as string) || null,
            memo: row[11] as string,
            autoPost: Boolean(row[12]),
            isActive: Boolean(row[13]),
            splits
        };
    }) as Array<IRecurringSchedule>;
}

/**
 * Insert a new recurring schedule
 */
export function insertRecurringSchedule(schedule: IRecurringSchedule): void {
    if (!db) throw new Error('Database not initialized');
    const now: string = new Date().toISOString();
    const clientId: string = getClientId();

    db.run(SQL_QUERIES.INSERT_RECURRING_SCHEDULE, [
        schedule.id,
        schedule.accountId,
        schedule.payee || '',
        schedule.amount || 0,
        schedule.type,
        schedule.frequency || 'monthly',
        schedule.paymentMethod || 'electronic_transfer',
        schedule.startDate || now.slice(0, 10),
        schedule.endDate || null,
        schedule.nextDueDate || now.slice(0, 10),
        schedule.lastOccurredDate || null,
        schedule.memo || '',
        schedule.autoPost ? 1 : 0,
        schedule.isActive ? 1 : 0,
        0, // isDeleted
        clientId,
        now,
        now
    ]);

    // Insert splits
    if (schedule.splits) {
        for (const split of schedule.splits) {
            db.run(SQL_QUERIES.INSERT_RECURRING_SPLIT, [
                split.id,
                schedule.id,
                split.categoryId || null,
                split.memo || '',
                split.amount || 0,
                0, // isDeleted
                clientId,
                now
            ]);
        }
    }
}

/**
 * Update an existing recurring schedule
 */
export function updateRecurringSchedule(schedule: IRecurringSchedule): void {
    if (!db) throw new Error('Database not initialized');
    const now: string = new Date().toISOString();
    const clientId: string = getClientId();

    db.run(SQL_QUERIES.UPDATE_RECURRING_SCHEDULE, [
        schedule.accountId,
        schedule.payee || '',
        schedule.amount || 0,
        schedule.type,
        schedule.frequency || 'monthly',
        schedule.paymentMethod || 'electronic_transfer',
        schedule.startDate || now.slice(0, 10),
        schedule.endDate || null,
        schedule.nextDueDate || now.slice(0, 10),
        schedule.lastOccurredDate || null,
        schedule.memo || '',
        schedule.autoPost ? 1 : 0,
        schedule.isActive ? 1 : 0,
        0, // isDeleted
        clientId,
        now,
        schedule.id
    ]);

    // Update splits (delete and re-insert)
    db.run(SQL_QUERIES.DELETE_RECURRING_SPLITS_BY_SCHEDULE, [now, schedule.id]);
    if (schedule.splits) {
        for (const split of schedule.splits) {
            db.run(SQL_QUERIES.INSERT_RECURRING_SPLIT, [
                split.id,
                schedule.id,
                split.categoryId || null,
                split.memo || '',
                split.amount || 0,
                0, // isDeleted
                clientId,
                now
            ]);
        }
    }
}

/**
 * Delete a recurring schedule and its splits
 */
export function deleteRecurringSchedule(id: string): void {
    if (!db) throw new Error('Database not initialized');
    const now: string = new Date().toISOString();
    db.run('BEGIN TRANSACTION');
    try {
        db.run(SQL_QUERIES.DELETE_RECURRING_SPLITS_BY_SCHEDULE, [now, id]);
        db.run(SQL_QUERIES.DELETE_RECURRING_SCHEDULE, [now, id]);
        db.run('COMMIT');
    } catch (e: unknown) {
        db.run('ROLLBACK');
        throw e;
    }
}
export function deletePayee(payeeId: string): void {
    if (!db) throw new Error('Database not initialized');
    const now: string = new Date().toISOString();
    db.run(SQL_QUERIES.DELETE_PAYEE, [now, payeeId]);
}

/**
 * Merges sourcePayee into targetPayee:
 * 1. Updates transactions referencing sourcePayee (payeeId and/or payee string) to targetPayee.
 * 2. Updates recurring schedules referencing sourcePayee to targetPayee.
 * 3. Soft-deletes sourcePayee.
 */
export function mergePayeesInDb(
    sourcePayeeId: string,
    targetPayeeId: string
): { affectedTransactions: number; affectedSchedules: number } {
    if (!db) throw new Error('Database not initialized');
    const now: string = new Date().toISOString();

    const allPayees = getAllPayees();
    const source = allPayees.find(p => p.id === sourcePayeeId);
    const target = allPayees.find(p => p.id === targetPayeeId);
    if (!source || !target) {
        throw new Error('Source or target payee not found');
    }

    const txCountRes = db.exec(
        'SELECT COUNT(*) FROM transactions WHERE payeeId = ? AND isDeleted = 0',
        [sourcePayeeId]
    );
    const affectedTransactions = (txCountRes[0]?.values[0]?.[0] as number) || 0;

    const schedCountRes = db.exec(
        'SELECT COUNT(*) FROM recurring_schedules WHERE (payee = ? OR payee = ?) AND isDeleted = 0',
        [source.name, sourcePayeeId]
    );
    const affectedSchedules = (schedCountRes[0]?.values[0]?.[0] as number) || 0;

    db.run('BEGIN TRANSACTION');
    try {
        // Update all transactions to point to target payee
        db.run(
            `UPDATE transactions 
             SET payeeId = ?, payee = ?, updatedAt = ? 
             WHERE payeeId = ?`,
            [targetPayeeId, target.name, now, sourcePayeeId]
        );

        // Update recurring schedules
        db.run(
            `UPDATE recurring_schedules 
             SET payee = ?, updatedAt = ? 
             WHERE (payee = ? OR payee = ?)`,
            [target.name, now, source.name, sourcePayeeId]
        );

        // Soft-delete source payee
        db.run(SQL_QUERIES.DELETE_PAYEE, [now, sourcePayeeId]);

        db.run('COMMIT');
    } catch (err) {
        db.run('ROLLBACK');
        throw err;
    }

    return { affectedTransactions, affectedSchedules };
}

/**
 * Get the mapped categoryId for a specific QIF category alias.
 */
export function getCategoryAlias(alias: string): string | null {
    if (!db) throw new Error('Database not initialized');
    const result = db.exec(SQL_QUERIES.SELECT_CATEGORY_ALIAS, [alias]);
    if (result.length === 0 || !result[0]) return null;
    return result[0].values[0]?.[0] as string | null;
}

/**
 * Upsert a category alias mapping.
 */
export function upsertCategoryAlias(alias: string, categoryId: string): void {
    if (!db) throw new Error('Database not initialized');
    db.run(SQL_QUERIES.UPSERT_CATEGORY_ALIAS, [alias, categoryId]);
}
