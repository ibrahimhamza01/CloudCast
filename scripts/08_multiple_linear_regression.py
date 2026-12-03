"""CloudCast multiple linear regression and forecast diagnostics.

Run: python scripts/08_multiple_linear_regression.py
Days 1-3: initial fitting and expanding-window CV. Day 4: validation.
Days 1-4: refit prespecified feature sets and PCA dimension. Day 5: test.
The strict evaluation requires the forecast origin to follow model fitting.
Legacy target-aligned validation is retained for comparison with Script 06.
SES(0.2) is a retrospective fixed-parameter comparator in the early CV folds.
No model changes are made in response to held-out test accuracy.
"""
from __future__ import annotations
import argparse
import json
import warnings
from pathlib import Path
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import statsmodels.api as sm
from statsmodels.stats.diagnostic import acorr_ljungbox
from statsmodels.stats.outliers_influence import variance_inflation_factor
from statsmodels.tsa.stattools import acf
from sklearn.preprocessing import StandardScaler
from sklearn.decomposition import PCA

ROOT = Path(__file__).resolve().parents[1]
M=1440
HORIZONS=(1,15,30,60)
TARGET='total_generated_tokens'
RAW=['code_request_count','conversation_request_count','code_context_tokens','conversation_context_tokens']
FEATURES=['y_now']+[f'y_lag_{k}' for k in (1,5,15,60,1440)]+[f'{c}_now' for c in RAW]+['target_tod_sin','target_tod_cos']
DOMAIN=['y_now','y_lag_15','y_lag_60','y_lag_1440','code_request_count_now','conversation_request_count_now','target_tod_sin','target_tod_cos']
MODELS=['OLS full','OLS backward','OLS VIF-reduced','OLS domain subset','OLS PCA 95%']
PRIOR={1:'OLS PCA 95%',15:'OLS backward',30:'OLS backward',60:'OLS backward'}

def arguments():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--input-file',type=Path,default=Path('data/processed/azure_llm_one_minute.csv'))
    p.add_argument('--output-dir',type=Path,default=Path('outputs/multiple_linear_regression'))
    p.add_argument('--baseline-file',type=Path,default=Path('outputs/base_models/rolling_forecasts.csv'))
    p.add_argument('--feature-summary',type=Path,default=Path('outputs/feature_selection/summary.json'))
    args = p.parse_args()
    for key in ('input_file', 'output_dir', 'baseline_file', 'feature_summary'):
        path = getattr(args, key)
        setattr(args, key, path if path.is_absolute() else ROOT / path)
    return args

def load(path):
    df=pd.read_csv(path,usecols=['minute',TARGET,*RAW]); df['minute']=pd.to_datetime(df.minute,utc=True,errors='raise')
    df=df.sort_values('minute').reset_index(drop=True)
    df[[TARGET,*RAW]]=df[[TARGET,*RAW]].apply(pd.to_numeric,errors='raise').astype(float)
    if len(df)!=5*M or df.minute.isna().any() or df.minute.duplicated().any() or not df.minute.diff().dropna().eq(pd.Timedelta(minutes=1)).all():
        raise ValueError('Expected 7200 continuous one-minute rows')
    a=df[[TARGET,*RAW]].to_numpy(float)
    if not np.isfinite(a).all() or (a<0).any(): raise ValueError('Nonfinite or negative workload')
    return df

def supervised(df,h):
    # Index = origin; calendar features are known in advance, not future workloads.
    x=pd.DataFrame(index=df.index)
    x['target_index']=x.index+h
    x['target_y']=df[TARGET].shift(-h)
    x['y_now']=df[TARGET]
    for k in (1,5,15,60,1440): x[f'y_lag_{k}']=df[TARGET].shift(k)
    for c in RAW: x[f'{c}_now']=df[c]
    ts=df.minute+pd.Timedelta(minutes=h)
    minute=ts.dt.hour*60+ts.dt.minute
    x['target_tod_sin']=np.sin(2*np.pi*minute/M); x['target_tod_cos']=np.cos(2*np.pi*minute/M)
    return x.dropna().copy()

def partition(s,start,end,strict=True):
    v=s[(s.target_index>=start)&(s.target_index<end)]
    if strict: v=v[v.index>=start-1]
    return v.copy()

def scores(y,p):
    y=np.asarray(y,float); p=np.asarray(p,float); e=y-p
    if not np.isfinite(e).all() or not len(e): raise ValueError('Invalid predictions')
    mse=float(np.mean(e**2)); denom=np.maximum(np.abs(y)+np.abs(p),1e-8)
    return dict(n=len(e),MAE=float(np.mean(abs(e))),MSE=mse,RMSE=np.sqrt(mse),sMAPE=float(np.mean(200*abs(e)/denom)),Bias=float(e.mean()),error_variance=float(np.var(e,ddof=1)),negative_predictions=int((p<0).sum()))

def select_features(fit):
    x=fit[FEATURES]; y=fit.target_y
    z=pd.DataFrame(StandardScaler().fit_transform(x),columns=FEATURES,index=x.index)
    back=FEATURES.copy(); vif=FEATURES.copy()
    # Reproduces Script 06's exploratory conventional p-value selection.
    while len(back)>1:
        r=sm.OLS(y,sm.add_constant(z[back],has_constant='add')).fit()
        p=r.pvalues.drop('const'); p=p.fillna(np.inf)
        if p.max()<=.05: break
        back.remove(p.idxmax())
    while len(vif)>2:
        a=sm.add_constant(z[vif],has_constant='add').to_numpy()
        with warnings.catch_warnings():
            warnings.simplefilter('ignore',RuntimeWarning)
            vals=[variance_inflation_factor(a,i+1) for i in range(len(vif))]
        vals=np.nan_to_num(vals,nan=np.inf,posinf=np.inf)
        i=int(np.argmax(vals))
        if vals[i]<=10: break
        vif.pop(i)
    return {'OLS full':FEATURES.copy(),'OLS backward':back,'OLS VIF-reduced':vif,'OLS domain subset':DOMAIN.copy(),'OLS PCA 95%':FEATURES.copy()}

class Regression:
    def __init__(self,fit,model,fields,n_components=None):
        self.model=model; self.fields=list(fields)
        self.scaler=StandardScaler().fit(fit[self.fields]); self.pca=None
        z=self.scaler.transform(fit[self.fields])
        if model=='OLS PCA 95%':
            self.pca=PCA(n_components=.95 if n_components is None else n_components).fit(z)
            self.names=[f'PC{i+1}' for i in range(self.pca.n_components_)]
        else: self.names=self.fields
        self.result=sm.OLS(fit.target_y,self.design(fit)).fit()
    def design(self,frame):
        z=self.scaler.transform(frame[self.fields]); z=self.pca.transform(z) if self.pca is not None else z
        return sm.add_constant(pd.DataFrame(z,index=frame.index,columns=self.names),has_constant='add')
    def predict(self,frame): return self.result.predict(self.design(frame)).to_numpy(float)
    def spec(self): return dict(features='; '.join(self.fields),n_features=len(self.names))
    def raw_coefficients(self):
        b=self.result.params.iloc[1:].to_numpy(); intercept=float(self.result.params.iloc[0])
        if self.pca is not None:
            b=self.pca.components_.T@b; intercept-=float(self.pca.mean_@b)
        b=b/self.scaler.scale_; intercept-=float(self.scaler.mean_@b)
        return dict(zip(['const',*self.fields],[intercept,*b]))

def baseline_predictions(df,frame,h):
    y=df[TARGET]; origin=frame.index.to_numpy(); target=frame.target_index.to_numpy()
    return {'Naive':y.iloc[origin].to_numpy(), 'SES 0.2':y.ewm(alpha=.2,adjust=False).mean().iloc[origin].to_numpy(), 'Seasonal naive':y.iloc[target-M].to_numpy()}

def baseline_audit(saved,df,frame,h,evaluation,preds):
    if saved is None: return
    targets=pd.DatetimeIndex(df.minute.iloc[frame.target_index.to_numpy()]); origins=pd.DatetimeIndex(df.minute.iloc[frame.index])
    for name,p in preds.items():
        a=saved[(saved.evaluation==evaluation)&(saved.horizon==h)&(saved.model==name)].set_index('target_minute').reindex(targets)
        if a.prediction.isna().any() or not np.array_equal(a.origin_minute.array,origins.array) or not np.allclose(a.actual,frame.target_y,rtol=0,atol=1e-6) or not np.allclose(a.prediction,p,rtol=1e-12,atol=1e-6):
            raise ValueError(f'Baseline forecast mismatch: {evaluation} {h} {name}')

def paths(df,frame,h,name,evaluation,p):
    return pd.DataFrame(dict(evaluation=evaluation,horizon=h,model=name,origin_minute=df.minute.iloc[frame.index].array,target_minute=df.minute.iloc[frame.target_index.to_numpy()].array,actual=frame.target_y.to_numpy(),prediction=p))

def diagnostics(model,fit,test,h,out):
    r=model.result; hac=r.get_robustcov_results(cov_type='HAC',maxlags=max(60,h),use_t=True)
    # Joint null: all slope coefficients equal zero; exclude intercept.
    restriction=np.eye(len(r.params))[1:]; joint=hac.f_test(restriction)
    coeff=pd.DataFrame(dict(horizon=h,model=model.model,term=r.params.index,coefficient=r.params.to_numpy(),OLS_SE=r.bse.to_numpy(),OLS_t=r.tvalues.to_numpy(),OLS_p=r.pvalues.to_numpy(),OLS_CI_low=r.conf_int().iloc[:,0].to_numpy(),OLS_CI_high=r.conf_int().iloc[:,1].to_numpy(),HAC_SE=hac.bse,HAC_t=hac.tvalues,HAC_p=hac.pvalues,HAC_CI_low=hac.conf_int()[:,0],HAC_CI_high=hac.conf_int()[:,1]))
    y=fit.target_y.to_numpy(); e=y-model.predict(fit); et=test.target_y.to_numpy()-model.predict(test)
    fitstats=dict(horizon=h,model=model.model,**model.spec(),n_train=len(fit),df_model=float(r.df_model),df_resid=float(r.df_resid),rank=int(r.model.rank),condition_number=float(r.condition_number),R_squared=float(r.rsquared),adjusted_R_squared=float(r.rsquared_adj),AIC=float(r.aic),BIC=float(r.bic),OLS_F=float(r.fvalue),OLS_F_p=float(r.f_pvalue),HAC_F=float(np.asarray(joint.fvalue).item()),HAC_F_p=float(np.asarray(joint.pvalue).item()),HAC_maxlags=max(60,h),sigma2=float(r.mse_resid),**scores(y,model.predict(fit)))
    q=[]
    for name,err in [('train_residual',e),('test_forecast_error',et)]:
        lags=[k for k in (10,20,60,120) if k<len(err)]
        # Unadjusted reference distribution, diagnostic rather than exact regression inference.
        lb=acorr_ljungbox(err,lags=lags,boxpierce=True,model_df=0,return_df=True)
        for lag,row in lb.iterrows(): q.append(dict(horizon=h,model=model.model,series=name,lag=int(lag),mean=float(err.mean()),variance=float(np.var(err,ddof=1)),Ljung_Box_Q=row.lb_stat,Ljung_Box_p=row.lb_pvalue,Box_Pierce_Q=row.bp_stat,Box_Pierce_p=row.bp_pvalue))
    if h==1:
        fig,axes=plt.subplots(2,1,figsize=(11,7))
        for ax,err,title in zip(axes,[e,et],['Training residual ACF','One-step test forecast-error ACF']):
            values=acf(err,nlags=120,fft=True); ax.stem(np.arange(1,len(values)),values[1:],basefmt=' '); bound=1.96/np.sqrt(len(err)); ax.axhline(bound,color='gray',ls='--'); ax.axhline(-bound,color='gray',ls='--'); ax.axhline(0,color='black',lw=.7); ax.set(title=title,xlabel='Lag (minutes)',ylabel='ACF'); ax.grid(alpha=.15)
        save(fig,out/'residual_acf.png')
        fig,axes=plt.subplots(1,2,figsize=(12,4.5)); axes[0].scatter(model.predict(fit),e,s=5,alpha=.25); axes[0].axhline(0,color='gray',ls='--'); axes[0].set(title='Training residuals versus fitted values',xlabel='Fitted tokens/minute',ylabel='Residual (tokens/minute)'); sm.qqplot(e,line='s',ax=axes[1]); axes[1].set_title('Training residual normal Q-Q plot'); save(fig,out/'residual_diagnostics.png')
    raw=pd.DataFrame([dict(horizon=h,model=model.model,term=k,coefficient=v) for k,v in model.raw_coefficients().items()]); x=fit[model.fields].to_numpy(); b=model.raw_coefficients(); reconstructed=b['const']+x@np.array([b[k] for k in model.fields]); np.testing.assert_allclose(reconstructed,model.predict(fit),rtol=1e-10,atol=1e-5)
    (out/f'ols_summary_{h}min.txt').write_text(r.summary().as_text()+'\n\nHAC inference (Bartlett kernel):\n'+hac.summary().as_text()+'\n',encoding='utf-8')
    return fitstats,coeff,q,raw

def save(fig,path):
    fig.tight_layout(); fig.savefig(path,dpi=170,bbox_inches='tight'); plt.close(fig)

def print_table(name,frame):
    print('\n'+'='*88+'\n'+name+'\n'+'='*88); print(frame.to_string(index=False,float_format=lambda x: f'{x:.4e}' if 0<abs(x)<.001 or abs(x)>=1e9 else f'{x:,.3f}'))

def main():
    a=arguments(); df=load(a.input_file); out=a.output_dir; out.mkdir(parents=True,exist_ok=True)
    saved=None
    if a.baseline_file.exists(): saved=pd.read_csv(a.baseline_file,parse_dates=['origin_minute','target_minute'])
    prior=PRIOR.copy(); prior_summary=None
    if a.feature_summary.exists():
        prior_summary=json.loads(a.feature_summary.read_text(encoding='utf-8'))['selected_by_horizon']; prior={h:prior_summary[str(h)]['model'] for h in HORIZONS}
    else: print('NOTE: Script 06 summary missing; using specifications from report.')
    print('DATA:',a.input_file,'ROWS:',len(df),'RANGE:',df.minute.iloc[0],df.minute.iloc[-1]); print('Baseline audit:', 'enabled' if saved is not None else 'missing saved Script 07 forecasts; recomputing causal baselines')
    validation=[]; cv=[]; selection=[]; test_rows=[]; forecast_frames=[]; fit_rows=[]; coeffs=[]; q_rows=[]; raws=[]; all_models={}
    for h in HORIZONS:
        s=supervised(df,h); initial=s[s.target_index<3*M]; legacy=partition(s,3*M,4*M,False); val=partition(s,3*M,4*M); test=partition(s,4*M,5*M); train=s[s.target_index<4*M]
        assert len(val)==len(test)==M-h+1 and len(legacy)==M
        fields=select_features(initial); initial_models={name:Regression(initial,name,fields[name]) for name in MODELS}
        if prior_summary is not None:
            expected=prior_summary[str(h)]; pm=initial_models[prior[h]]
            if len(pm.names)!=expected['n_features'] or (pm.pca is None and set(pm.fields)!=set(expected['features'])):
                raise ValueError(f'Script 06 selection mismatch at horizon {h}: check feature summary/data')
            print(f'h={h}: Script 06 selected specification verified')
        for label,frame in [('legacy_target_aligned',legacy),('strict_origin_aligned',val)]:
            for name,m in initial_models.items(): validation.append(dict(horizon=h,evaluation=label,model=name,**m.spec(),**scores(frame.target_y,m.predict(frame))))
            preds=baseline_predictions(df,frame,h); baseline_audit(saved,df,frame,h,'validation',preds)
            for name,p in preds.items(): validation.append(dict(horizon=h,evaluation=label,model=name,features='',n_features=0,**scores(frame.target_y,p)))
        # Expanding-window CV entirely within Days 1-3, each fold re-screens/refits.
        for fold,start in enumerate((2880,3360,3840),1):
            f=s[s.target_index<start]; v=partition(s,start,start+480); ffields=select_features(f)
            assert f.target_index.max()<=v.index.min()
            for name in MODELS:
                m=Regression(f,name,ffields[name]); cv.append(dict(horizon=h,fold=fold,fit_n=len(f),validation_start=df.minute.iloc[start],model=name,**m.spec(),**scores(v.target_y,m.predict(v))))
            for name,p in baseline_predictions(df,v,h).items(): cv.append(dict(horizon=h,fold=fold,fit_n=len(f),validation_start=df.minute.iloc[start],model=name,features='',n_features=0,**scores(v.target_y,p)))
        # Retain the prior selected specification in the exploratory test; alternatives are validation-only.
        selected=initial_models[prior[h]]; strict=[r for r in validation if r['horizon']==h and r['evaluation']=='strict_origin_aligned' and r['model'] in MODELS]; best=min(strict,key=lambda r:r['RMSE']); chosen=next(r for r in strict if r['model']==prior[h]); selection.append(dict(horizon=h,prior_model=prior[h],prior_features=chosen['features'],prior_n_features=chosen['n_features'],prior_strict_RMSE=chosen['RMSE'],strict_best_model=best['model'],strict_best_RMSE=best['RMSE'],prior_gap_percent=100*(chosen['RMSE']/best['RMSE']-1)))
        # Freeze feature set and PCA dimensionality, refit scaler/loadings and coefficients on Days 1-4.
        final=Regression(train,prior[h],selected.fields,len(selected.names) if selected.pca is not None else None); all_models[h]=final
        assert train.target_index.max()<=test.index.min()
        p=final.predict(test); test_rows.append(dict(horizon=h,model=prior[h],**scores(test.target_y,p))); forecast_frames.append(paths(df,test,h,prior[h],'test',p))
        preds=baseline_predictions(df,test,h); baseline_audit(saved,df,test,h,'test',preds)
        for name,pb in preds.items(): test_rows.append(dict(horizon=h,model=name,**scores(test.target_y,pb))); forecast_frames.append(paths(df,test,h,name,'test',pb))
        fs,c,q,raw=diagnostics(final,train,test,h,out); fit_rows.append(fs); coeffs.append(c); q_rows.extend(q); raws.append(raw)
        if h==1:
            fig,ax=plt.subplots(figsize=(13,5)); ax.plot(df.minute.iloc[:4*M],df[TARGET].iloc[:4*M],label='Training actual',lw=.65,alpha=.75); ax.plot(df.minute.iloc[4*M:],df[TARGET].iloc[4*M:],label='Test actual',lw=.8); ax.plot(df.minute.iloc[test.target_index.to_numpy()],p,label='One-step predicted',lw=.8); ax.axvline(df.minute.iloc[4*M],color='gray',ls='--'); ax.set(title='Multiple linear regression: train, test and one-step predictions',xlabel='Time (UTC)',ylabel='Generated tokens/minute'); ax.legend(); ax.grid(alpha=.15); save(fig,out/'train_test_prediction.png')
        if h==15:
            fig,ax=plt.subplots(figsize=(13,5)); ts=df.minute.iloc[test.target_index.to_numpy()]; ax.plot(ts,test.target_y,label='Actual',lw=.8,color='black',alpha=.65); ax.plot(ts,p,label=prior[h],lw=.8); ax.plot(ts,preds['SES 0.2'],label='SES 0.2',lw=.8,alpha=.85); ax.set(title='15-minute regression versus primary baseline',xlabel='Time (UTC)',ylabel='Generated tokens/minute'); ax.legend(); ax.grid(alpha=.15); save(fig,out/'rolling_15min.png')
        # Future perturbation: keep fitted parameters fixed; change all workloads after an origin.
        origin=4*M+300; changed=df.copy(); changed.loc[origin+1:,[TARGET,*RAW]]*=1.7
        altered=supervised(changed,h); np.testing.assert_allclose(final.predict(s.loc[[origin]]),final.predict(altered.loc[[origin]]),rtol=0,atol=1e-8)
    v=pd.DataFrame(validation); cv=pd.DataFrame(cv); tests=pd.DataFrame(test_rows); fits=pd.DataFrame(fit_rows); qs=pd.DataFrame(q_rows); selection=pd.DataFrame(selection); coefficients=pd.concat(coeffs,ignore_index=True)
    cv_summary=cv.groupby(['horizon','model']).agg(folds=('fold','size'),total_n=('n','sum'),mean_fold_RMSE=('RMSE','mean'),std_fold_RMSE=('RMSE','std')).reset_index(); cv['SSE']=cv.MSE*cv.n; pooled=cv.groupby(['horizon','model']).agg(SSE=('SSE','sum'),n=('n','sum')).reset_index(); cv_summary=cv_summary.merge(pooled[['horizon','model']].assign(pooled_RMSE=np.sqrt(pooled.SSE/pooled.n)),on=['horizon','model'])
    best_base={1:'SES 0.2',15:'SES 0.2',30:'SES 0.2',60:'Seasonal naive'}
    for h in HORIZONS:
        mask=tests.horizon==h; ref=tests.loc[mask & (tests.model==best_base[h]),'RMSE'].iloc[0]; tests.loc[mask,'improvement_vs_selected_baseline_percent']=100*(1-tests.loc[mask,'RMSE']/ref)
    for name,frame in [('validation_candidates',v),('cv_folds',cv),('cv_summary',cv_summary),('selection_comparison',selection),('test_metrics',tests),('fit_statistics',fits),('coefficients',coefficients),('residual_q_tests',qs),('raw_scale_equations',pd.concat(raws,ignore_index=True)),('test_forecasts',pd.concat(forecast_frames,ignore_index=True))]: frame.to_csv(out/(name+'.csv'),index=False)
    fig,ax=plt.subplots(figsize=(10,5)); one=cv_summary[cv_summary.horizon==1].sort_values('pooled_RMSE'); ax.barh(one.model,one.pooled_RMSE); ax.invert_yaxis(); ax.set(title='One-step expanding-window cross-validation',xlabel='Pooled RMSE (tokens/minute)',ylabel='Model'); ax.grid(axis='x',alpha=.2); save(fig,out/'cross_validation.png')
    print_table('Legacy target-aligned validation RMSE (Script 06 convention)',v[v.evaluation=='legacy_target_aligned'].pivot(index='model',columns='horizon',values='RMSE').reset_index())
    print_table('Strict origin-aligned validation RMSE',v[v.evaluation=='strict_origin_aligned'].pivot(index='model',columns='horizon',values='RMSE').reset_index())
    print_table('Prior specification versus strict validation winner',selection.drop(columns='prior_features'))
    print_table('Expanding-window CV: pooled RMSE',cv_summary.pivot(index='model',columns='horizon',values='pooled_RMSE').reset_index())
    print_table('Final fitted regression statistics',fits.drop(columns='features'))
    print_table('One-step coefficient inference (standardized predictors or PCs)',coefficients[coefficients.horizon==1].drop(columns=['horizon','model']))
    print_table('Held-out test metrics',tests)
    print_table('Residual diagnostics: Q statistics',qs[qs.horizon==1])
    # Save the full fitted transformations, not the initial feature-selection loadings.
    # The original-scale equation is independently checked in diagnostics().
    summary = {
        'target': TARGET, 'primary_horizon': 15, 'horizons': list(HORIZONS),
        'initial_history_rows': 3*M, 'training_rows': 4*M,
        'validation_rows': M, 'test_rows': M,
        'selection_rule': 'Retain prior Script 06 specifications; alternatives evaluated on validation only.',
        'baseline_audit': 'PASS' if saved is not None else 'NOT RUN',
        'causality_check': 'PASS', 'models': {},
        'notes': [
            'Legacy target-aligned regression validation may include origins before fitting ends; use strict origin-aligned results for prospective comparisons.',
            'CV independently refits feature screening, transformations and coefficients; SES(0.2) is a retrospective comparator selected on Day 4.',
            'Final scaler and PCA loadings are re-estimated on training data with the prior selected dimension fixed.',
            'OLS and HAC inference is conditional on selected specifications; HAC uses Bartlett weights and 60 lags.',
            'Q-statistic reference p-values use unadjusted degrees of freedom and are approximate diagnostics.',
            'Rolling forecasts update observed predictors, not fitted coefficients. Bias is actual minus prediction.',
            'AIC/BIC are Gaussian OLS fit criteria; do not rank different horizons by these values.'
        ]
    }
    for h, fitted in all_models.items():
        metric = tests[(tests.horizon==h)&(tests.model==fitted.model)].iloc[0]
        reference = tests[(tests.horizon==h)&(tests.model==best_base[h])].iloc[0]
        record = {
            'model': fitted.model, 'features': fitted.fields, 'design_terms': fitted.names,
            'scaler_mean': fitted.scaler.mean_.tolist(), 'scaler_scale': fitted.scaler.scale_.tolist(),
            'design_coefficients': {str(k):float(v) for k,v in fitted.result.params.items()},
            'raw_scale_coefficients': fitted.raw_coefficients(),
            'test_n': int(metric.n), 'test_RMSE': float(metric.RMSE),
            'selected_baseline': best_base[h], 'baseline_test_RMSE': float(reference.RMSE),
            'improvement_percent': float(metric.improvement_vs_selected_baseline_percent)
        }
        if fitted.pca is not None:
            record.update(pca_mean=fitted.pca.mean_.tolist(), pca_components=fitted.pca.components_.tolist(),
                          pca_explained_variance_ratio=fitted.pca.explained_variance_ratio_.tolist())
        summary['models'][str(h)] = record
    (out/'summary.json').write_text(json.dumps(summary, indent=2, allow_nan=False)+'\n', encoding='utf-8')
    print('\nCausality perturbation: PASS for all horizons. Saved baseline audit:', 'PASS' if saved is not None else 'NOT RUN (file missing)')
    print('Outputs:',out.resolve())

if __name__=='__main__': main()
