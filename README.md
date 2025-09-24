# Bioladen Haendler Extractor (v4.0.1)

- Erzwingt Radius 50 km
- Klickt nacheinander **Bioläden**, **Marktstände**, **Lieferservice**
- Robustes Parsing (Name, Straße, PLZ, Ort, Telefon, E-Mail, Webseite)
- Dedupe nur **innerhalb eines Laufs** (kein KV-Store) 
- Push nach jedem Datensatz (Migration-safe)

## Input (optional)
```json
{ "zips": ["20095","80331","50667","60311","70173"] }
```
Lässt du `zips` leer, wird `plz_full.json` genutzt.


**Hinweis:** Diese Version nutzt `apify/actor-node-playwright-chrome:20` (Browser vorinstalliert).