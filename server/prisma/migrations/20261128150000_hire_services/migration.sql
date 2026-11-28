-- AlterTable
ALTER TABLE `invoice_line_items` ADD COLUMN `efris_commodity` VARCHAR(50) NULL,
    ADD COLUMN `efris_item_code` VARCHAR(100) NULL,
    ADD COLUMN `efris_item_name` VARCHAR(255) NULL,
    ADD COLUMN `efris_unit` VARCHAR(10) NULL;

-- AlterTable
ALTER TABLE `items` ADD COLUMN `hire_service_id` INTEGER NULL;

-- AlterTable
ALTER TABLE `serialized_assets` ADD COLUMN `hire_service_id` INTEGER NULL;

-- CreateTable
CREATE TABLE `hire_services` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `company_id` INTEGER NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `sku` VARCHAR(50) NULL,
    `daily_rate` DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
    `unit_of_measure_id` INTEGER NULL,
    `tax_rate_id` INTEGER NULL,
    `commodity_code` VARCHAR(50) NULL,
    `efris_item_code` VARCHAR(100) NULL,
    `efris_product_code` VARCHAR(100) NULL,
    `efris_registered_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `hire_services_company_id_idx`(`company_id`),
    UNIQUE INDEX `hire_services_company_id_name_key`(`company_id`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `items` ADD CONSTRAINT `items_hire_service_id_fkey` FOREIGN KEY (`hire_service_id`) REFERENCES `hire_services`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `serialized_assets` ADD CONSTRAINT `serialized_assets_hire_service_id_fkey` FOREIGN KEY (`hire_service_id`) REFERENCES `hire_services`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hire_services` ADD CONSTRAINT `hire_services_company_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hire_services` ADD CONSTRAINT `hire_services_unit_of_measure_id_fkey` FOREIGN KEY (`unit_of_measure_id`) REFERENCES `units_of_measure`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `hire_services` ADD CONSTRAINT `hire_services_tax_rate_id_fkey` FOREIGN KEY (`tax_rate_id`) REFERENCES `tax_rates`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

