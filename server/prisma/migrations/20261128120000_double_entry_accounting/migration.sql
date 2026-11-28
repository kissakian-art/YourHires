-- AlterTable
ALTER TABLE `companies` ADD COLUMN `ledger_started_at` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `expenses` ADD COLUMN `bill_id` INTEGER NULL,
    ADD COLUMN `category_id` INTEGER NULL,
    ADD COLUMN `created_by` VARCHAR(150) NULL,
    ADD COLUMN `description` VARCHAR(255) NULL,
    ADD COLUMN `number` VARCHAR(20) NULL,
    ADD COLUMN `paid_from` VARCHAR(20) NULL,
    ADD COLUMN `payee` VARCHAR(150) NULL,
    ADD COLUMN `petty_cash_id` INTEGER NULL,
    ADD COLUMN `reference` VARCHAR(100) NULL,
    ADD COLUMN `spent_at` DATETIME(3) NULL,
    ADD COLUMN `status` VARCHAR(10) NOT NULL DEFAULT 'RECORDED',
    ADD COLUMN `tax_amount` DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN `void_reason` VARCHAR(255) NULL,
    ADD COLUMN `voided_at` DATETIME(3) NULL,
    ADD COLUMN `voided_by` VARCHAR(150) NULL;

-- CreateTable
CREATE TABLE `ledger_accounts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `company_id` INTEGER NOT NULL,
    `code` VARCHAR(20) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `type` VARCHAR(10) NOT NULL,
    `system_key` VARCHAR(30) NULL,
    `description` VARCHAR(255) NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ledger_accounts_company_id_code_key`(`company_id`, `code`),
    UNIQUE INDEX `ledger_accounts_company_id_system_key_key`(`company_id`, `system_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `journal_entries` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `company_id` INTEGER NOT NULL,
    `date` DATETIME(3) NOT NULL,
    `memo` VARCHAR(255) NOT NULL,
    `reference` VARCHAR(100) NULL,
    `source_type` VARCHAR(20) NOT NULL,
    `source_id` INTEGER NULL,
    `source_key` VARCHAR(60) NULL,
    `fingerprint` VARCHAR(64) NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'POSTED',
    `voided_at` DATETIME(3) NULL,
    `void_reason` VARCHAR(255) NULL,
    `created_by` VARCHAR(150) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `journal_entries_company_id_date_idx`(`company_id`, `date`),
    UNIQUE INDEX `journal_entries_company_id_source_key_key`(`company_id`, `source_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `journal_lines` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `company_id` INTEGER NOT NULL,
    `entry_id` INTEGER NOT NULL,
    `account_id` INTEGER NOT NULL,
    `debit` DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    `credit` DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    `memo` VARCHAR(255) NULL,

    INDEX `journal_lines_company_id_account_id_idx`(`company_id`, `account_id`),
    INDEX `journal_lines_entry_id_idx`(`entry_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `expense_categories` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `company_id` INTEGER NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `account_id` INTEGER NOT NULL,
    `monthly_budget` DECIMAL(14, 2) NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `expense_categories_company_id_name_key`(`company_id`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `expense_attachments` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `company_id` INTEGER NOT NULL,
    `expense_id` INTEGER NOT NULL,
    `file_name` VARCHAR(150) NOT NULL,
    `mime_type` VARCHAR(80) NOT NULL,
    `size` INTEGER NOT NULL,
    `data` LONGTEXT NOT NULL,
    `created_by` VARCHAR(150) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `expense_attachments_company_id_expense_id_idx`(`company_id`, `expense_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `supplier_bills` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `company_id` INTEGER NOT NULL,
    `supplier_id` INTEGER NOT NULL,
    `number` VARCHAR(20) NOT NULL,
    `source` VARCHAR(20) NOT NULL,
    `source_id` INTEGER NULL,
    `supplier_ref` VARCHAR(100) NULL,
    `description` VARCHAR(255) NOT NULL,
    `bill_date` DATETIME(3) NOT NULL,
    `due_date` DATETIME(3) NULL,
    `total` DECIMAL(14, 2) NOT NULL,
    `amount_paid` DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    `status` VARCHAR(10) NOT NULL DEFAULT 'OPEN',
    `created_by` VARCHAR(150) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `supplier_bills_company_id_status_idx`(`company_id`, `status`),
    UNIQUE INDEX `supplier_bills_company_id_number_key`(`company_id`, `number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `supplier_bill_payments` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `company_id` INTEGER NOT NULL,
    `bill_id` INTEGER NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `paid_from` VARCHAR(20) NOT NULL,
    `paid_at` DATETIME(3) NOT NULL,
    `reference` VARCHAR(100) NULL,
    `created_by` VARCHAR(150) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `voided_at` DATETIME(3) NULL,

    INDEX `supplier_bill_payments_company_id_bill_id_idx`(`company_id`, `bill_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `petty_cash_requests` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `company_id` INTEGER NOT NULL,
    `number` VARCHAR(20) NOT NULL,
    `requested_by` VARCHAR(150) NOT NULL,
    `reason` VARCHAR(255) NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'PENDING',
    `approved_amount` DECIMAL(14, 2) NULL,
    `decided_by` VARCHAR(150) NULL,
    `decided_at` DATETIME(3) NULL,
    `decision_note` VARCHAR(255) NULL,
    `issued_amount` DECIMAL(14, 2) NULL,
    `issued_from` VARCHAR(20) NULL,
    `issued_by` VARCHAR(150) NULL,
    `issued_at` DATETIME(3) NULL,
    `returned_amount` DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    `returned_into` VARCHAR(20) NULL,
    `settled_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `petty_cash_requests_company_id_number_key`(`company_id`, `number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `expenses_company_id_spent_at_idx` ON `expenses`(`company_id`, `spent_at`);

-- AddForeignKey
ALTER TABLE `expenses` ADD CONSTRAINT `expenses_category_id_fkey` FOREIGN KEY (`category_id`) REFERENCES `expense_categories`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `journal_lines` ADD CONSTRAINT `journal_lines_entry_id_fkey` FOREIGN KEY (`entry_id`) REFERENCES `journal_entries`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `journal_lines` ADD CONSTRAINT `journal_lines_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `ledger_accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `expense_categories` ADD CONSTRAINT `expense_categories_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `ledger_accounts`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `expense_attachments` ADD CONSTRAINT `expense_attachments_expense_id_fkey` FOREIGN KEY (`expense_id`) REFERENCES `expenses`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `supplier_bills` ADD CONSTRAINT `supplier_bills_supplier_id_fkey` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `supplier_bill_payments` ADD CONSTRAINT `supplier_bill_payments_bill_id_fkey` FOREIGN KEY (`bill_id`) REFERENCES `supplier_bills`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

