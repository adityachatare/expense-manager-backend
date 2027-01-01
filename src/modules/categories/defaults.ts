import type { PoolClient } from 'pg';

const DEFAULT_CATEGORIES = [
  ['cat_groceries', 'Groceries', 'ShoppingCart', '#4CAF50'],
  ['cat_utilities', 'Utilities', 'Zap', '#FF9800'],
  ['cat_rent', 'Rent/Mortgage', 'Home', '#2196F3'],
  ['cat_dining', 'Dining Out', 'Utensils', '#E91E63'],
  ['cat_transport', 'Transport', 'Car', '#9C27B0'],
  ['cat_health', 'Health', 'HeartPulse', '#F44336'],
  ['cat_shopping', 'Shopping', 'ShoppingBag', '#00BCD4'],
  ['cat_entertainment', 'Entertainment', 'Film', '#673AB7'],
  ['cat_salary', 'Salary', 'Banknote', '#4CAF50'],
] as const;

/** Adds the default categories, or brings back the ones that were deleted. */
export async function restoreDefaultCategories(tx: PoolClient, householdId: string, rev: number) {
  const column = (index: 0 | 1 | 2 | 3) => DEFAULT_CATEGORIES.map((category) => category[index]);
  await tx.query(
    `INSERT INTO categories (household_id, id, name, icon, color, position, rev)
     SELECT $1, d.id, d.name, d.icon, d.color, d.position - 1, $2
     FROM unnest($3::text[], $4::text[], $5::text[], $6::text[])
       WITH ORDINALITY AS d (id, name, icon, color, position)
     ON CONFLICT (household_id, id) DO UPDATE SET name = excluded.name, icon = excluded.icon,
       color = excluded.color, position = excluded.position, rev = excluded.rev, deleted_at = NULL`,
    [householdId, rev, column(0), column(1), column(2), column(3)],
  );
}
