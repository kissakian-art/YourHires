-- CreateTable
CREATE TABLE `item_categories` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `company_id` INTEGER NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `item_categories_company_id_name_key`(`company_id`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `item_categories` ADD CONSTRAINT `item_categories_company_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;


-- Start each business's list from the categories its items and assets already use.
INSERT IGNORE INTO `item_categories` (`company_id`, `name`)
SELECT DISTINCT `company_id`, TRIM(`category`) FROM `items` WHERE TRIM(`category`) <> ''
UNION
SELECT DISTINCT `company_id`, TRIM(`asset_type`) FROM `serialized_assets` WHERE TRIM(`asset_type`) <> '';
