import { db } from '../../db.js';

// Shared across every admin/*.js section file below (extracted verbatim from
// the former monolithic server/routes/admin.js -- see that file's git
// history for original context/blame). Nothing here is section-specific.

async function countByColumn(table, column = 'status') {
  const rows = await db(table).select(column).count('* as count').groupBy(column);
  return rows.reduce((acc, r) => { acc[r[column]] = Number(r.count); return acc; }, {});
}

// Adds a `summary` object to any admin list route: one or more category
// breakdowns (status, role, action type...), an optional realized-revenue
// total, and a zero-filled 30-day daily volume trend -- always scoped to the
// SAME filters already applied to `baseQuery`, so the summary a search/filter
// narrows down always matches what's actually on screen, not the whole
// table. `baseQuery` must be a knex query builder with filters applied but
// .select()/.orderBy()/.limit() not yet called -- every aggregate here runs
// against its own .clone(), so the caller's own query is never mutated or
// consumed by this call.
async function computeListSummary(baseQuery, { breakdowns = [], revenue = null, dateColumn = 'created_at' } = {}) {
  const summary = {};
  for (const { column, label } of breakdowns) {
    const rows = await baseQuery.clone().select(column).count('* as count').groupBy(column);
    // A table-qualified column ('u.role') comes back from the database as
    // plain 'role'; reading it by the qualified name made every row 'none'.
    const field = column.split('.').pop();
    summary[label || column] = rows.reduce((acc, r) => {
      const key = r[field] === null || r[field] === undefined ? 'none' : String(r[field]);
      acc[key] = Number(r.count);
      return acc;
    }, {});
  }
  if (revenue) {
    let q = baseQuery.clone();
    if (revenue.apply) q = revenue.apply(q);
    const total = await q.sum(`${revenue.column} as total`).first();
    summary.revenue = Number(total.total) || 0;
  }
  if (dateColumn) {
    const trendRows = await baseQuery.clone()
      .where(dateColumn, '>=', db.raw("timezone('utc', now()) - interval '30 days'"))
      .select(db.raw(`to_char(date_trunc('day', timezone('utc', ${dateColumn})), 'YYYY-MM-DD') as day`))
      .count('* as count')
      .groupBy('day');
    const byDay = trendRows.reduce((acc, r) => { acc[r.day] = Number(r.count); return acc; }, {});
    const trend = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - i);
      const key = d.toISOString().slice(0, 10);
      trend.push({ day: key, count: byDay[key] || 0 });
    }
    summary.trend = trend;
  }
  return summary;
}

// req.user.id was already available at every mutating call site below; it
// just never got written down anywhere, so "which admin approved this
// listing" was unanswerable. dbOrTrx lets callers pass a transaction so the
// log entry commits atomically with the action it's recording.
async function logAdminAction(dbOrTrx, adminId, action, targetType, targetId, details = null) {
  await dbOrTrx('admin_audit_log').insert({
    admin_id: adminId, action, target_type: targetType, target_id: targetId,
    details: details ? JSON.stringify(details) : null,
  });
}

export { countByColumn, computeListSummary, logAdminAction };
