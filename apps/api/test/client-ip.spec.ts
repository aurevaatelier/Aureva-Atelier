import { clientIp } from '../src/common/http/client-ip';
import type { ClientRequest } from '../src/common/http/client-ip';

const SECRET = 's'.repeat(40);

function run(headers: Record<string, string>, method = 'GET') {
  const req = { headers: { ...headers }, method } as unknown as ClientRequest;
  Object.defineProperty(req, 'ip', { value: '10.0.0.1', configurable: true });
  clientIp({ header: 'True-Client-IP', secret: SECRET })(req, {} as never, () => undefined);
  return req;
}

describe('client address behind proxies', () => {
  it('uses the address set by the platform edge', () => {
    expect(run({ 'true-client-ip': '203.0.113.5' }).ip).toBe('203.0.113.5');
  });

  it('believes the forwarded visitor address only with the shared secret', () => {
    const headers = { 'true-client-ip': '198.51.100.1', 'x-client-ip': '203.0.113.9' };
    expect(run(headers).ip).toBe('198.51.100.1');
    expect(run({ ...headers, 'x-proxy-secret': 'x'.repeat(40) }).ip).toBe('198.51.100.1');
    expect(run({ ...headers, 'x-proxy-secret': SECRET }).ip).toBe('203.0.113.9');
  });

  it('ignores values that are not addresses and falls back', () => {
    expect(run({ 'true-client-ip': 'nonsense' }).ip).toBe('10.0.0.1');
    expect(run({ 'x-proxy-secret': SECRET, 'x-client-ip': '1.2.3.4, 5.6.7.8' }).ip).toBe('10.0.0.1');
  });

  it('marks only secret-bearing reads without a visitor as storefront server rendering', () => {
    expect(run({ 'x-proxy-secret': SECRET }).storefrontServerRead).toBe(true);
    expect(run({ 'x-proxy-secret': SECRET }, 'POST').storefrontServerRead).toBe(false);
    expect(run({ 'x-proxy-secret': SECRET, 'x-client-ip': '203.0.113.9' }).storefrontServerRead).toBe(false);
    expect(run({}).storefrontServerRead).toBe(false);
  });

  it('removes the secret from the request', () => {
    expect(run({ 'x-proxy-secret': SECRET }).headers['x-proxy-secret']).toBeUndefined();
  });
});
