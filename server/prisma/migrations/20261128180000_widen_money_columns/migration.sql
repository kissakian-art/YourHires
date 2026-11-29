-- AlterTable
ALTER TABLE `booking_line_items` MODIFY `daily_rate_at_booking` DECIMAL(15, 2) NOT NULL,
    MODIFY `estimated_line_total` DECIMAL(15, 2) NOT NULL;

-- AlterTable
ALTER TABLE `bookings` MODIFY `estimated_total_cost` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `deposit_amount` DECIMAL(15, 2) NOT NULL DEFAULT 0.00;

-- AlterTable
ALTER TABLE `consumables` MODIFY `unit_price` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `cost_price` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `package_price` DECIMAL(15, 2) NULL;

-- AlterTable
ALTER TABLE `customer_account_transactions` MODIFY `amount` DECIMAL(15, 2) NOT NULL,
    MODIFY `balance_after_transaction` DECIMAL(15, 2) NOT NULL;

-- AlterTable
ALTER TABLE `customer_accounts` MODIFY `credit_limit` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `total_outstanding` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `total_overdue` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `current_balance` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `balance_31_60` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `balance_61_90` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `balance_over_90` DECIMAL(15, 2) NOT NULL DEFAULT 0.00;

-- AlterTable
ALTER TABLE `employees` MODIFY `billing_rate_to_client` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `pay_rate` DECIMAL(15, 2) NOT NULL DEFAULT 0.00;

-- AlterTable
ALTER TABLE `expenses` MODIFY `amount` DECIMAL(15, 2) NOT NULL;

-- AlterTable
ALTER TABLE `function_events` MODIFY `total_expenses` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `total_revenue` DECIMAL(15, 2) NOT NULL DEFAULT 0.00;

-- AlterTable
ALTER TABLE `function_expenses` MODIFY `amount` DECIMAL(15, 2) NOT NULL;

-- AlterTable
ALTER TABLE `income_records` MODIFY `amount` DECIMAL(15, 2) NOT NULL,
    MODIFY `base_rental_amount` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `late_fee_amount` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `damage_fee_amount` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `deposit_amount` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `other_fee_amount` DECIMAL(15, 2) NOT NULL DEFAULT 0.00;

-- AlterTable
ALTER TABLE `items` MODIFY `unit_cost` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `unit_replacement_cost` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `daily_rental_rate` DECIMAL(15, 2) NOT NULL;

-- AlterTable
ALTER TABLE `maintenance_events` MODIFY `cost` DECIMAL(15, 2) NOT NULL DEFAULT 0.00;

-- AlterTable
ALTER TABLE `payroll_payments` MODIFY `amount` DECIMAL(15, 2) NOT NULL;

-- AlterTable
ALTER TABLE `payroll_periods` MODIFY `total_spent` DECIMAL(15, 2) NOT NULL DEFAULT 0.00;

-- AlterTable
ALTER TABLE `purchase_order_line_items` MODIFY `unit_cost` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `total_cost` DECIMAL(15, 2) NOT NULL DEFAULT 0.00;

-- AlterTable
ALTER TABLE `purchase_orders` MODIFY `total_amount` DECIMAL(15, 2) NOT NULL DEFAULT 0.00;

-- AlterTable
ALTER TABLE `rental_line_items` MODIFY `daily_rate` DECIMAL(15, 2) NOT NULL;

-- AlterTable
ALTER TABLE `rental_orders` MODIFY `total_late_fee_calculated` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `total_replacement_fee_calculated` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `total_amount_paid` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `estimated_total` DECIMAL(15, 2) NOT NULL DEFAULT 0.00;

-- AlterTable
ALTER TABLE `serialized_assets` MODIFY `cost_price` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    MODIFY `daily_rental_rate` DECIMAL(15, 2) NOT NULL,
    MODIFY `replacement_cost` DECIMAL(15, 2) NOT NULL DEFAULT 0.00;

-- AlterTable
ALTER TABLE `subscription_plans` MODIFY `price_monthly` DECIMAL(15, 2) NOT NULL DEFAULT 0.00;

