-- DropIndex
DROP INDEX `journal_entries_company_id_source_key_key` ON `journal_entries`;

-- AlterTable
ALTER TABLE `companies` ADD COLUMN `books_locked_until` DATETIME(3) NULL,
    ADD COLUMN `ledger_version` INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `consumable_logs` ADD COLUMN `unit_cost` DECIMAL(14, 4) NULL;

-- AlterTable
ALTER TABLE `invoice_line_items` ADD COLUMN `cost_snapshot` DECIMAL(14, 2) NULL;

-- AlterTable
ALTER TABLE `journal_entries` ADD COLUMN `kind` VARCHAR(12) NOT NULL DEFAULT 'ORIGINAL',
    ADD COLUMN `reversal_of_id` INTEGER NULL;

-- AlterTable
ALTER TABLE `petty_cash_requests` ADD COLUMN `spent_amount` DECIMAL(14, 2) NOT NULL DEFAULT 0.00;

-- AlterTable
ALTER TABLE `purchase_orders` ADD COLUMN `received_at` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `supplier_bill_payments` ADD COLUMN `request_key` VARCHAR(64) NULL;

-- CreateTable
CREATE TABLE `ledger_source_states` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `company_id` INTEGER NOT NULL,
    `source_key` VARCHAR(60) NOT NULL,
    `current_entry_id` INTEGER NULL,
    `fingerprint` VARCHAR(64) NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'OK',
    `problem` VARCHAR(255) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `ledger_source_states_company_id_status_idx`(`company_id`, `status`),
    UNIQUE INDEX `ledger_source_states_company_id_source_key_key`(`company_id`, `source_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `journal_entries_company_id_source_key_idx` ON `journal_entries`(`company_id`, `source_key`);

-- CreateIndex
CREATE UNIQUE INDEX `supplier_bill_payments_company_id_request_key_key` ON `supplier_bill_payments`(`company_id`, `request_key`);


-- Backfill: what each petty cash float has already had spent from it.
UPDATE `petty_cash_requests` p
SET p.`spent_amount` = (
  SELECT COALESCE(SUM(e.`amount`), 0) FROM `expenses` e
  WHERE e.`petty_cash_id` = p.`id` AND e.`status` = 'RECORDED'
);
