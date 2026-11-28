-- CreateTable
CREATE TABLE `efris_commodities` (
    `code` VARCHAR(20) NOT NULL,
    `parent_code` VARCHAR(20) NULL,
    `name` VARCHAR(255) NOT NULL,
    `level` INTEGER NOT NULL DEFAULT 1,
    `is_leaf` BOOLEAN NOT NULL DEFAULT false,
    `is_service` BOOLEAN NOT NULL DEFAULT false,
    `rate` VARCHAR(20) NULL,
    `is_zero_rate` BOOLEAN NOT NULL DEFAULT false,
    `is_exempt` BOOLEAN NOT NULL DEFAULT false,
    `exclusion` VARCHAR(4) NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `efris_commodities_parent_code_idx`(`parent_code`),
    INDEX `efris_commodities_name_idx`(`name`),
    PRIMARY KEY (`code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `efris_dictionary_state` (
    `key` VARCHAR(40) NOT NULL,
    `count` INTEGER NOT NULL DEFAULT 0,
    `loaded_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `loaded_by` VARCHAR(120) NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
