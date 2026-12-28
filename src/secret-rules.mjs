/*!
Secret formats adapted from Gitleaks v8.30.1, config/gitleaks.toml
https://github.com/gitleaks/gitleaks

MIT License

Copyright (c) 2019 Zachary Rice

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

// Changes from the original rules:
// - Only formats with a distinctive shape. Rules that need a vendor name near
//   an ordinary hex or alphanumeric value also match commit hashes. filter.mjs
//   covers labelled values ("api key: …") instead.
// - No trailing delimiter, so a value before a comma or full stop still counts.
// - Repeats are bounded. JavaScript backtracks, unlike the RE2 engine used by
//   Gitleaks. Keep new rules linear on 16 KB of repeated text.
// - Closely related rules are merged, and some ignore case more widely.
//
// The fixed part of a short-lived Bedrock key encodes bedrock.amazonaws.com.
const bedrockHostBase64 = 'YmVkcm9jay5hbWF6b25hd3MuY29t'

// Each rule has an id, a pattern and the least Shannon entropy (bits per
// character) of a match. Entropy keeps out fillers such as "xxxx".
/** @type {readonly (readonly [string, RegExp, number])[]} */
// prettier-ignore
export const secretRules = [
  ['1password-secret-key', /\bA3-[A-Z0-9]{6}-(?:[A-Z0-9]{11}|[A-Z0-9]{6}-[A-Z0-9]{5})(?:-[A-Z0-9]{5}){3}\b/, 3.3],
  ['1password-service-account-token', /ops_eyJ[a-zA-Z0-9+/]{100}/, 4],
  ['adobe-client-secret', /\bp8e-[a-z0-9]{32}/i, 2],
  ['age-secret-key', /AGE-SECRET-KEY-1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L]{58}/, 0],
  ['airtable-personnal-access-token', /\bpat[a-zA-Z0-9]{14}\.[a-f0-9]{64}/, 0],
  ['alibaba-access-key-id', /\bLTAI[a-z0-9]{20}/i, 2],
  ['anthropic-api-key', /\bsk-ant-(?:api|admin)\d\d-[\w-]{80}/, 0],
  ['artifactory-api-key', /\bAKCp[A-Za-z0-9]{69}\b/, 4],
  ['artifactory-reference-token', /\bcmVmd[A-Za-z0-9]{59}\b/, 4],
  ['authress-service-client-access-key', /\b(?:sc|ext|scauth|authress)_[a-z0-9]{5,30}\.[a-z0-9]{4,6}\.acc[_-][a-z0-9-]{10,32}\.[a-z0-9+/_=-]{30}/i, 2],
  ['aws-access-token', /\b(?:A3T[A-Z0-9]|AKIA|ASIA|ABIA|ACCA)[A-Z2-7]{16}\b/, 3],
  ['aws-amazon-bedrock-api-key-long-lived', /\bABSK[A-Za-z0-9+/]{109}/, 3],
  ['aws-amazon-bedrock-api-key-short-lived', new RegExp('bedrock-api-key-' + bedrockHostBase64), 3],
  ['azure-ad-client-secret', /(?<![\w~.])[a-zA-Z0-9_~.]{3}\dQ~[a-zA-Z0-9_~.-]{31,34}(?![\w~-])/, 3],
  ['clickhouse-cloud-api-secret-key', /\b4b1d[A-Za-z0-9]{38}\b/, 3],
  ['clojars-api-token', /CLOJARS_[a-z0-9]{60}/i, 2],
  ['cloudflare-origin-ca-key', /\bv1\.0-[a-f0-9]{24}-[a-f0-9]{146}/, 2],
  ['databricks-api-token', /\bdapi[a-f0-9]{32}/, 3],
  ['digitalocean-token', /\bdo[opr]_v1_[a-f0-9]{64}/i, 0],
  ['doppler-api-token', /\bdp\.(?:pt|st|ct|sa|scim|audit)\.[\w.-]{40}/i, 2],
  ['duffel-api-token', /duffel_(?:test|live)_[a-z0-9_\-=]{43}/i, 2],
  ['dynatrace-api-token', /dt0c01\.[a-z0-9]{24}\.[a-z0-9]{64}/i, 4],
  ['easypost-api-token', /\bEZ[AT]K[a-z0-9]{54}\b/i, 2],
  ['facebook-access-token', /\b\d{15,16}(?:\||%7C)[0-9a-z\-_]{27}/i, 3],
  ['facebook-page-access-token', /\bEAA[MC][a-z0-9]{100}/i, 4],
  ['flutterwave-key', /FLW(?:SEC|PUB)K_TEST-[a-h0-9]{12}/i, 2],
  ['flyio-access-token', /\b(?:fo1_[\w-]{43}|fm(?:1[ar]|2)_[a-zA-Z0-9+/]{100})/, 4],
  ['frameio-api-token', /fio-u-[a-z0-9\-_=]{64}/i, 0],
  ['gcp-api-key', /\bAIza[\w-]{35}/, 3.5],
  ['github-fine-grained-pat', /github_pat_\w{82}/, 3],
  ['github-token', /gh[pousr]_[0-9a-zA-Z]{36}/, 3],
  ['gitlab-token', /\bgl(?:pat|dt|ffct|ft|imt|agent|oas|ptt|rt|soat|cbt)-[\w-]{20}/, 3],
  ['gitlab-rrt', /GR1348941[\w-]{20}/, 3],
  ['gitlab-session-cookie', /_gitlab_session=[0-9a-z]{32}/, 3],
  ['grafana-cloud-api-token', /\bglc_[A-Za-z0-9+/]{32}/i, 3],
  ['grafana-service-account-token', /\bglsa_[A-Za-z0-9]{32}_[A-Fa-f0-9]{8}/i, 3],
  ['harness-api-key', /\b[ps]at\.[\w-]{22}\.[a-zA-Z0-9]{24}\.[a-zA-Z0-9]{20}/, 0],
  ['hashicorp-tf-api-token', /[a-z0-9]{14}\.atlasv1\.[a-z0-9\-_=]{60}/i, 3.5],
  ['heroku-api-key-v2', /\bHRKU-AA[\w-]{58}/, 4],
  ['huggingface-access-token', /\b(?:hf_|api_org_)[a-z0-9]{34}/i, 2],
  ['infracost-api-token', /\bico-[a-zA-Z0-9]{32}/, 3],
  ['intra42-client-secret', /\bs-s4t2(?:ud|af)-[a-f0-9]{64}/i, 3],
  ['jwt', /\beyJ[\w-]{8,4096}\.[\w-]{8}/, 3],
  ['jwt-base64', /\bZXlK[a-zA-Z0-9/\\_+-]{50}/, 2],
  ['linear-api-key', /lin_api_[a-z0-9]{40}/i, 2],
  ['mailchimp-api-key', /\b[a-f0-9]{32}-us\d{1,2}\b/, 3],
  ['mapbox-api-token', /\b[ps]k\.[a-z0-9]{60}\.[a-z0-9]{22}/i, 3],
  ['maxmind-license-key', /\b[A-Za-z0-9]{6}_[A-Za-z0-9]{29}_mmk/, 4],
  ['microsoft-teams-webhook', /\.webhook\.office\.com\/webhookb2\/[a-z0-9-]{36}@[a-z0-9-]{36}\/IncomingWebhook\/[a-z0-9]{32}/i, 0],
  ['new-relic-key', /\bNR(?:AK|II|JS)-[a-z0-9-]{19}/i, 2],
  ['notion-api-token', /\bntn_[0-9]{11}[A-Za-z0-9]{35}/, 3.5],
  ['npm-access-token', /\bnpm_[a-z0-9]{36}/i, 2],
  ['octopus-deploy-api-key', /\bAPI-[A-Z0-9]{26}\b/, 3],
  ['openai-api-key', /\bsk-(?:(?:proj|svcacct|admin)-[\w-]{40}|[a-zA-Z0-9]{20}T3BlbkFJ)/, 3],
  ['openshift-user-token', /\bsha256~[\w-]{43}/, 3.5],
  ['perplexity-api-key', /\bpplx-[a-zA-Z0-9]{48}/, 4],
  ['planetscale-token', /\bpscale_(?:tkn|oauth|pw)_[\w=.-]{32}/i, 3],
  ['postman-api-token', /\bPMAK-[a-f0-9]{24}-[a-f0-9]{34}/i, 3],
  ['prefect-api-token', /\bpnu_[a-zA-Z0-9]{36}/, 2],
  ['pulumi-api-token', /\bpul-[a-f0-9]{40}/, 2],
  ['pypi-upload-token', /pypi-AgEIcHlwaS5vcmc[\w-]{50}/, 3],
  ['readme-api-token', /\brdme_[a-z0-9]{70}/, 2],
  ['rubygems-api-token', /\brubygems_[a-f0-9]{48}/, 2],
  ['scalingo-api-token', /\btk-us-[\w-]{48}/, 2],
  ['sendgrid-api-token', /\bSG\.[\w=-]{16,32}\.[\w=-]{32}/, 2],
  ['sendinblue-api-token', /\bxkeysib-[a-f0-9]{64}-[a-z0-9]{16}/i, 2],
  ['sentry-token', /\bsntry(?:u_[a-f0-9]{64}|s_eyJ[a-zA-Z0-9+/]{40})/, 3],
  ['settlemint-access-token', /\bsm_[aps]at_[a-zA-Z0-9]{16}/, 3],
  ['shippo-api-token', /\bshippo_(?:live|test)_[a-fA-F0-9]{40}/, 2],
  ['shopify-token', /shp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}/, 2],
  ['slack-app-token', /xapp-\d-[A-Z0-9]{1,20}-\d{1,20}-[a-z0-9]/i, 2],
  ['slack-token', /xox(?:e\.xox)?[abeoprs]-[\w-]{10}/i, 2],
  ['slack-webhook-url', /hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9+/]{30}/, 0],
  ['sourcegraph-access-token', /\bsgp_(?:(?:[a-f0-9]{16}|local)_)?[a-f0-9]{40}/i, 3],
  ['square-access-token', /\b(?:EAAA|sq0(?:atp|csp)-)[\w-]{22}/, 2],
  ['stripe-access-token', /\b[sr]k_(?:test|live|prod)_[a-zA-Z0-9]{10}/, 2],
  ['telegram-bot-api-token', /\b\d{8,16}:A[\w-]{34}(?![\w-])/, 3],
  ['twilio-api-key', /\bSK[0-9a-fA-F]{32}\b/, 3],
  ['typeform-api-token', /\btfp_[a-z0-9\-_.=]{40}/i, 3],
  ['vault-token', /\bhv[bs]\.[\w-]{24}|\bs\.(?=[a-zA-Z]{0,23}\d)[a-zA-Z0-9]{24}\b/, 3.5],
  ['yandex-api-key', /\bAQVN[\w-]{35}/, 3],

  // Not in that Gitleaks release. Formats come from the vendors' public
  // documentation or key pages.
  ['private-key-header', /-----BEGIN[ A-Z0-9_-]{0,40}PRIVATE KEY/i, 0],
  // Shortened keys can still identify or be completed, so match early.
  ['known-prefix', /\b(?:sk-(?=[a-z-]{0,40}\d)[\w-]{6}|gh[pousr]_\w{6}|github_pat_\w{6}|AKIA\w{6})/i, 2],
  // App passwords from Bluesky and other AT Protocol account servers. The shape is
  // also ordinary kebab-case, so require a digit or a mention of a password.
  ['atproto-app-password', /(?<![\w-])(?=[a-z-]{0,18}[2-7])[a-z2-7]{4}(?:-[a-z2-7]{4}){3}(?![\w-])|pass(?:word|code)s?\b[^\n]{0,60}\n?[^\n]{0,8}(?<![\w-])[a-z2-7]{4}(?:-[a-z2-7]{4}){3}(?![\w-])/i, 0],
  ['atlassian-token', /\bAT(?:ATT3|CTT3|BB)[\w=-]{24}/, 3],
  ['discord-webhook', /discord(?:app)?\.com\/api\/webhooks\/\d{15,22}\/[\w-]{20}/i, 0],
  ['docker-pat', /\bdckr_[a-z]{3}_[\w-]{20}/, 3],
  ['figma-pat', /\bfig[dour]_[\w-]{30}/, 3],
  ['google-oauth', /\bGOCSPX-[\w-]{20}|\bya29\.[\w-]{20}|\b1\/\/0[\w-]{30}/, 3],
  ['groq-api-key', /\bgsk_[a-zA-Z0-9]{40}/, 3],
  ['langsmith-api-key', /\blsv2_[ps][tk]_[a-f0-9]{32}/, 3],
  ['posthog-personal-key', /\bph[xs]_[a-zA-Z0-9]{30}/, 3],
  ['replicate-api-token', /\br8_[a-zA-Z0-9]{30}/, 3],
  ['stripe-webhook-secret', /\bwhsec_[a-zA-Z0-9+/]{20}/, 3],
  ['supabase-key', /\bsbp_[a-f0-9]{40}|\bsb_secret_[\w-]{20}/, 3],
  ['tailscale-key', /\btskey-[a-z]{2,12}-[a-zA-Z0-9]{8}/, 3],
  ['xai-api-key', /\bxai-[a-zA-Z0-9]{40}/, 3],
]
