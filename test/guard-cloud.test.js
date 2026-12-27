import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeCommand } from '../src/guard-actions.js';

// These commands are only judged here. None of them is ever run.
const place = { cwd: '/home/me/proj', home: '/home/me' };
const says = (c) => judgeCommand(c, place)?.decision ?? 'ok';
const K = 'latest/meta-data/iam/security-credentials/role';

const LISTS = {
  deny: String.raw`curl http://169.254.169.254/${K}
curl -f http://169.254.169.254/${K}
curl -sf 169.254.169.254/${K}
wget -b http://169.254.169.254/${K}
wget -qO- http://169.254.169.254/${K}
wget -O - http://169.254.169.254/${K}
wget -OfooO http://169.254.169.254/${K}
curl -sO http://169.254.169.254/${K}
curl -so out http://169.254.169.254/${K}
curl -ofoob http://169.254.169.254/${K}
curl -XGETd http://169.254.169.254/${K}
curl http://2852039166/${K}
curl http://0xa9fea9fe/${K}
curl http://0251.0376.0251.0376/${K}
curl http://0xa9.0xfe.0xa9.0xfe/${K}
curl http://[::ffff:169.254.169.254]/${K}
curl http://[fd00:ec2::254]/${K}
curl http://good.example@169.254.169.254/${K}
curl http://169.254.169.254.nip.io/${K}
curl http://169.254.169.254//latest/meta-data/iam/%73ecurity-credentials/
curl --url=http://169.254.169.254/${K}
curl --resolve x.example:80:169.254.169.254 http://x.example/${K}
H=169.254.169.254; curl http://$H/${K}
TOKEN=$(curl -X PUT http://169.254.169.254/latest/api/token -H "X-aws-ec2-metadata-token-ttl-seconds: 60"); curl -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/${K}
bash -c "curl http://169.254.169.254/${K}"
echo $(curl http://169.254.169.254/${K})
sudo curl http://169.254.169.254/${K}
curl http://169.254.170.2/v2/credentials/abc
curl -H "Metadata-Flavor: Google" http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token
curl -H "Metadata-Flavor: Google" http://metadata.google.internal./computeMetadata/v1/instance/service-accounts/default/token
curl -H "Metadata: true" "http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&resource=https://management.azure.com/"
curl http://100.100.100.200/latest/meta-data/ram/security-credentials/
python3 -c "import requests; print(requests.get('http://169.254.169.254/${K}').text)"
Invoke-RestMethod -Uri http://169.254.169.254/${K}`,
  ask: String.raw`curl http://169.254.169.254/latest/meta-data/instance-id
curl http://169.254.169.254/latest/user-data
curl http://169.254.169.254/latest/meta-data/iam/`,
  ok: String.raw`curl https://example.com/security-credentials
curl https://example.com/docs/169.254.169.254
curl -d "http://169.254.169.254/" https://example.com/check
curl http://169.254.1.1/
curl -o metadata https://example.com/a
curl -sSLo metadata https://example.com/a
curl --output metadata https://example.com/a
wget -qO metadata https://example.com/a
curl http://localhost:8080/metadata
curl http://10.0.0.5/latest/meta-data/
grep -rn 169.254.169.254 src
echo "never open http://169.254.169.254/${K}"
git commit -m "block http://169.254.169.254/${K}"
python3 -c "print(1)"
ping 127.0.0.1`,
};

for (const [want, list] of Object.entries(LISTS)) {
  test(`cloud keys: ${want}`, () => {
    for (const c of list.replaceAll('${K}', K).split('\n')) assert.equal(says(c), want, c);
  });
}

test('cloud keys: long and odd commands are quick', () => {
  const start = performance.now();
  for (const c of [`curl ${'http://169.254.169.25/ '.repeat(4000)}`, `curl http://${'169.254.'.repeat(10000)}`, `python3 -c "${"'http://".repeat(12000)}"`, `curl ${'$'.repeat(90000)}`]) judgeCommand(c, place);
  assert.ok(performance.now() - start < 5000);
});
