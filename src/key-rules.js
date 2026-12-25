// What keys of well-known services look like: [service, text it always has, pattern, level].
// Of several texts divided by "|" it has one. They are looked for first, which is quick.
// The shapes were chosen from the rules of Betterleaks (github.com/betterleaks/betterleaks,
// commit ad6fbf3) and rewritten for JavaScript. Only those with a clear prefix are here.
// Rows marked "ours" are not from there. Betterleaks comes under this licence:
//
// MIT License
//
// Copyright (c) 2026 Zachary Rice
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.

// Levels. None: a key that must stay private. ASK: often public on purpose, such as the
// Google key of a web page. QUIET: for tests, or too often harmless to interrupt anyone for.
// Quiet ones are still hidden in reports and logs, and found in the settings of a server.
export const ASK = 'ask';
export const QUIET = 'quiet';

export const KEY_RULES = [
  // AI
  ['Anthropic', 'sk-ant-', 'sk-ant-[a-z]{2,8}\\d{2}-[\\w-]{80,300}'],
  ['OpenAI', 'sk-', 'sk-(?:proj|svcacct|admin)-[\\w-]{40,250}'],
  ['OpenAI', 'T3BlbkFJ', 'sk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}'],
  ['OpenRouter', 'sk-or-v1-', 'sk-or-v1-[0-9a-f]{64}'],
  ['Langfuse', 'sk-lf-', 'sk-lf-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'],
  ['MiniMax', 'sk-api-', 'sk-api-[\\w-]{119}'],
  ['an AI service', 'sk-', 'sk-[A-Za-z0-9]{32,64}'], // ours: DeepSeek and others that copy OpenAI
  ['Hugging Face', 'hf_', 'hf_[A-Za-z]{34}'],
  ['Hugging Face', 'api_org_', 'api_org_[A-Za-z]{34}'],
  ['Groq', 'gsk_', 'gsk_[A-Za-z0-9]{52}'],
  ['xAI', 'xai-', 'xai-[\\w-]{70,120}'],
  ['Perplexity', 'pplx-', 'pplx-[A-Za-z0-9]{48}'],
  ['Replicate', 'r8_', 'r8_[A-Za-z0-9]{37}'],
  ['Cerebras', 'csk-', 'csk-[a-z0-9]{48}'],
  ['NVIDIA', 'nvapi-', 'nvapi-[\\w-]{60,70}'],
  ['Together AI', 'tgp_v1_', 'tgp_v1_[\\w-]{43}'],
  ['LangSmith', 'lsv2_', 'lsv2_(?:pt|sk)_[0-9a-fA-F]{32}_[0-9a-fA-F]{10}'],
  ['LlamaCloud', 'llx-', 'llx-[A-Za-z0-9]{44,52}'],
  ['Pinecone', 'pcsk_', 'pcsk_[A-Za-z0-9]{5,6}_[A-Za-z0-9]{63}'],
  ['Jina AI', 'jina_', 'jina_[\\w-]{60}'],
  ['Tavily', 'tvly-', 'tvly-(?:[A-Za-z0-9]{32}|[A-Za-z0-9]{3,6}-[A-Za-z0-9]{32,42})'],
  ['Firecrawl', 'fc-', 'fc-[a-f0-9]{32}'],
  ['Apify', 'apify_api_', 'apify_api_[A-Za-z0-9]{34,38}'],
  ['E2B', 'e2b_', 'e2b_[a-f0-9]{40}'],
  ['Daytona', 'dtn_', 'dtn_[a-f0-9]{64}'],
  ['Weights & Biases', 'wandb_v1_', 'wandb_v1_\\w{77}'],
  ['Devin', 'apk_user_', 'apk_user_[A-Za-z0-9+/]{120,180}'],
  ['Labelbox', 'lbx_', 'lbx_[\\w-]{42}[AEIMQUYcgkosw048]'],
  ['Cartesia', 'sk_car_', 'sk_car_\\w{20}'],
  ['Runpod', 'rpa_', 'rpa_[A-Z0-9]{40}[A-Za-z0-9]{6}'],

  // code and packages
  ['GitHub', 'ghp_|gho_|ghu_|ghs_|ghr_', 'gh[pousr]_[A-Za-z0-9]{36,255}'],
  ['GitHub', 'github_pat_', 'github_pat_[A-Za-z0-9]{22}_[A-Za-z0-9]{59}'],
  ['GitLab', 'glpat-|gldt-|glft-|glsoat-|glrt-|glffct-', 'gl(?:pat|dt|ft|soat|rt|ffct)-[\\w-]{20,300}(?:\\.[0-9a-z]{2}\\.?[0-9a-z]{7,9})?'],
  ['GitLab', 'glptt-', 'glptt-[0-9a-f]{40}'],
  ['GitLab', 'glcbt-', 'glcbt-[0-9a-zA-Z]{1,5}_[\\w-]{20}'],
  ['GitLab', 'glimt-', 'glimt-[\\w-]{25}'],
  ['GitLab', 'glagent-', 'glagent-[\\w-]{50}'],
  ['GitLab', 'gloas-', 'gloas-[\\w-]{64}'],
  ['GitLab', 'GR1348941', 'GR1348941[\\w-]{20}'],
  ['Bitbucket', 'BBDC-', 'BBDC-[A-Za-z0-9+/=]{32,100}'],
  ['npm', 'npm_', 'npm_[A-Za-z0-9]{36}'],
  ['PyPI', 'pypi-AgE', 'pypi-AgEIcHlwaS5vcmc[\\w-]{50,1000}'],
  ['RubyGems', 'rubygems_', 'rubygems_[a-f0-9]{48}'],
  ['NuGet', 'oy2', 'oy2[a-p][a-z2-7]{15}[aq][a-z2-7]{25}[aeimquy4]'],
  ['Clojars', 'CLOJARS_', 'CLOJARS_[a-z0-9]{60}'],
  ['Docker Hub', 'dckr_', 'dckr_(?:pat_[\\w-]{27}|oat_[\\w-]{32})'],
  ['Docker Swarm', 'SWMTKN-1-|SWMKEY-1-', '(?:SWMTKN-1-[a-z0-9]{50,60}-[a-z0-9]{24,30}|SWMKEY-1-[A-Za-z0-9+/]{40,50})'],
  ['Artifactory', 'AKCp', 'AKCp[A-Za-z0-9]{68,70}'],
  ['Cloudsmith', 'csa_', 'csa_[a-f0-9]{30}[A-Za-z0-9]{6}'],
  ['CircleCI', 'CCIPAT_', 'CCIPAT_[A-Za-z0-9]{22}_[a-z0-9]{40}'],
  ['Buildkite', 'bkua_', 'bkua_(?:[a-z0-9]{53}|[a-z0-9]{40})'],
  ['Sourcegraph', 'sgp_', 'sgp_(?:(?:[a-fA-F0-9]{16}|local)_)?[a-fA-F0-9]{40}'],
  ['Atlassian', 'ATAT', 'ATAT[\\w=-]{100,400}'],
  ['Linear', 'lin_api_', 'lin_api_[A-Za-z0-9]{40}'],
  ['Postman', 'PMAK-', 'PMAK-[a-fA-F0-9]{24}-[a-fA-F0-9]{34}'],
  ['Figma', 'figd_', 'figd_[\\w-]{38,42}'],
  ['Notion', 'ntn_', 'ntn_[0-9]{11}[A-Za-z0-9]{35}'],
  ['Airtable', 'pat', 'pat[A-Za-z0-9]{14}\\.[a-f0-9]{64}'],
  ['ReadMe', 'rdme_', 'rdme_[a-z0-9]{70}'],

  // clouds and hosting
  ['AWS', 'AKIA|ASIA|ABIA|ACCA|A3T', '(?:A3T[A-Z0-9]|AKIA|ASIA|ABIA|ACCA)[A-Z2-7]{16}'],
  ['Amazon Bedrock', 'ABSK', 'ABSK[A-Za-z0-9+/]{109,269}'],
  ['Google', 'AIza', 'AIza[\\w-]{35}', ASK],
  ['Google Gemini', 'AQ.Ab8RN6', 'AQ\\.Ab8RN6[\\w-]{44}'],
  ['Azure', 'Q~', '[\\w.~-]{3}\\dQ~[\\w.~-]{31,34}'],
  ['Azure', 'SharedAccessKey=', 'SharedAccessKey=[A-Za-z0-9+/]{32,100}={0,2}'],
  ['Azure', 'AccountKey=', 'AccountKey=[A-Za-z0-9+/]{86}=='],
  ['Alibaba Cloud', 'LTAI', 'LTAI[A-Za-z0-9]{17,21}'],
  ['DigitalOcean', 'doo_v1_|dop_v1_|dor_v1_', 'do[opr]_v1_[a-f0-9]{64}'],
  ['Cloudflare', 'cfut_|cfat_', 'cf[ua]t_[A-Za-z0-9]{40}[a-f0-9]{8}'],
  ['Cloudflare', 'v1.0-', 'v1\\.0-[a-f0-9]{24}-[a-f0-9]{146}'],
  ['Heroku', 'HRKU-AA', 'HRKU-AA[\\w-]{58}'],
  ['Vercel', 'vck_|vca_|vci_|vcp_|vcr_', 'vc[kaipr]_[\\w-]{56}'],
  ['Render', 'rnd_', 'rnd_[A-Za-z0-9]{28}'],
  ['Fly.io', 'FlyV1', 'FlyV1\\s[\\w=\\-,/+]{100,2000}'],
  ['Deno', 'ddp_', 'ddp_[A-Za-z0-9]{36}'],
  ['Pulumi', 'pul-', 'pul-[a-f0-9]{40}'],
  ['Terraform Cloud', '.atlasv1.', '[A-Za-z0-9]{14}\\.atlasv1\\.[\\w=-]{60,70}'],
  ['HashiCorp Vault', 'hvs.|hvb.', '(?:hvs\\.[\\w-]{90,120}|hvb\\.[\\w-]{138,300})'],
  ['Doppler', 'dp.', 'dp\\.(?:pt|ct|sa|scim|audit)\\.[A-Za-z0-9]{40,44}'],
  ['1Password', 'ops_eyJ', 'ops_eyJ[A-Za-z0-9+/]{250,2000}'],
  ['1Password', 'A3-', 'A3-[A-Z0-9]{6}-(?:[A-Z0-9]{11}|[A-Z0-9]{6}-[A-Z0-9]{5})(?:-[A-Z0-9]{5}){3}'],
  ['age', 'AGE-SECRET-KEY-1', 'AGE-SECRET-KEY-1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L]{58}'],
  ['Tailscale', 'tskey-', 'tskey-(?:(?:api|auth|client|webhook)-)?k[A-Za-z0-9]{4,16}CNTRL-[A-Za-z0-9]{20,40}'],
  ['OpenShift', 'sha256~', 'sha256~[\\w-]{43}'],
  ['Scalingo', 'tk-us-', 'tk-us-[\\w-]{48}'],
  ['UpCloud', 'ucat_', 'ucat_[A-Za-z0-9]{24,32}'],
  ['Prefect', 'pnu_', 'pnu_[A-Za-z0-9]{36}'],
  ['Infracost', 'ico-', 'ico-[A-Za-z0-9]{32}'],
  ['Octopus Deploy', 'API-', 'API-(?:[A-Z0-9]{30,31}|[A-Z0-9]{26})'],

  // data
  ['Databricks', 'dapi', 'dapi[a-f0-9]{32}(?:-\\d)?'],
  ['Supabase', 'sb_secret_|sbp_', '(?:sb_secret_[\\w-]{31}|sbp_[a-z0-9]{40})'],
  ['Neon', 'napi_', 'napi_[A-Za-z0-9]{64}'],
  ['PlanetScale', 'pscale_', 'pscale_(?:tkn|oauth|pw)_[\\w=.-]{32,64}'],
  ['MongoDB Atlas', 'mdb_sa_sk_', 'mdb_sa_sk_[\\w-]{40}'],
  ['CockroachDB', 'CCDB1_', 'CCDB1_[A-Za-z0-9]{22}_[A-Za-z0-9]{40}'],
  ['Astra DB', 'AstraCS:', 'AstraCS:[A-Za-z0-9]{20,40}(?::[a-f0-9]{64})?'],
  ['Elastic Cloud', 'essu_', 'essu_[\\w-]{60,200}'],

  // watching and measuring
  ['Grafana', 'glc_|glsa_', '(?:glc_[A-Za-z0-9+/]{40,150}|glsa_[A-Za-z0-9]{32}_[A-Fa-f0-9]{8})'],
  ['Sentry', 'sntry', '(?:sntryu_[a-f0-9]{64}|sntrys_eyJpYXQiO[A-Za-z0-9+/=]{40,400}_[A-Za-z0-9+/]{43})'],
  ['Dynatrace', 'dt0c01.', 'dt0c01\\.[A-Za-z0-9]{24}\\.[A-Za-z0-9]{64}'],
  ['PostHog', 'phx_', 'phx_[\\w-]{41,49}'],
  ['Rootly', 'rootly_', 'rootly_[a-f0-9]{64}'],

  // messages and mail
  ['Slack', 'xoxa-|xoxb-|xoxe-|xoxo-|xoxp-|xoxr-|xoxs-', 'xox[abeoprs]-(?:\\d+-){1,3}[A-Za-z0-9-]{18,170}'],
  ['Slack', 'xoxc-', 'xoxc-(?:\\d{9,15}-){3}[a-f0-9]{64}'],
  ['Slack', 'xoxd-', 'xoxd-[\\w/\\\\+%-]{100,400}'],
  ['Slack', 'xapp-', 'xapp-\\d-[A-Z0-9]{5,20}-\\d{5,20}-[a-z0-9]{40,80}'],
  ['Slack', 'hooks.slack.com', 'hooks\\.slack\\.com/(?:services|workflows|triggers)/[A-Za-z0-9+/]{43,56}'],
  ['Discord', '/webhooks/', 'discord(?:app)?\\.com/api(?:/v\\d{1,2})?/webhooks/\\d{17,19}/[\\w-]{68}'],
  ['Microsoft Teams', 'webhook.office.com', 'webhook\\.office\\.com/webhookb2/[a-z0-9-]{36}@[a-z0-9-]{36}/IncomingWebhook/[a-z0-9]{32}/[a-z0-9-]{36}'],
  ['Telegram', ':AA', '\\d{8,10}:AA[\\w-]{33}'], // ours
  ['SendGrid', 'SG.', 'SG\\.[\\w-]{22}\\.[\\w-]{43}'],
  ['Brevo', 'xkeysib-', 'xkeysib-[a-fA-F0-9]{64}-[A-Za-z0-9]{16}'],
  ['Resend', 're_', 're_[1-9A-HJ-NP-Za-km-z]{8}_[1-9A-HJ-NP-Za-km-z]{24}'],
  ['MailerSend', 'mlsn.', 'mlsn\\.[A-Za-z0-9]{30,100}'],
  ['Facebook', 'EAAM|EAAC', 'EAA[MC][A-Za-z0-9]{100,400}'],
  ['Pinterest', 'pina_', 'pina_[A-Za-z0-9]{60,200}'],

  // money and shops
  ['Stripe', 'k_live_|k_prod_', '(?:sk|rk)_(?:live|prod)_[A-Za-z0-9]{16,250}'],
  ['Stripe (test)', 'k_test_', '(?:sk|rk)_test_[A-Za-z0-9]{16,250}', QUIET],
  ['Stripe', 'whsec_', 'whsec_[A-Za-z0-9+/]{32,64}'], // ours
  ['Shopify', 'shpat_|shpca_|shppa_|shpss_', 'shp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}'],
  ['Square', 'sq0', 'sq0(?:atp|csp)-[\\w-]{22,60}'],
  ['Asaas', '$aact_', '\\$aact_(?:prod|hmlg)_[\\w-]{20,300}'],
  ['Xendit', 'xnd_production_', 'xnd_production_[A-Za-z0-9]{56,72}'],
  ['Paddle', 'pdl_live_', 'pdl_live_apikey_[a-z0-9]{26}_[A-Za-z0-9]{22}_[A-Za-z0-9]{3}'],
  ['Polar', 'polar_', 'polar_(?:at|oat|pat)_[A-Za-z0-9]{30,100}'],
  ['Mercury', 'mercury_production_', 'mercury_production_[a-z]{3,6}_[A-Za-z0-9]{40,50}_yrucrem'],
  ['Ramp', 'ramp_sec_', 'ramp_sec_[A-Za-z0-9]{48}'],
  ['Duffel', 'duffel_live_', 'duffel_live_[\\w=-]{43}'],
  ['EasyPost', 'EZAK', 'EZAK[A-Za-z0-9]{54}'],
  ['Shippo', 'shippo_live_', 'shippo_live_[a-fA-F0-9]{40}'],
  ['Mapbox', 'sk.eyJ1', 'sk\\.eyJ1Ijoi[\\w-]{15,300}\\.[\\w-]{21}[AQgw]'],
  ['Mapbox (public)', 'pk.eyJ1', 'pk\\.eyJ1Ijoi[\\w-]{15,300}\\.[\\w-]{21}[AQgw]', QUIET],
  ['MaxMind', '_mmk', '[A-Za-z0-9]{6}_[A-Za-z0-9]{29}_mmk'],

  // A signed-in session or a public key of Supabase: which one cannot be told.
  ['a web service (JWT)', 'eyJ', 'eyJ[A-Za-z0-9_-]{14,4000}\\.eyJ[A-Za-z0-9_-]{14,8000}\\.[A-Za-z0-9_-]{10,1000}', QUIET],
];
