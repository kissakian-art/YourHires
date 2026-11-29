-- AlterTable
ALTER TABLE `bookings` ADD COLUMN `cancellation_kept` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN `cancellation_refund` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN `cancelled_by` VARCHAR(150) NULL,
    ADD COLUMN `refund_method` VARCHAR(50) NULL;
