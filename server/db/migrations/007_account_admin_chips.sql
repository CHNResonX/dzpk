ALTER TABLE account_chip_wallets
  ADD COLUMN IF NOT EXISTS infinite_rebuy BOOLEAN NOT NULL DEFAULT false;
