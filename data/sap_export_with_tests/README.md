# SAP export with test SKUs

The five files from the case (identical to `data/sap_export/`) plus a few test rows, each
designed to exercise one rule the case data does not reach:

| Test row | Designed to show |
|---|---|
| SKU016 Ragi Chips (5 weeks of sales) | New launch → exception for Raghav |
| SKU017 Cold-Pressed Orange Juice (latest week 175 vs ~100) | Sudden swing → exception (perishable) |
| SKU018 Kokum Sherbet, distributor DIST005 | Inactive distributor (Konkan Fresh Traders, Goa) → exception |
| SKU019 Greek Yogurt (≈4.8 weeks of stock, high perishability) | Perishable limit of 4 weeks → overstock, pause |
| SKU020 Protein Bar (demand +24%, ≈15 weeks of stock) | High demand and overstock together → conflicting flags exception |

Upload all five files on **Runs & data** to try them; **Remove upload** goes back to the case data.
