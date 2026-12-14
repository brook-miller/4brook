# Nvidia customer-financing model

The code and data behind https://4brook.com/nvidia-financing/ by Brook Miller.

| File | What it is |
|---|---|
| `model.py` | The model. Python 3.9+, no packages needed. |
| `data/model.csv` | Every quarter from January 2023, in USD billions |
| `data/exposure.json` | The data the page's charts use (from Q4 FY24) |
| `data/components.json` | Each financing item with its counterparty, status and source filing |

## Run it

```
python model.py
```

The first run downloads Nvidia's XBRL company facts from SEC EDGAR (about 4 MB) into
`data/nvda_facts.json`. The SEC asks scripts to identify themselves, so set your own name and
email first:

```
export SEC_USER_AGENT="Your Name you@example.com"        # macOS / Linux
$env:SEC_USER_AGENT = "Your Name you@example.com"         # Windows PowerShell
```

Figures that the XBRL data doesn't carry (cloud service commitments, equity commitments,
guarantees, neocloud backstops, third-party leases) are typed into `model.py` from the 10-Q and
10-K footnotes, through the Q3 FY27 10-Q filed December 9, 2026.

Data is from public SEC filings. Use the code however you like; a link back is appreciated.
