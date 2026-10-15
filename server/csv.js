// Shared CSV-building helpers. Originally written once, inline, for the
// Landlord Income Statement export -- WI-47 needed the same row-building and
// response-sending logic a second and third time (Agent CRM, Provider
// Dashboard), which is the point past which copy-pasting it again stops
// being simpler than sharing it.

// Comma/quote-escapes a field the way a real CSV has to -- free text a user
// typed (a property title, a customer name) must not silently corrupt the
// row it's in if it happens to contain a comma or a quote.
export function csvField(value) {
  const s = String(value ?? '');
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export function csvRow(fields) { return fields.map(csvField).join(','); }

export function sendCsv(res, filename, lines) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(lines.join('\r\n'));
}
