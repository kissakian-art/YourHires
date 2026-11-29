-- AlterTable
ALTER TABLE `items` ADD COLUMN `min_deposit` DECIMAL(15, 2) NOT NULL DEFAULT 0.00;

-- AlterTable
ALTER TABLE `serialized_assets` ADD COLUMN `min_deposit` DECIMAL(15, 2) NOT NULL DEFAULT 0.00;

