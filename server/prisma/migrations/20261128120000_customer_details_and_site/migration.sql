-- AlterTable
ALTER TABLE `bookings` ADD COLUMN `site_address` VARCHAR(255) NULL;

-- AlterTable
ALTER TABLE `customers` ADD COLUMN `address` VARCHAR(255) NULL,
    ADD COLUMN `contact_person` VARCHAR(150) NULL,
    ADD COLUMN `customer_type` VARCHAR(20) NOT NULL DEFAULT 'INDIVIDUAL',
    ADD COLUMN `district` VARCHAR(100) NULL,
    ADD COLUMN `email` VARCHAR(150) NULL,
    ADD COLUMN `guarantor_name` VARCHAR(150) NULL,
    ADD COLUMN `guarantor_phone` VARCHAR(40) NULL,
    ADD COLUMN `guarantor_relation` VARCHAR(60) NULL,
    ADD COLUMN `id_number` VARCHAR(50) NULL,
    ADD COLUMN `id_type` VARCHAR(20) NULL,
    ADD COLUMN `notes` TEXT NULL,
    ADD COLUMN `phone` VARCHAR(40) NULL,
    ADD COLUMN `phone_alt` VARCHAR(40) NULL;

-- AlterTable
ALTER TABLE `rental_orders` ADD COLUMN `site_address` VARCHAR(255) NULL;

-- CreateTable
CREATE TABLE `customer_documents` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `company_id` INTEGER NOT NULL,
    `customer_id` INTEGER NOT NULL,
    `file_name` VARCHAR(150) NOT NULL,
    `mime_type` VARCHAR(80) NOT NULL,
    `size` INTEGER NOT NULL,
    `data` LONGTEXT NOT NULL,
    `created_by` VARCHAR(150) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `customer_documents_company_id_customer_id_idx`(`company_id`, `customer_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `customer_documents` ADD CONSTRAINT `customer_documents_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

