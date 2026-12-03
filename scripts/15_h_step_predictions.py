"""CloudCast rubric 19: frozen SARIMA h-step test forecasts, no model reselection.
Run: python scripts/15_h_step_predictions.py
Requires permanent Scripts 07, 10, 13 and their existing baseline/forecast outputs.
"""
from __future__ import annotations
import argparse, json, importlib.util, sys
from pathlib import Path
import numpy as np
import pandas as pd
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

ROOT = Path(__file__).resolve().parents[1]
S = 1440
N = 4*S
HS = (1, 15, 30, 60)
MODEL = 'SARIMA(0,1,1)(1,0,0)[1440]'
ROLLING = ['Average','Naive','Drift','Seasonal naive','SMA 5','SES 0.2']
FIXED = ['Average','Naive','Drift','Seasonal naive','SMA 1440','SES 0.01']
REFERENCE = {1:'SES 0.2',15:'SES 0.2',30:'SES 0.2',60:'Seasonal naive',S:'Seasonal naive'}


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise ImportError(path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


def close(a,b):
    np.testing.assert_allclose(a,b,rtol=1e-11,atol=1e-6)


def frozen_innovations(y,theta,phi):
    """Independent conditional innovation recurrence, indexed on levels.
    Presample seasonal increments and innovations are zero (Script 10 convention).
    e[0] is a placeholder because the first difference starts at index 1.
    """
    w=np.diff(y)
    e=np.zeros(len(y))
    for i in range(1,len(y)):
        e[i]=w[i-1]-(phi*w[i-1-S] if i>S else 0.)-theta*e[i-1]
    return e


def endpoint(y,e,theta,phi,origin,lead):
    origin=np.asarray(origin,dtype=int)
    lead=np.asarray(lead,dtype=int)
    if np.any(origin<S) or np.any(origin>=len(y)) or np.any(lead<1) or np.any(lead>S):
        raise ValueError('Forecast origin or lead outside supported range')
    return y[origin]+phi*(y[origin+lead-S]-y[origin-S])+theta*e[origin]


def metrics(a,p):
    e=a-p
    den=np.abs(a)+np.abs(p)
    return dict(n=len(e),MAE=float(np.mean(np.abs(e))),MSE=float(np.mean(e**2)),
                RMSE=float(np.sqrt(np.mean(e**2))),sMAPE=float(200*np.mean(np.divide(np.abs(e),den,out=np.zeros_like(e),where=den>0))),
                Bias=float(e.mean()),error_variance=float(e.var(ddof=1)),negative_predictions=int((p<0).sum()))


def read_paths(path):
    f=pd.read_csv(path)
    for col in ('origin_minute','target_minute'):
        f[col]=pd.to_datetime(f[col],utc=True,errors='raise')
    return f


def audit_rows(saved, expected):
    keys=['model','horizon','lead','origin_minute','target_minute']
    if saved.duplicated(keys).any() or expected.duplicated(keys).any():
        raise AssertionError('Duplicate forecast keys')
    left=expected.sort_values(keys).reset_index(drop=True)
    right=saved.sort_values(keys).reset_index(drop=True)
    pd.testing.assert_frame_equal(left[keys],right[keys],check_dtype=False)
    close(left.actual,right.actual); close(left.prediction,right.prediction)
    return len(left)


def make_rows(ts,y,origin,target,pred,mode,h,model):
    origin=np.broadcast_to(np.asarray(origin,dtype=int),np.shape(target))
    return pd.DataFrame(dict(mode=mode,model=model,horizon=h,lead=target-origin,
                            origin_minute=ts.iloc[origin].array,target_minute=ts.iloc[target].array,
                            actual=y[target],prediction=np.asarray(pred,float)))


def plot_save(fig,path):
    fig.tight_layout();fig.savefig(path,dpi=175,bbox_inches='tight');plt.close(fig)


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--data',type=Path,default=ROOT/'data/processed/azure_llm_one_minute.csv')
    ap.add_argument('--forecast-dir',type=Path,default=ROOT/'outputs/forecast_function')
    ap.add_argument('--baseline-dir',type=Path,default=ROOT/'outputs/base_models')
    ap.add_argument('--out',type=Path,default=ROOT/'outputs/h_step_predictions')
    args=ap.parse_args(); out=args.out; out.mkdir(parents=True,exist_ok=True)
    scripts=Path(__file__).resolve().parent
    lm=load_module('cloudcast_lm15',scripts/'10_lm_estimation.py')
    ff=load_module('cloudcast_ff15',scripts/'13_forecast_function.py')
    base=load_module('cloudcast_base15',scripts/'07_base_models.py')
    state=json.loads((args.forecast_dir/'forecast_state.json').read_text(encoding='utf-8'))
    if (state['family'],state['scale'],state['model'],state['fit_rows'])!=('SARIMA','raw',MODEL,N) or state['spec']!=dict(p=0,q=1,P=1,D=0,Q=0,s=S):
        raise ValueError('Expected locked raw SARIMA A from Script 13; do not reselect on test')
    theta,phi=map(float,state['coefficients'])
    if not (abs(theta)<1 and abs(phi)<1):raise ValueError('Invalid frozen coefficients')
    df=base.load_data(args.data); ts=df.minute; y=df['total_generated_tokens'].to_numpy(float)
    if pd.Timestamp(state['fit_through'])!=ts.iloc[N-1]:raise ValueError('Model state training endpoint mismatch')
    # Fixed-origin path issued before Day 5: recompute from training prefix alone.
    fixed=ff.forecast_function(y[:N],S,state,lm)
    saved=read_paths(args.forecast_dir/'future_forecast.csv').sort_values('lead').reset_index(drop=True)
    if len(saved)!=S or not np.array_equal(saved.lead,np.arange(1,S+1)) or not saved.origin_minute.eq(ts.iloc[N-1]).all() or not np.array_equal(saved.target_minute.to_numpy(),ts.iloc[N:].to_numpy()):
        raise AssertionError('Saved fixed-origin forecast timestamps do not match test day')
    close(fixed,saved.prediction)
    e=frozen_innovations(y,theta,phi)
    close(fixed,endpoint(y,e,theta,phi,N-1,np.arange(1,S+1)))
    spec=lm.Spec(**state['spec']); x,z=lm.transform(y,'raw',spec)
    close(e[1:],lm.innovations(spec,z,np.array([theta,phi])))
    records=[]; audits={}
    # Rolling endpoints: each prediction uses only history through its origin.
    for h in HS:
        target=np.arange(N+h-1,len(y)); origin=target-h
        pred=endpoint(y,e,theta,phi,origin,h)
        close(pred,lm.forecast_paths(spec,x,z,np.array([theta,phi]),origin,h,'raw')[-1])
        for o in (origin[0],origin[len(origin)//2],origin[-1]):
            close(endpoint(y,e,theta,phi,o,h),ff.forecast_function(y[:o+1],h,state,lm)[-1])
            altered=y.copy(); altered[o+1:]+=1e6
            close(endpoint(y,e,theta,phi,o,h),endpoint(altered,frozen_innovations(altered,theta,phi),theta,phi,o,h))
        records.append(make_rows(ts,y,origin,target,pred,'rolling',h,MODEL))
        for m,p in base.forecast(y,origin,h,ROLLING).items():records.append(make_rows(ts,y,origin,target,p,'rolling',h,m))
    target=np.arange(N,len(y)); origin=np.full(S,N-1)
    records.append(make_rows(ts,y,origin,target,fixed,'fixed',S,MODEL))
    for m,p in base.forecast(y[:N],origin,np.arange(1,S+1),FIXED).items():records.append(make_rows(ts,y,origin,target,p,'fixed',S,m))
    allf=pd.concat(records,ignore_index=True)
    for mode,file,names in [('rolling','rolling_forecasts.csv',ROLLING),('fixed','fixed_origin_forecasts.csv',FIXED)]:
        prev=read_paths(args.baseline_dir/file)
        prev=prev[(prev.evaluation=='test')&prev.model.isin(names)]
        audits[mode]=audit_rows(prev,allf[(allf['mode']==mode)&allf.model.isin(names)])
    if not np.isfinite(allf[['actual','prediction']]).all().all():raise ValueError('Nonfinite values')
    allf['error']=allf.actual-allf.prediction
    tab=pd.DataFrame([dict(mode=mode,horizon=h,model=m,**metrics(g.actual.to_numpy(),g.prediction.to_numpy())) for (mode,h,m),g in allf.groupby(['mode','horizon','model'],sort=False)])
    rows=[]
    for h in (*HS,S):
        mode='fixed' if h==S else 'rolling'
        g=tab[(tab['mode']==mode)&(tab.horizon==h)].set_index('model')
        score=g.loc[MODEL,'RMSE']
        for m in g.index:
            if m==MODEL:continue
            b=g.loc[m,'RMSE'];rows.append(dict(mode=mode,horizon=h,baseline=m,n=int(g.loc[m,'n']),baseline_RMSE=b,SARIMA_RMSE=score,improvement_percent=100*(b-score)/b if b else np.nan,validation_selected_reference=m==REFERENCE[h]))
    comparison=pd.DataFrame(rows)
    fixedf=allf[(allf['mode']=='fixed')&(allf.model==MODEL)].copy()
    block=[]
    for start in range(1,S+1,360):
        g=fixedf[fixedf.lead.between(start,start+359)]
        block.append(dict(first_lead=start,last_lead=start+359,**metrics(g.actual.to_numpy(),g.prediction.to_numpy())))
    blocks=pd.DataFrame(block)
    allf.to_csv(out/'test_forecasts.csv',index=False);tab.to_csv(out/'test_metrics.csv',index=False)
    comparison.to_csv(out/'baseline_improvements.csv',index=False);blocks.to_csv(out/'fixed_origin_blocks.csv',index=False)
    # Main rubric plot: all 1440 actual test values and the 1440-step forecast.
    fig,ax=plt.subplots(figsize=(12,4.6));ax.plot(ts.iloc[N:],y[N:],label='Actual test demand',lw=.85,color='0.30');ax.plot(ts.iloc[N:],fixed,label='SARIMA fixed-origin forecast',lw=1.3)
    sf=allf[(allf['mode']=='fixed')&(allf.model=='Seasonal naive')];ax.plot(sf.target_minute,sf.prediction,label='Seasonal naive',lw=.8,alpha=.7)
    ax.set(title='Day 5: 1,440-step fixed-origin forecast',xlabel='UTC target time',ylabel='Generated tokens/minute');ax.grid(alpha=.2);ax.legend();fig.autofmt_xdate();plot_save(fig,out/'fixed_origin_test.png')
    fig,axes=plt.subplots(2,2,figsize=(13,7),sharex=True,sharey=True)
    for ax,h in zip(axes.flat,HS):
        g=allf[(allf['mode']=='rolling')&(allf.horizon==h)&(allf.model==MODEL)]
        ax.plot(g.target_minute,g.actual,label='Actual',color='0.35',lw=.7);ax.plot(g.target_minute,g.prediction,label='SARIMA',lw=.9);ax.set(title=f'{h}-minute rolling forecast (n={len(g):,})',xlabel='UTC target time',ylabel='Tokens/minute');ax.grid(alpha=.2);ax.legend(loc='upper right',fontsize=8)
    fig.autofmt_xdate();plot_save(fig,out/'rolling_test.png')
    fig,ax=plt.subplots(figsize=(11,4.5));g=allf[(allf['mode']=='rolling')&(allf.horizon==15)&(allf.model==MODEL)];b=allf[(allf['mode']=='rolling')&(allf.horizon==15)&(allf.model=='SES 0.2')]
    ax.plot(g.target_minute,g.actual,color='0.3',lw=.75,label='Actual');ax.plot(g.target_minute,g.prediction,lw=1,label='SARIMA');ax.plot(b.target_minute,b.prediction,lw=.8,alpha=.8,label='SES(0.20)');ax.set(title='Day 5: primary 15-minute rolling forecast',xlabel='UTC target time',ylabel='Generated tokens/minute');ax.legend();ax.grid(alpha=.2);fig.autofmt_xdate();plot_save(fig,out/'rolling_15min_test.png')
    fig,ax=plt.subplots(figsize=(8,4.5));g=comparison[(comparison['mode']=='rolling')&comparison.validation_selected_reference].sort_values('horizon');ax.plot(g.horizon,g.SARIMA_RMSE,'o-',label='SARIMA');ax.plot(g.horizon,g.baseline_RMSE,'s--',label='Step 7 validation-selected baseline');ax.set(title='Day 5: rolling endpoint error by horizon',xlabel='Forecast horizon (minutes)',ylabel='RMSE (tokens/minute)',xticks=HS);ax.grid(alpha=.2);ax.legend();plot_save(fig,out/'rolling_rmse.png')
    summary=dict(model=MODEL,coefficients=[theta,phi],fit_rows=N,test_rows=S,fit_through=str(ts.iloc[N-1]),test_start=str(ts.iloc[N]),test_end=str(ts.iloc[-1]),refit_on_test=False,selection_on_test=False,rolling_horizons=list(HS),fixed_path_length=S,baseline_records_audited=audits,fixed_path_audit='PASS',forecast_causality='PASS',forecast_records=len(allf),notes=['Rolling predictions update innovations with observations through the origin; coefficients fixed.','Fixed-origin path never uses Day 5 observations as predictors.','Baseline references frozen from Step 7 validation; fixed and rolling tasks are not interchangeable.','Test day was previously examined for baseline/regression models; not a globally blind holdout.','No clipping or post-test model tuning.'])
    (out/'summary.json').write_text(json.dumps(summary,indent=2),encoding='utf-8')
    print('Fixed-origin path, innovation recursion, rolling forecast function, causality and baseline audits: PASS')
    print('\nTEST RMSE (rolling endpoints; separate fixed-origin column)\n',tab.pivot(index='model',columns='horizon',values='RMSE').round(2).to_string())
    print('\nSARIMA TEST METRICS\n',tab[tab.model==MODEL].to_string(index=False))
    print('\nIMPROVEMENT VS STEP 7 VALIDATION-SELECTED BASELINES\n',comparison[comparison.validation_selected_reference].to_string(index=False))
    print('\nFIXED-ORIGIN SIX-HOUR BLOCKS\n',blocks.to_string(index=False));print('\n',json.dumps(summary,indent=2));print('Outputs:',out)

if __name__=='__main__':main()
