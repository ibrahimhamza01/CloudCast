export const modelSpecification = String.raw`\operatorname{SARIMA}(0,1,1)\times(1,0,0)_{1440}`

export const lagPolynomial = String.raw`\begin{aligned}(1-\Phi_{1}B^{1440})(1-B)y_{t}&=(1+\theta_{1}B)e_{t}\end{aligned}`

export const forecastEquation = String.raw`\begin{aligned}\hat{y}_{T+h\mid T}&=y_{T}+\Phi_{1}\left(y_{T+h-1440}-y_{T-1440}\right)+\theta_{1}e_{T}\end{aligned}`

export const forecastDomain = String.raw`h\in\{1,2,\ldots,1440\}`

export const innovationEquation = String.raw`\begin{aligned}e_{t}&=\Delta y_{t}-\Phi_{1}\Delta y_{t-1440}-\theta_{1}e_{t-1}\end{aligned}`

export const seasonalNaiveEquation = String.raw`\hat{y}_{T+h}=y_{T+h-1440}`

export const naiveEquation = String.raw`\hat{y}_{T+h}=y_{T}`

export const workloadIdentities = String.raw`\begin{aligned}R_{t}&=R^{\text{conv}}_{t}+R^{\text{code}}_{t}\\C_{t}&=C^{\text{conv}}_{t}+C^{\text{code}}_{t}\\G_{t}&=G^{\text{conv}}_{t}+G^{\text{code}}_{t}\\T_{t}&=C_{t}+G_{t}\end{aligned}`
