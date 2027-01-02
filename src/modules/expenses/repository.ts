import type { PoolClient } from 'pg';
import type { AuthContext } from '../../middleware/auth.js';
import type { ExpenseInput } from './schema.js';

interface Category {
  name: string;
  icon: string;
  color: string;
}

/** Also finds a deleted category: the entry may have been made offline before. */
export async function findCategory(tx: PoolClient, householdId: string, id: string) {
  const { rows } = await tx.query<Category>(
    'SELECT name, icon, color FROM categories WHERE household_id = $1 AND id = $2',
    [householdId, id],
  );
  return rows[0];
}

export async function insertExpense(
  tx: PoolClient,
  auth: AuthContext,
  id: string,
  input: ExpenseInput,
  copied: {
    category: Category;
    bankName: string | null;
    cardName: string | null;
    vehicleName: string | null;
  },
  rev: number,
) {
  const { rowCount } = await tx.query(
    `INSERT INTO expenses (household_id, id, title, amount, type,
       category_id, category_name, category_icon, category_color, occurred_at, payment_method,
       upi_app, bank_id, bank_name, card_id, card_name, note, photo_id, paid_by, rev,
       bill, fuel)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
       $21, $22)
     ON CONFLICT DO NOTHING`,
    [
      auth.householdId,
      id,
      input.title,
      input.amount,
      input.type,
      input.categoryId,
      copied.category.name,
      copied.category.icon,
      copied.category.color,
      input.date,
      input.paymentMethod,
      input.upiApp,
      input.bankId,
      copied.bankName,
      input.cardId,
      copied.cardName,
      input.note || null,
      input.photoId,
      auth.userId,
      rev,
      input.bill,
      input.fuel && { ...input.fuel, vehicleName: copied.vehicleName },
    ],
  );
  return rowCount;
}
