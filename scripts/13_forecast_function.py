"""CloudCast Section 17: compare retained models; freeze selection on Day 4;
refit selected specification on Days 1–4 and issue an unseen full-day path.
Run from repo: python scripts/13_forecast_function.py
No Day 5 observations are loaded or scored. Scripts 07, 10, 11, 12 required.
"""
from __future__ import annotations
import argparse, importlib.util, sys, json
from pathlib import Path
import numpy as np
import pandas as pd
from scipy.signal import lfilter
from scipy.optimize import least_squares
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

N=4320; END=5760; S=1440; HS=(1,15,30,60); PRIMARY=15
TARGET='total_generated_tokens'; INPUT='conversation_request_count'

def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path)
    m=importlib.util.module_from_spec(spec); sys.modules[name]=m; spec.loader.exec_module(m); return m

def check_history(y,minimum=2):
    y=np.asarray(y,float)
    if y.ndim!=1 or len(y)<minimum or not np.isfinite(y).all() or (y<0).any():
        raise ValueError('Expected sufficient finite nonnegative chronological history')
    return y

def forecast_function(history, horizon, state, lm, bj=None, input_history=None):
    """Return all forecasts for steps 1..h, from history ending at origin.
    State is frozen; no parameter estimation or future observations here.
    For BJ, input_history must end at the same origin as output history.
    Log inversion is expm1 without bias correction, consistent with Script 10.
    """
    if isinstance(horizon,bool) or not isinstance(horizon,(int,np.integer)) or not 1<=horizon<=S:
        raise ValueError('horizon must be an integer in [1,1440]')
    y=check_history(history,2*S+2)
    if state['family']=='BJ':
        if bj is None or input_history is None: raise ValueError('BJ requires input history and Script 11')
        u=check_history(input_history,2*S+2)
        if len(u)!=len(y): raise ValueError('Input and output histories must align')
        z=(np.diff(y)-state['output_mean'])/state['output_std']; v=(np.diff(u)-state['input_mean'])/state['input_std']
        path=bj.predict(z,v,[np.asarray(a) for a in state['polynomials']],np.asarray(state['input_AR']),[len(z)-1],horizon,np.asarray(state['input_MA']))[:,0]
        result=y[-1]+np.cumsum(state['output_mean']+state['output_std']*path)
    else:
        spec=lm.Spec(**state['spec']); x,z=lm.transform(y,state['scale'],spec)
        result=lm.forecast_paths(spec,x,z,np.asarray(state['coefficients']),[len(y)-1],horizon,state['scale'])[:,0]
    if not np.isfinite(result).all(): raise ValueError('Nonfinite forecast')
    return result

def independent_sarima_A(y,b,h):
    """Independent scalar recurrence for raw SARIMA(0,1,1)(1,0,0)."""
    theta,Phi=b; w=np.diff(y); e=np.empty(len(w)); prev=0.
    for i,v in enumerate(w):
        e[i]=v-(Phi*w[i-S] if i>=S else 0.)-theta*prev; prev=e[i]
    increments=Phi*w[len(w)-S:len(w)-S+h].copy(); increments[0]+=theta*e[-1]
    return y[-1]+np.cumsum(increments)

def self_test(lm,bj):
    rng=np.random.default_rng(13); y=300000+np.cumsum(rng.normal(0,100,4500)); u=5000+np.cumsum(rng.normal(0,1,4500)); b=[-.7,.1]
    st=dict(family='SARIMA',scale='raw',spec=dict(p=0,q=1,P=1,D=0,Q=0,s=S),coefficients=b)
    for h in (1,15,60,S):
        np.testing.assert_allclose(forecast_function(y,h,st,lm),independent_sarima_A(y,b,h),rtol=1e-12,atol=1e-7)
    # Test integrated seasonal and nonseasonal paths on both scales, prefix vs full array.
    for spec in lm.SPECS:
        for scale in ('raw','log'):
            b=lm.starts(spec)[0]; st=dict(family='SARIMA',scale=scale,spec=vars(spec),coefficients=b)
            prefix=y[:4000]; x,z=lm.transform(y,scale,spec)
            np.testing.assert_allclose(forecast_function(prefix,60,st,lm),lm.forecast_paths(spec,x,z,b,[3999],60,scale)[:,0],rtol=1e-12,atol=1e-7)
    # Simple BJ recursion: static input gain with white input/noise => zero increments.
    st=dict(family='BJ',input_mean=0.,input_std=1.,output_mean=0.,output_std=1.,polynomials=[[.8],[1.],[1.],[1.]],input_AR=[1.],input_MA=[1.])
    np.testing.assert_allclose(forecast_function(y,60,st,lm,bj,u),y[-1])
    print('Self-test PASS: independent seasonal recursion, all univariate structures, BJ, prefix causality',flush=True)

def main():
    parser=argparse.ArgumentParser(description=__doc__); default=Path(__file__).resolve().parents[1] if Path(__file__).resolve().parent.name=='scripts' else Path.cwd()
    parser.add_argument('--root',type=Path,default=default); parser.add_argument('--self-test',action='store_true'); args=parser.parse_args(); root=args.root.resolve()
    lm=load('cloudcast_lm13',root/'scripts/10_lm_estimation.py'); bj=load('cloudcast_bj13',root/'scripts/11_box_jenkins.py'); base=load('cloudcast_base13',root/'scripts/07_base_models.py'); self_test(lm,bj)
    if args.self_test:return
    out=root/'outputs/forecast_function'; out.mkdir(parents=True,exist_ok=True)
    df=pd.read_csv(root/'data/processed/azure_llm_one_minute.csv',usecols=['minute',TARGET,INPUT],nrows=END)
    ts=pd.to_datetime(df.minute,utc=True); y=check_history(df[TARGET],END); u=check_history(df[INPUT],END)
    if len(df)!=END or ts.iloc[0]!=ts.iloc[0].normalize() or not ts.diff().dropna().eq(pd.Timedelta(minutes=1)).all():raise ValueError('Expected exactly four complete chronological days')
    diag=root/'outputs/residual_diagnostics'; src=pd.read_csv(diag/'validation_forecasts.csv'); src=src[src.variant.eq('original')].copy()
    for c in ('origin_minute','target_minute'):src[c]=pd.to_datetime(src[c],utc=True)
    pe=pd.read_csv(diag/'retained_parameter_intervals.csv'); q=pd.read_csv(diag/'whiteness_tests.csv'); q=q[(q.variant=='original')&(q.lag==60)]
    bs=json.loads((root/'outputs/box_jenkins/summary.json').read_text(encoding='utf-8'))['scales']['raw']; bkey=bs['retained_for_comparison']; order=tuple(map(int,bkey[3:-1].split(',')))
    keys={(scale,spec.label) for scale in ('raw','log') for spec in lm.SPECS}|{('raw',bkey)}
    if set(zip(src.scale,src.model))!=keys: raise ValueError('Expected the nine retained Step 12 models')
    origins=np.arange(N-1,END-1); records=[]; metrics=[]; states={}; maxdiff=0.
    def score(scale,model,family,h,p,old=None):
        nonlocal maxdiff
        o=origins[:S-h+1]; t=o+h; a=y[t]; p=np.asarray(p,float)
        if p.shape!=a.shape or not np.isfinite(p).all():raise ValueError('Invalid forecast shape or values')
        if old is not None:
            old=old.sort_values('origin_minute'); assert len(old)==len(o) and not old.origin_minute.duplicated().any()
            np.testing.assert_array_equal(old.origin_minute.astype('int64').to_numpy(),ts.iloc[o].astype('int64').to_numpy()); np.testing.assert_array_equal(old.target_minute.astype('int64').to_numpy(),ts.iloc[t].astype('int64').to_numpy())
            np.testing.assert_allclose(old.actual,a,rtol=0,atol=1e-7); np.testing.assert_allclose(old.prediction,p,rtol=1e-9,atol=1e-6); maxdiff=max(maxdiff,float(np.max(np.abs(old.prediction-p))))
        meta=dict(scale=scale,model=model,family=family,horizon=h); err=a-p
        metrics.append(dict(**meta,**lm.metrics(a,p),MSE=float(np.mean(err**2))))
        records.append(pd.DataFrame(dict(**meta,origin_minute=ts.iloc[o].array,target_minute=ts.iloc[t].array,actual=a,prediction=p)))
    for scale in ('raw','log'):
        for spec in lm.SPECS:
            model=spec.label; family='SARIMA' if spec.P or spec.Q or spec.D else 'ARIMA'
            b=pe[(pe.scale==scale)&(pe.model==model)&(pe.variant=='original')].set_index('parameter').loc[list(spec.names)].estimate.to_numpy(float)
            st=dict(family=family,scale=scale,spec=vars(spec),coefficients=b.tolist()); states[(scale,model)]=st
            x,z=lm.transform(y,scale,spec); path=lm.forecast_paths(spec,x,z,b,origins,60,scale)
            for h in HS:score(scale,model,family,h,path[h-1,:S-h+1],src[(src.scale==scale)&(src.model==model)&(src.horizon==h)])
            for o in (N-1,N+200):np.testing.assert_allclose(forecast_function(y[:o+1],60,st,lm),lm.forecast_paths(spec,x,z,b,[o],60,scale)[:,0],rtol=1e-11,atol=1e-7)
    st=dict(family='BJ',scale='raw',order=list(order),**{k:bs[k] for k in ('input_AR','input_MA','input_mean','input_std','output_mean','output_std')},polynomials=bs['polynomials'][bkey]);states[('raw',bkey)]=st
    z=(np.diff(y)-st['output_mean'])/st['output_std']; v=(np.diff(u)-st['input_mean'])/st['input_std']; pol=[np.asarray(a) for a in st['polynomials']]
    path=y[origins][None,:]+np.cumsum(st['output_mean']+st['output_std']*bj.predict(z,v,pol,np.asarray(st['input_AR']),origins-1,60,np.asarray(st['input_MA'])),axis=0)
    for h in HS:score('raw',bkey,'BJ',h,path[h-1,:S-h+1],src[(src.scale=='raw')&(src.model==bkey)&(src.horizon==h)])
    for o in (N-1,N+200):np.testing.assert_allclose(forecast_function(y[:o+1],60,st,lm,bj,u[:o+1]),path[:,o-(N-1)],rtol=1e-11,atol=1e-7)
    # Same six previously selected rolling baselines from Step 7; recompute causally.
    baseline_names=json.loads((root/'outputs/base_models/summary.json').read_text(encoding='utf-8'))['rolling_models']
    for h in HS:
        o=origins[:S-h+1]
        for model,p in base.forecast(y,o,h,baseline_names).items():score('baseline',model,'Baseline',h,p)
    tab=pd.DataFrame(metrics); forecasts=pd.concat(records,ignore_index=True)
    primary=tab[tab.horizon==PRIMARY].sort_values(['RMSE','scale','model']).copy(); eligible=primary[primary.family!='Baseline']; winner=eligible.iloc[0]; bestbase=primary[primary.family=='Baseline'].iloc[0]
    selected=(winner.scale,winner.model); state=states[selected]; primary['eligible_for_section17_selection']=primary.family!='Baseline'; primary['selected']=(primary.scale==winner.scale)&(primary.model==winner.model); primary['improvement_vs_best_baseline_percent']=100*(bestbase.RMSE-primary.RMSE)/bestbase.RMSE
    # Whiteness evidence is descriptive; selection criterion is predeclared primary RMSE.
    trainq=q[q.series=='training_innovations'][['scale','model','Q_p']].rename(columns={'Q_p':'training_Q60_p'}); valq=q[q.series=='validation_operational_one_step'][['scale','model','Q_p']].rename(columns={'Q_p':'validation_Q60_p'}); primary=primary.merge(trainq,on=['scale','model'],how='left').merge(valq,on=['scale','model'],how='left')
    # Keep ARMA equivalence explicit, not a duplicated selection candidate.
    fam=[]
    for f in ('ARIMA','SARIMA','BJ','Baseline'):
        r=primary[primary.family==f].iloc[0].to_dict(); fam.append(r)
        if f=='ARIMA': fam.append(dict(r,family='ARMA (equivalent on differences)',model=r['model'].replace('ARIMA(0,1,1)','ARMA(0,1)').replace('ARIMA(1,1,1)','ARMA(1,1)'),selected=False,eligible_for_section17_selection=False))
    # Freeze model order and transformation, refit coefficients on all four days.
    refit=dict(state); covrows=[]; pp=[]
    if state['family']!='BJ':
        spec=lm.Spec(**state['spec']); x,z=lm.transform(y,state['scale'],spec); fits=[lm.lm(spec,z,b) for b in lm.starts(spec)]; fit=min(fits,key=lambda r:r['SSE']); pp,cov,stats,_=lm.inference(spec,z,fit); refit['coefficients']=fit['b'].tolist(); names=spec.names; status=fit['status']; reliable=bool(stats['CI_reliable_local']); error_variance=stats['error_variance']; n_effective=stats['n_effective']
        if state['scale']=='raw' and spec==lm.Spec(P=1):np.testing.assert_allclose(forecast_function(y,S,refit,lm),independent_sarima_A(y,refit['coefficients'],S),rtol=1e-11,atol=1e-6)
    else:
        dx=np.diff(u); dy=np.diff(y); xm,xs=dx.mean(),dx.std(); ym,ys=dy.mean(),dy.std(); v=(dx-xm)/xs; z=(dy-ym)/ys
        # Freeze the input lag structure too; only re-estimate coefficients.
        ap=np.asarray(state['input_AR']); am=np.asarray(state['input_MA']); lags=np.flatnonzero(ap[1:])+1
        if len(am)==1:
            X=np.column_stack([v[bj.BURN-j:len(v)-j] for j in lags]) if len(lags) else np.empty((len(v)-bj.BURN,0)); ap=np.zeros_like(ap); ap[0]=1.; ap[lags]=-np.linalg.lstsq(X,v[bj.BURN:],rcond=None)[0]
        else:
            p0=len(ap)-1; q0=len(am)-1
            def fun(w):return lfilter(bj.stable(w[:p0]),bj.stable(w[p0:]),v)[bj.BURN:]
            r=least_squares(fun,np.zeros(p0+q0),method='lm',max_nfev=500); ap=bj.stable(r.x[:p0]); am=bj.stable(r.x[p0:]);
            if not r.success:raise RuntimeError('Input ARMA refit failed')
        if np.any(np.abs(np.roots(ap))>=1) or np.any(np.abs(np.roots(am))>=1):raise RuntimeError('Fixed input structure refit is not stable/invertible')
        fit=bj.fit(z,v,order); names=bj.names(order); cov=fit['cov']; reliable=bool(fit['reliable']); status='converged' if fit['success'] else 'failed'; error_variance=fit['variance']; n_effective=fit['n']; pp=[dict(parameter=n,estimate=fit['p'][i],std_error=fit['se'][i],CI_low=fit['lo'][i],CI_high=fit['hi'][i],zero_in_CI=bool(fit['lo'][i]<=0<=fit['hi'][i]),CI_reliable_local=reliable) for i,n in enumerate(names)]; refit.update(input_AR=ap.tolist(),input_MA=am.tolist(),input_mean=xm,input_std=xs,output_mean=ym,output_std=ys,polynomials=[a.tolist() for a in fit['polys']])
    if not reliable:raise RuntimeError(f'Selected model refit not locally reliable: {status}; inspect before issuing forecast')
    for i,a in enumerate(names):
        for j,b in enumerate(names):covrows.append(dict(parameter_i=a,parameter_j=b,covariance=cov[i,j]))
    refit.update(model=winner.model,fit_rows=END,fit_through=str(ts.iloc[-1]),status=status,CI_reliable_local=reliable,estimated_error_variance=error_variance,n_effective=n_effective)
    future=forecast_function(y,S,refit,lm,bj,u); np.testing.assert_allclose(future[:15],forecast_function(y,15,refit,lm,bj,u),rtol=1e-11,atol=1e-7)
    if len(future)!=S:raise AssertionError('Incorrect full-day path length')
    dates=pd.date_range(ts.iloc[-1]+pd.Timedelta(minutes=1),periods=S,freq='min')
    futuretab=pd.DataFrame(dict(origin_minute=ts.iloc[-1],target_minute=dates,lead=np.arange(1,S+1),prediction=future))
    # Serialize state; round-trip the forecast to verify reproducibility.
    statepath=out/'forecast_state.json'; statepath.write_text(json.dumps(refit,indent=2,allow_nan=False),encoding='utf-8'); np.testing.assert_allclose(future,forecast_function(y,S,json.loads(statepath.read_text()),lm,bj,u),rtol=1e-12,atol=1e-7)
    for name,data in [('validation_metrics',tab),('validation_forecasts',forecasts),('primary_comparison',primary),('family_comparison',pd.DataFrame(fam)),('refit_parameters',pd.DataFrame(pp)),('refit_covariance',pd.DataFrame(covrows)),('future_forecast',futuretab)]:data.to_csv(out/f'{name}.csv',index=False)
    fig,ax=plt.subplots(figsize=(10,6)); show=primary.sort_values('RMSE',ascending=False); ax.barh([f'{r.scale} {r.model}' if r.family!='Baseline' else r.model for r in show.itertuples()],show.RMSE,color=['#23845e' if r.selected else '#8398ac' if r.family!='Baseline' else '#b8b8b8' for r in show.itertuples()]); ax.set(xlabel='Validation RMSE (generated tokens/minute)',title='Day 4: strict 15-minute rolling forecast comparison'); ax.grid(axis='x',alpha=.2); fig.tight_layout();fig.savefig(out/'model_comparison.png',dpi=170);plt.close(fig)
    fig,ax=plt.subplots(figsize=(11,4)); g=forecasts[(forecasts.scale==winner.scale)&(forecasts.model==winner.model)&(forecasts.horizon==15)]; ax.plot(g.target_minute,g.actual,label='Actual',lw=.8); ax.plot(g.target_minute,g.prediction,label='Selected model',lw=1); ax.set(xlabel='UTC target time',ylabel='Generated tokens/minute',title='Day 4: selected model, 15-minute rolling forecast');ax.legend();fig.autofmt_xdate();fig.tight_layout();fig.savefig(out/'validation_forecast.png',dpi=170);plt.close(fig)
    fig,ax=plt.subplots(figsize=(11,4));ax.plot(ts.iloc[-S:],y[-S:],label='Last observed day',lw=.8);ax.plot(dates,future,label='Fixed-origin forecast (no test actuals)',lw=1.2);ax.axvline(ts.iloc[-1],ls='--',color='gray',label='Forecast origin');ax.set(xlabel='UTC time',ylabel='Generated tokens/minute',title='Forecast function: next 1,440 minutes');ax.legend();fig.autofmt_xdate();fig.tight_layout();fig.savefig(out/'forecast_function.png',dpi=170);plt.close(fig)
    summary=dict(selection_rule='Minimum Day 4 strict 15-minute RMSE among nine retained statistical models; baseline comparators not selection candidates in Section 17',selected_scale=winner.scale,selected_model=winner.model,validation_RMSE=float(winner.RMSE),best_baseline=bestbase.model,best_baseline_RMSE=float(bestbase.RMSE),improvement_percent=float(100*(bestbase.RMSE-winner.RMSE)/bestbase.RMSE),fit_rows=END,validation_rows=S,test_observations_read=False,validation_forecasts_audited=len(src),max_saved_prediction_difference=maxdiff,forecast_causality='PASS',refit_status=status,negative_future_predictions=int((future<0).sum()),notes=['Day 4 was reused for model refinement; no independent test inference here.','ARMA on differences and ARIMA on levels are equivalent after integration.','Only original retained models eligible; cancellation and sparse pruning trials excluded per Step 12.','Baseline model names taken from Step 7; validation metrics recomputed on strict origins.','No future inputs or actual targets used; no forecast clipping or log bias correction.','Local coefficient intervals are conditional; residual misspecification remains.'])
    (out/'summary.json').write_text(json.dumps(summary,indent=2,allow_nan=False),encoding='utf-8')
    print('\nSTRICT VALIDATION RMSE\n',tab.pivot(index=['scale','model'],columns='horizon',values='RMSE').round(2).to_string()); print('\nPRIMARY COMPARISON\n',primary[['scale','model','RMSE','improvement_vs_best_baseline_percent','selected','training_Q60_p','validation_Q60_p']].to_string(index=False)); print('\nREFIT PARAMETERS\n',pd.DataFrame(pp).to_string(index=False));print('\nFORECAST STATE\n',json.dumps(refit,indent=2)); print('\n',json.dumps(summary,indent=2)); print('Outputs:',out)

if __name__=='__main__':main()
