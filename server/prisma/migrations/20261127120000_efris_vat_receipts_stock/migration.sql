-- AlterTable
ALTER TABLE `companies` ADD COLUMN `vat_registered` BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE `credit_notes` ADD COLUMN `efris_reference_no` VARCHAR(100) NULL,
    ADD COLUMN `efris_submitted_at` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `invoices` ADD COLUMN `efris_invoice_kind` VARCHAR(2) NULL;

-- AlterTable
ALTER TABLE `purchase_order_line_items` ADD COLUMN `consumable_id` INTEGER NULL;

-- AlterTable
ALTER TABLE `suppliers` ADD COLUMN `tin` VARCHAR(50) NULL;

-- AddForeignKey
ALTER TABLE `purchase_order_line_items` ADD CONSTRAINT `purchase_order_line_items_consumable_id_fkey` FOREIGN KEY (`consumable_id`) REFERENCES `consumables`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

