export async function checkBudgetsAfterTransaction(orgId, txnType, amount, partnerId, db) {
  const { data: budgets } = await db.from('budgets')
    .select('*')
    .eq('organization_id', orgId)
    .eq('category', txnType === 'expense' ? 'expense' : txnType === 'income' ? 'income' : 'investment')
    .lte('start_date', new Date().toISOString().split('T')[0])
    .gte('end_date', new Date().toISOString().split('T')[0]);

  const newAlerts = [];
  for (const budget of budgets || []) {
    if (budget.partner_id && budget.partner_id !== partnerId) continue;

    const { data: txns } = await db.from('transactions').select('amount')
      .eq('organization_id', orgId)
      .eq('type', budget.category === 'expense' ? 'expense' : budget.category === 'income' ? 'income' : 'investment')
      .gte('created_at', budget.start_date)
      .lte('created_at', budget.end_date + 'T23:59:59');

    const currentSpent = (txns?.reduce((sum, t) => sum + Number(t.amount), 0) || 0) + amount;
    const percentage = (currentSpent / Number(budget.limit_amount)) * 100;

    for (const threshold of budget.alert_thresholds || []) {
      if (percentage >= threshold) {
        const exists = await db.from('budget_alerts').select('id')
          .eq('budget_id', budget.id)
          .eq('threshold', threshold)
          .single();

        if (!exists.data) {
          const { data: alert } = await db.from('budget_alerts').insert({
            budget_id: budget.id,
            organization_id: orgId,
            threshold,
            percentage,
            amount_at_threshold: currentSpent
          }).select().single();
          newAlerts.push(alert);
        }
      }
    }
  }
  return newAlerts;
}
