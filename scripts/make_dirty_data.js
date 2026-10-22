// Builds data/test_dirty/ from the clean sample, with the kinds of problems a real
// SAP export can have. Run with: node scripts/make_dirty_data.js
const fs = require('fs');
const path = require('path');
const src = path.join(__dirname, '..', 'data', 'sap_export');
const out = path.join(__dirname, '..', 'data', 'test_dirty');
fs.mkdirSync(out, { recursive: true });
const read = f => fs.readFileSync(path.join(src, f), 'utf8').split(/\r?\n/).filter(Boolean);
const write = (f, lines) => fs.writeFileSync(path.join(out, f), lines.join('\r\n') + '\r\n'); // Windows line endings

let sales = read('weekly_sales.csv');
sales = sales.filter(l => !l.startsWith('SKU003,2026-W35,'));                      // missing week
sales = sales.map(l => {
  if (l.startsWith('SKU005,2026-W35,')) return 'SKU005,2026-W35,-61';               // negative sales
  if (l.startsWith('SKU008,2026-W36,')) return 'SKU008,2026-W36,';                  // blank sales
  if (l.startsWith('SKU004,2026-W30,')) return ' sku004 ,2026-W30,75';              // spaces + lower case
  if (l.startsWith('SKU006,2026-W31,')) return 'sku006,2026-W31,37';                // lower case
  if (l.startsWith('SKU007,2026-W32,')) return 'SKU007,2026-w32,114';               // lower-case week
  return l;
});
sales.push('SKU001,2026-W30,186');                                                  // exact duplicate
sales.push('SKU002,2026-W33,95');                                                   // duplicate with a different value
sales.push('SKU999,2026-W41,40', 'SKU999,2026-W42,44');                             // unknown SKU
write('weekly_sales.csv', sales);

let inv = read('current_inventory.csv');
inv = inv.map(l => (l.startsWith('SKU009,') ? l.replace('2026-10-19', '2026-10-01') : l)); // out-of-date stock
inv.push(' sku010 ,Mumbai Depot,40,2026-10-19');                                    // second location, messy ID
inv.push('SKU012,Pune Central Warehouse,480,2026-10-19');                           // duplicate row
inv.push('SKU888,Pune Central Warehouse,100,2026-10-19');                           // unknown SKU
write('current_inventory.csv', inv);

for (const f of ['sku_master.csv', 'distributor_master.csv', 'calendar.csv']) write(f, read(f));
console.log('Dirty test data written to', out);
