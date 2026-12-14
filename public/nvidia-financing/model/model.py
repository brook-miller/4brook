"""Nvidia customer-financing exposure model (https://4brook.com/nvidia-financing/).

Run:  python model.py
Needs Python 3.9+ and no packages. On first run it downloads Nvidia's XBRL company facts
from SEC EDGAR into data/nvda_facts.json (about 5 MB). Footnote figures that XBRL does not
carry are typed in below from the 10-Q/10-K notes; see
data/components.json for each item's source.
Writes data/model.csv, data/model.json and data/exposure.json (the page's data).
"""
import json, sys, csv, os, urllib.request
from datetime import date
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, 'data')
FACTS = os.path.join(DATA, 'nvda_facts.json')
if not os.path.exists(FACTS):
    # SEC asks automated clients to identify themselves: https://www.sec.gov/os/accessing-edgar-data
    # Put your own name and email in SEC_USER_AGENT, e.g. "Jane Doe jane@example.com".
    ua = os.environ.get('SEC_USER_AGENT', 'nvidia-financing-model research-script admin@example.com')
    os.makedirs(DATA, exist_ok=True)
    req = urllib.request.Request('https://data.sec.gov/api/xbrl/companyfacts/CIK0001045810.json', headers={'User-Agent': ua})
    with urllib.request.urlopen(req, timeout=60) as r, open(FACTS, 'wb') as f:
        f.write(r.read())
    print('downloaded', FACTS)
d = json.load(open(FACTS))['facts']['us-gaap']
def D(s): return date.fromisoformat(s)
def series(tag, duration=None):
    out = {}
    for u in list(d[tag]['units'].values())[0]:
        if u['end'] < '2022-10-01': continue
        if duration is None:
            if 'start' in u: continue
            out[u['end']] = u['val']
        else:
            if 'start' not in u: continue
            days = (D(u['end']) - D(u['start'])).days
            out.setdefault((days, u['end']), u['val'])
    return out
# quarterly revenue (derive Q4 = FY - 9M)
rv = series('Revenues', duration=True)
q = {e: v for (days, e), v in rv.items() if 85 <= days <= 98}
for (days, e), v in rv.items():
    if 360 <= days <= 371 and e not in q:
        nine = [v2 for (d2, e2), v2 in rv.items() if 265 <= d2 <= 280 and 80 <= (D(e)-D(e2)).days <= 100]
        if nine: q[e] = v - nine[0]
ar = series('AccountsReceivableNetCurrent')
nonmkt = series('EquitySecuritiesWithoutReadilyDeterminableFairValueAmount')
mkt = series('EquitySecuritiesFvNi')
# purchases of equity securities: YTD -> quarterly
pe = {}
for tag in ['PaymentsToAcquireEquitySecuritiesFvNi']:
    for (days, e), v in series(tag, duration=True).items(): pe[(days, e)] = v
B = 1e9
ends = sorted(e for e in ar if e >= '2023-01-29')
rows = []
for e in ends:
    rows.append(dict(end=e, revenue=q.get(e, 0)/B, ar=ar[e]/B,
        nonmkt=nonmkt.get(e, 0)/B if e in nonmkt else None, mkt_equity=mkt.get(e)/B if e in mkt else None))
# Q3 FY27 (2026-10-25) comes from the 10-Q filed 2026-12-09, through the XBRL data above.
# (The Nov 17 earnings release showed 65.5 of private stakes; the 10-Q's 61.65 leaves out
# about 3.9 of equity-method investments.)
# footnote-derived (billions). Sources noted in dashboard.
fn = {
 '2024-01-28': dict(csa=3.5), '2024-04-28': dict(csa=8.8), '2024-07-28': dict(csa=9.8),
 '2024-10-27': dict(csa=11.3), '2025-01-26': dict(csa=10.9), '2025-04-27': dict(csa=10.6),
 '2025-07-27': dict(csa=10.6),
 '2025-10-26': dict(csa=26, eq_commit=6.5, guarantees=0.86),
 '2026-01-25': dict(csa=27, eq_commit=11.4, guarantees=3.5),
 '2026-04-26': dict(csa=30, eq_commit=27, guarantees=3.5),
 '2026-07-26': dict(csa=29, eq_commit=25, guarantees=108.5, neocloud=36, dc3p=20),
 '2026-10-25': dict(csa=28, eq_commit=20, guarantees=118.0, neocloud=32, dc3p=20),
}
conc = {'2025-01-26':[17,16],'2026-01-25':[25,18,13],'2026-04-26':[30,18,16],'2026-07-26':[22,14,13,11,10]}
base = [r for r in rows if '2023-04-01' <= r['end'] <= '2025-01-31']
for r in rows:
    r['dso'] = r['ar'] / r['revenue'] * 91 if r['revenue'] else None
base_dso = sum(r['dso'] for r in base) / len(base)
for r in rows:
    f = fn.get(r['end'], {})
    r.update({k: f.get(k) for k in ['csa','eq_commit','guarantees','neocloud','dc3p']})
    r['ar_conc'] = conc.get(r['end'])
    r['excess_ar'] = max(0, r['ar'] - r['revenue'] * base_dso / 91)
    r['on_bs'] = (r['nonmkt'] or 0) + r['excess_ar']
    r['committed'] = (r['eq_commit'] or 0) + (r['neocloud'] or 0) + (r['csa'] or 0) + (r['dc3p'] or 0)
    r['contingent'] = r['guarantees'] or 0
    r['total'] = r['on_bs'] + r['committed'] + r['contingent']
for i, r in enumerate(rows):
    r['rev_ttm'] = sum(x['revenue'] for x in rows[max(0,i-3):i+1]) if i >= 3 else None
json.dump(dict(rows=rows, base_dso=base_dso), open(os.path.join(DATA, 'model.json'),'w'), indent=1)
w = csv.DictWriter(open(os.path.join(DATA, 'model.csv'),'w',newline=''), fieldnames=list(rows[0].keys())); w.writeheader(); w.writerows(rows)
print(f"baseline DSO {base_dso:.1f}")
for r in rows: print(r['end'], *[f"{k}={r[k]:.1f}" if isinstance(r[k], float) else f"{k}={r[k]}" for k in ['revenue','ar','dso','nonmkt','excess_ar','committed','contingent','total','rev_ttm']])

# ---- export for dashboard ----
def label(e):
    y, m = int(e[:4]), int(e[5:7])
    fy = y + 1 if m >= 2 else y
    qn = {4:1,5:1,7:2,8:2,10:3,11:3,1:4,2:4}[m]
    return f"Q{qn} FY{str(fy)[2:]}"
assumed = {'2025-07-27': 'Cloud service commitments not disclosed this quarter; prior quarter value carried forward',
           '2026-10-25': 'Third-party lease figure no longer split out in the Q3 FY27 10-Q; Q2 value carried forward'}
out = []
for r in rows:
    if r['end'] < '2024-01-01': continue
    def n(x): return None if x is None else round(x, 2)
    out.append(dict(quarter=label(r['end']), period_end=r['end'], revenue=n(r['revenue']), revenue_ttm=n(r['rev_ttm']),
        receivables=n(r['ar']), dso=n(r['dso']), private_equity_stakes=n(r['nonmkt']), public_equity_stakes=n(r['mkt_equity']),
        excess_receivables=n(r['excess_ar']), equity_commitments=n(r['eq_commit'] or 0), neocloud_backstops=n(r['neocloud'] or 0),
        cloud_service_rentbacks=n(r['csa'] or 0), third_party_leases=n(r['dc3p'] or 0), guarantees_max=n(r['guarantees'] or 0),
        on_balance_sheet=n(r['on_bs']), committed=n(r['committed']), contingent=n(r['contingent']), total=n(r['total']),
        top_ar_customer_pct=(r['ar_conc'] or [None])[0], baseline_dso=round(base_dso, 1), note=assumed.get(r['end'], '')))
src = open(__file__, encoding='utf-8').read()
json.dump(dict(rows=out, meta=[
  {"label": "model.py", "value": src, "type": "code", "lang": "python"},
  {"label": "Inputs", "value": "SEC EDGAR XBRL companyfacts CIK0001045810; 10-Q/10-K footnotes (Notes 6, 8, 10), through the Q3 FY27 10-Q filed 2026-12-09"},
  {"label": "Units", "value": "USD billions"},
  {"label": "Baseline DSO", "value": f"{base_dso:.1f} days (avg Q1 FY24 to Q4 FY25)"}]),
  open(os.path.join(DATA, 'exposure.json'), 'w'), indent=1)
print('wrote', len(out))
