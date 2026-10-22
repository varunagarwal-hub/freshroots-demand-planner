// Reads the SAP export files (CSV) from the data folder.
const fs = require('fs');
const path = require('path');
const { parseCsv } = require('./util');

const FILES = {
  sales: { file: 'weekly_sales.csv', columns: ['SKU_ID', 'Week', 'Units_Sold'] },
  skus: { file: 'sku_master.csv', columns: ['SKU_ID', 'SKU_Name', 'Category', 'Perishability', 'Standard_Reorder_Qty', 'Unit_of_Measure', 'Distributor_ID'] },
  distributors: { file: 'distributor_master.csv', columns: ['Distributor_ID', 'Distributor_Name', 'Region', 'Status'] },
  inventory: { file: 'current_inventory.csv', columns: ['SKU_ID', 'Location', 'Units_On_Hand', 'As_Of_Date'] },
  calendar: { file: 'calendar.csv', columns: ['Year', 'Month', 'Year_Month', 'Is_Festival_Month'] },
};

// Optional, for later: distributor-level sales (SKU_ID, Distributor_ID, Week, Units_Sold).
const OPTIONAL_FILES = {
  distributorSales: { file: 'distributor_sales.csv', columns: ['SKU_ID', 'Distributor_ID', 'Week', 'Units_Sold'] },
};

// Returns { data, structuralProblems, sources }. Structural problems (missing file or column)
// stop the run because nothing sensible can be calculated without them.
// uploaded: { 'weekly_sales.csv': '<csv text>', ... } files uploaded in the app; these
// take priority over the files in the folder.
function loadExport(folder, uploaded = {}) {
  const sources = {};
  const data = {};
  const structuralProblems = [];
  const readOne = (key, spec, optional) => {
    const p = path.join(folder, spec.file);
    if (uploaded[spec.file] !== undefined) {
      sources[spec.file] = 'uploaded';
      const { header, rows } = parseCsv(uploaded[spec.file]);
      const missing = spec.columns.filter(c => !header.includes(c));
      if (missing.length) structuralProblems.push({ file: spec.file, message: `${spec.file} is missing the column(s): ${missing.join(', ')}. Found: ${header.join(', ') || 'nothing'}.` });
      data[key] = rows;
      return;
    }
    if (!fs.existsSync(p)) {
      if (!optional) structuralProblems.push({ file: spec.file, message: `The file ${spec.file} was not found in the data folder.` });
      data[key] = optional ? null : [];
      return;
    }
    sources[spec.file] = 'folder';
    const { header, rows } = parseCsv(fs.readFileSync(p, 'utf8'));
    const missing = spec.columns.filter(c => !header.includes(c));
    if (missing.length) {
      structuralProblems.push({ file: spec.file, message: `${spec.file} is missing the column(s): ${missing.join(', ')}. Found: ${header.join(', ') || 'nothing'}.` });
    }
    data[key] = rows;
  };
  for (const [k, spec] of Object.entries(FILES)) readOne(k, spec, false);
  for (const [k, spec] of Object.entries(OPTIONAL_FILES)) readOne(k, spec, true);
  return { data, structuralProblems, sources };
}

// Checks an uploaded file before it is saved. Returns a problem message or null.
function checkUpload(name, text) {
  const spec = Object.values({ ...FILES, ...OPTIONAL_FILES }).find(s => s.file === name);
  if (!spec) return `"${name}" is not one of the expected files: ${Object.values({ ...FILES, ...OPTIONAL_FILES }).map(s => s.file).join(', ')}.`;
  const { header, rows } = parseCsv(text);
  const missing = spec.columns.filter(c => !header.includes(c));
  if (missing.length) return `${name} is missing the column(s): ${missing.join(', ')}.`;
  if (!rows.length) return `${name} has no data rows.`;
  return null;
}

module.exports = { loadExport, checkUpload, FILES, OPTIONAL_FILES };
