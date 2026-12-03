"""CloudCast ARMA/ARIMA/SARIMA preliminary order identification (Section 13).
Run from CloudCast root: python scripts/09_order_determination.py
Only the first three days are read. No Day 4/5 fitting, forecasts or selection.
GPAC rows j=0,...,7 (candidate MA order), columns k=1,...,7 (AR order).
This script identifies candidate structure; it does not estimate final models.
"""
from __future__ import annotations

import argparse
import json
import warnings
from pathlib import Path

import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.colors import Normalize
from matplotlib.patches import Rectangle
import numpy as np
import pandas as pd
from statsmodels.tsa.stattools import acf, pacf, adfuller, kpss
from statsmodels.tsa.arima_process import arma_acf

SEASON = 1440
N_ID = 3 * SEASON
TARGET = 'total_generated_tokens'
GPAC_ROWS, GPAC_COLS = 8, 7
SHORT_LAGS = 60
LABELS = {
    'raw': 'Raw demand', 'log': 'log(1 + demand)',
    'diff': 'First difference', 'log_diff': 'Log-first difference',
    'seasonal_diff': 'Daily seasonal difference',
    'log_seasonal_diff': 'Log daily seasonal difference',
    'double_diff': 'First + daily seasonal difference',
    'log_double_diff': 'Log first + daily seasonal difference',
}
GPAC_KEYS = ('diff', 'log_diff', 'double_diff', 'log_double_diff')
# Candidate orders are fixed from the reviewed Azure Days 1–3 experiment.
# They are not an automatic selection rule for arbitrary replacement data.
CANDIDATES = [
    {'family':'ARMA','p':0,'d':0,'q':1,'P':0,'D':0,'Q':0,'s':0,
     'series':'log_diff','role':'primary','evidence':'Dominant negative lag-1 ACF and near-zero GPAC row j=1'},
    {'family':'ARMA','p':1,'d':0,'q':1,'P':0,'D':0,'Q':0,'s':0,
     'series':'log_diff','role':'alternative','evidence':'Tentative small AR contribution: GPAC (j=1,k=1), (j=1,k=2); no stable full column'},
    {'family':'ARIMA','p':0,'d':1,'q':1,'P':0,'D':0,'Q':0,'s':0,
     'series':'log','role':'primary','evidence':'Stationary MA(1) component after first differencing'},
    {'family':'ARIMA','p':1,'d':1,'q':1,'P':0,'D':0,'Q':0,'s':0,
     'series':'log','role':'alternative','evidence':'Stationary ARMA(1,1) component after first differencing'},
    {'family':'SARIMA','p':0,'d':1,'q':1,'P':1,'D':0,'Q':0,'s':1440,
     'series':'log','role':'exploratory D=0','evidence':'Weak positive daily-lag ACF after first differencing; avoid unnecessary seasonal integration'},
    {'family':'SARIMA','p':0,'d':1,'q':1,'P':0,'D':1,'Q':1,'s':1440,
     'series':'log','role':'seasonal differencing sensitivity','evidence':'Negative seasonal ACF after double differencing; potential overdifferencing and cancellation'},
]



def root_dir():
    script = Path(__file__).resolve()
    return script.parents[1] if script.parent.name == 'scripts' else Path.cwd()


def parse_args():
    root = root_dir()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input-file', type=Path, default=root / 'data/processed/azure_llm_one_minute.csv')
    parser.add_argument('--output-dir', type=Path, default=root / 'outputs/order_determination')
    parser.add_argument('--self-test', action='store_true', help='Run mathematical GPAC checks only')
    return parser.parse_args()


def load_identification(path):
    # Intentionally do not load validation/test target observations at all.
    df = pd.read_csv(path, usecols=['minute', TARGET], nrows=N_ID)
    if len(df) != N_ID:
        raise ValueError(f'Expected at least {N_ID} one-minute observations')
    df['minute'] = pd.to_datetime(df['minute'], utc=True, errors='raise')
    if df.minute.isna().any() or not df.minute.diff().dropna().eq(pd.Timedelta(minutes=1)).all():
        raise ValueError('Expected chronological, unique, uninterrupted one-minute timestamps')
    if df.minute.iloc[0] != df.minute.iloc[0].normalize():
        raise ValueError('Expected the first observation at midnight UTC')
    y = pd.to_numeric(df[TARGET], errors='raise').to_numpy(dtype=float)
    if not np.isfinite(y).all() or (y < 0).any() or np.std(y) == 0:
        raise ValueError('Expected finite, nonnegative, nonconstant demand')
    return df, y


def transforms(y):
    log_y = np.log1p(y)
    s = SEASON
    sd = y[s:] - y[:-s]
    lsd = log_y[s:] - log_y[:-s]
    return {'raw': y, 'log': log_y, 'diff': np.diff(y), 'log_diff': np.diff(log_y),
            'seasonal_diff': sd, 'log_seasonal_diff': lsd,
            'double_diff': np.diff(sd), 'log_double_diff': np.diff(lsd)}


def stationarity(x, name):
    row = {'series': name, 'n': len(x), 'mean': float(np.mean(x)), 'std': float(np.std(x, ddof=1))}
    if np.std(x) <= np.finfo(float).eps:
        return {**row, 'status': 'constant series; tests undefined'}
    with warnings.catch_warnings(record=True) as captured:
        warnings.simplefilter('always')
        ad = adfuller(x, regression='c', autolag='AIC', maxlag=30)
        kp = kpss(x, regression='c', nlags='auto')
    a, b = float(ad[1]), float(kp[1])
    if a < .05 and b >= .05:
        status = 'both support stationarity'
    elif a >= .05 and b < .05:
        status = 'both indicate nonstationarity'
    else:
        status = 'mixed evidence'
    return {**row, 'ADF_statistic': ad[0], 'ADF_p': a, 'ADF_lags': ad[2],
            'KPSS_statistic': kp[0], 'KPSS_p': b, 'KPSS_lags': kp[2],
            'status': status, 'warnings': ' | '.join(str(w.message).strip().replace('\n', ' ') for w in captured)}


def gpac(rho, rows=GPAC_ROWS, cols=GPAC_COLS):
    """Cramer's-rule GPAC ratio, calculated by solving the denominator system.
    M[i,l] = rho(|j+i-l|), b[i] = rho(j+i+1), i,l=0..k-1.
    phi_jk = last component of M^{-1} b. Singular ratios remain NaN.
    """
    rho = np.asarray(rho, float)
    if len(rho) < rows + cols:
        raise ValueError('ACF does not cover all GPAC lags')
    values = np.full((rows, cols), np.nan)
    records = []
    for j in range(rows):
        for k in range(1, cols + 1):
            ix = np.arange(k)
            m = rho[np.abs(j + ix[:, None] - ix[None, :])]
            b = rho[j + ix + 1]
            singular = np.linalg.svd(m, compute_uv=False)
            smallest = singular[-1]
            cond = float(singular[0] / smallest) if smallest > 0 else float('inf')
            status = 'ok'
            if smallest < 1e-8 or cond > 1e8:
                status = 'unstable denominator'
            else:
                try:
                    values[j, k-1] = np.linalg.solve(m, b)[-1]
                except np.linalg.LinAlgError:
                    status = 'singular denominator'
            records.append({'j_MA_row': j, 'k_AR_column': k, 'GPAC': values[j, k-1],
                            'denominator_condition': cond, 'min_singular_value': smallest,
                            'status': status})
    return values, pd.DataFrame(records)


def gpac_self_test():
    # Theoretical AR(1), MA(1), ARMA(1,1), AR(2), and white noise.
    ar1 = arma_acf([1, -.65], [1], lags=20)
    a, _ = gpac(ar1)
    np.testing.assert_allclose(a[:, 0], .65, atol=1e-10)
    np.testing.assert_allclose(a[0, 1:], 0, atol=1e-10)
    ma1 = arma_acf([1], [1, .4], lags=20)
    a, _ = gpac(ma1)
    np.testing.assert_allclose(a[0, 0], .4 / 1.16, atol=1e-10)
    np.testing.assert_allclose(a[1, 0], 0, atol=1e-10)
    assert np.isnan(a[2, 0])
    arma11 = arma_acf([1, -.6], [1, .3], lags=20)
    a, _ = gpac(arma11)
    np.testing.assert_allclose(a[1:, 0], .6, atol=1e-10)
    np.testing.assert_allclose(a[1, 1], 0, atol=1e-10)
    ar2 = arma_acf([1, -.55, .2], [1], lags=20)
    a, _ = gpac(ar2)
    np.testing.assert_allclose(a[0, 1], -.2, atol=1e-10)
    np.testing.assert_allclose(a[0, 2:], 0, atol=1e-10)
    a, _ = gpac(np.r_[1., np.zeros(19)])
    np.testing.assert_allclose(a[0], 0, atol=1e-10)
    assert np.isnan(a[1, 0])
    # Compare with explicit determinant ratios for nonsingular sample matrices.
    rng = np.random.default_rng(6313)
    r = acf(rng.normal(size=1000), nlags=20, fft=True)
    g, _ = gpac(r)
    for j in range(GPAC_ROWS):
        for k in range(1, GPAC_COLS+1):
            if not np.isfinite(g[j,k-1]):
                continue
            idx = np.arange(k)
            m = r[np.abs(j+idx[:,None]-idx[None,:])]
            num = m.copy(); num[:,-1] = r[j+idx+1]
            np.testing.assert_allclose(g[j,k-1], np.linalg.det(num)/np.linalg.det(m), rtol=1e-7, atol=1e-9)
    print('GPAC self-test: PASS (AR(1), AR(2), MA(1), ARMA(1,1), white noise, determinant equivalence)')


def plot_short(series, correlations, out):
    keys = ('raw', 'diff', 'log_diff')
    fig, axes = plt.subplots(len(keys), 2, figsize=(12, 8), sharex=True)
    for i, key in enumerate(keys):
        r, p = correlations[key]
        for ax, v, kind in zip(axes[i], (r, p), ('ACF', 'PACF')):
            lags = np.arange(1, SHORT_LAGS+1)
            ax.axhline(0, color='black', lw=.7)
            bound = 1.96/np.sqrt(len(series[key]))
            ax.axhspan(-bound, bound, color='gray', alpha=.15)
            ax.vlines(lags, 0, v[1:SHORT_LAGS+1], color='#2277aa', lw=1)
            ax.plot(lags, v[1:SHORT_LAGS+1], 'o', ms=2.8, color='#2277aa')
            ax.set(title=f'{LABELS[key]} — {kind}', ylabel=kind)
            ax.grid(alpha=.15)
    for ax in axes[-1]: ax.set_xlabel('Lag (minutes)')
    fig.suptitle('Preliminary order identification: short-lag correlations (Days 1–3)', y=.998)
    fig.tight_layout(); fig.savefig(out/'acf_pacf_short.png', dpi=170); plt.close(fig)


def heatmap(ax, table, title):
    im = ax.imshow(np.ma.masked_invalid(table), cmap='RdBu_r', norm=Normalize(-1,1,clip=True), aspect='auto')
    ax.set(xticks=np.arange(GPAC_COLS), xticklabels=np.arange(1, GPAC_COLS+1),
           yticks=np.arange(GPAC_ROWS), yticklabels=np.arange(GPAC_ROWS),
           xlabel='k (AR-order column)', ylabel='j (MA-order row)', title=title)
    for j in range(GPAC_ROWS):
        for k in range(GPAC_COLS):
            v = table[j,k]
            txt = 'NA' if not np.isfinite(v) else (f'{v:.2f}' if abs(v)<100 else f'{v:.1e}')
            ax.text(k,j,txt,ha='center',va='center',fontsize=8,
                    color='white' if np.isfinite(v) and abs(v)>.65 else 'black')
    return im


def plot_gpac(tables, out):
    for filename, keys, title in [('gpac_nonseasonal.png', GPAC_KEYS[:2], 'Nonseasonal GPAC tables'),
                                   ('gpac_seasonal_difference.png', GPAC_KEYS[2:], 'GPAC after first and daily seasonal differencing')]:
        fig, axes = plt.subplots(1,2,figsize=(13,5.7),layout='constrained')
        for ax,key in zip(axes,keys):
            im = heatmap(ax,tables[key],LABELS[key])
            if key in ('diff','log_diff'):
                # MA(1) has p=0 (no k=0 column): mark its lag-1 entry and the near-zero row j=1.
                for x,y,w,h in [(-.48,-.48,.96,.96),(-.48,.52,6.96,.96)]:
                    ax.add_patch(Rectangle((x,y),w,h,fill=False,edgecolor='#16834a',lw=2.5))
                # Mixed alternative: local phi_11, phi_12 pattern, not a proven full column.
                ax.add_patch(Rectangle((-.40,.60),1.80,.80,fill=False,edgecolor='#d97706',lw=2.5,linestyle='--'))
        fig.colorbar(im, ax=axes, shrink=.85, label='GPAC (color clipped to ±1; values not clipped)')
        fig.suptitle(title + ' — Days 1–3')
        if filename=='gpac_nonseasonal.png':
            fig.legend(handles=[Rectangle((0,0),1,1,fill=False,edgecolor='#16834a',lw=2.5,label='MA(1): lag-1 cell and row j=1'),
                Rectangle((0,0),1,1,fill=False,edgecolor='#d97706',lw=2.5,linestyle='--',label='ARMA(1,1): local row j=1, k=1–2 evidence')],
                loc='outside lower center',ncol=2,frameon=False,fontsize=10)
        fig.savefig(out/filename,dpi=180); plt.close(fig)


def seasonal_diagnostics(series, correlations, out):
    keys = ('raw', 'log', 'diff', 'log_diff', 'double_diff', 'log_double_diff')
    records = []
    for key in keys:
        x=series[key]; r=correlations[key][0]
        for center in (SEASON, 2*SEASON):
            for lag in (center-1,center,center+1):
                n=len(x)-lag
                if lag>=len(r) or n<60: continue
                left,right=x[:-lag],x[lag:]
                pearson=float(np.corrcoef(left,right)[0,1]) if np.std(left)>0 and np.std(right)>0 else np.nan
                records.append({'series':key,'lag':lag,'overlap_pairs':n,'ACF':r[lag], 'pairwise_Pearson':pearson})
    fig, axes = plt.subplots(2,2,figsize=(12,6),sharex=True,sharey=True)
    for ax,key in zip(axes.flat, ('diff','log_diff','double_diff','log_double_diff')):
        x=series[key]; r=correlations[key][0]
        lags=np.arange(SEASON-30,SEASON+31)
        valid=lags[(lags<len(r)) & (len(x)-lags>=60)]
        ax.plot(valid,r[valid],marker='.',ms=4,lw=1,color='#2277aa')
        ax.axvline(SEASON,ls='--',color='gray',lw=.8)
        ax.axhline(0,color='black',lw=.6)
        ax.scatter([SEASON],[r[SEASON]],color='#b91c1c',zorder=4)
        ax.set(title=f'{LABELS[key]} (ACF at 1440: {r[SEASON]:.3f})',ylabel='ACF',xlim=(SEASON-30,SEASON+30))
        ax.grid(alpha=.2)
    for ax in axes[-1]: ax.set_xlabel('Lag (minutes)')
    fig.suptitle('Effect of daily seasonal differencing (Days 1–3)')
    fig.tight_layout(); fig.savefig(out/'seasonal_acf.png',dpi=180); plt.close(fig)
    return pd.DataFrame(records)


def main():
    args=parse_args(); gpac_self_test()
    if args.self_test: return
    df,y=load_identification(args.input_file)
    out=args.output_dir; out.mkdir(parents=True,exist_ok=True)
    series=transforms(y)
    if any(np.std(x)<=np.finfo(float).eps for x in series.values()):
        raise ValueError('At least one transformation is constant; GPAC undefined for that series')
    print(f'Identification only: {len(y)} rows | {df.minute.iloc[0]} through {df.minute.iloc[-1]}')
    print('Day 4 and Day 5 not loaded. Daily seasonal period = 1440.')
    stat=pd.DataFrame([stationarity(x,key) for key,x in series.items()])
    stat.to_csv(out/'stationarity_checks.csv',index=False)
    print('\nStationarity checks (ADF maxlag=30, AIC; KPSS auto; constant only):')
    print(stat.drop(columns='warnings').to_string(index=False,float_format=lambda x:f'{x:.6g}'))
    print('KPSS p-values at the tabulated boundaries are bounds; see CSV warnings.')
    correlations={}; corr_rows=[]
    for key,x in series.items():
        r=acf(x,nlags=min(len(x)-1,2*SEASON+30),fft=True,adjusted=False)
        p=pacf(x,nlags=SHORT_LAGS,method='ldb')
        correlations[key]=(r,p)
        corr_rows.extend({'series':key,'lag':lag,'ACF':v,'PACF':p[lag] if lag<len(p) else np.nan,
                          'overlap_pairs':len(x)-lag} for lag,v in enumerate(r))
    pd.DataFrame(corr_rows).to_csv(out/'correlations.csv',index=False)
    tables={}; conditions=[]
    for key in GPAC_KEYS:
        g,c=gpac(correlations[key][0]); tables[key]=g
        c.insert(0,'series',key); conditions.append(c)
        frame=pd.DataFrame(g,index=pd.Index(range(GPAC_ROWS),name='j'),columns=[str(k) for k in range(1,GPAC_COLS+1)])
        frame.to_csv(out/f'gpac_{key}.csv')
        print(f'\nGPAC: {LABELS[key]} (rows j; columns k)')
        print(frame.to_string(float_format=lambda x:f'{x: .4f}'))
    pd.concat(conditions,ignore_index=True).to_csv(out/'gpac_denominator_diagnostics.csv',index=False)
    # Earlier prefix provides a stability check, not independent validation.
    prefix=transforms(y[:2*SEASON]); stability=[]
    for key in ('diff','log_diff'):
        prev,_=gpac(acf(prefix[key],nlags=GPAC_ROWS+GPAC_COLS,fft=True))
        cur=tables[key]
        for j in range(GPAC_ROWS):
            for k in range(GPAC_COLS):
                stability.append({'series':key,'j':j,'k':k+1,'two_day_GPAC':prev[j,k],
                                  'three_day_GPAC':cur[j,k],'absolute_change':abs(cur[j,k]-prev[j,k])})
        print(f'\n{LABELS[key]} — two-day GPAC stability check:')
        print(pd.DataFrame(prev,index=range(GPAC_ROWS),columns=range(1,GPAC_COLS+1)).to_string(float_format=lambda x:f'{x: .4f}'))
    pd.DataFrame(stability).to_csv(out/'gpac_prefix_stability.csv',index=False)
    plot_short(series,correlations,out); plot_gpac(tables,out)
    season=seasonal_diagnostics(series,correlations,out)
    season.to_csv(out/'seasonal_lag_diagnostics.csv',index=False)
    print('\nSeasonal-lag evidence at exact daily multiples:')
    print(season[season.lag%SEASON==0].to_string(index=False,float_format=lambda x:f'{x:.5f}'))
    short=pd.DataFrame([{'series':key,**{f'ACF_{k}':r[k] for k in (1,2,3,4,5,10,15,30,60)},
                        **{f'PACF_{k}':p[k] for k in (1,2,3,4,5,10,15,30,60)}} for key,(r,p) in correlations.items()])
    short.to_csv(out/'short_lag_summary.csv',index=False)
    print('\nSelected short-lag correlations:')
    print(short[['series','ACF_1','ACF_2','ACF_3','ACF_5','PACF_1','PACF_2','PACF_3','PACF_5']].to_string(index=False,float_format=lambda x:f'{x:.5f}'))
    summary={'identification_rows':len(y),'first_minute':str(df.minute.iloc[0]),'last_minute':str(df.minute.iloc[-1]),
             'seasonal_period':SEASON,'gpac_rows':GPAC_ROWS,'gpac_columns':GPAC_COLS,'gpac_series':list(GPAC_KEYS),
             'gpac_self_test':'PASS','selected_orders':CANDIDATES,'validation_and_test_read':False,
             'notes':['GPAC uses normalized sample autocorrelation, symmetric for negative lags; rows j start at 0 and columns k at 1.',
                      'Unstable denominator systems are marked NA, not zero. Large finite values are not clipped in CSV.',
                      'GPAC is an identification aid; finite-sample cells are not formal significance tests.',
                      'Seasonal ACF is biased-normalization ACF; overlap-specific Pearson correlations are a separate descriptive statistic.',
                      'Only three identification days; seasonal AR/MA orders cannot be identified reliably from a high-order seasonal GPAC.',
                      'ARMA on first differences is the stationary component of ARIMA on levels; not independent competing models on the same scale.',
                      'Candidate orders are fixed from the reviewed Azure Days 1–3 results, not automatically selected for arbitrary data.',
                      'No parameters estimated; candidate orders require LM estimation and validation. Raw first differences are an alternative scale.']}
    (out/'summary.json').write_text(json.dumps(summary,indent=2)+'\n',encoding='utf-8')
    pd.DataFrame(CANDIDATES).to_csv(out/'candidate_orders.csv',index=False)
    print('\nPreliminary candidate orders (not final fitted models):')
    print(pd.DataFrame(CANDIDATES).drop(columns='evidence').to_string(index=False))
    print('Outputs:',out.resolve())


if __name__=='__main__': main()
