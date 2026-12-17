-- =============================================================
-- CryptoInvestment: script SQL completo de la base de datos (MySQL 8 / MariaDB 10.6+)
-- Equivale a aplicar las migraciones de prisma/migrations.
-- Uso: mysql -u root < database/schema.sql
-- =============================================================

CREATE DATABASE IF NOT EXISTS `crypto_investment_node`
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE `crypto_investment_node`;

-- CreateTable
CREATE TABLE `cryptocurrencies` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `cmc_id` INTEGER UNSIGNED NOT NULL,
    `name` VARCHAR(150) NOT NULL,
    `symbol` VARCHAR(30) NOT NULL,
    `slug` VARCHAR(150) NOT NULL,
    `cmc_rank` INTEGER UNSIGNED NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `cryptocurrencies_cmc_id_unique`(`cmc_id`),
    INDEX `cryptocurrencies_name_index`(`name`),
    INDEX `cryptocurrencies_symbol_index`(`symbol`),
    INDEX `cryptocurrencies_cmc_rank_index`(`cmc_rank`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `watchlist_items` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `cryptocurrency_id` INTEGER UNSIGNED NOT NULL,
    `position` SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    `history_backfilled_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `watchlist_items_cryptocurrency_id_unique`(`cryptocurrency_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `price_snapshots` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `cryptocurrency_id` INTEGER UNSIGNED NOT NULL,
    `price_usd` DECIMAL(30, 12) NOT NULL,
    `percent_change_1h` DECIMAL(16, 6) NULL,
    `percent_change_24h` DECIMAL(16, 6) NULL,
    `percent_change_7d` DECIMAL(16, 6) NULL,
    `volume_24h` DECIMAL(32, 2) NULL,
    `market_cap` DECIMAL(32, 2) NULL,
    `quoted_at` DATETIME(0) NOT NULL,
    `source` ENUM('snapshot', 'backfill') NOT NULL DEFAULT 'snapshot',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `price_snapshots_coin_quoted_at_unique`(`cryptocurrency_id`, `quoted_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `watchlist_items` ADD CONSTRAINT `watchlist_items_cryptocurrency_id_foreign` FOREIGN KEY (`cryptocurrency_id`) REFERENCES `cryptocurrencies`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `price_snapshots` ADD CONSTRAINT `price_snapshots_cryptocurrency_id_foreign` FOREIGN KEY (`cryptocurrency_id`) REFERENCES `cryptocurrencies`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

