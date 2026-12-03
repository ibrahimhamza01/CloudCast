"""Section 18: audit strict validation forecasts and report RMSE improvements.

No model fitting, reselection, or test evaluation. Reads permanent Step 7 and
13 outputs; the existing Step 13 selection is checked and preserved.
"""
import argparse
import json
from pathlib import Path

import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

HORIZONS = (1, 15, 30, 60)
BASELINES = ('Average', 'Naive', 'Drift', 'SMA 5', 'SES 0.2', 'Seasonal naive')
KEY = ['scale', 'model', 'family', 'horizon']
COLS = ['horizon', 'origin_minute', 'target_minute', 'actual', 'prediction']


def require(condition, message):
    if not condition:
        raise ValueError(message)


def improvement(reference, candidate):
    if not np.isfinite(reference) or reference <= 0:
        raise ValueError('Reference RMSE must be finite and positive')
    return 100.0 * (reference - candidate) / reference


def run(root):
    src = root / 'outputs/forecast_function'
    out = root / 'outputs/final_model_selection'
    f = pd.read_csv(src / 'validation_forecasts.csv')
    saved = pd.read_csv(src / 'validation_metrics.csv')
    state = json.loads((src / 'forecast_state.json').read_text(encoding='utf-8'))
    summary = json.loads((src / 'summary.json').read_text(encoding='utf-8'))
    require(summary['test_observations_read'] is False, 'Step 13 must use validation only')
    for c in ('origin_minute', 'target_minute'):
        f[c] = pd.to_datetime(f[c], utc=True)
    require(np.isfinite(f[['actual', 'prediction']]).all().all(), 'Nonfinite forecast data')
    require(not f.duplicated(KEY + ['origin_minute', 'target_minute']).any(), 'Duplicate forecasts')
    require(set(f.horizon) == set(HORIZONS), 'Unexpected horizons')
    day = f.target_minute.min().normalize()
    require(day == pd.Timestamp('2024-05-15', tz='UTC'), 'Expected CloudCast Day 4 only')
    require(f.target_minute.max() == day + pd.Timedelta(minutes=1439), 'Invalid validation range')
    require((f.target_minute-f.origin_minute).eq(pd.to_timedelta(f.horizon, unit='min')).all(), 'Horizon misalignment')
    require(f.groupby('target_minute').actual.nunique().eq(1).all(), 'Actual values disagree')
    rows = []
    for (scale, model, family, h), g in f.groupby(KEY):
        expected = pd.date_range(day + pd.Timedelta(minutes=h-1), periods=1441-h, freq='min')
        require(pd.DatetimeIndex(g.target_minute.sort_values()).equals(expected), f'Missing or wrong timestamps: {scale} {model} {h}')
        e = g.actual.to_numpy()-g.prediction.to_numpy()
        rows.append(dict(scale=scale, model=model, family=family, horizon=h, n=len(e), RMSE=float(np.sqrt(np.mean(e**2)))))
    metrics = pd.DataFrame(rows)
    require(len(metrics)==60 and len(f)==84870, 'Expected 15 models x 4 horizons')
    require(metrics.groupby(['scale','model','family']).size().eq(4).all(), 'Incomplete model horizons')
    require(not saved.duplicated(KEY).any(), 'Duplicate saved metrics')
    audit = metrics.merge(saved[KEY+['n','RMSE']], on=KEY, suffixes=('', '_saved'), how='outer', indicator=True)
    require(audit._merge.eq('both').all(), 'Saved metric keys differ')
    np.testing.assert_array_equal(audit.n, audit.n_saved)
    np.testing.assert_allclose(audit.RMSE, audit.RMSE_saved, rtol=1e-11, atol=1e-7)

    # Only validation rows of the Step 7 combined file enter this calculation.
    # Step 7 target-aligned validation includes earlier origins; intersect with strict Step 13 keys.
    pieces = []
    for chunk in pd.read_csv(root/'outputs/base_models/rolling_forecasts.csv', usecols=['evaluation','model']+COLS, chunksize=25000):
        pieces.append(chunk.loc[chunk.evaluation.eq('validation'), ['model']+COLS])
    b = pd.concat(pieces, ignore_index=True)
    for c in ('origin_minute', 'target_minute'):
        b[c] = pd.to_datetime(b[c], utc=True)
    keys = ['model','horizon','origin_minute','target_minute']
    require(not b.duplicated(keys).any(), 'Duplicate Step 7 validation keys')
    base = f.loc[f.family.eq('Baseline'), keys+['actual','prediction']]
    require(set(base.model)==set(BASELINES), 'Unexpected baseline names')
    matched = base.merge(b, on=keys, suffixes=('', '_step7'), how='left', validate='one_to_one', indicator=True)
    require(matched._merge.eq('both').all(), 'Step 7 validation record missing')
    np.testing.assert_allclose(matched.actual, matched.actual_step7, rtol=0, atol=1e-7)
    np.testing.assert_allclose(matched.prediction, matched.prediction_step7, rtol=1e-11, atol=1e-7)

    p = metrics[metrics.horizon.eq(15)].sort_values('RMSE')
    eligible = p[p.family.ne('Baseline')]
    winner = eligible.iloc[0]
    selected = (state['scale'], state['model'])
    require(selected == (summary['selected_scale'], summary['selected_model']) == (winner.scale, winner.model), 'Existing selection does not match validation winner; do not silently change it')
    np.testing.assert_allclose(winner.RMSE, summary['validation_RMSE'], rtol=1e-11)
    refs = metrics[metrics.family.eq('Baseline')]
    all_rows = []
    for r in metrics.itertuples(index=False):
        for b in refs[refs.horizon.eq(r.horizon)].itertuples(index=False):
            all_rows.append(dict(scale=r.scale, model=r.model, family=r.family, horizon=r.horizon, n=r.n, RMSE=r.RMSE, baseline=b.model, baseline_RMSE=b.RMSE, improvement_percent=improvement(b.RMSE, r.RMSE), selected=(r.scale,r.model)==selected))
    comparisons = pd.DataFrame(all_rows)
    best = refs.sort_values(['RMSE','model']).drop_duplicates('horizon').set_index('horizon').model.to_dict()
    best_rows = comparisons[comparisons.apply(lambda r:r.baseline==best[r.horizon], axis=1)].copy()
    matrix = comparisons[(comparisons.horizon==15)&(comparisons.family!='Baseline')].pivot(index=['scale','model','RMSE'], columns='baseline',values='improvement_percent').reset_index().sort_values('RMSE')
    matrix = matrix[['scale','model','RMSE']+list(BASELINES)]
    sel = comparisons[comparisons.selected].sort_values(['horizon','baseline_RMSE'])
    primary = best_rows[(best_rows.horizon==15)&(best_rows.family!='Baseline')].sort_values('RMSE')
    out.mkdir(parents=True, exist_ok=True)
    for name, frame in [('all_baseline_improvements',comparisons),('best_baseline_by_horizon',best_rows),('primary_improvement_matrix',matrix),('selected_vs_baselines',sel)]:
        frame.to_csv(out/f'{name}.csv',index=False)
    fig, ax = plt.subplots(figsize=(10,5.5),layout='constrained')
    labels = primary.scale+' '+primary.model
    vals = primary.improvement_percent.to_numpy()
    bars=ax.barh(labels, vals, color=['#207e5c' if x else '#8299ad' for x in primary.selected])
    ax.invert_yaxis(); ax.axvline(0,color='black',linewidth=.9); ax.grid(axis='x',alpha=.2)
    ax.set_xlabel('RMSE improvement over SES(0.20) (%) — positive is better' if best[15]=='SES 0.2' else f'RMSE improvement over {best[15]} (%)')
    ax.set_ylabel('Candidate model (transformation and order)'); ax.set_title('Day 4: 15-minute improvement over strongest baseline')
    ax.bar_label(bars,labels=[f'{v:+.2f}%' for v in vals],padding=4,fontsize=9)
    span=max(np.ptp(vals),1.); ax.set_xlim(min(0,vals.min())-.20*span,max(0,vals.max())+.20*span)
    fig.savefig(out/'improvement_vs_baseline.png',dpi=180); plt.close(fig)
    report=dict(selected_scale=selected[0],selected_model=selected[1],selection_preserved=True,primary_horizon=15,validation_date=str(day.date()),validation_records=len(f),metrics_audited=len(metrics),step7_baseline_records_audited=len(matched),best_baseline_by_horizon=best,primary_RMSE=float(winner.RMSE),primary_best_baseline_improvement_percent=float(primary.loc[primary.selected,'improvement_percent'].iloc[0]),test_metrics_used=False,notes=['No fitting or model reselection. Step 7 file contains test rows, which are excluded before analysis.','ARMA on differences is represented by its integrated ARIMA counterpart.','Positive percentage means lower RMSE; reference denominator is the named baseline.','Day 4 has been reused for model development; improvements are descriptive.'])
    (out/'summary.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
    print('PASS: 84,870 validation records; 60 metrics;',len(matched),'Step 7 baseline records; selection preserved')
    print('\n15-MINUTE IMPROVEMENT MATRIX (%)\n',matrix.to_string(index=False,float_format=lambda x:f'{x:,.2f}'))
    print('\nSELECTED VS STRONGEST BASELINE BY HORIZON\n',best_rows[best_rows.selected][['horizon','RMSE','baseline','baseline_RMSE','improvement_percent']].to_string(index=False,float_format=lambda x:f'{x:,.2f}'))
    print('\nOutputs:',out)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    default=Path(__file__).resolve().parents[1] if Path(__file__).resolve().parent.name=='scripts' else Path.cwd()
    parser.add_argument('--root',type=Path,default=default)
    args=parser.parse_args()
    assert improvement(100,80)==20 and improvement(100,120)==-20
    run(args.root.resolve())
